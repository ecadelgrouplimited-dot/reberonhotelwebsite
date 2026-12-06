'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PackageCheck, ShoppingCart } from 'lucide-react';
import type { RequisitionDTO } from '@reberon/contracts';
import { ApiError, get, post } from '@/lib/api';
import { money, toMinorStr } from '@/lib/money';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextInput } from '@/components/ui/field';

/**
 * The two steps between "approved" and "issued" (docs/planning/15, B.5):
 *   Bought   — what was actually paid, line by line, and to whom
 *   Received — what actually arrived; it goes into stock at the price paid,
 *              and the money becomes an expense so cash, costs and stock agree.
 */

type Supplier = { id: string; name: string };

export function useSupplierNames(enabled = true) {
  return useQuery({ queryKey: ['stock', 'suppliers'], queryFn: () => get<Supplier[]>('/stock/suppliers'), enabled, staleTime: 5 * 60_000 });
}

const approvedQty = (it: RequisitionDTO['items'][number]) => it.quantityApproved ?? it.quantityRequested;

export function PurchaseDialog({ req, onClose, onDone }: { req: RequisitionDTO | null; onClose: () => void; onDone: (r: RequisitionDTO) => void }) {
  const qc = useQueryClient();
  const { data: suppliers } = useSupplierNames(!!req);
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Record<string, { paid: string; qty: string }>>({});

  useEffect(() => {
    if (!req) return;
    setSupplierId(req.supplierId ?? '');
    setNotes('');
    setLines(Object.fromEntries(req.items.map((it) => [it.id, { paid: String(Number(it.totalEstimatedMinor) / (req.currency === 'USD' ? 100 : 1) || ''), qty: String(approvedQty(it)) }])));
  }, [req]);

  const total = useMemo(() => {
    if (!req) return 0n;
    return req.items.reduce((s, it) => s + BigInt(toMinorStr(lines[it.id]?.paid ?? '', req.currency) ?? '0'), 0n);
  }, [lines, req]);

  const save = useMutation({
    mutationFn: () =>
      post<RequisitionDTO>(`/stock/requisitions/${req!.id}/purchase`, {
        supplierId: supplierId || null,
        notes: notes.trim() || undefined,
        lines: req!.items.map((it) => ({
          id: it.id,
          actualTotalMinor: toMinorStr(lines[it.id]?.paid ?? '', req!.currency) ?? '0',
          quantity: Number(lines[it.id]?.qty ?? approvedQty(it)) || 0,
        })),
      }),
    onSuccess: (r) => {
      toast.success(`${r.number}: purchase recorded — ${money(r.totalActualMinor ?? '0', r.currency)}`);
      qc.invalidateQueries({ queryKey: ['requisitions'] });
      onDone(r);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not record the purchase'),
  });

  if (!req) return null;
  const estimate = BigInt(req.totalEstimatedMinor);
  const diff = total - estimate;

  return (
    <Dialog
      open={!!req}
      onClose={onClose}
      size="lg"
      title={`Record what was bought · ${req.number}`}
      description="Type what was actually paid for each line (the whole line, not per unit). The real price is what stock reports and margins use."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<ShoppingCart className="size-3.5" />} loading={save.isPending} disabled={total <= 0n} onClick={() => save.mutate()}>
            Save purchase · {money(total, req.currency)}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Bought from" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} hint="Add suppliers under Expenses → Suppliers">
            <option value="">— Not recorded / market —</option>
            {(suppliers ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </SelectInput>
          <TextInput label="Note (optional)" placeholder="e.g. Kapchorwa market, receipt #4471" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
        </div>
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-left">
            <thead className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">Estimate</th>
                <th className="px-3 py-2 w-24 text-center">Qty bought</th>
                <th className="px-3 py-2 w-40 text-right">Paid for the line ({req.currency})</th>
                <th className="px-3 py-2 text-right">Per unit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {req.items.map((it) => {
                const l = lines[it.id] ?? { paid: '', qty: '' };
                const paid = Number(toMinorStr(l.paid, req.currency) ?? 0);
                const qty = Number(l.qty) || 0;
                const est = Number(it.totalEstimatedMinor);
                const delta = est ? Math.round(((paid - est) / est) * 100) : null;
                return (
                  <tr key={it.id}>
                    <td className="px-3 py-2 font-medium text-fg">
                      {it.itemName}
                      <span className="ml-1 text-fg-subtle">· {approvedQty(it)} {it.unit.toLowerCase()} approved</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-fg-muted">{money(it.totalEstimatedMinor, req.currency)}</td>
                    <td className="px-3 py-1.5">
                      <input
                        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-center font-mono"
                        inputMode="numeric"
                        value={l.qty}
                        onChange={(e) => setLines((s) => ({ ...s, [it.id]: { ...l, qty: e.target.value.replace(/\D/g, '') } }))}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-right font-mono"
                        inputMode="decimal"
                        placeholder="0"
                        value={l.paid}
                        onChange={(e) => setLines((s) => ({ ...s, [it.id]: { ...l, paid: e.target.value } }))}
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {qty && paid ? money(Math.round(paid / qty), req.currency) : '—'}
                      {delta !== null && paid > 0 && delta !== 0 && (
                        <span className={`ml-1 text-[10.5px] ${delta > 0 ? 'text-danger' : 'text-success'}`}>
                          {delta > 0 ? '+' : ''}
                          {delta}%
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={`text-right text-[12px] ${diff > 0n ? 'text-danger' : 'text-fg-muted'}`}>
          Estimate {money(estimate, req.currency)} · Paid {money(total, req.currency)}
          {diff !== 0n && ` · ${diff > 0n ? 'over' : 'under'} by ${money(diff < 0n ? -diff : diff, req.currency)}`}
        </p>
      </div>
    </Dialog>
  );
}

const PAY_METHODS = [
  ['CASH', 'Cash'],
  ['MOMO_MTN', 'MTN Mobile Money'],
  ['MOMO_AIRTEL', 'Airtel Money'],
  ['BANK_TRANSFER', 'Bank transfer'],
  ['CARD', 'Card'],
  ['CHEQUE', 'Cheque'],
] as const;

export function ReceiveDialog({ req, onClose, onDone }: { req: RequisitionDTO | null; onClose: () => void; onDone: (r: RequisitionDTO) => void }) {
  const qc = useQueryClient();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [createExpense, setCreateExpense] = useState(true);
  const [paymentStatus, setPaymentStatus] = useState<'PAID' | 'UNPAID'>('PAID');
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAY_METHODS)[number][0]>('CASH');

  useEffect(() => {
    if (!req) return;
    setQty(Object.fromEntries(req.items.map((it) => [it.id, String(approvedQty(it))])));
    setCreateExpense(!req.expenseId);
  }, [req]);

  const save = useMutation({
    mutationFn: () =>
      post<RequisitionDTO>(`/stock/requisitions/${req!.id}/receive`, {
        lines: req!.items.map((it) => ({ id: it.id, quantityReceived: Number(qty[it.id] ?? 0) || 0 })),
        createExpense,
        paymentStatus,
        paymentMethod,
      }),
    onSuccess: (r) => {
      toast.success(`${r.number}: received into the store${r.expenseId ? ' and recorded as an expense' : ''}`);
      qc.invalidateQueries({ queryKey: ['requisitions'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
      onDone(r);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not receive the goods'),
  });

  if (!req) return null;
  const paidKnown = req.totalActualMinor != null;
  const short = req.items.filter((it) => (Number(qty[it.id] ?? 0) || 0) < approvedQty(it));

  return (
    <Dialog
      open={!!req}
      onClose={onClose}
      size="lg"
      title={`Receive into the store · ${req.number}`}
      description="Count what actually arrived. Items linked to the store go in at the price paid, so stock value and food cost stay true."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<PackageCheck className="size-3.5" />} loading={save.isPending} onClick={() => save.mutate()}>
            Receive into stock
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-xs">
        {!paidKnown && (
          <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-[12px]">
            The actual price was not recorded, so the estimate ({money(req.totalEstimatedMinor, req.currency)}) will be used. Record the purchase first for true costs.
          </p>
        )}
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-left">
            <thead className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-center">Approved</th>
                <th className="px-3 py-2 text-right">Paid</th>
                <th className="px-3 py-2 w-28 text-center">Arrived</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {req.items.map((it) => (
                <tr key={it.id}>
                  <td className="px-3 py-2 font-medium text-fg">
                    {it.itemName}
                    {!it.inventoryItemId && <span className="ml-1 text-[10.5px] text-fg-subtle">(not a store item — not stocked)</span>}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    {approvedQty(it)} {it.unit.toLowerCase()}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-fg-muted">{money(it.actualTotalMinor ?? it.totalEstimatedMinor, req.currency)}</td>
                  <td className="px-3 py-1.5">
                    <input
                      className="h-8 w-full rounded-md border border-line bg-surface px-2 text-center font-mono"
                      inputMode="numeric"
                      value={qty[it.id] ?? ''}
                      onChange={(e) => setQty((s) => ({ ...s, [it.id]: e.target.value.replace(/\D/g, '') }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {short.length > 0 && (
          <p className="text-[12px] text-danger">
            Short delivery: {short.map((it) => `${it.itemName} (${Number(qty[it.id] ?? 0) || 0} of ${approvedQty(it)})`).join(', ')}. The price paid is spread over what arrived, so the unit cost goes up.
          </p>
        )}
        <div className="grid gap-3 rounded-lg border border-line bg-surface-2/40 p-3">
          <Switch
            checked={createExpense}
            onChange={setCreateExpense}
            disabled={!!req.expenseId}
            label={req.expenseId ? 'Already recorded as an expense' : 'Record the money as an expense'}
            hint="Files it under cost of food / drinks / supplies for this department, so the books match the store."
          />
          {createExpense && !req.expenseId && (
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectInput label="Payment" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as 'PAID' | 'UNPAID')}>
                <option value="PAID">Paid</option>
                <option value="UNPAID">Not paid yet (owed to supplier)</option>
              </SelectInput>
              <SelectInput label="Paid by" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}>
                {PAY_METHODS.map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
