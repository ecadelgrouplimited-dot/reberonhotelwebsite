import type { LText, MediaRef } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { SectionHeading } from '@/components/ui/section-heading';
import { ChaptersView, ManifestoView, MilestonesTrack } from './about-client';
import type { BlockProps } from './types';

type H = { eyebrow?: LText; heading?: LText; intro?: LText };
const pick = (media: Record<string, MediaRef>, id?: string | null) => (id ? (media[id] ?? null) : null);

/* ───── Chapters (scroll story) ───── */
export function Chapters({ block, media }: BlockProps<H & { items?: { kicker?: string; title: LText; text?: LText; media?: string }[] }>) {
  const items = (block.data.items ?? []).map((c) => ({ kicker: c.kicker ?? '', title: t(c.title), text: t(c.text), media: pick(media, c.media) })).filter((c) => c.title);
  if (!items.length) return null;
  return (
    <div className="container-x">
      <SectionHeading eyebrow={block.data.eyebrow} heading={block.data.heading} intro={block.data.intro} className="mb-6 lg:mb-0" />
      <ChaptersView items={items} />
    </div>
  );
}

/* ───── Manifesto ───── */
export function Manifesto({ block, media }: BlockProps<{ eyebrow?: LText; text: LText; signature?: LText; role?: LText; portrait?: string; media?: string }>) {
  const d = block.data;
  const text = t(d.text);
  if (!text) return null;
  return <ManifestoView eyebrow={t(d.eyebrow)} text={text} signature={t(d.signature)} role={t(d.role)} portrait={pick(media, d.portrait)} media={pick(media, d.media)} />;
}

/* ───── Milestones ───── */
export function Milestones({ block, media }: BlockProps<H & { items?: { date: string; title: LText; text?: LText; media?: string; highlight?: boolean }[] }>) {
  const items = (block.data.items ?? []).map((m) => ({ date: m.date, title: t(m.title), text: t(m.text), media: pick(media, m.media), highlight: !!m.highlight })).filter((m) => m.title);
  if (!items.length) return null;
  return (
    <div>
      <div className="container-x">
        <SectionHeading eyebrow={block.data.eyebrow} heading={block.data.heading} intro={block.data.intro} className="mb-10" />
      </div>
      <MilestonesTrack items={items} />
    </div>
  );
}
