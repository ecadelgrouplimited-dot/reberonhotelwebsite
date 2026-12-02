import type { Prisma } from '@reberon/db';
import type { PosBarcodeDTO, ProductBarcodeDTO } from '@reberon/contracts';
import { badRequest } from '../../common/errors.js';

/** Product barcodes (ADR-057): one code, one product, across stock and the menu. */

type Tx = Prisma.TransactionClient;
type Row = { code: string; packQuantity: number; label: string | null };

export const barcodeDto = (b: Row): ProductBarcodeDTO => ({ code: b.code, packQuantity: b.packQuantity, label: b.label });

/** A menu item's scan codes: its own first, then its stock item's. */
export function posBarcodes(own: Row[], fromStock: Row[] = []): PosBarcodeDTO[] {
  return [
    ...own.map((b) => ({ ...barcodeDto(b), fromStock: false })),
    ...fromStock.map((b) => ({ ...barcodeDto(b), fromStock: true })),
  ];
}

/** Refuse a code that is already on another product, naming that product. */
async function assertFree(tx: Tx, codes: string[], owner: { inventoryItemId?: string; posItemId?: string }) {
  if (!codes.length) return;
  const taken = await tx.productBarcode.findMany({
    where: { code: { in: codes } },
    include: { inventoryItem: { select: { id: true, name: true } }, posItem: { select: { id: true, name: true } } },
  });
  for (const t of taken) {
    if (owner.inventoryItemId && t.inventoryItemId === owner.inventoryItemId) continue;
    if (owner.posItemId && t.posItemId === owner.posItemId) continue;
    const where = t.inventoryItem ? `the stock item ${t.inventoryItem.name}` : `the menu item ${t.posItem?.name ?? '…'}`;
    const message = `Barcode ${t.code} is already on ${where}`;
    throw badRequest(message, [{ path: 'barcodes', message }]);
  }
}

/** Make a stock item's barcodes exactly `list` (codes already normalised by the contract). */
export async function setInventoryBarcodes(
  tx: Tx,
  inventoryItemId: string,
  list: { code: string; packQuantity: number; label?: string | null }[],
) {
  const codes = list.map((b) => b.code);
  // Already on a menu item that sells from this stock item: it moves here, where both can use it.
  if (codes.length) {
    await tx.productBarcode.deleteMany({ where: { code: { in: codes }, posItem: { inventoryItemId } } });
  }
  await assertFree(tx, codes, { inventoryItemId });
  await tx.productBarcode.deleteMany({ where: { inventoryItemId, code: { notIn: codes } } });
  for (const b of list) {
    await tx.productBarcode.upsert({
      where: { code: b.code },
      create: { code: b.code, inventoryItemId, packQuantity: b.packQuantity, label: b.label || null },
      update: { packQuantity: b.packQuantity, label: b.label || null },
    });
  }
}

/**
 * Make a menu item's own barcodes exactly `codes`. A code that belongs to the stock item the
 * menu item sells from is already scannable through that link, so it is not stored twice.
 */
export async function setPosBarcodes(tx: Tx, posItemId: string, codes: string[], inventoryItemId: string | null) {
  let own = codes;
  if (inventoryItemId && codes.length) {
    const viaStock = await tx.productBarcode.findMany({ where: { inventoryItemId, code: { in: codes } }, select: { code: true } });
    const skip = new Set(viaStock.map((b) => b.code));
    own = codes.filter((c) => !skip.has(c));
  }
  await assertFree(tx, own, { posItemId });
  await tx.productBarcode.deleteMany({ where: { posItemId, code: { notIn: own } } });
  for (const code of own) {
    await tx.productBarcode.upsert({ where: { code }, create: { code, posItemId }, update: {} });
  }
}

export const describeCodes = (codes: string[]) => (codes.length ? codes.join(', ') : 'none');
