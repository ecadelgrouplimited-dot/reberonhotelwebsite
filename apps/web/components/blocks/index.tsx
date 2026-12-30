import { Fragment } from 'react';
import { BLOCK_MAP, type LText, type MediaRef, type PageDTO, type SiteDTO } from '@reberon/contracts';
import type { CtaContext } from '@/lib/cta';
import { SectionHeading } from '@/components/ui/section-heading';
import { cn } from '@/lib/cn';
import { Hero } from './hero';
import { Chapters, Manifesto, Milestones } from './about';
import { Story, Stats, RoomGrid, RoomSpotlight, Facilities, Features } from './content';
import { ProgressTimeline, DestinationCards, JourneyBlock, SeasonStrip } from './place';
import { Quote, Faq, ContactCard, MapBlock, FormBlock, CtaBand, RichTextBlock, Spacer } from './closing';
import { GalleryGrid } from './gallery';
import { NowStrip } from './now-strip';
import { Voices } from './voices';
import { ReviewStrip, ReviewWall } from './reviews';
import { TourEmbed } from './tour-embed';
import { Cards } from './cards';
import { Video } from './video';
import { CookieTable, EventList, JobList } from './life';
import { DayBannerHere } from '@/components/site/day-banner';
import type { BlockProps } from './types';

function Gallery({ block, media }: BlockProps<{ eyebrow?: LText; heading?: LText; media?: string[] }>) {
  const items = (block.data.media ?? []).map((id) => media[id]).filter(Boolean) as MediaRef[];
  return (
    <div className="container-x">
      <SectionHeading eyebrow={block.data.eyebrow} heading={block.data.heading} className="mb-12" />
      <GalleryGrid items={items} variant={block.variant} />
    </div>
  );
}

const REGISTRY: Record<string, (p: BlockProps<never, never>) => React.ReactNode> = {
  hero: Hero as never,
  story: Story as never,
  chapters: Chapters as never,
  manifesto: Manifesto as never,
  milestones: Milestones as never,
  stats: Stats as never,
  roomGrid: RoomGrid as never,
  roomSpotlight: RoomSpotlight as never,
  facilities: Facilities as never,
  features: Features as never,
  gallery: Gallery as never,
  progressTimeline: ProgressTimeline as never,
  destinationCards: DestinationCards as never,
  journey: JourneyBlock as never,
  seasonStrip: SeasonStrip as never,
  quote: Quote as never,
  faq: Faq as never,
  contactCard: ContactCard as never,
  map: MapBlock as never,
  enquiryForm: ((p: BlockProps) => <FormBlock {...(p as BlockProps<Record<string, never>>)} kind="enquiry" />) as never,
  waitlistForm: ((p: BlockProps) => <FormBlock {...(p as BlockProps<Record<string, never>>)} kind="waitlist" />) as never,
  ctaBand: CtaBand as never,
  richText: RichTextBlock as never,
  spacer: Spacer as never,
  nowStrip: NowStrip as never,
  voices: Voices as never,
  reviewWall: ReviewWall as never,
  reviewStrip: ReviewStrip as never,
  tourEmbed: TourEmbed as never,
  cards: Cards as never,
  video: Video as never,
  eventList: EventList as never,
  jobList: JobList as never,
  cookieTable: CookieTable as never,
};

/** Blocks that manage their own vertical rhythm (full-bleed or spacing). */
const BLEED = new Set(['hero', 'quote', 'spacer', 'nowStrip', 'manifesto']);

export function Blocks({ page, site, ctx = {} }: { page: Pick<PageDTO, 'blocks' | 'media'>; site: SiteDTO; ctx?: CtaContext }) {
  // The special-day banner's places inside a page (ADR-114): after the opening section and halfway down
  const middle = Math.max(1, Math.floor(page.blocks.length / 2)) - 1;
  return (
    <>
      {page.blocks.map((block, index) => {
        const C = REGISTRY[block.type];
        if (!C) return null;
        const tone = block.tone && block.tone !== 'default' ? `tone-${block.tone}` : '';
        const el = <C block={block as never} media={page.media} site={site} ctx={ctx} index={index} />;
        const day = ctx.pagePath && (
          <>
            {index === 0 && <DayBannerHere at="UNDER_OPENING" />}
            {index === middle && <DayBannerHere at="MIDDLE" />}
          </>
        );
        if (BLEED.has(block.type)) {
          return (
            <Fragment key={block.id}>
              <div id={block.anchor ?? `b-${block.id}`} className={tone} data-block-id={block.id} data-block-label={BLOCK_MAP[block.type]?.label}>
                {el}
              </div>
              {day}
            </Fragment>
          );
        }
        const prevTone = page.blocks[index - 1]?.tone ?? 'default';
        const tight = index > 0 && prevTone === (block.tone ?? 'default') && !BLEED.has(page.blocks[index - 1]!.type);
        return (
          <Fragment key={block.id}>
            <section id={block.anchor ?? `b-${block.id}`} className={cn(tone, 'section-y', tight && '!pt-0')} data-block-id={block.id} data-block-label={BLOCK_MAP[block.type]?.label}>
              {el}
            </section>
            {day}
          </Fragment>
        );
      })}
    </>
  );
}
