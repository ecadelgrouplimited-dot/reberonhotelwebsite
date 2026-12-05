'use client';
import { Plus, Split, X } from 'lucide-react';
import type { CurrencyCode, PosOrderDTO, PosPaymentMethod } from '@reberon/contracts';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { PAYMENT_LABELS, parseMajor, toMajorStr } from './pos-kit';

/** One part of a split payment as typed at the till. */
export interface SplitRow {
  method: PosPaymentMethod;
  amount: string;
  reference: string;
}

const METHODS: PosPaymentMethod[] = ['CASH', 'MOBILE_MONEY', 'CARD', 'BANK_TRANSFER', 'ROOM_FOLIO'];
const NEEDS_REF: PosPaymentMethod[] = ['MOBILE_MONEY', 'CARD', 'BANK_TRANSFER'];
const MAX_PARTS = 4;

export const startSplit = (): SplitRow[] => [
  { method: 'CASH', amount: '', reference: '' },
  { method: 'MOBILE_MONEY', amount: '', reference: '' },
];

/** Where a split stands: what is covered, what is left, and the parts ready to send. */
export function splitState(rows: SplitRow[], total: bigint, currency: CurrencyCode) {
  const amounts = rows.map((r) => parseMajor(r.amount, currency));
  const bad = amounts.some((a) => a === null || a <= 0n);
  const sum = amounts.reduce<bigint>((a, x) => a + (x ?? 0n), 0n);
  const rooms = rows.filter((r) => r.method === 'ROOM_FOLIO').length;
  const remaining = total - sum;
  return {
    sum,
    remaining,
    hasRoom: rooms > 0,
    error: bad ? 'Give every part an amount' : rooms > 1 ? 'Only one part can go to a room' : remaining > 0n ? `${money(remaining, currency)} still to pay` : remaining < 0n ? `${money(-remaining, currency)} more than the bill` : null,
    parts: rows.map((r, i) => ({ method: r.method, amountMinor: (amounts[i] ?? 0n).toString(), reference: r.reference.trim() || undefined })),
  };
}

/** The parts of a bill paid by a split, or the one method that paid it all. */
export const paymentParts = (o: PosOrderDTO): { method: PosPaymentMethod; amountMinor: string }[] =>
  o.payments?.length ? o.payments : [{ method: o.paymentMethod, amountMinor: o.totalMinor }];

/** "Cash + Mobile Money" for a split bill, otherwise the method. */
export const payLabel = (o: PosOrderDTO) =>
  (o.payments?.length ?? 0) > 1 ? o.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + ') : PAYMENT_LABELS[o.paymentMethod];

/**
 * Split a payment across methods: some cash, the rest by Mobile Money, card, bank or the room.
 * Typing an amount in a part fills the last part with whatever is left.
 */
export function SplitEditor({ total, currency, rows, onChange }: { total: bigint; currency: CurrencyCode; rows: SplitRow[]; onChange: (rows: SplitRow[]) => void }) {
  const st = splitState(rows, total, currency);
  const set = (i: number, patch: Partial<SplitRow>) => {
    const next = rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
    // A changed amount above the last part: the last part takes the rest.
    if (patch.amount !== undefined && i < next.length - 1) {
      const before = next.slice(0, -1).reduce<bigint>((a, r) => a + (parseMajor(r.amount, currency) ?? 0n), 0n);
      const rest = total - before;
      next[next.length - 1] = { ...next[next.length - 1]!, amount: rest > 0n ? toMajorStr(rest, currency) : '' };
    }
    onChange(next);
  };
  const fillRest = (i: number) => {
    const others = rows.reduce<bigint>((a, r, k) => (k === i ? a : a + (parseMajor(r.amount, currency) ?? 0n)), 0n);
    const rest = total - others;
    onChange(rows.map((r, k) => (k === i ? { ...r, amount: rest > 0n ? toMajorStr(rest, currency) : '' } : r)));
  };
  const add = () => {
    const used = new Set(rows.map((r) => r.method));
    const method = METHODS.find((m) => !used.has(m)) ?? 'CASH';
    onChange([...rows, { method, amount: st.remaining > 0n ? toMajorStr(st.remaining, currency) : '', reference: '' }]);
  };

  return (
    <div className="grid gap-2 rounded-xl border border-accent/40 bg-accent/[0.04] p-2.5">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold">
        <Split className="size-3.5 text-accent" /> Paid in parts
      </p>
      {rows.map((r, i) => (
        <div key={i} className="grid gap-1.5 rounded-lg border border-line bg-surface p-2">
          <div className="flex items-center gap-1.5">
            <select
              aria-label={`Part ${i + 1} method`}
              className="input h-9 min-w-0 flex-1 py-0 text-[13px]"
              value={r.method}
              onChange={(e) => set(i, { method: e.target.value as PosPaymentMethod, reference: '' })}
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_LABELS[m]}
                </option>
              ))}
            </select>
            <input
              aria-label={`Part ${i + 1} amount (${currency})`}
              className="input h-9 w-32 py-0 text-right font-mono text-[13px] tabular"
              inputMode="decimal"
              placeholder="0"
              value={r.amount}
              onChange={(e) => set(i, { amount: e.target.value })}
            />
            <button type="button" onClick={() => fillRest(i)} className="h-9 rounded-lg px-2 text-[11px] font-semibold text-accent hover:bg-accent/10" title="Put what is left of the bill on this part">
              Rest
            </button>
            {rows.length > 2 && (
              <button type="button" aria-label={`Remove part ${i + 1}`} onClick={() => onChange(rows.filter((_, k) => k !== i))} className="grid size-9 place-items-center rounded-lg text-fg-subtle hover:bg-danger/10 hover:text-danger">
                <X className="size-4" />
              </button>
            )}
          </div>
          {NEEDS_REF.includes(r.method) && (
            <input
              aria-label={`Part ${i + 1} reference`}
              className="input h-8 py-0 text-[12px]"
              placeholder={r.method === 'MOBILE_MONEY' ? 'MoMo transaction ID' : r.method === 'CARD' ? 'Auth / slip number' : 'Bank reference'}
              value={r.reference}
              onChange={(e) => set(i, { reference: e.target.value })}
            />
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        {rows.length < MAX_PARTS ? (
          <button type="button" onClick={add} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
            <Plus className="size-3.5" /> Add a part
          </button>
        ) : (
          <span />
        )}
        <span className={cn('font-semibold tabular', st.error ? 'text-danger' : 'text-success')}>
          {money(st.sum, currency)} of {money(total, currency)}
          {st.error ? ` · ${st.error}` : ' · covered'}
        </span>
      </div>
    </div>
  );
}
