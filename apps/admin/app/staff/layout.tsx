import type { Metadata, Viewport } from 'next';
import { StaffAppShell } from '@/components/staff/shell';

export const metadata: Metadata = {
  title: 'Duty Rounds',
  applicationName: 'Duty Rounds',
  manifest: '/staff/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Duty Rounds', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
  icons: { icon: [{ url: '/staff/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/staff/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }] },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1A1E43' };

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <StaffAppShell>{children}</StaffAppShell>;
}
