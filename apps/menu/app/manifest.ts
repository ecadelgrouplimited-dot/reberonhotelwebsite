import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Reberon Hotel Menu',
    short_name: 'Reberon Menu',
    description: 'Food, drinks, coffee and tea at Reberon Hotel, Kapchorwa.',
    start_url: '/',
    display: 'standalone',
    background_color: '#3a0c12',
    theme_color: '#3a0c12',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
