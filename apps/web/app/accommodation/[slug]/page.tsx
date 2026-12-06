import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Clock } from 'lucide-react';
import type { AmenityCategory } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { api, orNull } from '@/lib/api';
import { ID, abs, buildMetadata, JsonLd, pageLd, WEB_URL } from '@/lib/seo';
import { RichText } from '@/components/ui/rich-text';
import { Icon } from '@/components/ui/icon';
import { Contour } from '@/components/ui/contour';
import { Price, CurrencyToggle } from '@/components/site/price';
import { RoomActions } from '@/components/site/room-actions';
import { RoomGallery } from '@/components/site/room-gallery';
import { RoomCard, RoomFacts } from '@/components/blocks/content';
import { GalleryGrid } from '@/components/blocks/gallery';
import { TourLauncher } from '@/components/tours/tour-player';

export const revalidate = 60;
type Props = { params: Promise<{ slug: string }> };

export async function generateStaticParams() {
  const rooms = await api.roomTypes().catch(() => []);
  return rooms.map((r) => ({ slug: r.slug }));
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, room] = await Promise.all([api.site(), orNull(api.roomType(slug))]);
  if (!room) return {};
  return buildMetadata(site, { title: room.name, seo: room.seo, path: `/accommodation/${slug}`, image: room.hero, description: t(room.tagline) });
}

const CATEGORY: Record<AmenityCategory, string> = { VIEW: 'The view', COMFORT: 'Comfort', BATH: 'Bathroom', TECH: 'Power & connection', ACCESS: 'Access' };

export default async function RoomPage({ params }: Props) {
  const { slug } = await params;
  const [site, room] = await Promise.all([api.site(), orNull(api.roomType(slug))]);
  if (!room) notFound();
  const name = t(room.name);
  const groups = Object.entries(
    room.amenities.reduce<Record<string, typeof room.amenities>>((acc, a) => ((acc[a.category] ??= []).push(a), acc), {}),
  );
  // Hero first, then the gallery (without repeating the hero).
  const photos = [room.hero, ...room.gallery.filter((g) => g.id !== room.hero?.id)].filter((m): m is NonNullable<typeof m> => !!m);

  return (
    <article>
      <JsonLd data={pageLd(site, { path: `/accommodation/${slug}`, name, description: t(room.tagline) || undefined, image: room.hero, type: 'ItemPage', about: { '@id': `${WEB_URL}/accommodation/${slug}#room` } })} />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'HotelRoom',
          '@id': `${WEB_URL}/accommodation/${slug}#room`,
          name,
          image: photos.slice(0, 6).map((m) => abs(m.url.replace(/\/\d+\.webp$/, '/1280.webp'))),
          offers: room.fromPrice.ugx ? { '@type': 'Offer', priceCurrency: 'UGX', price: String(Number(room.fromPrice.ugx)), url: `${WEB_URL}/book`, availability: 'https://schema.org/InStock', seller: { '@id': ID.hotel } } : undefined,
          description: t(room.tagline),
          url: `${WEB_URL}/accommodation/${slug}`,
          occupancy: { '@type': 'QuantitativeValue', maxValue: room.sleepsAdults + room.sleepsChildren },
          bed: t(room.bedConfig),
          floorSize: room.sizeSqm ? { '@type': 'QuantitativeValue', value: room.sizeSqm, unitCode: 'MTK' } : undefined,
          amenityFeature: room.amenities.map((a) => ({ '@type': 'LocationFeatureSpecification', name: t(a.name), value: true })),
          containedInPlace: { '@id': ID.hotel },
        }}
      />
      <div className="container-x pt-24 md:pt-28">
        <Link href="/accommodation" className="inline-flex items-center gap-2 text-sm text-fg-muted hover:text-fg">
          <ArrowLeft className="size-4" /> All accommodation
        </Link>
        <div className="mt-6">
          <RoomGallery slug={slug} roomName={name} photos={photos} />
        </div>
      </div>

      <div className="container-x grid gap-14 py-14 lg:grid-cols-[1fr_24rem] lg:gap-20 lg:py-20">
        <div>
          <p className="eyebrow">Room · {room.roomCount} of this kind</p>
          <h1 className="mt-4 text-step-5">{name}</h1>
          <p className="mt-5 max-w-2xl text-step-1 leading-relaxed text-fg-muted">{t(room.tagline)}</p>
          <RoomFacts room={room} className="mt-8 border-y border-line py-5 text-base" />
          <RichText value={room.description} className="mt-10 max-w-2xl" />

          <section className="mt-16" aria-labelledby="amen">
            <h2 id="amen" className="text-step-3">In the room</h2>
            <div className="mt-8 grid gap-10 sm:grid-cols-2">
              {groups.map(([cat, list]) => (
                <div key={cat}>
                  <h3 className="eyebrow mb-4">{CATEGORY[cat as AmenityCategory]}</h3>
                  <ul className="space-y-3">
                    {list.map((a) => (
                      <li key={a.id} className="flex items-center gap-3 text-fg-muted">
                        <Icon name={a.icon} className="size-5 text-brand" />
                        {t(a.name)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-28 lg:self-start">
          <div className="rounded-[var(--r-xl)] border border-line bg-surface p-6 shadow-[var(--shadow-soft)] sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <Price price={room.fromPrice} className="text-lg" />
              <CurrencyToggle />
            </div>
            <p className="mt-2 text-xs text-fg-subtle">Starting figure. The price you see at booking includes taxes.</p>
            <div className="mt-6">
              <RoomActions slug={slug} name={name} />
            </div>
            {room.tour && <TourLauncher tour={room.tour} context="ROOM_PAGE" className="mt-5" cta={site.features.bookingEnabled ? { label: 'Book this room', href: `/book?room=${slug}` } : undefined} />}
            <p className="mt-6 flex items-center gap-2 border-t border-line pt-5 text-sm text-fg-muted">
              <Clock className="size-4" aria-hidden /> Check-in {site.checkInTime} · Check-out {site.checkOutTime}
            </p>
          </div>
        </aside>
      </div>

      {photos.length > 5 && (
        <section className="section-y tone-warm">
          <div className="container-x">
            <h2 className="mb-10 text-step-3">More of the {name}</h2>
            <GalleryGrid items={photos.slice(5)} variant="masonry" />
          </div>
        </section>
      )}

      {room.related.length > 0 && (
        <section className="section-y">
          <div className="container-x">
            <Contour className="mb-12 h-16" lines={4} seed={5} />
            <h2 className="mb-12 text-step-4">More accommodation</h2>
            <div className="grid gap-10 md:grid-cols-3">
              {room.related.map((r, i) => (
                <RoomCard key={r.id} room={r} i={i} />
              ))}
            </div>
          </div>
        </section>
      )}
    </article>
  );
}
