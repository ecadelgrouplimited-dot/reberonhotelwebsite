import type { Metadata } from 'next';
import { t } from '@reberon/contracts';
import { whatsappLink } from '@reberon/utils';
import { api } from '@/lib/api';
import { abs, buildMetadata, JsonLd, pageLd, WEB_URL } from '@/lib/seo';
import { cleanMediaCaption } from '@/lib/media-clean';
import { GalleryExperience } from '@/components/gallery/gallery-experience';

export const revalidate = 60;
type Props = { searchParams: Promise<{ photo?: string | string[] }> };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const [site, gallery, sp] = await Promise.all([api.site(), api.gallery().catch(() => null), searchParams]);
  const shared = gallery?.items.find((i) => i.id === one(sp.photo));
  const title = t(gallery?.text.heading) || 'Gallery';
  const caption = shared ? t(shared.caption).trim() || cleanMediaCaption(t(shared.media.caption), null) : null;
  // A link to one photograph shows that photograph when it is shared; the page itself stays the one gallery address.
  return buildMetadata(site, {
    title: 'Gallery',
    path: '/gallery',
    image: shared?.media ?? gallery?.items.find((i) => i.featured)?.media ?? gallery?.items[0]?.media ?? null,
    description: caption
      ? `${caption}. A photograph from ${site.name}, Kapchorwa, on the slopes of Mount Elgon.`
      : `${title}. Photographs of the rooms, restaurant, terraces and mountain views at ${site.name} in Kapchorwa, Eastern Uganda.`,
    modified: gallery?.updatedAt ?? undefined,
  });
}

export default async function GalleryPage({ searchParams }: Props) {
  const [site, gallery, sp] = await Promise.all([api.site(), api.gallery(), searchParams]);
  const books = site.features.bookingEnabled;
  const url = `${WEB_URL}/gallery`;
  const photos = gallery.items.slice(0, 60).map((i) => ({
    '@type': 'ImageObject',
    contentUrl: abs(i.media.url.replace(/\/\d+\.webp$/, '/1920.webp')),
    thumbnailUrl: abs(i.media.url.replace(/\/\d+\.webp$/, '/640.webp')),
    name: t(i.caption).trim() || cleanMediaCaption(t(i.media.caption), null) || `Photograph at ${site.name}, Kapchorwa`,
    width: i.media.width ?? undefined,
    height: i.media.height ?? undefined,
    creditText: i.media.credit ?? site.name,
    copyrightHolder: { '@id': `${WEB_URL}/#organization` },
  }));
  const ld = pageLd(site, { path: '/gallery', name: 'Gallery', description: t(gallery.text.intro), modified: gallery.updatedAt ?? undefined, type: 'CollectionPage' });
  return (
    <>
      <JsonLd data={{ ...ld, '@graph': [...ld['@graph'], { '@type': 'ImageGallery', '@id': `${url}#gallery`, url, name: `${site.name} gallery`, isPartOf: { '@id': `${url}#webpage` }, associatedMedia: photos, numberOfItems: gallery.items.length }] }} />
      <GalleryExperience
        data={gallery}
        siteName={site.name}
        bookHref={books ? '/book' : '/first-stay'}
        bookLabel={books ? 'Book a stay' : 'Claim a first stay'}
        whatsappHref={site.contact.whatsapp ? whatsappLink(site.contact.whatsapp, 'Hello Reberon Hotel, I saw your gallery.') : null}
        initialPhoto={one(sp.photo)}
      />
    </>
  );
}
