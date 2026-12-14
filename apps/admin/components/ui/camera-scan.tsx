'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Flashlight, X } from 'lucide-react';
import { normalizeBarcode } from '@reberon/contracts';
import { scanBeep } from '@/lib/barcode-scan';
import { Dialog } from './dialog';
import { Button } from './button';

/**
 * Scan with the phone's or tablet's camera (ADR-057). Uses the browser's own barcode reader where
 * there is one (Android Chrome), otherwise ZXing compiled to WebAssembly, served by the House
 * itself (public/vendor, copied at build) — never from a CDN.
 */

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code', 'data_matrix'];

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

let detectorPromise: Promise<Detector> | null = null;

function getDetector(): Promise<Detector> {
  detectorPromise ??= (async () => {
    const Native = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    if (Native) {
      try {
        const supported = await Native.getSupportedFormats();
        const formats = FORMATS.filter((f) => supported.includes(f));
        if (formats.includes('ean_13')) return new Native({ formats });
      } catch {
        /* fall through to ZXing */
      }
    }
    const mod = await import('barcode-detector/ponyfill');
    mod.prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? `/vendor/zxing-${mod.ZXING_WASM_VERSION}/${path}` : prefix + path,
      },
    });
    return new mod.BarcodeDetector({ formats: FORMATS as never });
  })();
  detectorPromise.catch(() => (detectorPromise = null));
  return detectorPromise;
}

/** Camera scanning is for the web House on phones and tablets; the desktop app uses USB scanners. */
export function cameraScanAvailable() {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window) return false;
  return !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

export function CameraScanDialog({
  open,
  onClose,
  onScan,
  continuous = false,
  raw = false,
  title = 'Scan a barcode',
  hint,
}: {
  open: boolean;
  onClose: () => void;
  /** Normalised code. In continuous mode the camera stays on for the next item. */
  onScan: (code: string) => void;
  continuous?: boolean;
  title?: string;
  hint?: string;
  /** Give back exactly what was read (QR links, case-sensitive codes), not a normalised product barcode */
  raw?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState<{ on: boolean; track: MediaStreamTrack } | null>(null);
  const [lastCode, setLastCode] = useState<string | null>(null);
  const cb = useRef(onScan);
  cb.current = onScan;
  const rawMode = useRef(raw);
  rawMode.current = raw;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer = 0;
    const seen = new Map<string, number>(); // the same code again only after a pause
    setError(null);
    setReady(false);
    setLastCode(null);
    setTorch(null);

    (async () => {
      try {
        const [detector, s] = await Promise.all([
          getDetector(),
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          }),
        ]);
        stream = s;
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = s;
        await v.play();
        setReady(true);
        const track = s.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (track && caps.torch) setTorch({ on: false, track });

        let busy = false;
        timer = window.setInterval(async () => {
          if (busy || stopped || v.readyState < 2) return;
          busy = true;
          try {
            const found = await detector.detect(v);
            const raw = found[0]?.rawValue;
            if (raw) {
              const code = rawMode.current ? raw.trim() : normalizeBarcode(raw);
              const now = Date.now();
              if (code.length >= 3 && now - (seen.get(code) ?? 0) > 2000) {
                seen.set(code, now);
                scanBeep('ok');
                setLastCode(code);
                cb.current(code);
                if (!continuous) {
                  stopped = true;
                  closeRef.current();
                }
              }
            }
          } catch {
            /* a frame that can't be read; try the next */
          } finally {
            busy = false;
          }
        }, 180);
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(
          name === 'NotAllowedError'
            ? 'The camera is blocked. Allow it for this site in the browser settings, then try again.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No camera found on this device.'
              : 'The camera could not start. Close other apps using it and try again.',
        );
      }
    })();

    return () => {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, continuous]);

  const toggleTorch = async () => {
    if (!torch) return;
    try {
      await torch.track.applyConstraints({ advanced: [{ torch: !torch.on } as MediaTrackConstraintSet] });
      setTorch({ ...torch, on: !torch.on });
    } catch {
      setTorch(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={title}
      description={hint ?? 'Hold the barcode flat, about a hand-width from the camera.'}
      footer={
        <>
          {torch && (
            <Button variant="ghost" icon={<Flashlight className="size-4" />} onClick={toggleTorch}>
              {torch.on ? 'Light off' : 'Light'}
            </Button>
          )}
          <Button variant="secondary" icon={<X className="size-4" />} onClick={onClose}>
            {continuous ? 'Done' : 'Cancel'}
          </Button>
        </>
      }
    >
      {error ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-fg-muted">
          <Camera className="size-8 text-fg-subtle" />
          {error}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover" />
          {/* aiming box */}
          <div className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[34%] -translate-y-1/2 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">Starting the camera…</p>}
          {lastCode && continuous && (
            <p className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-1.5 text-center font-mono text-xs text-white">
              ✓ {lastCode}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
