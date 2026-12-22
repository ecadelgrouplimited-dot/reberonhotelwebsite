import type { Metadata } from 'next';
import { Alfa_Slab_One, Great_Vibes, Montserrat } from 'next/font/google';
import './globals.css';

const slab = Alfa_Slab_One({ subsets: ['latin'], weight: '400', variable: '--f-slab', display: 'swap' });
const sans = Montserrat({ subsets: ['latin'], variable: '--f-sans', display: 'swap' });
const script = Great_Vibes({ subsets: ['latin'], weight: '400', variable: '--f-script', display: 'swap' });

const MENU_URL = process.env.MENU_URL ?? 'https://menu.reberonhotel.com';

export const metadata: Metadata = {
  metadataBase: new URL(MENU_URL),
  title: { default: 'Menu · Reberon Hotel', template: '%s · Reberon Hotel' },
  description: 'Food, drinks, coffee and tea at Reberon Hotel, Kapchorwa. Great food, excellent service.',
  applicationName: 'Reberon Menu',
  appleWebApp: { capable: true, title: 'Reberon Menu', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
  robots: { index: true, follow: true },
  openGraph: { type: 'website', siteName: 'Reberon Hotel', title: 'Reberon Hotel — Menu', description: 'Great food. Excellent service. See the full menu.' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-UG" className={`${slab.variable} ${sans.variable} ${script.variable}`}>
      <body>{children}</body>
    </html>
  );
}
