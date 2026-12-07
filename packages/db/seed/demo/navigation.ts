import type { NavMenuKey } from '../../src/index.js';
import { prisma, en, log } from '../lib.js';

type Item = { label: string; url: string; children?: Item[] };

const MENUS: Record<NavMenuKey, Item[]> = {
  HEADER: [
    { label: 'Accommodation', url: '/accommodation' },
    { label: 'Kapchorwa', url: '/kapchorwa', children: [
      { label: 'Sipi Falls', url: '/kapchorwa/sipi-falls' },
      { label: 'Mount Elgon', url: '/kapchorwa/mount-elgon' },
      { label: 'Coffee', url: '/kapchorwa/kapchorwa-coffee' },
      { label: 'The road', url: '/kapchorwa/the-road' },
      { label: 'When to come', url: '/kapchorwa/when-to-come' },
    ] },
    { label: 'Facilities', url: '/facilities' },
    { label: 'The house rising', url: '/rising' },
    { label: 'About', url: '/about' },
    { label: 'Contact', url: '/contact' },
  ],
  MOBILE: [
    { label: 'Accommodation', url: '/accommodation' },
    { label: 'Kapchorwa', url: '/kapchorwa' },
    { label: 'Facilities', url: '/facilities' },
    { label: 'The house rising', url: '/rising' },
    { label: 'About', url: '/about' },
    { label: 'Getting here', url: '/kapchorwa/getting-here' },
    { label: 'Contact', url: '/contact' },
  ],
  FOOTER_PRIMARY: [
    { label: 'Stay', url: '/accommodation', children: [
      { label: 'Accommodation', url: '/accommodation' },
      { label: 'Claim a first stay', url: '/first-stay' },
      { label: 'Facilities', url: '/facilities' },
    ] },
    { label: 'Kapchorwa', url: '/kapchorwa', children: [
      { label: 'Sipi Falls', url: '/kapchorwa/sipi-falls' },
      { label: 'Mount Elgon', url: '/kapchorwa/mount-elgon' },
      { label: 'Getting here', url: '/kapchorwa/getting-here' },
      { label: 'When to come', url: '/kapchorwa/when-to-come' },
    ] },
    { label: 'The house', url: '/about', children: [
      { label: 'About', url: '/about' },
      { label: 'Watch it rise', url: '/rising' },
      { label: 'Contact', url: '/contact' },
    ] },
  ],
  FOOTER_LEGAL: [
    { label: 'Privacy', url: '/legal/privacy' },
    { label: 'Booking terms', url: '/legal/booking-terms' },
    { label: 'Cancellation', url: '/legal/cancellation' },
  ],
};

export async function seedNavigation() {
  // Migrations add a few links of their own (gallery, legal pages…) even on a fresh database, so
  // "any link exists" doesn't mean the menus were seeded: seed while the header is still empty, and
  // skip only a link already there at the same place.
  if (await prisma.navigationItem.count({ where: { menu: 'HEADER' } })) return log('navigation', 'exists, skipped');
  const ensure = async (menu: NavMenuKey, parentId: string | null, item: Item, order: number) => {
    const found = await prisma.navigationItem.findFirst({ where: { menu, parentId, url: item.url } });
    return found ?? prisma.navigationItem.create({ data: { menu, parentId, label: en(item.label), target: 'URL', url: item.url, order } });
  };
  for (const [menu, items] of Object.entries(MENUS) as [NavMenuKey, Item[]][]) {
    for (const [order, item] of items.entries()) {
      const parent = await ensure(menu, null, item, order);
      for (const [i, child] of (item.children ?? []).entries()) await ensure(menu, parent.id, child, i);
    }
  }
  log('navigation', `${Object.keys(MENUS).length} menus`);
}
