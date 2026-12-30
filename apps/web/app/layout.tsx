import type { Metadata, Viewport } from 'next';
import { draftMode } from 'next/headers';
import { api, getStaffSession } from '@/lib/api';
import { hotelGraph, JsonLd, SEO_KEYWORDS, WEB_URL } from '@/lib/seo';
import { BootScript } from '@/components/site/boot-script';
import { SiteProvider } from '@/components/site/site-provider';
import { Header } from '@/components/site/header';
import { Footer } from '@/components/site/footer';
import { ActionBar } from '@/components/site/action-bar';
import { EnquirySheet } from '@/components/site/enquiry-sheet';
import { SmoothScroll } from '@/components/site/smooth-scroll';
import { RevealFallback } from '@/components/site/reveal-fallback';
import { PreviewBanner } from '@/components/site/preview-banner';
import { PreviewBridge } from '@/components/site/preview-bridge';
import { ComingSoonGate, StaffPreviewBar } from '@/components/site/coming-soon-gate';
import { SipiConciergeWidget } from '@/components/concierge/sipi-concierge-widget';
import { CookieConsent } from '@/components/site/cookie-consent';
import { A11yPanel } from '@/components/site/a11y-panel';
import { GUEST_MENU_THEME_PRESETS, t, typographyVars, readTypography } from '@reberon/contracts';
import { DayBannerEnd, DayBannerPopup, DayBannerProvider } from '@/components/site/day-banner';
import { FONT_CLASSES } from '@/lib/fonts';
import './globals.css';


export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F4F5F7' },
    { media: '(prefers-color-scheme: dark)', color: '#1A1E43' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export async function generateMetadata(): Promise<Metadata> {
  const site = await api.site();
  return {
    metadataBase: new URL(WEB_URL),
    title: { default: site.seo.defaultTitle, template: site.seo.titleTemplate },
    description: t(site.seo.defaultDescription),
    applicationName: site.name,
    keywords: SEO_KEYWORDS,
    authors: [{ name: site.name, url: WEB_URL }],
    creator: site.name,
    publisher: site.name,
    category: 'travel',
    formatDetection: { telephone: true, address: true, email: true },
    alternates: { canonical: '/', languages: { 'en-UG': '/', 'x-default': '/' } },
    // Search-console ownership codes live in the server environment, never in the code.
    verification: {
      google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
      yandex: process.env.YANDEX_VERIFICATION || undefined,
      other: process.env.BING_SITE_VERIFICATION ? { 'msvalidate.01': process.env.BING_SITE_VERIFICATION } : undefined,
    },
    // Where in the world this is — read by local search, maps and travel services.
    other: {
      'geo.region': 'UG-E',
      'geo.placename': 'Kapchorwa, Eastern Uganda',
      'geo.country': 'UG',
      ...(site.contact.geo ? { 'geo.position': `${site.contact.geo.lat};${site.contact.geo.lng}`, ICBM: `${site.contact.geo.lat}, ${site.contact.geo.lng}` } : {}),
      'og:locality': 'Kapchorwa',
      'og:region': 'Eastern Region',
      'og:country-name': 'Uganda',
    },
    icons: {
      icon: [
        { url: '/favicon.ico', sizes: 'any' },
        { url: '/icon.svg', type: 'image/svg+xml' },
        { url: '/brand/icon-32x32.png', sizes: '32x32', type: 'image/png' },
        { url: '/brand/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: [
        { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      ],
    },
    openGraph: {
      type: 'website',
      siteName: site.name,
      locale: 'en_UG',
      images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'Reberon Hotel — a hotel in Kapchorwa, Eastern Uganda, on Mount Elgon' }],
    },
    robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 } },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [site, rooms, facilities, draft, staffSession, day] = await Promise.all([
    api.site(),
    api.roomTypes(),
    api.facilities().catch(() => []),
    draftMode(),
    getStaffSession(),
    // An extra: the site never fails for want of it
    api.dayBanner().then((r) => r.banner && { ...r.banner, look: GUEST_MENU_THEME_PRESETS[r.banner.theme] }).catch(() => null),
  ]);
  const isMaintenance = site.features.maintenanceMode ?? true;
  const canViewSite = !isMaintenance || draft.isEnabled || !!staffSession;

  return (
    <html lang="en-UG" className={FONT_CLASSES} style={typographyVars(readTypography(site.typography), 'website') as React.CSSProperties} suppressHydrationWarning>
      <head>
        <BootScript />
        <JsonLd data={hotelGraph(site, { rooms, facilities })} />
      </head>
      <body>
        <SiteProvider site={site} rooms={rooms}>
          {canViewSite ? (
            <DayBannerProvider banner={day}>
              {draft.isEnabled && <PreviewBanner />}
              {draft.isEnabled && <PreviewBridge adminOrigin={process.env.ADMIN_URL ?? 'http://localhost:3001'} />}
              {isMaintenance && staffSession && <StaffPreviewBar userName={staffSession.name} userEmail={staffSession.email} />}
              <Header />
              <main id="main">
                {children}
                <DayBannerEnd />
              </main>
              <Footer site={site} />
              <ActionBar />
              <EnquirySheet />
              <SmoothScroll />
              <RevealFallback />
              <DayBannerPopup />
            </DayBannerProvider>
          ) : (
            <ComingSoonGate site={site} rooms={rooms} />
          )}
          <SipiConciergeWidget whatsapp={site.contact.whatsapp} initialStaffUser={staffSession ? { name: staffSession.name, email: staffSession.email } : null} />
          <CookieConsent />
          <A11yPanel />
        </SiteProvider>
      </body>
    </html>
  );
}
