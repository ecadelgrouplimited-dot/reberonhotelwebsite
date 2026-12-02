//! Debug builds only, and only with REBERON_DEV_CONTROL=1: a local port (127.0.0.1:1431) that
//! runs JavaScript in the main window, so the window can be driven by test scripts on Linux,
//! where no WebDriver is installed. Never compiled into a release.

use std::io::Read;
use std::net::TcpListener;

use tauri::{AppHandle, Manager};

pub fn start(app: AppHandle) {
    if cfg!(not(debug_assertions)) {
        return;
    }
    if std::env::var("REBERON_DEV_CONTROL").ok().as_deref() != Some("1") {
        return;
    }
    std::thread::spawn(move || {
        let Ok(listener) = TcpListener::bind("127.0.0.1:1431") else { return };
        log::warn!("dev control listening on 127.0.0.1:1431");
        for stream in listener.incoming().flatten() {
            let mut s = stream;
            let mut js = String::new();
            if s.read_to_string(&mut js).is_ok() {
                let label = if js.starts_with("//win:") { js[6..].lines().next().unwrap_or("main").trim().to_string() } else { "main".into() };
                for (l, w) in app.webview_windows() {
                    if label == "*" || l == label || (label.ends_with('*') && l.starts_with(label.trim_end_matches('*'))) {
                        let _ = w.eval(&js);
                    }
                }
            }
        }
    });
}

/// What a test script reports back (printed to the terminal running `tauri dev`).
#[tauri::command]
pub fn dev_log(msg: String) {
    if cfg!(debug_assertions) {
        println!("[dev] {msg}");
    }
}
