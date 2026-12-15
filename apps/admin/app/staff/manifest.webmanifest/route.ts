/** The installable Duty Rounds app: its own name, icon and start page, separate from The House. */
export function GET() {
  const manifest = {
    id: '/staff',
    name: 'Duty Rounds · Reberon Hotel',
    short_name: 'Duty Rounds',
    description: 'Your rounds, roster, leave, pay and notices at Reberon Hotel.',
    start_url: '/staff?source=pwa',
    scope: '/staff',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#1A1E43',
    theme_color: '#1A1E43',
    categories: ['business', 'productivity'],
    lang: 'en',
    dir: 'ltr',
    prefer_related_applications: false,
    icons: [
      { src: '/staff/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/staff/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/staff/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/staff/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
