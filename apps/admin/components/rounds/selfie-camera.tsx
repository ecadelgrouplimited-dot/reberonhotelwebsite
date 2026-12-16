'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Check, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * The person's photo at a checkpoint, taken by them (ADR-104): a live mirrored preview with a face
 * oval, guidance on light, steadiness and (where the phone can detect faces) position, then their own
 * shutter press with a short countdown, and a look before it is used. 480 px JPEG, under 60 KB.
 */

type Hint = { text: string; ok: boolean };
interface FaceBox { x: number; y: number; w: number; h: number }
type Detector = { detect: (v: HTMLVideoElement) => Promise<{ boundingBox: DOMRectReadOnly }[]> };

const OUT = 480;
const MAX_BYTES = 60_000;

/** Bytes of a base64 data URL. */
const bytesOf = (url: string) => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);

export function SelfieCamera({ open, required, title = 'Your photo', onDone, onSkip }: { open: boolean; required: boolean; title?: string; onDone: (dataUrl: string) => void; onSkip: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<'starting' | 'live' | 'blocked' | 'none' | 'review'>('starting');
  const [hint, setHint] = useState<Hint>({ text: 'Hold the phone at eye level', ok: false });
  const [count, setCount] = useState<number | null>(null);
  const [shot, setShot] = useState<string | null>(null);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const start = useCallback(async () => {
    setShot(null);
    setState('starting');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return setState('none');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
      stream.current = s;
      const v = video.current!;
      v.srcObject = s;
      await v.play();
      setState('live');
    } catch (e) {
      setState((e as Error).name === 'NotAllowedError' || (e as Error).name === 'SecurityError' ? 'blocked' : 'none');
    }
  }, []);

  // Open / close as a top-layer dialog of its own (it sits above the scan drawer).
  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      void start();
    }
    if (!open && d.open) {
      d.close();
      stop();
    }
  }, [open, start, stop]);
  useEffect(() => stop, [stop]);

  // Guidance: light and steadiness from a tiny copy of the picture; position from the face, if the phone can find it.
  useEffect(() => {
    if (state !== 'live') return;
    const v = video.current!;
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 48;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    let prev: Uint8ClampedArray | null = null;
    let busy = false;
    const FD = (globalThis as unknown as { FaceDetector?: new (o: object) => Detector }).FaceDetector;
    const detector: Detector | null = FD ? new FD({ fastMode: true, maxDetectedFaces: 1 }) : null;
    const tick = async () => {
      if (busy || !v.videoWidth) return;
      busy = true;
      try {
        const side = Math.min(v.videoWidth, v.videoHeight);
        g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, 48, 48);
        const px = g.getImageData(0, 0, 48, 48).data;
        let lum = 0;
        let move = 0;
        for (let i = 0; i < px.length; i += 4) {
          const l = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
          lum += l;
          if (prev) move += Math.abs(l - (0.299 * prev[i]! + 0.587 * prev[i + 1]! + 0.114 * prev[i + 2]!));
        }
        const n = px.length / 4;
        lum /= n;
        move = prev ? move / n : 0;
        prev = px;
        let face: FaceBox | null = null;
        let faceKnown = false;
        if (detector) {
          try {
            const f = await detector.detect(v);
            faceKnown = true;
            if (f[0]) {
              const b = f[0].boundingBox;
              face = { x: (b.x - (v.videoWidth - side) / 2) / side, y: (b.y - (v.videoHeight - side) / 2) / side, w: b.width / side, h: b.height / side };
            }
          } catch {
            /* not supported on this camera */
          }
        }
        if (lum < 45) setHint({ text: 'Too dark: face a light or a window', ok: false });
        else if (lum > 220) setHint({ text: 'Too bright: turn away from the light behind you', ok: false });
        else if (faceKnown && !face) setHint({ text: 'Put your face inside the oval', ok: false });
        else if (face && face.w < 0.28) setHint({ text: 'Come a little closer', ok: false });
        else if (face && face.w > 0.75) setHint({ text: 'Hold the phone a little further away', ok: false });
        else if (face && Math.abs(face.x + face.w / 2 - 0.5) > 0.16) setHint({ text: 'Move into the middle of the oval', ok: false });
        else if (face && face.y + face.h / 2 > 0.62) setHint({ text: 'Raise the phone to eye level', ok: false });
        else if (move > 14) setHint({ text: 'Hold still', ok: false });
        else setHint({ text: faceKnown ? 'Good, take the photo' : 'Face in the oval, eyes on the camera', ok: true });
      } finally {
        busy = false;
      }
    };
    const id = setInterval(() => void tick(), 300);
    return () => clearInterval(id);
  }, [state]);

  const capture = () => {
    const v = video.current!;
    const side = Math.min(v.videoWidth, v.videoHeight);
    const c = document.createElement('canvas');
    c.width = OUT;
    c.height = OUT;
    const g = c.getContext('2d')!;
    // Saved as people see themselves in the preview (mirrored).
    g.translate(OUT, 0);
    g.scale(-1, 1);
    g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, OUT, OUT);
    let url = '';
    for (const q of [0.82, 0.72, 0.62, 0.5, 0.4]) {
      url = c.toDataURL('image/jpeg', q);
      if (bytesOf(url) < MAX_BYTES) break;
    }
    setShot(url);
    setState('review');
  };

  const shutter = () => {
    if (count !== null) return;
    let n = 3;
    setCount(n);
    const id = setInterval(() => {
      n -= 1;
      if (n > 0) setCount(n);
      else {
        clearInterval(id);
        setCount(null);
        capture();
      }
    }, 650);
  };

  const retake = () => {
    if (stream.current?.active) {
      setShot(null);
      setState('live');
    } else void start();
  };

  const use = () => {
    if (!shot) return;
    stop();
    onDone(shot);
  };
  const skip = () => {
    stop();
    onSkip();
  };

  return (
    <dialog ref={dlg} className="m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0 text-white backdrop:bg-black" onCancel={(e) => { e.preventDefault(); skip(); }} aria-label={title}>
      {open && (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between px-4 pb-2 pt-[max(env(safe-area-inset-top),12px)]">
            <div>
              <p className="text-[16px] font-semibold">{title}</p>
              <p className="text-[12px] text-white/70">{required ? 'Needed for this checkpoint' : 'For the manager’s check'}</p>
            </div>
            <button type="button" onClick={skip} className="rounded-full p-2 text-white/80 hover:bg-white/10" aria-label={required ? 'Close the camera' : 'Skip the photo'}><X className="size-5" /></button>
          </div>

          <div className="relative mx-auto aspect-square w-full max-w-[min(100vw,60dvh)] overflow-hidden bg-neutral-900">
            <video ref={video} playsInline muted className={cn('size-full -scale-x-100 object-cover', state === 'review' && 'hidden')} />
            {state === 'review' && shot && <img src={shot} alt="Your photo" className="size-full object-cover" />}
            {state === 'live' && (
              <>
                {/* The oval: everything outside it is dimmed. */}
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
                  <defs><mask id="rb-oval"><rect width="100" height="100" fill="white" /><ellipse cx="50" cy="46" rx="27" ry="35" fill="black" /></mask></defs>
                  <rect width="100" height="100" fill="rgb(0 0 0 / .45)" mask="url(#rb-oval)" />
                  <ellipse cx="50" cy="46" rx="27" ry="35" fill="none" strokeWidth="0.8" stroke={hint.ok ? '#22c55e' : '#ffffff'} strokeDasharray={hint.ok ? undefined : '2 1.5'} />
                </svg>
                {count !== null && <div className="absolute inset-0 grid place-items-center text-[88px] font-bold drop-shadow-lg">{count}</div>}
              </>
            )}
            {state === 'starting' && <div className="absolute inset-0 grid place-items-center text-[14px] text-white/70">Starting the camera…</div>}
            {(state === 'blocked' || state === 'none') && (
              <div className="absolute inset-0 grid place-items-center p-6 text-center">
                <div className="grid justify-items-center gap-3">
                  <CameraOff className="size-10 text-white/70" />
                  {state === 'blocked' ? (
                    <>
                      <p className="text-[15px] font-semibold">The camera is blocked</p>
                      <p className="text-[13px] text-white/75">Tap the lock or settings icon beside the address bar, choose <b>Permissions → Camera → Allow</b>, then tap <b>Try again</b>. In the installed app: phone <b>Settings → Apps → Chrome → Permissions → Camera</b>.</p>
                    </>
                  ) : (
                    <p className="text-[13px] text-white/75">This phone’s camera could not be opened. Close other apps using it and try again.</p>
                  )}
                  <button type="button" onClick={() => void start()} className="rounded-full bg-white px-5 py-2 text-[14px] font-semibold text-black">Try again</button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-[max(env(safe-area-inset-bottom),16px)]">
            {state === 'live' && (
              <>
                <p role="status" aria-live="polite" className={cn('rounded-full px-4 py-1.5 text-center text-[14px] font-semibold', hint.ok ? 'bg-green-500/20 text-green-300' : 'bg-white/10 text-white')}>{hint.text}</p>
                <button type="button" onClick={shutter} disabled={count !== null} aria-label="Take the photo" className={cn('grid size-[76px] place-items-center rounded-full border-4 transition active:scale-95', hint.ok ? 'border-green-400' : 'border-white')}>
                  <span className="grid size-[60px] place-items-center rounded-full bg-white text-black"><Camera className="size-6" /></span>
                </button>
                <p className="text-[12px] text-white/60">Tap, then hold still for 3 seconds</p>
              </>
            )}
            {state === 'review' && (
              <>
                <p className="text-center text-[14px] text-white/85">Is your face clear and the light good?</p>
                <div className="grid w-full max-w-sm grid-cols-2 gap-3">
                  <button type="button" onClick={retake} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-white/40 text-[15px] font-semibold"><RotateCcw className="size-4" /> Retake</button>
                  <button type="button" onClick={use} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-green-500 text-[15px] font-semibold text-white"><Check className="size-5" /> Use photo</button>
                </div>
              </>
            )}
            {(state === 'blocked' || state === 'none') && !required && <button type="button" onClick={skip} className="text-[13px] text-white/70 underline">Continue without a photo</button>}
          </div>
        </div>
      )}
    </dialog>
  );
}
