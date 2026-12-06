import Link from 'next/link';
import type { LText, PublicReviewsDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { SectionHeading } from '@/components/ui/section-heading';
import { JsonLd, hotelJsonLd } from '@/lib/seo';
import { cn } from '@/lib/cn';
import { ReviewWallClient } from './reviews-client';
import { StarRow } from './star-row';
import type { BlockProps } from './types';

type WallData = { eyebrow?: LText; heading?: LText; intro?: LText; perPage?: number };

/**
 * The public reviews page (ADR-079): the score, the categories, where guests come from, then every
 * published review with filters. Only approved reviews from guests who agreed to share reach here.
 */
export function ReviewWall({ block, site }: BlockProps<WallData, PublicReviewsDTO & { perPage: number }>) {
  const r = block.resolved;
  const s = r?.summary;
  const ld =
    s && s.count && s.average
      ? {
          ...hotelJsonLd(site),
          aggregateRating: { '@type': 'AggregateRating', ratingValue: s.average, reviewCount: s.count, bestRating: 5, worstRating: 1 },
          review: r!.items.slice(0, 10).map((x) => ({
            '@type': 'Review',
            author: { '@type': 'Person', name: x.name },
            datePublished: x.createdAt.slice(0, 10),
            reviewRating: { '@type': 'Rating', ratingValue: x.rating, bestRating: 5, worstRating: 1 },
            name: x.title ?? undefined,
            reviewBody: x.comment ?? undefined,
          })),
        }
      : null;

  return (
    <div>
      {ld && <JsonLd data={ld} />}
      <div className="container-x">
        <div className="relative overflow-hidden rounded-[var(--r-xl)] bg-basalt-950 px-6 py-12 text-mist-50 sm:px-12 sm:py-16">
          <svg aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-40 w-full text-mist-50/[0.06]" viewBox="0 0 1200 160" preserveAspectRatio="none">
            <path d="M0 160 L0 110 L120 70 L210 95 L330 30 L430 80 L540 50 L650 100 L760 40 L880 85 L990 60 L1100 95 L1200 70 L1200 160 Z" fill="currentColor" />
          </svg>
          <div className="relative grid items-end gap-10 lg:grid-cols-[1.3fr_1fr]">
            <div>
              {block.data.eyebrow && <p className="eyebrow text-gold-400">{t(block.data.eyebrow)}</p>}
              <h1 className="mt-4 text-step-5 leading-[1.05]">{t(block.data.heading) || 'In our guests’ words'}</h1>
              {block.data.intro && <p className="mt-5 max-w-xl text-mist-50/75">{t(block.data.intro)}</p>}
            </div>
            {s && s.count > 0 ? (
              <div className="flex flex-wrap items-end gap-8 lg:justify-end">
                <div>
                  <p className="font-display text-[5.5rem] leading-none tracking-tight sm:text-[7rem]">{s.average!.toFixed(1)}</p>
                  <StarRow value={s.average!} size="size-6" className="mt-3 text-mist-50" />
                  <p className="mt-2 text-sm text-mist-50/70">from {s.count} review{s.count > 1 ? 's' : ''}</p>
                </div>
                {s.recommendPercent != null && <Ring percent={s.recommendPercent} />}
              </div>
            ) : (
              <div className="lg:text-right">
                <p className="font-display text-step-3">Our first reviews are on their way.</p>
                <p className="mt-2 text-mist-50/70">Stayed with us? We would love to hear how it was.</p>
                <Link href="/stay" className="btn mt-5"><span className="btn-label">Rate your stay</span></Link>
              </div>
            )}
          </div>
          {s && s.from.length > 2 && <Ticker items={s.from} />}
        </div>
      </div>
      {s && s.count > 0 && <ReviewWallClient initial={r!} perPage={r!.perPage} />}
    </div>
  );
}

function Ring({ percent }: { percent: number }) {
  const c = 2 * Math.PI * 34;
  return (
    <figure className="flex items-center gap-3">
      <svg viewBox="0 0 80 80" className="size-20 -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r="34" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="7" />
        <circle cx="40" cy="40" r="34" fill="none" stroke="var(--accent)" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(percent / 100) * c} ${c}`} />
      </svg>
      <figcaption className="text-sm leading-snug text-mist-50/80">
        <b className="block font-display text-step-2 text-mist-50">{percent}%</b>would recommend
      </figcaption>
    </figure>
  );
}

/** "Guests from Kampala · Nairobi · Germany…" — drifts slowly; still for people who prefer less motion. */
function Ticker({ items }: { items: string[] }) {
  const line = items.map((x) => <span key={x} className="mx-4 inline-flex items-center gap-4">{x}<span aria-hidden className="text-gold-400">✦</span></span>);
  return (
    <div className="relative mt-12 flex items-center gap-2 border-t border-mist-50/15 pt-5 text-sm uppercase tracking-[0.2em] text-mist-50/70">
      <span className="shrink-0 pr-2 text-gold-400">Guests from</span>
      <span className="sr-only">{items.join(', ')}</span>
      <div aria-hidden className="min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)]">
        <div className="flex w-max animate-[reviews-ticker_40s_linear_infinite] motion-reduce:animate-none">
          {line}
          {line}
        </div>
      </div>
    </div>
  );
}

/** A small strip for other pages: score, count and three recent reviews. Hidden until there are reviews. */
export function ReviewStrip({ block }: BlockProps<{ eyebrow?: LText; heading?: LText; linkLabel?: string; linkHref?: string }, PublicReviewsDTO>) {
  const r = block.resolved;
  if (!r?.summary.count || !r.summary.average) return null;
  return (
    <div className="container-x">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <SectionHeading eyebrow={block.data.eyebrow} heading={block.data.heading} />
        <div className="flex items-center gap-4">
          <span className="font-display text-step-4 leading-none">{r.summary.average.toFixed(1)}</span>
          <span>
            <StarRow value={r.summary.average} />
            <span className="block text-sm text-fg-muted">{r.summary.count} review{r.summary.count > 1 ? 's' : ''}</span>
          </span>
        </div>
      </div>
      <div className="mt-10 grid gap-5 md:grid-cols-3">
        {r.items.map((x) => (
          <figure key={x.id} className="flex flex-col rounded-[var(--r-lg)] border border-line p-6">
            <StarRow value={x.rating} />
            {x.title && <p className="mt-3 font-display text-step-1">{x.title}</p>}
            {x.comment && <blockquote className="mt-2 line-clamp-5 text-fg-muted">“{x.comment}”</blockquote>}
            <figcaption className="mt-auto pt-5 text-[0.8rem] uppercase tracking-[0.16em] text-fg-muted">
              {x.name}
              {x.from && <> · {x.from}</>}
            </figcaption>
          </figure>
        ))}
      </div>
      <Link href={block.data.linkHref || '/reviews'} className="btn btn-secondary mt-8"><span className="btn-label">{block.data.linkLabel || 'Read all reviews'}</span></Link>
    </div>
  );
}
