'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BedDouble, CheckCircle2, Printer, Split } from 'lucide-react';
import type { PosInHouseGuestDTO, PosOrderDTO, PosPaymentMethod } from '@reberon/contracts';
import { ApiError, post } from '@/lib/api';
import { money } from '@/lib/money';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextInput } from '@/components/ui/field';
import { RoomGuestPicker } from './room-guest';
import { printDocument } from '@/components/documents/documents-panel';
import { getAutoPrint } from '@/lib/slip-width';
import {
  CashPad,
  PayMethodPicker,
  parseMajor,
  printPosSlip,
  toMajorStr,
} from './pos-kit';
import { SplitEditor, payLabel, splitState, startSplit, type SplitRow } from './split-pay';

const SETTLE_DISCOUNTS = [0, 5, 10, 15, 20] as const;

/** Stage 2 of a bill: take payment on a held bill and issue the numbered final receipt. */
export function SettleDialog({
  order,
  inHouseGuests,
  onClose,
}: {
  order: PosOrderDTO | null;
  inHouseGuests: PosInHouseGuestDTO[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [method, setMethod] = useState<PosPaymentMethod>('CASH');
  const [resId, setResId] = useState('');
  const [discount, setDiscount] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  /** null: one method pays it all; otherwise the parts of a split */
  const [split, setSplit] = useState<SplitRow[] | null>(null);

  useEffect(() => {
    if (!order) return;
    // A bill tagged with a room guest offers the room first.
    setMethod(order.reservationId ? 'ROOM_FOLIO' : order.paymentMethod || 'CASH');
    setResId(order.reservationId ?? '');
    setDiscount(order.discountMinor !== '0' ? toMajorStr(order.discountMinor, order.currency) : '');
    setTendered('');
    setReference('');
    setSplit(null);
  }, [order]);

  const currency = order?.currency ?? 'UGX';
  const subtotal = BigInt(order?.subtotalMinor ?? '0');
  const discountMinor = parseMajor(discount, currency);
  const discountValid = discountMinor !== null && discountMinor <= subtotal;
  const total = discountValid ? subtotal - discountMinor : subtotal;
  const tenderedMinor = method === 'CASH' ? parseMajor(tendered, currency) : null;
  const shortPaid = tenderedMinor !== null && tenderedMinor > 0n && tenderedMinor < total;
  const sp = split ? splitState(split, total, currency) : null;
  const toRoom = split ? !!sp?.hasRoom : method === 'ROOM_FOLIO';

  const settle = useMutation({
    mutationFn: () =>
      post<PosOrderDTO>(`/pos/orders/${order!.id}/settle`, {
        paymentMethod: sp ? split![0]!.method : method,
        reservationId: toRoom ? resId : undefined,
        discountMinor: (discountMinor ?? 0n).toString(),
        paymentReference: sp ? undefined : reference.trim() || undefined,
        amountTenderedMinor: !sp && tenderedMinor && tenderedMinor > 0n ? tenderedMinor.toString() : undefined,
        split: sp ? sp.parts : undefined,
      }),
    onSuccess: (o) => {
      qc.invalidateQueries({ queryKey: ['pos', 'orders'] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['admin-pulse'] });
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
      onClose();
      if (getAutoPrint()) {
        if (o.documentId) printDocument(o.documentId, '80MM');
        else printPosSlip(o.id, 'BILL');
      }
      toast.success(`${o.orderNumber} paid · ${money(o.totalMinor, o.currency)} by ${payLabel(o)}`, {
        action: o.documentId
          ? { label: 'Print receipt', onClick: () => printDocument(o.documentId!, '80MM') }
          : { label: 'Print slip', onClick: () => printPosSlip(o.id, 'BILL') },
      });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not confirm payment'),
  });

  return (
    <Dialog
      open={!!order}
      onClose={onClose}
      size="sm"
      title={order ? `Take payment · ${order.orderNumber}` : 'Take payment'}
      description={
        order
          ? `${order.tableOrRoom || 'Counter'} · ${order.customerName || 'Walk-in guest'} · served by ${order.servedByName || 'Staff'}`
          : undefined
      }
    >
      {order && (
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            settle.mutate();
          }}
        >
          <div className="rounded-2xl bg-fg px-4 py-3 text-bg">
            <div className="flex items-center justify-between text-[11px] opacity-75">
              <span>
                {order.items.reduce((a, i) => a + i.quantity, 0)} items
                {discountValid && discountMinor! > 0n && ` · ${money(subtotal, currency)} less ${money(discountMinor!, currency)}`}
              </span>
              <span>{currency}</span>
            </div>
            <p className="mt-0.5 font-display text-2xl font-extrabold tabular">{money(total, currency)}</p>
          </div>

          {split ? (
            <SplitEditor total={total} currency={currency} rows={split} onChange={setSplit} />
          ) : (
            <PayMethodPicker value={method} onChange={setMethod} />
          )}
          <button
            type="button"
            onClick={() => setSplit(split ? null : startSplit())}
            className="-mt-1.5 inline-flex items-center gap-1.5 justify-self-start text-[12px] font-semibold text-accent hover:underline"
          >
            <Split className="size-3.5" /> {split ? 'Pay by one method instead' : 'Split payment (e.g. part cash, part Mobile Money)'}
          </button>

          {toRoom && (
            <RoomGuestPicker guests={inHouseGuests} value={resId} billCurrency={currency} autoFocus={!resId} onChange={(g) => setResId(g?.reservationId ?? '')} />
          )}
          {!toRoom && !split && resId && (
            <button type="button" onClick={() => setMethod('ROOM_FOLIO')} className="-mt-1.5 inline-flex items-center gap-1.5 justify-self-start text-[12px] font-semibold text-accent hover:underline">
              <BedDouble className="size-3.5" /> This bill is for {inHouseGuests.find((g) => g.reservationId === resId)?.rooms ? `room ${inHouseGuests.find((g) => g.reservationId === resId)!.rooms}` : 'a room guest'} — charge it to the room
            </button>
          )}

          {!split && method === 'CASH' && (
            <CashPad totalMinor={total} currency={currency} tendered={tendered} onTendered={setTendered} />
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="mr-1 font-semibold text-fg-muted">Quick discount</span>
              {SETTLE_DISCOUNTS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDiscount(pct === 0 ? '' : toMajorStr((subtotal * BigInt(pct)) / 100n, currency))}
                  className="rounded-md bg-surface-2 px-2 py-0.5 font-semibold text-fg-muted transition hover:bg-fg hover:text-bg"
                >
                  {pct === 0 ? 'None' : `${pct}%`}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <TextInput
                label={`Discount (${currency})`}
                inputMode="decimal"
                placeholder="0"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                error={discountValid ? undefined : 'More than the bill'}
              />
              {!split && method !== 'CASH' && method !== 'ROOM_FOLIO' ? (
                <TextInput
                  label="Reference"
                  placeholder={method === 'MOBILE_MONEY' ? 'MoMo transaction ID' : 'Auth / slip number'}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              ) : (
                <span />
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            <Button
              variant="ghost"
              size="sm"
              icon={<Printer className="size-3.5" />}
              onClick={() => printPosSlip(order.id, 'BILL')}
            >
              Print bill
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              icon={<CheckCircle2 className="size-4" />}
              loading={settle.isPending}
              disabled={!discountValid || (sp ? !!sp.error : shortPaid) || (toRoom && !resId)}
            >
              {sp ? `Confirm split · ${money(total, currency)}` : method === 'ROOM_FOLIO' ? `Charge ${money(total, currency)} to the room` : `Confirm ${money(total, currency)}`}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
