import type { Metadata } from 'next';
import type { FacilityDTO, LText, MediaRef, RichNode, RoomTypeCardDTO, SeoDTO, SiteDTO } from '@reberon/contracts';
import { t, tr } from '@reberon/contracts';
import { cleanMediaCaption } from './media-clean';

export const WEB_URL = process.env.NEXT_PUBLIC_WEB_URL ?? 'http://localhost:3000';

/**
 * Search is built on entities. These ids are the same on every page, so Google, Bing and AI
 * assistants join the hotel, the website and every page into one picture of "Reberon Hotel,
 * Kapchorwa, Eastern Uganda" instead of reading each page alone.
 */
export const ID = {
  org: `${WEB_URL}/#organization`,
  hotel: `${WEB_URL}/#hotel`,
  site: `${WEB_URL}/#website`,
  place: `${WEB_URL}/#kapchorwa`,
};

export const abs = (u: string) => (/^https?:\/\//.test(u) ? u : `${WEB_URL}${u.startsWith('/') ? '' : '/'}${u}`);
const pageUrl = (path: string) => (path === '/' ? WEB_URL : `${WEB_URL}${path}`);
const mapsUrl = (site: SiteDTO) => (site.contact.geo ? `https://www.google.com/maps/search/?api=1&query=${site.contact.geo.lat},${site.contact.geo.lng}` : undefined);

/** A dynamic share card (see app/og) for pages that have no photo of their own. */
export const ogCard = (title: string, sub?: string) => `${WEB_URL}/og?title=${encodeURIComponent(title)}${sub ? `&sub=${encodeURIComponent(sub)}` : ''}`;

/** The words search engines and people should connect with the hotel. */
export const SEO_KEYWORDS = [
  'Reberon Hotel',
  'hotel in Kapchorwa',
  'Kapchorwa hotel',
  'hotels in Eastern Uganda',
  'Eastern Uganda accommodation',
  'Mount Elgon hotel',
  'Mount Elgon accommodation',
  'accommodation near Sipi Falls',
  'Sipi Falls hotel',
  'Uganda highland hotel',
  'where to stay in Kapchorwa',
];

export function buildMetadata(
  site: SiteDTO,
  opts: { title?: LText | string; seo?: SeoDTO; path: string; image?: MediaRef | null; media?: Record<string, MediaRef>; description?: string; modified?: string },
): Metadata {
  const pageTitle = t(opts.seo?.title) || (typeof opts.title === 'string' ? opts.title : t(opts.title));
  const description = t(opts.seo?.description) || opts.description || t(site.seo.defaultDescription);
  const share = (opts.seo?.shareImageId && opts.media?.[opts.seo.shareImageId]) || opts.image || site.seo.shareImage;
  const isHome = opts.path === '/';
  const shareUrl = share ? share.url.replace(/\/\d+\.webp$/, '/1280.webp') : isHome ? undefined : ogCard(pageTitle || site.name, t(site.tagline));
  const shareAlt = share ? cleanMediaCaption(null, t(share.alt)) || pageTitle || site.name : `${pageTitle || site.name} — ${site.name}`;
  const x = site.social.x ?? site.social.twitter;
  return {
    metadataBase: new URL(WEB_URL),
    // Already formatted here, so the layout's template must not wrap it a second time.
    title: { absolute: isHome ? site.seo.defaultTitle : site.seo.titleTemplate.replace('%s', pageTitle || site.name) },
    description,
    alternates: { canonical: opts.path, languages: { 'en-UG': opts.path, 'x-default': opts.path } },
    robots: opts.seo?.noindex
      ? { index: false, follow: true }
      : { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 } },
    openGraph: {
      type: 'website',
      siteName: site.name,
      title: pageTitle || site.seo.defaultTitle,
      description,
      url: opts.path,
      locale: 'en_UG',
      ...(opts.modified ? { modifiedTime: opts.modified } : {}),
      images: shareUrl
        ? [
            {
              url: shareUrl,
              width: share ? 1280 : 1200,
              height: share ? Math.round(1280 * ((share.height ?? 800) / (share.width ?? 1280))) : 630,
              alt: shareAlt,
            },
          ]
        : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title: pageTitle || site.seo.defaultTitle,
      description,
      images: shareUrl ? [shareUrl] : undefined,
      ...(x ? { site: `@${x.replace(/\/$/, '').split('/').pop()}` } : {}),
    },
  };
}

/* ───────────────────────── structured data ───────────────────────── */

const imageObject = (m: MediaRef | null | undefined, name?: string) =>
  m ? { '@type': 'ImageObject', url: abs(m.url.replace(/\/\d+\.webp$/, '/1280.webp')), width: 1280, height: Math.round(1280 * ((m.height ?? 800) / (m.width ?? 1280))), caption: cleanMediaCaption(null, t(m.alt)) || name } : undefined;

/** Plain text of a rich-text answer, for FAQ markup. */
export function richPlain(value: Parameters<typeof tr>[0]): string {
  const doc = tr(value);
  if (!doc) return '';
  const walk = (n: RichNode): string => {
    if (n.type === 'text') return n.text ?? '';
    const inner = (n.content ?? []).map(walk).join(n.type === 'paragraph' || n.type === 'heading' || n.type === 'listItem' ? '' : ' ');
    return ['paragraph', 'heading', 'listItem'].includes(n.type) ? `${inner} ` : inner;
  };
  return walk(doc).replace(/\s+/g, ' ').trim();
}

/**
 * The hotel, its owner-brand, the website and the place, as one linked graph. Rendered once, in the
 * root layout, so every page of the site carries it.
 */
export function hotelGraph(site: SiteDTO, extra: { rooms?: RoomTypeCardDTO[]; facilities?: FacilityDTO[] } = {}) {
  const tagline = t(site.tagline);
  const description = t(site.seo.defaultDescription);
  const phones = site.contact.phones.filter(Boolean);
  const logo = site.logo ? imageObject(site.logo, `${site.name} logo`) : { '@type': 'ImageObject', url: `${WEB_URL}/brand/logo-full-light.png`, width: 1200, height: 611, caption: `${site.name} logo` };
  const images = [imageObject(site.seo.shareImage, site.name), ...(extra.rooms ?? []).slice(0, 4).map((r) => imageObject(r.hero, t(r.name)))].filter(Boolean);
  const sameAs = Object.values(site.social).filter((u) => /^https?:\/\//.test(u));
  const geo = site.contact.geo;
  const place = {
    '@type': 'Place',
    '@id': ID.place,
    name: 'Kapchorwa, Eastern Uganda',
    containedInPlace: { '@type': 'AdministrativeArea', name: 'Eastern Region, Uganda', containedInPlace: { '@type': 'Country', name: 'Uganda' } },
    ...(geo ? { geo: { '@type': 'GeoCoordinates', latitude: geo.lat, longitude: geo.lng } } : {}),
  };
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': ID.org,
        name: site.name,
        url: WEB_URL,
        logo,
        image: logo,
        description,
        slogan: tagline || undefined,
        email: site.contact.email ?? undefined,
        telephone: phones[0],
        sameAs: sameAs.length ? sameAs : undefined,
        address: hotelAddress(site),
        areaServed: [{ '@type': 'Place', name: 'Kapchorwa' }, { '@type': 'Place', name: 'Eastern Uganda' }, { '@type': 'Country', name: 'Uganda' }],
        contactPoint: [
          ...(phones[0] ? [{ '@type': 'ContactPoint', contactType: 'reservations', telephone: phones[0], areaServed: 'UG', availableLanguage: ['English'] }] : []),
          ...(site.contact.email ? [{ '@type': 'ContactPoint', contactType: 'customer support', email: site.contact.email, areaServed: 'UG', availableLanguage: ['English'] }] : []),
        ],
      },
      {
        '@type': ['Hotel', 'LodgingBusiness'],
        '@id': ID.hotel,
        name: site.name,
        alternateName: ['Reberon Hotel Kapchorwa', 'Reberon Hotel Eastern Uganda', 'Reberon Hotel Mount Elgon'],
        description,
        slogan: tagline || undefined,
        url: WEB_URL,
        mainEntityOfPage: WEB_URL,
        image: images.length ? images : undefined,
        logo,
        telephone: phones[0],
        email: site.contact.email ?? undefined,
        address: hotelAddress(site),
        geo: geo ? { '@type': 'GeoCoordinates', latitude: geo.lat, longitude: geo.lng } : undefined,
        hasMap: mapsUrl(site),
        location: { '@id': ID.place },
        containedInPlace: { '@id': ID.place },
        areaServed: ['Kapchorwa', 'Sipi Falls', 'Mount Elgon', 'Eastern Uganda'],
        knowsAbout: ['Hotel accommodation in Kapchorwa', 'Mount Elgon', 'Sipi Falls', 'Eastern Uganda', 'Arabica coffee of Mount Elgon', 'Highland stays in Uganda'],
        numberOfRooms: { '@type': 'QuantitativeValue', value: 20 },
        checkinTime: site.checkInTime,
        checkoutTime: site.checkOutTime,
        currenciesAccepted: site.currencies.join(', '),
        availableLanguage: ['English'],
        parentOrganization: { '@id': ID.org },
        sameAs: sameAs.length ? sameAs : undefined,
        amenityFeature: (extra.facilities ?? []).filter((f) => f.status !== 'HIDDEN').map((f) => ({ '@type': 'LocationFeatureSpecification', name: t(f.name), value: true })),
        containsPlace: (extra.rooms ?? []).map((r) => ({
          '@type': 'HotelRoom',
          name: t(r.name),
          url: `${WEB_URL}/accommodation/${r.slug}`,
          description: t(r.tagline) || undefined,
          bed: t(r.bedConfig) ? { '@type': 'BedDetails', typeOfBed: t(r.bedConfig) } : undefined,
          occupancy: { '@type': 'QuantitativeValue', maxValue: r.sleepsAdults + r.sleepsChildren },
          image: r.hero ? abs(r.hero.url.replace(/\/\d+\.webp$/, '/1280.webp')) : undefined,
        })),
      },
      place,
      {
        '@type': 'WebSite',
        '@id': ID.site,
        url: WEB_URL,
        name: site.name,
        alternateName: ['Reberon Hotel Kapchorwa', 'Reberon Hotel, Eastern Uganda'],
        description,
        inLanguage: 'en-UG',
        publisher: { '@id': ID.org },
        about: { '@id': ID.hotel },
      },
    ],
  };
}

function hotelAddress(site: SiteDTO) {
  return { '@type': 'PostalAddress', streetAddress: t(site.contact.address) || undefined, addressLocality: 'Kapchorwa', addressRegion: 'Eastern Region', addressCountry: 'UG' };
}

/** Kept for places that spread the hotel entity into their own data (the reviews block). */
export function hotelJsonLd(site: SiteDTO) {
  const g = hotelGraph(site)['@graph'].find((n) => Array.isArray((n as { '@type': unknown })['@type']) && (n as { '@id': string })['@id'] === ID.hotel)!;
  return { '@context': 'https://schema.org', ...g };
}

export interface Crumb {
  name: string;
  path: string;
}

const SECTION_NAMES: Record<string, string> = {
  accommodation: 'Accommodation',
  facilities: 'Facilities',
  kapchorwa: 'Kapchorwa',
  events: 'Events',
  careers: 'Careers',
  rising: 'Watch it rise',
};

/** Home › section › this page, from the address. */
export function crumbsFor(path: string, name: string): Crumb[] {
  if (path === '/') return [];
  const parts = path.split('/').filter(Boolean);
  const out: Crumb[] = [{ name: 'Home', path: '/' }];
  if (parts.length > 1 && SECTION_NAMES[parts[0]!]) out.push({ name: SECTION_NAMES[parts[0]!]!, path: `/${parts[0]}` });
  out.push({ name, path });
  return out;
}

export function breadcrumbLd(crumbs: Crumb[], id?: string) {
  return {
    '@type': 'BreadcrumbList',
    ...(id ? { '@id': id } : {}),
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: pageUrl(c.path) })),
  };
}

const PAGE_TYPE: Record<string, string> = { about: 'AboutPage', contact: 'ContactPage', accommodation: 'CollectionPage', facilities: 'CollectionPage', events: 'CollectionPage', kapchorwa: 'CollectionPage', careers: 'CollectionPage', reviews: 'CollectionPage', rising: 'CollectionPage' };

/** A page in the graph: what it is, where it sits, when it changed and what it is about. */
export function pageLd(
  site: SiteDTO,
  p: { path: string; name: string; description?: string; image?: MediaRef | null; modified?: string; type?: string; faq?: { q: string; a: string }[]; about?: object },
) {
  const url = pageUrl(p.path);
  const type = p.type ?? PAGE_TYPE[p.path.split('/').filter(Boolean)[0] ?? ''] ?? 'WebPage';
  const crumbs = crumbsFor(p.path, p.name);
  const img = imageObject(p.image ?? site.seo.shareImage, p.name);
  const faq = p.faq?.filter((x) => x.q && x.a);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': p.path === '/' ? 'WebPage' : type,
        '@id': `${url}#webpage`,
        url,
        name: p.name,
        description: p.description || undefined,
        inLanguage: 'en-UG',
        isPartOf: { '@id': ID.site },
        about: p.about ?? { '@id': ID.hotel },
        publisher: { '@id': ID.org },
        primaryImageOfPage: img,
        image: img ? [img.url] : undefined,
        dateModified: p.modified,
        breadcrumb: crumbs.length ? { '@id': `${url}#breadcrumb` } : undefined,
        mainEntity: faq?.length ? { '@id': `${url}#faq` } : undefined,
        potentialAction: [{ '@type': 'ReadAction', target: [url] }],
      },
      ...(crumbs.length ? [breadcrumbLd(crumbs, `${url}#breadcrumb`)] : []),
      ...(faq?.length
        ? [{ '@type': 'FAQPage', '@id': `${url}#faq`, mainEntity: faq.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }]
        : []),
    ],
  };
}

export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
