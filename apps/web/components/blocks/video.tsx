import type { LText } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { SectionHeading } from '@/components/ui/section-heading';
import { ReberonVideo } from '@/components/ui/video-player';
import { isPlayable } from '@/lib/video-media';
import { cn } from '@/lib/cn';
import { parseVideo } from '@/lib/video';
import { VideoPlayer } from './video-player';
import type { BlockProps } from './types';

type D = { eyebrow?: LText; heading?: LText; intro?: LText; video?: string | null; url?: string; poster?: string | null; caption?: LText };

/** A film that loads nothing until the visitor presses play: a Media-library video in our own player, or a link. */
export function Video({ block, media }: BlockProps<D>) {
  const d = block.data;
  const own = d.video ? media[d.video] : null;
  const src = isPlayable(own) ? null : parseVideo(d.url ?? '');
  if (!isPlayable(own) && !src) return null;
  const poster = d.poster ? media[d.poster] : null;
  const wide = block.variant === 'wide';
  const title = t(d.heading) || t(d.caption) || 'Video';
  return (
    <div>
      <div className="container-x">
        <SectionHeading eyebrow={d.eyebrow} heading={d.heading} intro={d.intro} className="mb-12" />
      </div>
      <figure className={cn(!wide && 'container-x')} data-reveal="scale">
        {isPlayable(own) ? (
          <ReberonVideo
            // A chosen poster image wins over the video's own frame.
            media={poster && poster.kind === 'IMAGE' ? { ...own, url: poster.url, lqip: poster.lqip, dominantColor: poster.dominantColor, focalX: poster.focalX, focalY: poster.focalY } : own}
            title={title}
            className={cn('aspect-video w-full', !wide && 'rounded-[var(--r-xl)]')}
            style={own.width && own.height && own.height > own.width ? { aspectRatio: '4 / 5', maxHeight: '85svh' } : undefined}
          />
        ) : (
          <VideoPlayer src={src!} poster={poster} title={title} rounded={!wide} />
        )}
        {t(d.caption) && <figcaption className={cn('mt-3 text-sm text-fg-subtle', wide && 'container-x')}>{t(d.caption)}</figcaption>}
      </figure>
    </div>
  );
}
