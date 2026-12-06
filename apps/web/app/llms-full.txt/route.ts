import { t } from '@reberon/contracts';
import { api } from '@/lib/api';
import { WEB_URL, richPlain } from '@/lib/seo';

export const revalidate = 300;

/** The long version of llms.txt: every room and facility described in full sentences, for answer engines. */
export async function GET() {
  const [site, rooms, facilities, destinations] = await Promise.all([api.site(), api.roomTypes().catch(() => []), api.facilities().catch(() => []), api.destinations().catch(() => [])]);
  const L = [
    `# ${site.name} — hotel in Kapchorwa, Eastern Uganda`,
    '',
    `${site.name} is a hotel in Kapchorwa, in the Eastern Region of Uganda, on the northern slope of Mount Elgon and close to Sipi Falls. It has twenty rooms across ${rooms.length || 'several'} room types, a restaurant, and a team that answers every enquiry personally. ${t(site.seo.defaultDescription)}`,
    '',
    `Address: ${t(site.contact.address)}`,
    `Check-in from ${site.checkInTime}. Check-out by ${site.checkOutTime}. Reserve at ${WEB_URL}/book.`,
    '',
    '## Rooms',
    ...rooms.flatMap((r) => [
      `### ${t(r.name)}`,
      `${t(r.tagline)} Sleeps ${r.sleepsAdults} adult${r.sleepsAdults > 1 ? 's' : ''}${r.sleepsChildren ? ` and ${r.sleepsChildren} child${r.sleepsChildren > 1 ? 'ren' : ''}` : ''}. ${t(r.bedConfig)}.${r.sizeSqm ? ` ${r.sizeSqm} m².` : ''}${r.view ? ` View: ${t(r.view)}.` : ''}`,
      `${WEB_URL}/accommodation/${r.slug}`,
      '',
    ]),
    '## Facilities',
    ...facilities.filter((f) => f.status !== 'HIDDEN').flatMap((f) => [`### ${t(f.name)}`, `${t(f.summary)} ${richPlain(f.body)}`.trim(), `${WEB_URL}/facilities/${f.slug}`, '']),
    '## Around Kapchorwa',
    ...destinations.map((d) => `- ${t(d.name)}: ${t(d.tagline)}${d.distanceKm ? ` (${d.distanceKm} km from the hotel${d.driveMinutes ? `, about ${d.driveMinutes} minutes' drive` : ''})` : ''} — ${WEB_URL}/kapchorwa/${d.slug}`),
    '',
  ];
  return new Response(L.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600' } });
}
