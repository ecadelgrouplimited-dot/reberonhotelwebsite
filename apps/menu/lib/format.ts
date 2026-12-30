/** Shillings, grouped: 28000 → "28,000". */
export const ugx = (minor: string | number | bigint) => BigInt(minor).toLocaleString('en-US');

export const priceKey = (itemId: string, priceIdx: number) => `${itemId}:${priceIdx}`;

/** "Thursday 31 December" */
export const dayDate = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Kampala' }).format(new Date(`${ymd}T12:00:00+03:00`));

export const lineText = (l: { name: string; detail: string | null }) => (l.detail ? `${l.name} (${l.detail})` : l.name);
