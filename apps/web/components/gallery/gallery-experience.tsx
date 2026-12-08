'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Calendar, ChevronLeft, ChevronRight, Expand, MessageCircle, Pause, Play, RotateCcw, Share2, Shuffle, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type { GalleryDTO, GalleryItemDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts/text';
import { cn } from '@/lib/cn';
import { cleanMediaCaption } from '@/lib/media-clean';
import { Words } from '@/components/ui/words';
import { ShareSheet } from '@/components/site/share-sheet';
import { HoverPreview, ReberonVideo, formatDuration, isPlayable } from '@/components/ui/video-player';

/* ── words and addresses ─────────────────────────────────────────────── */

const captionOf = (i: GalleryItemDTO) => t(i.caption).trim() || cleanMediaCaption(t(i.media.caption), null) || '';
const isVideo = (i: GalleryItemDTO) => isPlayable(i.media);
const altOf = (i: GalleryItemDTO, name: string) => captionOf(i) || `${isVideo(i) ? 'Video' : 'Photograph'} at ${name}, Kapchorwa`;
/** "12 photographs", "3 videos", "12 photographs and 3 videos" */
const countWords = (items: GalleryItemDTO[]) => {
  const v = items.filter(isVideo).length;
  const p = items.length - v;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return [p && part(p, 'photograph'), v && part(v, 'video')].filter(Boolean).join(' and ') || '0 photographs';
};
const focus = (i: GalleryItemDTO) => ({ ['--fx' as string]: `${i.media.focalX * 100}%`, ['--fy' as string]: `${i.media.focalY * 100}%` });
const objectPos = (i: GalleryItemDTO) => ({ objectPosition: `${i.media.focalX * 100}% ${i.media.focalY * 100}%` });
const photoUrl = (id: string) => `${window.location.origin}/gallery?photo=${id}`;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const set = () => setReduced(q.matches || document.documentElement.hasAttribute('data-a11y-motion'));
    set();
    q.addEventListener('change', set);
    return () => q.removeEventListener('change', set);
  }, []);
  return reduced;
}

interface Props {
  data: GalleryDTO;
  siteName: string;
  bookHref: string;
  bookLabel: string;
  whatsappHref: string | null;
  initialPhoto: string | null;
}

export function GalleryExperience({ data, siteName, bookHref, bookLabel, whatsappHref, initialPhoto }: Props) {
  const [album, setAlbum] = useState('all');
  const [viewer, setViewer] = useState<number | null>(null);
  const [story, setStory] = useState(false);
  const [shown, setShown] = useState(30);
  const sentinel = useRef<HTMLDivElement>(null);

  const list = useMemo(() => (album === 'all' ? data.items : data.items.filter((i) => i.albumId === album)), [album, data.items]);
  const albumName = useCallback((i: GalleryItemDTO) => t(data.albums.find((a) => a.id === i.albumId)?.title), [data.albums]);

  // A shared link opens straight on its photograph.
  useEffect(() => {
    if (!initialPhoto) return;
    const at = data.items.findIndex((i) => i.id === initialPhoto);
    if (at >= 0) setViewer(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The address always names the photograph on screen, so copying it from the bar shares that photograph.
  useEffect(() => {
    const url = new URL(window.location.href);
    const item = viewer !== null ? list[viewer] : null;
    if (item) url.searchParams.set('photo', item.id);
    else url.searchParams.delete('photo');
    window.history.replaceState(null, '', url);
  }, [viewer, album, list, data.items]);

  useEffect(() => setShown(30), [album]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || shown >= list.length) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && setShown((n) => n + 24), { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown, list.length]);

  const feature = useMemo(() => {
    const picked = data.items.filter((i) => i.featured);
    return (picked.length >= 3 ? picked : data.items).slice(0, 6);
  }, [data.items]);
  const storyItems = useMemo(() => {
    const first = data.items.filter((i) => i.featured);
    const rest = data.items.filter((i) => !i.featured);
    return [...first, ...rest].slice(0, 24);
  }, [data.items]);

  const surprise = () => setViewer(Math.floor(Math.random() * list.length));
  const toList = (i: GalleryItemDTO) => list.indexOf(i);

  if (!data.items.length) {
    return (
      <section data-hero-overlay className="relative grid min-h-[80svh] place-items-center bg-basalt-950 px-6 text-center text-mist-50">
        <div className="max-w-xl">
          <p className="eyebrow text-gold-400">{t(data.text.eyebrow)}</p>
          <h1 className="mt-4 font-display text-step-5">{t(data.text.heading)}</h1>
          <p className="mt-5 text-step-1 text-mist-50/75">New photographs are on their way. Meanwhile, see the rooms.</p>
          <Link href="/accommodation" className="btn btn-lg mt-8">See the rooms</Link>
        </div>
      </section>
    );
  }

  return (
    <>
      <Hero data={data} feature={feature} siteName={siteName} onStory={() => setStory(true)} albums={data.albums.length} />

      <section id="photos" className="relative scroll-mt-0 pb-24">
        {/* Albums: a sticky strip of pills with counts. */}
        <div className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur-md">
          <div className="container-x flex items-center gap-3 py-3">
            <div role="tablist" aria-label="Albums" className="snap-x-strip -mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-1">
              {[{ id: 'all', title: 'Everything', count: data.items.length }, ...data.albums.map((a) => ({ id: a.id, title: t(a.title), count: a.count }))].map((a) => (
                <button
                  key={a.id}
                  role="tab"
                  type="button"
                  aria-selected={album === a.id}
                  onClick={() => setAlbum(a.id)}
                  className={cn(
                    'shrink-0 snap-start rounded-full border px-4 py-2 text-sm font-medium transition-all duration-300',
                    album === a.id ? 'border-brand bg-brand text-brand-fg shadow-md' : 'border-line-strong text-fg-muted hover:border-fg hover:text-fg',
                  )}
                >
                  {a.title}
                  <span className={cn('ml-2 tabular text-xs', album === a.id ? 'opacity-80' : 'opacity-60')}>{a.count}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={surprise} className="hidden shrink-0 items-center gap-2 rounded-full border border-line-strong px-4 py-2 text-sm text-fg-muted transition-colors hover:border-fg hover:text-fg sm:flex" title="Open a photograph at random">
              <Shuffle className="size-4" /> Surprise me
            </button>
          </div>
        </div>

        <div className="container-x pt-8 md:pt-12">
          {(() => {
            const a = data.albums.find((x) => x.id === album);
            return a && t(a.blurb ?? undefined) ? <p className="mb-8 max-w-2xl text-step-1 text-fg-muted">{t(a.blurb ?? undefined)}</p> : null;
          })()}
          <div key={album} className="columns-2 gap-3 md:columns-3 md:gap-4 xl:columns-4">
            {list.slice(0, shown).map((item, i) => (
              <Tile key={item.id} item={item} index={i} siteName={siteName} onOpen={() => setViewer(toList(item))} />
            ))}
          </div>
          {shown < list.length && <div ref={sentinel} className="h-24" aria-hidden />}
          <p className="mt-10 text-center text-sm text-fg-subtle">
            {countWords(list)}
          </p>
        </div>
      </section>

      <Closing bookHref={bookHref} bookLabel={bookLabel} whatsappHref={whatsappHref} onStory={() => setStory(true)} />

      {viewer !== null && list[viewer] && (
        <Viewer
          key="viewer"
          items={list}
          index={viewer}
          setIndex={setViewer}
          onClose={() => setViewer(null)}
          onStory={() => { setViewer(null); setStory(true); }}
          albumName={albumName}
          siteName={siteName}
          bookHref={bookHref}
          bookLabel={bookLabel}
        />
      )}
      {story && <Story items={storyItems} siteName={siteName} bookHref={bookHref} bookLabel={bookLabel} onClose={() => setStory(false)} />}
    </>
  );
}

/* ── the opening: slow, cinematic ────────────────────────────────────── */

function Hero({ data, feature, siteName, onStory, albums }: { data: GalleryDTO; feature: GalleryItemDTO[]; siteName: string; onStory: () => void; albums: number }) {
  const [at, setAt] = useState(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced || feature.length < 2) return;
    const id = setInterval(() => setAt((n) => (n + 1) % feature.length), 7000);
    return () => clearInterval(id);
  }, [reduced, feature.length]);
  const now = feature[at];
  return (
    <section data-hero-overlay className="relative isolate flex min-h-[92svh] items-end overflow-hidden bg-basalt-950 text-mist-50">
      {feature.map((f, i) => (
        <div key={f.id} className={cn('absolute inset-0 -z-10 transition-opacity duration-[1800ms] ease-in-out', i === at ? 'opacity-100' : 'opacity-0')} aria-hidden={i !== at}>
          <div className="hero-parallax absolute inset-0">
            {isVideo(f) ? (
              i === at && <ReberonVideo media={f.media} ambient className="absolute inset-0" />
            ) : (
              <div key={i === at ? `on-${at}` : `off-${i}`} className={cn('absolute inset-0', i === at && (i % 2 ? 'g-kb-alt' : 'g-kb'))} style={{ ...focus(f), ['--dur' as string]: '12s' }}>
                <Image src={f.media.url} alt="" fill priority={i === 0} sizes="100vw" className="object-cover" style={objectPos(f)} placeholder={f.media.lqip ? 'blur' : 'empty'} blurDataURL={f.media.lqip ?? undefined} />
              </div>
            )}
          </div>
        </div>
      ))}
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-basalt-950 via-basalt-950/45 to-basalt-950/25" aria-hidden />
      <div className="absolute inset-x-0 top-0 -z-10 h-48 bg-gradient-to-b from-basalt-950/70 to-transparent" aria-hidden />
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(120%_80%_at_20%_100%,rgb(10_12_30/.75),transparent_60%)]" aria-hidden />

      <div className="container-x relative pb-14 pt-40 md:pb-20">
        <p className="eyebrow fade-up text-gold-400" style={{ ['--d' as string]: '0.2s' }}>{t(data.text.eyebrow)}</p>
        <Words as="h1" text={t(data.text.heading)} className="mt-5 block max-w-4xl font-display text-step-6 leading-[0.98] text-mist-50" />
        <p className="fade-up mt-6 max-w-xl text-step-1 leading-relaxed text-mist-50/80" style={{ ['--d' as string]: '0.9s' }}>{t(data.text.intro)}</p>
        <div className="fade-up mt-9 flex flex-wrap items-center gap-3" style={{ ['--d' as string]: '1.2s' }}>
          <button type="button" onClick={onStory} className="btn btn-lg gap-2">
            <Play className="size-4 fill-current" /> Watch the story
          </button>
          <a href="#photos" className="btn btn-secondary btn-lg gap-2 text-mist-50">
            Browse {countWords(data.items)} <ArrowDown className="size-4" />
          </a>
        </div>

        <div className="mt-12 flex items-end justify-between gap-6 border-t border-white/15 pt-5 text-sm text-mist-50/70">
          <p className="max-w-md truncate">
            {now && captionOf(now) ? captionOf(now) : `${siteName} · Kapchorwa, on the shoulder of Mount Elgon`}
          </p>
          <div className="flex items-center gap-4">
            {albums > 0 && <span className="hidden tabular sm:inline">{albums} album{albums === 1 ? '' : 's'}</span>}
            {feature.length > 1 && (
              <div className="flex gap-1.5" role="tablist" aria-label="Featured photographs">
                {feature.map((f, i) => (
                  <button key={f.id} type="button" role="tab" aria-selected={i === at} aria-label={`Show photograph ${i + 1}`} onClick={() => setAt(i)} className="grid h-6 place-items-center">
                    <span className={cn('block h-[3px] rounded-full bg-white transition-all duration-500', i === at ? 'w-9 opacity-100' : 'w-4 opacity-40')} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── one photograph in the wall ──────────────────────────────────────── */

function Tile({ item, index, siteName, onOpen }: { item: GalleryItemDTO; index: number; siteName: string; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false);
  const video = isVideo(item);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') return void el.setAttribute('data-in', '');
    const io = new IntersectionObserver(
      (e) => {
        if (e[0]?.isIntersecting) {
          el.setAttribute('data-in', '');
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const m = item.media;
  const cap = captionOf(item);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
        e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
      }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      aria-label={`${video ? 'Play video' : 'Open photograph'}${cap ? `: ${cap}` : ''}`}
      style={{ ['--delay' as string]: `${(index % 4) * 90}ms`, aspectRatio: `${m.width ?? 3} / ${m.height ?? 2}`, backgroundColor: m.dominantColor ?? undefined }}
      className="g-tile group relative mb-3 block w-full break-inside-avoid overflow-hidden rounded-[var(--r-md)] focus-visible:outline-offset-4 md:mb-4"
    >
      <Image
        src={m.url}
        alt={altOf(item, siteName)}
        fill
        sizes="(min-width:1280px) 25vw, (min-width:768px) 33vw, 50vw"
        className="object-cover transition-transform duration-[1400ms] ease-out group-hover:scale-[1.06]"
        style={objectPos(item)}
        placeholder={m.lqip ? 'blur' : 'empty'}
        blurDataURL={m.lqip ?? undefined}
      />
      {video && <HoverPreview media={m} active={hovered} />}
      <span className="g-spot pointer-events-none absolute inset-0" aria-hidden />
      {video && (
        <>
          <span className="pointer-events-none absolute left-1/2 top-1/2 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-basalt-950 shadow-lg transition-all duration-500 group-hover:scale-90 group-hover:opacity-0" aria-hidden>
            <Play className="ml-0.5 size-6 fill-current" />
          </span>
          <span className="pointer-events-none absolute bottom-3 right-3 flex items-center gap-1 rounded-full bg-basalt-950/70 px-2 py-0.5 text-xs font-semibold tabular text-mist-50 backdrop-blur transition-opacity duration-300 group-hover:opacity-0" aria-hidden>
            <Play className="size-3 fill-current" /> {formatDuration(m.video?.durationMs ?? 0)}
          </span>
        </>
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-basalt-950/75 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-60" aria-hidden />
      {item.featured && (
        <span className="absolute left-3 top-3 grid size-7 place-items-center rounded-full bg-basalt-950/70 text-gold-400 backdrop-blur" aria-label="Featured">
          <Sparkles className="size-3.5" />
        </span>
      )}
      <span className="absolute right-3 top-3 grid size-9 translate-y-1 place-items-center rounded-full bg-white/90 text-basalt-950 opacity-0 shadow-md transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:opacity-100">
        {video ? <Play className="ml-0.5 size-4 fill-current" /> : <Expand className="size-4" />}
      </span>
      {cap && (
        <span className="absolute inset-x-0 bottom-0 translate-y-2 p-4 text-left text-sm font-medium leading-snug text-mist-50 opacity-0 transition-all duration-500 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100">
          {cap}
        </span>
      )}
    </button>
  );
}

/* ── the full-screen viewer ──────────────────────────────────────────── */

function Viewer({ items, index, setIndex, onClose, onStory, albumName, siteName, bookHref, bookLabel }: {
  items: GalleryItemDTO[];
  index: number;
  setIndex: (n: number) => void;
  onClose: () => void;
  onStory: () => void;
  albumName: (i: GalleryItemDTO) => string;
  siteName: string;
  bookHref: string;
  bookLabel: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [share, setShare] = useState(false);
  const item = items[index]!;
  const total = items.length;
  const go = useCallback((d: number) => { setShare(false); setIndex((index + d + total) % total); }, [index, total, setIndex]);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    document.documentElement.classList.add('g-noscroll');
    // Unmounting removes a modal dialog from the page; closing it here would fire its close event and shut it again.
    return () => document.documentElement.classList.remove('g-noscroll');
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);
  useEffect(() => {
    const el = strip.current?.children[index] as HTMLElement | undefined;
    el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [index]);

  const cap = captionOf(item);
  const album = albumName(item);
  const neighbours = [items[(index + 1) % total], items[(index - 1 + total) % total]].filter((n): n is GalleryItemDTO => !!n && n !== item);
  const url = typeof window === 'undefined' ? '' : photoUrl(item.id);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label="Photograph and video viewer"
      onClose={onClose}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
    >
      <div
        className="relative flex h-full flex-col overflow-hidden bg-basalt-950 text-mist-50"
        onTouchStart={(e) => { touch.current = { x: e.touches[0]?.clientX ?? 0, y: e.touches[0]?.clientY ?? 0 }; }}
        onTouchEnd={(e) => {
          const s = touch.current;
          touch.current = null;
          if (!s) return;
          const dx = (e.changedTouches[0]?.clientX ?? 0) - s.x;
          const dy = (e.changedTouches[0]?.clientY ?? 0) - s.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
          else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) onClose();
        }}
      >
        {/* The photograph's own colours, blurred, behind it. */}
        <div className="absolute inset-0 scale-125 opacity-60 blur-3xl transition-all duration-700" style={{ backgroundColor: item.media.dominantColor ?? '#0f1226', backgroundImage: item.media.lqip ? `url(${item.media.lqip})` : undefined, backgroundSize: 'cover' }} aria-hidden />
        <div className="absolute inset-0 bg-basalt-950/55" aria-hidden />

        <header className="relative z-10 flex items-center justify-between gap-3 p-3 sm:p-5">
          <p className="min-w-0 truncate text-sm text-mist-50/80">
            <span className="tabular">{index + 1} / {total}</span>
            {album && <span className="ml-3 hidden rounded-full border border-white/20 px-3 py-1 text-xs sm:inline">{album}</span>}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onStory} className="hidden items-center gap-2 rounded-full border border-white/25 px-4 py-2 text-sm hover:bg-white/10 sm:flex">
              <Play className="size-4" /> Story
            </button>
            <button type="button" onClick={() => setShare((s) => !s)} aria-expanded={share} className="grid size-11 place-items-center rounded-full border border-white/25 hover:bg-white/10" aria-label={isVideo(item) ? 'Share this video' : 'Share this photograph'}>
              <Share2 className="size-5" />
            </button>
            <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-full border border-white/25 hover:bg-white/10" aria-label="Close">
              <X className="size-5" />
            </button>
          </div>
        </header>

        {share && (
          <div className="absolute right-3 top-[4.5rem] z-20 w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl bg-bg p-4 text-fg shadow-2xl sm:right-5">
            <p className="mb-3 text-sm font-medium">{isVideo(item) ? 'Share this video' : 'Share this photograph'}</p>
            <ShareSheet url={url} title={cap || `${siteName}, Kapchorwa`} text={isVideo(item) ? 'A video from Reberon Hotel' : 'A photograph from Reberon Hotel'} />
          </div>
        )}

        <div className="relative z-10 min-h-0 flex-1">
          {isVideo(item) ? (
            <div className="absolute inset-0 p-2 sm:px-20 sm:py-6">
              <ReberonVideo key={item.id} media={item.media} title={altOf(item, siteName)} autoPlay dark className="size-full rounded-xl" />
            </div>
          ) : (
            <Image
              key={item.id}
              src={item.media.url}
              alt={altOf(item, siteName)}
              fill
              sizes="100vw"
              priority
              className="g-viewer-img object-contain p-2 sm:p-8"
              placeholder={item.media.lqip ? 'blur' : 'empty'}
              blurDataURL={item.media.lqip ?? undefined}
            />
          )}
          {total > 1 && (
            <>
              <button type="button" onClick={() => go(-1)} className="absolute left-2 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-black/35 backdrop-blur transition hover:bg-black/55 sm:left-5" aria-label="Previous photograph">
                <ChevronLeft />
              </button>
              <button type="button" onClick={() => go(1)} className="absolute right-2 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-black/35 backdrop-blur transition hover:bg-black/55 sm:right-5" aria-label="Next photograph">
                <ChevronRight />
              </button>
            </>
          )}
          {neighbours.filter((n) => !isVideo(n)).map((n) => (
            <Image key={n.id} src={n.media.url} alt="" width={16} height={16} sizes="100vw" loading="eager" className="pointer-events-none absolute size-px opacity-0" aria-hidden />
          ))}
        </div>

        <footer className="relative z-10 grid gap-3 p-3 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className={cn('max-w-2xl text-balance font-display text-step-1', !cap && 'text-sm uppercase tracking-[0.18em] text-mist-50/60')}>{cap || `${siteName} · Kapchorwa`}</p>
            <Link href={bookHref} className="btn gap-2">
              <Calendar className="size-4" /> {bookLabel}
            </Link>
          </div>
          {total > 1 && (
            <div ref={strip} className="snap-x-strip flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label="All photographs">
              {items.map((x, i) => (
                <button key={x.id} type="button" role="option" aria-selected={i === index} onClick={() => setIndex(i)} className={cn('relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-all duration-300 sm:h-16 sm:w-24', i === index ? 'scale-105 border-white' : 'border-transparent opacity-50 hover:opacity-100')} aria-label={`${isVideo(x) ? 'Video' : 'Photograph'} ${i + 1}`}>
                  <Image src={x.media.url} alt="" fill sizes="96px" className="object-cover" style={objectPos(x)} placeholder={x.media.lqip ? 'blur' : 'empty'} blurDataURL={x.media.lqip ?? undefined} />
                  {isVideo(x) && (
                    <span className="absolute inset-0 grid place-items-center bg-black/20" aria-hidden>
                      <Play className="size-4 fill-white text-white drop-shadow" />
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </footer>
      </div>
    </dialog>
  );
}

/* ── story: the gallery as a short film ──────────────────────────────── */

const SLIDE_MS = 6000;
/** A video in the story plays to its end, or this long at most. */
const STORY_VIDEO_MAX_S = 30;

function Story({ items, siteName, bookHref, bookLabel, onClose }: { items: GalleryItemDTO[]; siteName: string; bookHref: string; bookLabel: string; onClose: () => void }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDialogElement>(null);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hold, setHold] = useState(false);
  const [progress, setProgress] = useState(0);
  const [sound, setSound] = useState(false);
  const done = idx >= items.length;
  const stopped = paused || hold || reduced || done;
  const onVideo = !done && !!items[idx] && isVideo(items[idx]!);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    document.documentElement.classList.add('g-noscroll');
    // Unmounting removes a modal dialog from the page; closing it here would fire its close event and shut it again.
    return () => document.documentElement.classList.remove('g-noscroll');
  }, []);

  const next = useCallback(() => { setProgress(0); setIdx((i) => Math.min(items.length, i + 1)); }, [items.length]);
  const prev = useCallback(() => { setProgress(0); setIdx((i) => Math.max(0, i - 1)); }, []);

  useEffect(() => {
    if (stopped || onVideo) return; // a video keeps its own time
    let last = performance.now();
    let raf = 0;
    let p = 0;
    const tick = (now: number) => {
      p += (now - last) / SLIDE_MS;
      last = now;
      if (p >= 1) {
        setProgress(0);
        setIdx((i) => Math.min(items.length, i + 1));
        p = 0;
      } else setProgress(p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stopped, onVideo, idx, items.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === ' ') { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev]);

  const item = items[idx];
  const cap = item ? captionOf(item) : '';
  return (
    <dialog ref={ref} className="sheet" aria-label="Photo story" onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="relative h-full overflow-hidden bg-basalt-950 text-mist-50 select-none">
        {item && onVideo && (
          <ReberonVideo
            key={idx}
            media={item.media}
            title={altOf(item, siteName)}
            bare
            autoPlay={!reduced}
            muted={!sound}
            fit="cover"
            paused={stopped}
            className="absolute inset-0"
            onTime={(t, d) => {
              const cap = Math.min(d || STORY_VIDEO_MAX_S, STORY_VIDEO_MAX_S);
              setProgress(Math.min(1, t / cap));
              if (t >= cap) next();
            }}
            onEnded={next}
          />
        )}
        {item && !onVideo && (
          <div key={idx} className={cn('absolute inset-0', idx % 2 ? 'g-kb-alt' : 'g-kb')} style={{ ...focus(item), ['--dur' as string]: `${SLIDE_MS * 1.15}ms`, animationPlayState: stopped ? 'paused' : 'running' }}>
            <Image src={item.media.url} alt={altOf(item, siteName)} fill priority sizes="100vw" className="object-cover" style={objectPos(item)} placeholder={item.media.lqip ? 'blur' : 'empty'} blurDataURL={item.media.lqip ?? undefined} />
          </div>
        )}
        {items[idx + 1] && <Image src={items[idx + 1]!.media.url} alt="" width={16} height={16} loading="eager" sizes="100vw" className="pointer-events-none absolute size-px opacity-0" aria-hidden />}
        <div className="absolute inset-0 bg-gradient-to-t from-basalt-950/85 via-transparent to-basalt-950/55" aria-hidden />
        {done && <div className="absolute inset-0 bg-basalt-950/70 backdrop-blur-sm" aria-hidden />}

        {/* tap left to go back, right to go on, hold to pause */}
        {!done && (
          <div className="absolute inset-0 z-10 grid grid-cols-[1fr_2fr]" onPointerDown={() => setHold(true)} onPointerUp={() => setHold(false)} onPointerLeave={() => setHold(false)} onPointerCancel={() => setHold(false)}>
            <button type="button" className="cursor-w-resize outline-none" onClick={prev} aria-label="Previous" />
            <button type="button" className="cursor-e-resize outline-none" onClick={next} aria-label="Next" />
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 z-40 p-3 sm:p-5">
          <div className="flex gap-1" aria-hidden>
            {items.map((_, i) => (
              <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/25">
                <span className="block h-full bg-white" style={{ width: i < idx ? '100%' : i === idx ? `${(reduced ? 1 : progress) * 100}%` : '0%' }} />
              </span>
            ))}
          </div>
          <div className="pointer-events-auto mt-4 flex items-center justify-between">
            <p className="text-sm font-medium tracking-wide">{siteName}</p>
            <div className="flex gap-2">
              {onVideo && item?.media.video?.hasAudio && (
                <button type="button" onClick={() => setSound((v) => !v)} className="grid size-10 place-items-center rounded-full bg-black/35 backdrop-blur hover:bg-black/55" aria-label={sound ? 'Mute' : 'Sound on'}>
                  {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                </button>
              )}
              {!done && !reduced && (
                <button type="button" onClick={() => setPaused((p) => !p)} className="grid size-10 place-items-center rounded-full bg-black/35 backdrop-blur hover:bg-black/55" aria-label={paused ? 'Play' : 'Pause'}>
                  {paused ? <Play className="size-4 fill-current" /> : <Pause className="size-4" />}
                </button>
              )}
              <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full bg-black/35 backdrop-blur hover:bg-black/55" aria-label="Close story">
                <X className="size-5" />
              </button>
            </div>
          </div>
        </div>

        {!done && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-6 pb-10 sm:p-12">
            <p key={idx} className="fade-up max-w-3xl text-balance font-display text-step-4 leading-tight" style={{ ['--d' as string]: '0.25s' }}>{cap}</p>
            {reduced && (
              <div className="pointer-events-auto mt-4 flex gap-3">
                <button type="button" onClick={prev} className="grid size-11 place-items-center rounded-full border border-white/30" aria-label="Previous"><ArrowLeft className="size-5" /></button>
                <button type="button" onClick={next} className="grid size-11 place-items-center rounded-full border border-white/30" aria-label="Next"><ArrowRight className="size-5" /></button>
              </div>
            )}
          </div>
        )}

        {done && (
          <div className="absolute inset-0 z-30 grid place-items-center p-6 text-center">
            <div className="fade-up max-w-xl" style={{ ['--d' as string]: '0.1s' }}>
              <p className="eyebrow text-gold-400">That was the house</p>
              <p className="mt-4 font-display text-step-5 leading-tight">Come and see it for yourself.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href={bookHref} className="btn btn-lg gap-2"><Calendar className="size-4" /> {bookLabel}</Link>
                <button type="button" onClick={() => { setIdx(0); setProgress(0); setPaused(false); }} className="btn btn-secondary btn-lg gap-2 text-mist-50"><RotateCcw className="size-4" /> Watch again</button>
                <button type="button" onClick={onClose} className="btn btn-ghost btn-lg text-mist-50">Back to the gallery</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

/* ── the way out: a door to the room ─────────────────────────────────── */

function Closing({ bookHref, bookLabel, whatsappHref, onStory }: { bookHref: string; bookLabel: string; whatsappHref: string | null; onStory: () => void }) {
  return (
    <section className="tone-dark relative overflow-hidden py-20 md:py-28">
      <div className="container-x relative grid items-center gap-10 text-center">
        <div className="mx-auto max-w-2xl">
          <p className="eyebrow">Like what you see?</p>
          <h2 className="mt-4 font-display text-step-5 leading-tight text-fg">The photographs are only the start.</h2>
          <p className="mt-5 text-step-1 text-fg-muted">Twenty rooms, a mountain on the doorstep and a table set for you. Pick your dates and the room is yours.</p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link href={bookHref} className="btn btn-lg gap-2"><Calendar className="size-4" /> {bookLabel}</Link>
            {whatsappHref && (
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-lg gap-2"><MessageCircle className="size-4" /> Ask on WhatsApp</a>
            )}
            <button type="button" onClick={onStory} className="btn btn-ghost btn-lg gap-2"><Play className="size-4 fill-current" /> Watch the story again</button>
          </div>
        </div>
      </div>
    </section>
  );
}
