import type { Metadata } from 'next';
import { ConciergeShowcase } from '@/components/concierge/concierge-showcase';

export const metadata: Metadata = {
  title: 'Sipi Concierge at Reberon Hotel',
  description:
    'Ask Sipi Concierge which rooms are free, get the price for your dates, book a room, see the menu, or open your booking and receipts.',
};

export default function ConciergePage() {
  return <ConciergeShowcase />;
}
