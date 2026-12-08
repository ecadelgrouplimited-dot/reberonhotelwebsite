'use client';
/**
 * Reberon's own video player (ADR-092) for videos converted in the Media library.
 *
 * Kept identical in apps/web/components/ui/video-player.tsx and apps/admin/components/media/video-player.tsx
 * (no app-specific imports) — change both together.
 *
 * - Picks the size that suits the screen and the connection (data saver and slow networks get the smallest),
 *   and lets the viewer choose; switching keeps the place.
 * - Poster with its blurred placeholder until the first frame; nothing downloads before play unless autoPlay.
 * - Custom controls that hide while watching: play, time, a scrubber that shows what has loaded and where you
 *   point, volume, quality, picture-in-picture, full screen. Keyboard: Space/K, ←/→ 5 s, ↑/↓ volume, M, F.
 * - `ambient`: silent, looping, no controls — for backgrounds and hover previews; pauses off-screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Loader2, Maximize, Minimize, Pause, PictureInPicture2, Play, RotateCcw, Settings2, Volume1, Volume2, VolumeX } from 'lucide-react';
import type { MediaRef } from '@reberon/contracts';
import { cn } from '@/lib/cn';

type Source = NonNullable<MediaRef['video']>['sources'][number];

export const formatDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const clock = (sec: number) => formatDuration((Number.isFinite(sec) ? sec : 0) * 1000);
const label = (s: Source) => `${Math.min(s.width, s.height)}p`;

/** A converted video that can play (a video still converting has no sources yet). */
export const isPlayable = (m: MediaRef | null | undefined): m is MediaRef & { video: NonNullable<MediaRef['video']> } =>
  !!m && m.kind === 'VIDEO' && !!m.video && m.video.sources.length > 0;

function slowNetwork() {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || ['slow-2g', '2g', '3g'].includes(c.effectiveType ?? ''));
}

/** The smallest size that still looks sharp in a box this big (largest available otherwise). */
function pickSource(sources: Source[], box: { w: number; h: number }, slow: boolean): Source {
  const bySize = [...sources].sort((a, b) => a.width * a.height - b.width * b.height);
  if (slow) return bySize[0]!;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const need = Math.max(box.w, box.h) * dpr * 0.85;
  return bySize.find((s) => Math.max(s.width, s.height) >= need) ?? bySize[bySize.length - 1]!;
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Props {
  media: MediaRef;
  title?: string;
  className?: string;
  style?: CSSProperties;
  /** contain (default) shows the whole picture; cover fills the box */
  fit?: 'contain' | 'cover';
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  /** Silent background loop: no controls, no sound, pauses off-screen; honours reduced motion and data saver */
  ambient?: boolean;
  /** Hold the video still (e.g. while a story is held) */
  paused?: boolean;
  onEnded?: () => void;
  /** Every frame-ish: seconds played, seconds long */
  onTime?: (current: number, duration: number) => void;
  /** For a big, always-dark frame (viewer, lightbox) */
  dark?: boolean;
  /** No controls at all (a story slide drives it); `muted` then follows the prop */
  bare?: boolean;
}

export function ReberonVideo({ media, title, className, style, fit = 'contain', autoPlay, muted: startMuted, loop, ambient, paused: held, onEnded, onTime, dark, bare }: Props) {
  const video = media.video;
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeAt = useRef<{ t: number; play: boolean } | null>(null);

  const [source, setSource] = useState<Source | null>(null);
  const [auto, setAuto] = useState(true);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState((video?.durationMs ?? 0) / 1000);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(!!startMuted || !!ambient);
  const [volume, setVolume] = useState(1);
  const [show, setShow] = useState(true);
  const [menu, setMenu] = useState(false);
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [ambientOk, setAmbientOk] = useState(false);

  const sources = useMemo(() => video?.sources ?? [], [video]);
  // An absolutely placed player (a background, a story slide) must not also be made `relative`.
  const placed = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className ?? '');

  // Choose the size once the box is known; again when going full screen (if left on Auto).
  useEffect(() => {
    if (!sources.length || !wrap.current) return;
    if (ambient && (reducedMotion() || slowNetwork())) return; // the poster is enough
    if (ambient) setAmbientOk(true);
    if (!auto && source) return;
    const r = wrap.current.getBoundingClientRect();
    const box = full ? { w: screen.width, h: screen.height } : { w: r.width, h: r.height };
    const pick = ambient && video?.preview && Math.max(box.w, box.h) <= 520 ? null : pickSource(sources, box, slowNetwork());
    setSource((cur) => (pick && cur?.src !== pick.src ? keepPlace(pick) : cur ?? pick));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, full, auto, ambient]);

  function keepPlace(next: Source) {
    const v = el.current;
    if (v && started) resumeAt.current = { t: v.currentTime, play: !v.paused };
    return next;
  }

  const src = ambient && !source ? (video?.preview ?? null) : (source?.src ?? null);

  // Ambient: play only while on screen and the tab is visible.
  useEffect(() => {
    if (!ambient || !ambientOk) return;
    const v = el.current;
    if (!v) return;
    const io = new IntersectionObserver(([e]) => (e?.isIntersecting && !document.hidden ? void v.play().catch(() => undefined) : v.pause()), { threshold: 0.15 });
    io.observe(v);
    const vis = () => (document.hidden ? v.pause() : v.play().catch(() => undefined));
    document.addEventListener('visibilitychange', vis);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', vis);
    };
  }, [ambient, ambientOk, src]);

  // Held from outside (a story on hold).
  useEffect(() => {
    const v = el.current;
    if (!v || held === undefined) return;
    if (held) v.pause();
    else if (started || autoPlay) v.play().catch(() => undefined);
  }, [held, started, autoPlay]);

  // Bare players follow the muted prop (the story's sound button).
  useEffect(() => {
    if (!bare) return;
    setMuted(!!startMuted);
    if (el.current) el.current.muted = !!startMuted;
  }, [bare, startMuted]);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const nudge = useCallback(() => {
    setShow(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (el.current && !el.current.paused) {
        setShow(false);
        setMenu(false);
      }
    }, 2600);
  }, []);
  useEffect(() => () => void (hideTimer.current && clearTimeout(hideTimer.current)), []);

  const play = useCallback(() => {
    const v = el.current;
    if (!v) return;
    setStarted(true);
    if (ended) v.currentTime = 0;
    v.play().catch(() => {
      // Browsers refuse sound without a tap; try silently.
      v.muted = true;
      setMuted(true);
      void v.play().catch(() => undefined);
    });
  }, [ended]);
  const toggle = useCallback(() => {
    const v = el.current;
    if (!v) return;
    if (v.paused || !started) play();
    else v.pause();
    nudge();
  }, [play, started, nudge]);

  const seek = (t: number) => {
    const v = el.current;
    if (!v || !Number.isFinite(t)) return;
    v.currentTime = Math.max(0, Math.min(duration || v.duration || 0, t));
    setTime(v.currentTime);
    setEnded(false);
  };
  const setVol = (n: number) => {
    const v = el.current;
    if (!v) return;
    const x = Math.max(0, Math.min(1, n));
    v.volume = x;
    v.muted = x === 0;
    setVolume(x);
    setMuted(x === 0);
  };
  const toggleMute = () => {
    const v = el.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.6;
    setMuted(v.muted);
    setVolume(v.volume);
  };
  const toggleFull = async () => {
    const w = wrap.current;
    const v = el.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!w || !v) return;
    if (document.fullscreenElement) return void (await document.exitFullscreen().catch(() => undefined));
    if (w.requestFullscreen) await w.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
    else v.webkitEnterFullscreen?.(); // iPhone: the system player
  };
  const pip = async () => {
    const v = el.current;
    if (!v || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) await document.exitPictureInPicture().catch(() => undefined);
    else await v.requestPictureInPicture().catch(() => undefined);
  };
  const choose = (s: Source | 'auto') => {
    setMenu(false);
    if (s === 'auto') return setAuto(true);
    setAuto(false);
    setSource((cur) => (cur?.src === s.src ? cur : keepPlace(s)));
  };

  const posFromEvent = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, clientX - r.left));
    return { x, t: (x / r.width) * (duration || 0) };
  };

  if (!video || !sources.length) return null;
  const poster = media.url;
  const pct = duration ? (time / duration) * 100 : 0;
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const name = title || 'Video';

  if (ambient) {
    return (
      <div ref={wrap} className={cn(!placed && 'relative', 'overflow-hidden', className)} style={{ backgroundColor: media.dominantColor ?? undefined, ...style }} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={poster} alt="" className="absolute inset-0 size-full object-cover" style={{ objectPosition: `${media.focalX * 100}% ${media.focalY * 100}%` }} />
        {ambientOk && src && (
          <video
            ref={el}
            src={src}
            muted
            loop
            playsInline
            autoPlay
            preload="auto"
            disablePictureInPicture
            onPlaying={() => setPlaying(true)}
            className={cn('absolute inset-0 size-full object-cover transition-opacity duration-700', playing ? 'opacity-100' : 'opacity-0')}
            style={{ objectPosition: `${media.focalX * 100}% ${media.focalY * 100}%` }}
          />
        )}
      </div>
    );
  }

  const controlsVisible = show || !playing || menu || dragging;

  return (
    <div
      ref={wrap}
      tabIndex={0}
      role="region"
      aria-label={`Video player: ${name}`}
      className={cn('group/rv select-none', !placed && 'relative', 'overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-white/70', dark || full ? 'bg-black' : '', className, !controlsVisible && 'cursor-none')}
      style={{ backgroundColor: dark || full ? undefined : (media.dominantColor ?? '#0d1024'), ...style }}
      onPointerMove={nudge}
      onPointerLeave={() => playing && setShow(false)}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase();
        const handled = [' ', 'k', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'm', 'f'].includes(k);
        if (!handled) return;
        e.preventDefault();
        e.stopPropagation();
        nudge();
        if (k === ' ' || k === 'k') toggle();
        if (k === 'arrowleft') seek(time - 5);
        if (k === 'arrowright') seek(time + 5);
        if (k === 'arrowup') setVol((muted ? 0 : volume) + 0.1);
        if (k === 'arrowdown') setVol((muted ? 0 : volume) - 0.1);
        if (k === 'm') toggleMute();
        if (k === 'f') void toggleFull();
      }}
    >
      {/* The poster: blurred placeholder at once, the picture over it; gone once the film moves. */}
      <div className={cn('pointer-events-none absolute inset-0 transition-opacity duration-500', started && playing && 'opacity-0')} aria-hidden>
        {media.lqip && <div className="absolute inset-0 scale-110 bg-cover bg-center blur-xl" style={{ backgroundImage: `url(${media.lqip})` }} />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={poster} alt="" className={cn('absolute inset-0 size-full', fit === 'cover' ? 'object-cover' : 'object-contain')} style={{ objectPosition: `${media.focalX * 100}% ${media.focalY * 100}%` }} />
      </div>

      {src && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video
          ref={el}
          src={src}
          title={name}
          playsInline
          autoPlay={autoPlay}
          muted={muted}
          loop={loop}
          preload={autoPlay ? 'auto' : 'none'}
          className={cn('absolute inset-0 size-full', fit === 'cover' ? 'object-cover' : 'object-contain')}
          onClick={(e) => {
            if (bare) return;
            e.stopPropagation();
            if (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType === 'touch' && !show) return nudge();
            toggle();
          }}
          onDoubleClick={() => void toggleFull()}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration)) setDuration(v.duration);
            const r = resumeAt.current;
            if (r) {
              v.currentTime = r.t;
              if (r.play) void v.play().catch(() => undefined);
              resumeAt.current = null;
            }
          }}
          onPlay={() => {
            setStarted(true);
            setEnded(false);
            setFailed(false);
          }}
          onPlaying={() => {
            setPlaying(true);
            setWaiting(false);
            nudge();
          }}
          onPause={() => {
            setPlaying(false);
            setShow(true);
          }}
          onWaiting={() => setWaiting(true)}
          onCanPlay={() => setWaiting(false)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!dragging) setTime(v.currentTime);
            onTime?.(v.currentTime, v.duration || duration);
          }}
          onProgress={(e) => {
            const v = e.currentTarget;
            if (v.buffered.length && v.duration) setBuffered((v.buffered.end(v.buffered.length - 1) / v.duration) * 100);
          }}
          onEnded={() => {
            setEnded(true);
            setPlaying(false);
            setShow(true);
            onEnded?.();
          }}
          onError={() => {
            setFailed(true);
            setWaiting(false);
          }}
        />
      )}

      {/* Big centre button: before the start, when paused, at the end. */}
      {!bare && (!playing || ended) && !waiting && !failed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            play();
          }}
          className="absolute left-1/2 top-1/2 grid size-[4.5rem] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/92 text-[#0d1024] shadow-[0_10px_40px_rgb(0_0_0/.35)] backdrop-blur transition duration-300 hover:scale-105 focus-visible:outline-2 focus-visible:outline-white sm:size-20"
          aria-label={ended ? `Watch again: ${name}` : `Play: ${name}`}
        >
          {ended ? <RotateCcw className="size-7" /> : <Play className="ml-1 size-7 fill-current sm:size-8" />}
        </button>
      )}
      {!bare && !started && video.durationMs > 0 && (
        <span className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold tabular-nums text-white backdrop-blur">{formatDuration(video.durationMs)}</span>
      )}
      {waiting && started && !failed && (
        <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow" role="status" aria-label="Loading">
          <Loader2 className="size-10 animate-spin" />
        </span>
      )}
      {failed && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-6 text-center text-sm text-white">
          <div>
            <p className="font-semibold">This video can’t play right now.</p>
            <button type="button" className="mt-3 rounded-full border border-white/40 px-4 py-1.5 hover:bg-white/10" onClick={() => { setFailed(false); el.current?.load(); play(); }}>
              Try again
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      {started && !bare && (
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 pb-2.5 pt-10 text-white transition-opacity duration-300 sm:px-4 sm:pb-3',
            controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          {/* Scrubber */}
          <div
            ref={track}
            role="slider"
            tabIndex={-1}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(time)}
            aria-valuetext={`${clock(time)} of ${clock(duration)}`}
            className="group/track relative flex h-5 cursor-pointer touch-none items-center"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              const p = posFromEvent(e.clientX);
              setTime(p.t);
              setHover(p);
            }}
            onPointerMove={(e) => {
              const p = posFromEvent(e.clientX);
              setHover(p);
              if (dragging) setTime(p.t);
            }}
            onPointerUp={(e) => {
              if (dragging) seek(posFromEvent(e.clientX).t);
              setDragging(false);
            }}
            onPointerLeave={() => !dragging && setHover(null)}
          >
            <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] duration-150 group-hover/track:h-1.5">
              <div className="absolute inset-y-0 left-0 bg-white/40" style={{ width: `${buffered}%` }} />
              <div className="absolute inset-y-0 left-0 bg-white" style={{ width: `${pct}%` }} />
            </div>
            <span className="absolute size-3.5 -translate-x-1/2 scale-0 rounded-full bg-white shadow transition-transform group-hover/track:scale-100" style={{ left: `${pct}%`, transform: dragging ? 'translateX(-50%) scale(1)' : undefined }} />
            {hover && (
              <span className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums" style={{ left: hover.x }}>
                {clock(hover.t)}
              </span>
            )}
          </div>

          <div className="mt-1 flex items-center gap-1 sm:gap-2">
            <CtrlButton label={playing ? 'Pause (K)' : 'Play (K)'} onClick={toggle}>
              {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 fill-current" />}
            </CtrlButton>
            <div className="group/vol flex items-center">
              <CtrlButton label={muted ? 'Sound on (M)' : 'Mute (M)'} onClick={toggleMute} disabled={!video.hasAudio}>
                <VolIcon className="size-5" />
              </CtrlButton>
              {video.hasAudio && (
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => setVol(Number(e.target.value))}
                  aria-label="Volume"
                  className="rv-range hidden w-0 cursor-pointer opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 sm:block"
                />
              )}
            </div>
            <span className="ml-1 text-[12.5px] font-medium tabular-nums text-white/90">
              {clock(time)} <span className="text-white/50">/ {clock(duration)}</span>
            </span>
            {!video.hasAudio && <span className="ml-1 hidden rounded bg-white/15 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider sm:inline">No sound</span>}

            <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
              {sources.length > 1 && (
                <div className="relative">
                  <CtrlButton label="Quality" onClick={() => setMenu((m) => !m)} expanded={menu}>
                    <Settings2 className="size-5" />
                    <span className="absolute -right-0.5 -top-0.5 rounded bg-white px-1 text-[8.5px] font-extrabold leading-tight text-black">{source ? label(source) : ''}</span>
                  </CtrlButton>
                  {menu && (
                    <div className="absolute bottom-11 right-0 w-36 overflow-hidden rounded-xl bg-black/90 py-1 text-[13px] shadow-xl backdrop-blur" role="menu">
                      <MenuItem active={auto} onClick={() => choose('auto')}>
                        Auto{auto && source ? <span className="ml-1 text-white/55">({label(source)})</span> : null}
                      </MenuItem>
                      {sources.map((s) => (
                        <MenuItem key={s.src} active={!auto && source?.src === s.src} onClick={() => choose(s)}>
                          {label(s)}
                          <span className="ml-auto text-[11px] text-white/50">{Math.round(s.bytes / 1048576)} MB</span>
                        </MenuItem>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <CtrlButton label="Picture in picture" onClick={() => void pip()} className="hidden sm:grid">
                  <PictureInPicture2 className="size-5" />
                </CtrlButton>
              )}
              <CtrlButton label={full ? 'Exit full screen (F)' : 'Full screen (F)'} onClick={() => void toggleFull()}>
                {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
              </CtrlButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CtrlButton({ label: l, onClick, children, disabled, expanded, className }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; expanded?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
      aria-label={l}
      title={l}
      aria-expanded={expanded}
      className={cn('relative grid size-9 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40', className)}
    >
      {children}
    </button>
  );
}

function MenuItem({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={active} onClick={onClick} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-white/10', active && 'font-semibold')}>
      <span className={cn('size-1.5 rounded-full', active ? 'bg-white' : 'bg-transparent')} />
      {children}
    </button>
  );
}

/** A silent few seconds that play while the pointer is over a tile (desktop), the poster otherwise. */
export function HoverPreview({ media, active, className }: { media: MediaRef; active: boolean; className?: string }) {
  const v = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const src = media.video?.preview ?? null;
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    if (active && !reducedMotion()) void el.play().catch(() => undefined);
    else {
      el.pause();
      el.currentTime = 0;
    }
  }, [active]);
  if (!src) return null;
  return (
    <video
      ref={v}
      src={active || ready ? src : undefined}
      muted
      loop
      playsInline
      preload="none"
      onPlaying={() => setReady(true)}
      className={cn('pointer-events-none absolute inset-0 size-full object-cover transition-opacity duration-500', active && ready ? 'opacity-100' : 'opacity-0', className)}
      style={{ objectPosition: `${media.focalX * 100}% ${media.focalY * 100}%` }}
      aria-hidden
    />
  );
}
