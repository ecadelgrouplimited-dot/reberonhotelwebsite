/** Shillings, grouped: 28000 → "28,000". */
export const ugx = (minor: string | number | bigint) => BigInt(minor).toLocaleString('en-US');

export const priceKey = (itemId: string, priceIdx: number) => `${itemId}:${priceIdx}`;
