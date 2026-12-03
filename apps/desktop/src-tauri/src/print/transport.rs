//! Getting bytes to the printer (ported from SBB Desktop core/src/print/transport.rs).
//!
//! - **Network**: raw TCP, usually port 9100. Works the same on every OS.
//! - **Device**: a USB printer or serial port node (`/dev/usb/lp0`,
//!   `/dev/ttyUSB0`, `/dev/cu.usbserial…`). Only device paths are accepted, so
//!   a print job can never become "write these bytes to any file".
//! - **Cups**: `lp -d <queue> -o raw` on Linux and macOS.
//!
//! Windows: installed printers by name through the spooler's RAW mode (WritePrinter), via a
//! small PowerShell helper; the printer name travels in an environment variable, never the script.

use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// On Windows every helper we start (PowerShell for the spooler and the printer list) runs with
/// no console window — without this a black window flashes up each time (ADR-064).
#[cfg(windows)]
fn quiet(cmd: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Target {
    Network {
        host: String,
        #[serde(default = "default_port")]
        port: u16,
    },
    Device {
        path: String,
    },
    Cups {
        queue: String,
    },
}

fn default_port() -> u16 {
    9100
}

#[derive(Debug, Error)]
pub enum PrintError {
    #[error("printer address is empty")]
    EmptyAddress,
    #[error("couldn't find the printer at {0}")]
    Resolve(String),
    #[error("couldn't reach the printer at {addr}: {source}")]
    Connect { addr: String, source: std::io::Error },
    #[error("the printer at {addr} stopped accepting data: {source}")]
    Write { addr: String, source: std::io::Error },
    #[error("{0} isn't a printer port")]
    NotADevice(String),
    #[error("{0} isn't a valid printer queue name")]
    BadQueue(String),
    #[error("the print system refused the job: {0}")]
    Spooler(String),
    #[error("{0} printing isn't available on this computer yet")]
    Unsupported(&'static str),
}

/// Sends one job. Blocking, so callers on an async runtime should run it on
/// a blocking thread.
pub fn send(bytes: &[u8], target: &Target, timeout: Duration) -> Result<(), PrintError> {
    match target {
        Target::Network { host, port } => send_tcp(bytes, host, *port, timeout),
        Target::Device { path } => send_device(bytes, path),
        Target::Cups { queue } => send_cups(bytes, queue),
    }
}

fn send_tcp(bytes: &[u8], host: &str, port: u16, timeout: Duration) -> Result<(), PrintError> {
    let host = host.trim();
    if host.is_empty() {
        return Err(PrintError::EmptyAddress);
    }
    let label = format!("{host}:{port}");
    let addrs: Vec<_> = (host, port).to_socket_addrs().map_err(|_| PrintError::Resolve(label.clone()))?.collect();
    let mut last_err = None;
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, timeout) {
            Ok(mut stream) => {
                stream.set_write_timeout(Some(timeout)).ok();
                let res = stream.write_all(bytes).and_then(|_| stream.flush());
                res.map_err(|source| PrintError::Write { addr: label.clone(), source })?;
                // Give the printer a moment to take the buffer before closing,
                // as SBB's first till did; some firmwares drop the tail on an instant FIN.
                std::thread::sleep(Duration::from_millis(200));
                let _ = stream.shutdown(std::net::Shutdown::Both);
                return Ok(());
            }
            Err(e) => last_err = Some(e),
        }
    }
    Err(match last_err {
        Some(source) => PrintError::Connect { addr: label, source },
        None => PrintError::Resolve(label),
    })
}

/// Device nodes a receipt printer can sit behind.
fn is_printer_device(path: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "/dev/usb/lp",   // Linux usblp
        "/dev/lp",       // Linux parallel
        "/dev/ttyUSB",   // Linux USB-serial
        "/dev/ttyACM",   // Linux CDC-ACM
        "/dev/ttyS",     // Linux on-board serial
        "/dev/cu.",      // macOS serial (call-out)
        "/dev/tty.",     // macOS serial
    ];
    let ok_prefix = PREFIXES.iter().any(|p| path.starts_with(p));
    ok_prefix && !path.contains("..") && !path.contains('\0')
}

fn send_device(bytes: &[u8], path: &str) -> Result<(), PrintError> {
    if cfg!(windows) {
        return Err(PrintError::Unsupported("USB/serial device"));
    }
    if !is_printer_device(path) {
        return Err(PrintError::NotADevice(path.to_string()));
    }
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .map_err(|source| PrintError::Connect { addr: path.to_string(), source })?;
    f.write_all(bytes).and_then(|_| f.flush()).map_err(|source| PrintError::Write { addr: path.to_string(), source })
}

/// CUPS queue names are letters, digits, `_`, `-`, `.` and `@`. A leading
/// `-` would be read as an option, so it is refused.
fn is_queue_name(q: &str) -> bool {
    !q.is_empty()
        && q.len() <= 127
        && !q.starts_with('-')
        && q.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '@'))
}

#[cfg(unix)]
fn send_cups(bytes: &[u8], queue: &str) -> Result<(), PrintError> {
    use std::process::{Command, Stdio};
    if !is_queue_name(queue) {
        return Err(PrintError::BadQueue(queue.to_string()));
    }
    let mut child = Command::new("lp")
        .args(["-d", queue, "-o", "raw", "-s", "--"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| PrintError::Spooler(format!("couldn't start lp: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(bytes).map_err(|e| PrintError::Spooler(e.to_string()))?;
    }
    let out = child.wait_with_output().map_err(|e| PrintError::Spooler(e.to_string()))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(PrintError::Spooler(String::from_utf8_lossy(&out.stderr).trim().to_string()))
    }
}

#[cfg(not(unix))]
fn is_windows_printer_name(q: &str) -> bool {
    let q = q.trim();
    !q.is_empty() && q.len() <= 127 && !q.chars().any(|c| c.is_control() || c == '\0')
}

#[cfg(windows)]
fn send_cups(bytes: &[u8], queue: &str) -> Result<(), PrintError> {
    use std::process::{Command, Stdio};
    if !is_windows_printer_name(queue) {
        return Err(PrintError::BadQueue(queue.to_string()));
    }
    // Raw Win32 spooler pass-through via winspool.Drv. The printer name travels
    // in REBERON_PRINTER_QUEUE so spaces or punctuation can never alter the script.
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ReberonRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFO di);
  [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
}
'@
$ms = New-Object System.IO.MemoryStream
[Console]::OpenStandardInput().CopyTo($ms)
$bytes = $ms.ToArray()
$h = [IntPtr]::Zero
if (-not [ReberonRawPrint]::OpenPrinter($env:REBERON_PRINTER_QUEUE, [ref]$h, [IntPtr]::Zero)) {
  throw "Couldn't open printer '$($env:REBERON_PRINTER_QUEUE)'"
}
try {
  $di = New-Object ReberonRawPrint+DOCINFO
  $di.pDocName = 'The House'
  $di.pDataType = 'RAW'
  if ([ReberonRawPrint]::StartDocPrinter($h, 1, $di) -le 0) { throw 'StartDocPrinter refused the job' }
  try {
    [void][ReberonRawPrint]::StartPagePrinter($h)
    $written = 0
    if (-not [ReberonRawPrint]::WritePrinter($h, $bytes, $bytes.Length, [ref]$written)) { throw 'WritePrinter failed' }
    [void][ReberonRawPrint]::EndPagePrinter($h)
  } finally {
    [void][ReberonRawPrint]::EndDocPrinter($h)
  }
} finally {
  [void][ReberonRawPrint]::ClosePrinter($h)
}
"#;
    let mut child = quiet(&mut Command::new("powershell"))
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", SCRIPT])
        .env("REBERON_PRINTER_QUEUE", queue.trim())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| PrintError::Spooler(format!("couldn't start Windows print spooler helper: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(bytes).map_err(|e| PrintError::Spooler(e.to_string()))?;
    }
    let out = child.wait_with_output().map_err(|e| PrintError::Spooler(e.to_string()))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(PrintError::Spooler(String::from_utf8_lossy(&out.stderr).trim().to_string()))
    }
}

#[cfg(all(not(unix), not(windows)))]
fn send_cups(_bytes: &[u8], _queue: &str) -> Result<(), PrintError> {
    Err(PrintError::Unsupported("System printer"))
}

/// The CUPS queues on this machine (Linux/macOS), or installed Windows printers.
#[cfg(unix)]
pub fn list_cups_queues() -> Vec<String> {
    let Ok(out) = std::process::Command::new("lpstat").arg("-e").output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout).lines().map(str::trim).filter(|q| is_queue_name(q)).map(String::from).collect()
}

#[cfg(windows)]
pub fn list_cups_queues() -> Vec<String> {
    // Asking Windows takes a PowerShell start (~1 s): once a minute is plenty for a list of printers.
    static CACHE: std::sync::Mutex<Option<(std::time::Instant, Vec<String>)>> = std::sync::Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((at, list)) = cache.as_ref() {
        if at.elapsed() < Duration::from_secs(60) {
            return list.clone();
        }
    }
    let Ok(out) = quiet(&mut std::process::Command::new("powershell"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            "Get-CimInstance -ClassName Win32_Printer | ForEach-Object { $_.Name }",
        ])
        .output()
    else {
        return Vec::new();
    };
    let list: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|q| is_windows_printer_name(q))
        .map(String::from)
        .collect();
    *cache = Some((std::time::Instant::now(), list.clone()));
    list
}

#[cfg(all(not(unix), not(windows)))]
pub fn list_cups_queues() -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    #[test]
    fn network_send_delivers_every_byte() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let reader = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut got = Vec::new();
            s.read_to_end(&mut got).unwrap();
            got
        });
        let job: Vec<u8> = (0..=255u8).cycle().take(10_000).collect();
        let target = Target::Network { host: "127.0.0.1".into(), port };
        send(&job, &target, Duration::from_secs(2)).unwrap();
        assert_eq!(reader.join().unwrap(), job);
    }

    #[test]
    fn network_send_reports_a_refused_connection() {
        // Bind then drop, so the port is very likely closed.
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let target = Target::Network { host: "127.0.0.1".into(), port };
        let err = send(b"x", &target, Duration::from_millis(500)).unwrap_err();
        assert!(matches!(err, PrintError::Connect { .. }), "{err:?}");
    }

    #[test]
    fn empty_host_is_refused() {
        let t = Target::Network { host: "  ".into(), port: 9100 };
        assert!(matches!(send(b"x", &t, Duration::from_millis(10)), Err(PrintError::EmptyAddress)));
    }

    #[test]
    fn only_device_nodes_are_writable() {
        assert!(is_printer_device("/dev/usb/lp0"));
        assert!(is_printer_device("/dev/ttyUSB1"));
        assert!(is_printer_device("/dev/cu.usbserial-1420"));
        assert!(!is_printer_device("/home/me/.bashrc"));
        assert!(!is_printer_device("/dev/usb/lp0/../../etc/passwd"));
        assert!(!is_printer_device("/dev/sda"));
        let t = Target::Device { path: "/etc/passwd".into() };
        assert!(send(b"x", &t, Duration::from_millis(10)).is_err());
    }

    #[test]
    fn queue_names_cannot_smuggle_options() {
        assert!(is_queue_name("EPSON_TM-T20"));
        assert!(is_queue_name("receipt@shop.local"));
        assert!(!is_queue_name("-o"));
        assert!(!is_queue_name("a b"));
        assert!(!is_queue_name("x;rm -rf"));
        assert!(!is_queue_name(""));
    }

    #[test]
    fn target_json_shape() {
        let t: Target = serde_json::from_str(r#"{"kind":"network","host":"192.168.1.50"}"#).unwrap();
        assert_eq!(t, Target::Network { host: "192.168.1.50".into(), port: 9100 });
        let t: Target = serde_json::from_str(r#"{"kind":"cups","queue":"TM20"}"#).unwrap();
        assert_eq!(t, Target::Cups { queue: "TM20".into() });
    }
}
