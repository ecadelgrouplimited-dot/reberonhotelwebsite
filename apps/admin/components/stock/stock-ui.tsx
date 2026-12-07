'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bot, Plus, Send, Sparkles, Trash2, User } from 'lucide-react';
import {
  WASTE_REASONS,
  WASTE_REASON_LABEL,
  type InventoryItemDTO,
  type ItemStoryDTO,
  type MenuRecipeDTO,
  type StockAskResultDTO,
  type StockReconDTO,
  type StockReconItemDTO,
  type StockSummaryDTO,
} from '@reberon/contracts';
import { ApiError, get, post, put } from '@/lib/api';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { escapeHtml, printDocument } from '@/lib/print';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Pill, Skeleton } from '@/components/ui/bits';
import { SelectInput, TextInput } from '@/components/ui/field';
import { DataTable, fmtDay, mm } from '@/components/reports/finance-ui';
import { useItemCategories } from '@/components/stock/pickers';

/* ───────── shared formatting ───────── */

/** Used-up stock: everything but linen and fixed assets (custom categories included, ADR-088). */
export const isConsumed = (category: string) => !['LINEN_GYM', 'LINEN_ROOM', 'FIXED_ASSET'].includes(category);

export const STATUS: Record<StockReconItemDTO['status'], { label: string; tone: 'red' | 'amber' | 'green' | 'neutral' }> = {
  PROBLEM: { label: 'Problem', tone: 'red' },
  WATCH: { label: 'Watch', tone: 'amber' },
  OK: { label: 'OK', tone: 'green' },
  NO_DATA: { label: 'No activity', tone: 'neutral' },
};

const unitWord = (u: string) => u.toLowerCase().replace(/_/g, ' ');
const plural = (w: string, n: number) => (n === 1 || /s$/.test(w) ? w : `${w}s`);

/** "300 kg (3 bags)" */
export function qty(n: number, unit: string, packUnit?: string | null, packSize?: number | null) {
  const v = `${n.toLocaleString('en-GB', { maximumFractionDigits: 3 })} ${unitWord(unit)}`;
  if (packUnit && packSize && Math.abs(n) >= packSize) {
    const packs = Math.round((n / packSize) * 10) / 10;
    return `${v} (${packs} ${plural(packUnit.toLowerCase(), packs)})`;
  }
  return v;
}

export const pct = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}%`);

/** **bold** and bullet lines from the analyst, nothing else (no HTML from the model is trusted). */
export function AnalystText({ text }: { text: string }) {
  return (
    <div className="grid gap-1 text-[13px] leading-relaxed">
      {text.split('\n').map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        const bullet = /^\s*([•\-*]|\d+\.)\s+/.test(line);
        const body = line.replace(/^\s*([•\-*])\s+/, '').replace(/^#+\s*/, '');
        const parts = body.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith('**') && p.endsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : <Fragment key={j}>{p}</Fragment>));
        return bullet ? (
          <div key={i} className="flex gap-2 pl-1">
            <span className="text-fg-subtle">•</span>
            <span>{parts}</span>
          </div>
        ) : (
          <p key={i}>{parts}</p>
        );
      })}
    </div>
  );
}

/* ───────── one item, its whole story ───────── */

function PriceLine({ points, currency }: { points: ItemStoryDTO['prices']; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return null;
  const vals = points.map((p) => Number(p.unitMinor));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const W = 520;
  const H = 110;
  const x = (i: number) => 12 + (i / (points.length - 1)) * (W - 24);
  const y = (v: number) => (max === min ? H / 2 : 10 + (1 - (v - min) / (max - min)) * (H - 30));
  const h = hover == null ? null : points[hover];
  return (
    <figure className="grid gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Price paid per unit over time" onMouseLeave={() => setHover(null)}>
        <polyline fill="none" stroke="var(--series, currentColor)" strokeWidth={2} points={vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
        {vals.map((v, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={x(i) - 14} y={0} width={28} height={H} fill="transparent" />
            <circle cx={x(i)} cy={y(v)} r={hover === i ? 5 : 3.5} fill="var(--series, currentColor)" />
          </g>
        ))}
        <text x={4} y={H - 4} className="fill-fg-subtle text-[10px]">{fmtDay(points[0]!.date)}</text>
        <text x={W - 4} y={H - 4} textAnchor="end" className="fill-fg-subtle text-[10px]">{fmtDay(points.at(-1)!.date)}</text>
      </svg>
      <figcaption className="text-[11px] text-fg-muted">
        {h ? `${fmtDay(h.date)}: ${money(h.unitMinor, currency)} per unit · ${h.quantity} bought for ${money(h.totalMinor, currency)}${h.supplierName ? ` from ${h.supplierName}` : ''}` : `Lowest ${money(min, currency)} · highest ${money(max, currency)} per unit. Hover a point for the purchase.`}
      </figcaption>
    </figure>
  );
}

const MOVE_LABEL: Record<string, string> = {
  STOCK_IN: 'Bought / received',
  ISSUE: 'Issued',
  ADJUSTMENT: 'Count',
  DAMAGED_LOST: 'Waste / loss',
  POS_SALE: 'Sold at the till',
  TRANSFER: 'Transfer',
  RETURN: 'Returned',
};

export function ItemDrawer({ itemId, from, to, onClose, onAsk }: { itemId: string | null; from: string; to: string; onClose: () => void; onAsk?: (itemId: string, name: string) => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['stock', 'story', itemId, from, to],
    queryFn: () => get<ItemStoryDTO>(`/stock/items/${itemId}/story?from=${from}&to=${to}`),
    enabled: !!itemId,
  });
  const i = data?.item;
  return (
    <Dialog open={!!itemId} onClose={onClose} drawer size="lg" title={i?.name ?? 'Stock item'} description={i ? `${i.sku} · ${i.department.replace(/_/g, ' ').toLowerCase()} · ${fmtDay(from)} – ${fmtDay(to)}` : undefined}>
      {isLoading || !data ? (
        <Skeleton className="h-80" />
      ) : (
        <div className="grid gap-4 text-xs">
          {i && (
            <>
              <div className="flex items-start gap-2 rounded-xl border border-line bg-surface-2/40 p-3">
                <Pill tone={STATUS[i.status].tone} dot>{STATUS[i.status].label}</Pill>
                <p className="text-[13px] leading-relaxed text-fg">{i.story}</p>
              </div>
              <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ['Opening', qty(i.opening, i.unit, i.packUnit, i.packSize)],
                  ['+ Bought', `${qty(i.received, i.unit, i.packUnit, i.packSize)} · ${money(i.receivedValueMinor, i.currency)}`],
                  ['Sales say used', qty(i.shouldUse, i.unit)],
                  ['− Waste', qty(i.wasted, i.unit)],
                  ['Should be left', qty(i.expectedClosing, i.unit, i.packUnit, i.packSize)],
                  [i.closingCounted ? 'Counted' : 'System says (not counted)', qty(i.closing, i.unit, i.packUnit, i.packSize)],
                  ['Gap (missing)', i.closingCounted ? `${qty(i.gap, i.unit)} · ${money(i.gapValueMinor, i.currency)}` : 'Count needed'],
                  ['Earned from it', money(i.revenueMinor, i.currency)],
                ].map(([k, v]) => (
                  <li key={k} className="rounded-lg border border-line bg-surface p-2.5">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">{k}</p>
                    <p className="mt-0.5 font-semibold tabular text-fg">{v}</p>
                  </li>
                ))}
              </ol>
              <p className="text-[11.5px] text-fg-muted">
                Average cost {money(i.avgCostMinor, i.currency)} per {unitWord(i.unit)}
                {i.price.changePercent != null && ` · price ${pct(i.price.changePercent)} on the previous period`}
                {i.daysOfCover != null && ` · about ${i.daysOfCover} day(s) of stock left at this pace`}
                {i.lastCountedAt && ` · last counted ${fmtDay(i.lastCountedAt.slice(0, 10))}`}
              </p>
            </>
          )}

          {data.prices.length > 0 && (
            <section className="grid gap-2">
              <h3 className="text-[13px] font-semibold">What we paid</h3>
              <PriceLine points={data.prices} currency={i?.currency ?? 'UGX'} />
              <DataTable
                head={['Date', 'Qty', 'Per unit', 'Paid', 'From', 'Ref']}
                rows={data.prices.slice().reverse().map((p) => [fmtDay(p.date), p.quantity, money(p.unitMinor, p.currency), money(p.totalMinor, p.currency), p.supplierName ?? '—', p.reference ?? ''])}
              />
            </section>
          )}

          {data.suppliers.length > 0 && (
            <section className="grid gap-2">
              <h3 className="text-[13px] font-semibold">Suppliers compared</h3>
              <DataTable
                head={['Supplier', 'Purchases', 'Qty', 'Average', 'Last price', 'Last bought']}
                rows={data.suppliers.map((s) => [s.name, s.purchases, s.quantity, money(s.avgUnitMinor, i?.currency ?? 'UGX'), money(s.lastUnitMinor, i?.currency ?? 'UGX'), fmtDay(s.lastAt.slice(0, 10))])}
              />
            </section>
          )}

          {i && i.menuItems.length > 0 && (
            <section className="grid gap-2">
              <h3 className="text-[13px] font-semibold">Used in</h3>
              <DataTable head={['Menu item', 'Sold', 'Per portion', 'Total']} rows={i.menuItems.map((m) => [m.name, m.sold, qty(m.perPortion, i.unit), qty(Math.round(m.sold * m.perPortion * 1000) / 1000, i.unit)])} />
            </section>
          )}

          <section className="grid gap-2">
            <h3 className="text-[13px] font-semibold">Every movement</h3>
            <DataTable
              empty="Nothing moved in this period."
              head={['When', 'What', 'Qty', 'Balance', 'Value', 'By / note']}
              rows={data.movements.map((mv) => [
                new Date(mv.at).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
                `${MOVE_LABEL[mv.type] ?? mv.type}${mv.reason && mv.reason !== 'COUNT' ? ` · ${WASTE_REASON_LABEL[mv.reason as keyof typeof WASTE_REASON_LABEL] ?? mv.reason}` : ''}`,
                mv.quantity,
                mv.balanceAfter,
                mv.costMinor ? money(mv.costMinor, i?.currency ?? 'UGX') : '',
                [mv.by, mv.reference, mv.notes].filter(Boolean).join(' · '),
              ])}
            />
          </section>

          {onAsk && i && (
            <Button variant="secondary" icon={<Sparkles className="size-3.5" />} onClick={() => onAsk(i.itemId, i.name)}>
              Ask Reberon Intelligence about {i.name}
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}

/* ───────── recipes ───────── */

type Line = { inventoryItemId: string; quantity: string; note: string };

export function RecipeDialog({ item, stock, onClose }: { item: MenuRecipeDTO | null; stock: InventoryItemDTO[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    if (item) setLines(item.lines.length ? item.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: String(l.quantity), note: l.note ?? '' })) : [{ inventoryItemId: '', quantity: '', note: '' }]);
  }, [item]);
  const usable = useMemo(() => stock.filter((s) => isConsumed(s.category)).sort((a, b) => a.name.localeCompare(b.name)), [stock]);
  const byId = useMemo(() => new Map(stock.map((s) => [s.id, s])), [stock]);

  const cost = lines.reduce((s, l) => {
    const it = byId.get(l.inventoryItemId);
    const q = Number(l.quantity);
    return it && q > 0 && it.currency === item?.currency ? s + Number(it.avgCostMinor) * q : s;
  }, 0);
  const price = Number(item?.priceMinor ?? 0);
  const fc = price ? Math.round((cost / price) * 1000) / 10 : null;

  const save = useMutation({
    mutationFn: () =>
      put<MenuRecipeDTO>(`/stock/menu/${item!.posItemId}/recipe`, {
        lines: lines.filter((l) => l.inventoryItemId && Number(l.quantity) > 0).map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: Number(l.quantity), note: l.note.trim() || undefined })),
      }),
    onSuccess: (r) => {
      toast.success(`Recipe saved · ${r.name} costs ${money(r.costMinor, r.currency)} a portion`);
      qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the recipe'),
  });

  if (!item) return null;
  return (
    <Dialog
      open={!!item}
      onClose={onClose}
      size="lg"
      title={`Recipe · ${item.name}`}
      description={`What one portion takes from the store. Sold at ${money(item.priceMinor, item.currency)} (${item.outletName}). Use decimals for part units, e.g. 0.25 kg.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save recipe</Button>
        </>
      }
    >
      <div className="grid gap-3 text-xs">
        {lines.map((l, idx) => {
          const it = byId.get(l.inventoryItemId);
          const q = Number(l.quantity);
          return (
            <div key={idx} className="grid grid-cols-[1fr_110px_1fr_auto] items-end gap-2">
              <SelectInput label={idx === 0 ? 'Stock item' : undefined} value={l.inventoryItemId} onChange={(e) => setLines((s) => s.map((x, j) => (j === idx ? { ...x, inventoryItemId: e.target.value } : x)))}>
                <option value="">— Choose —</option>
                {usable.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({unitWord(s.unit)}, {money(s.avgCostMinor, s.currency)})
                  </option>
                ))}
              </SelectInput>
              <TextInput label={idx === 0 ? 'Per portion' : undefined} inputMode="decimal" placeholder={it ? `0.25 ${unitWord(it.unit)}` : '0.25'} value={l.quantity} onChange={(e) => setLines((s) => s.map((x, j) => (j === idx ? { ...x, quantity: e.target.value.replace(/[^\d.]/g, '') } : x)))} />
              <TextInput label={idx === 0 ? 'Note' : undefined} placeholder={it && q > 0 ? `costs ${money(Math.round(Number(it.avgCostMinor) * q), it.currency)}` : 'optional'} value={l.note} onChange={(e) => setLines((s) => s.map((x, j) => (j === idx ? { ...x, note: e.target.value } : x)))} maxLength={120} />
              <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} aria-label="Remove line" onClick={() => setLines((s) => s.filter((_, j) => j !== idx))} />
            </div>
          );
        })}
        <div>
          <Button variant="secondary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setLines((s) => [...s, { inventoryItemId: '', quantity: '', note: '' }])}>
            Add ingredient
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-2/40 p-3 text-center">
          <div>
            <p className="text-[10.5px] font-semibold uppercase text-fg-subtle">Cost a portion</p>
            <p className="text-base font-bold tabular">{money(Math.round(cost), item.currency)}</p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase text-fg-subtle">Profit a portion</p>
            <p className="text-base font-bold tabular">{money(Math.round(price - cost), item.currency)}</p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase text-fg-subtle">Food cost</p>
            <p className={cn('text-base font-bold tabular', fc != null && fc > 40 && 'text-danger', fc != null && fc <= 35 && 'text-success')}>{fc == null ? '—' : `${fc}%`}</p>
          </div>
        </div>
        {fc != null && fc > 100 && (
          <p className="rounded-lg border border-danger/30 bg-danger/5 p-2.5 text-[12px] text-danger">
            One portion costs more than it sells for. Usually the quantity is a whole pack where a part was meant — e.g. 1 kg of coffee for a cup instead of about 0.018 kg.
          </p>
        )}
        <p className="text-[11px] text-fg-muted">
          A recipe of exactly one item at 1 unit (e.g. one bottle of Nile Special) also takes it off the store at the till. Part-unit recipes are reconciled from sales each night, so the counts tell you what really went.
        </p>
      </div>
    </Dialog>
  );
}

/* ───────── waste ───────── */

export function WasteDialog({ open, stock, onClose }: { open: boolean; stock: InventoryItemDTO[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState<(typeof WASTE_REASONS)[number]>('SPOILED');
  const [notes, setNotes] = useState('');
  useEffect(() => {
    if (open) {
      setItemId('');
      setQuantity('');
      setReason('SPOILED');
      setNotes('');
    }
  }, [open]);
  // Anything can be spoiled, broken or lost — linen and equipment too — so every item is listed,
  // under its category from Inventory → Categories.
  const { data: cats } = useItemCategories();
  const groups = useMemo(() => {
    const order = new Map((cats ?? []).map((c, i) => [c.code, { name: c.name, i }]));
    const by = new Map<string, InventoryItemDTO[]>();
    for (const s of stock) by.set(s.category, [...(by.get(s.category) ?? []), s]);
    return [...by]
      .map(([code, list]) => ({ code, name: order.get(code)?.name ?? code.replace(/_/g, ' '), i: order.get(code)?.i ?? 999, list: list.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.i - b.i || a.name.localeCompare(b.name));
  }, [stock, cats]);
  const it = stock.find((s) => s.id === itemId);
  const save = useMutation({
    mutationFn: () => post('/stock/waste', { itemId, quantity: Number(quantity), reason, notes: notes.trim() || undefined }),
    onSuccess: () => {
      toast.success(`Written off ${quantity} ${it ? unitWord(it.unit) : ''} of ${it?.name ?? 'stock'}`);
      qc.invalidateQueries({ queryKey: ['stock'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not record the waste'),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Record waste or loss"
      description="Spoiled, broken, staff meals, given free — recording it here means it is not counted as missing."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!itemId || !(Number(quantity) > 0)} onClick={() => save.mutate()}>
            Write off{it && Number(quantity) > 0 ? ` · ${money(Math.round(Number(it.avgCostMinor) * Number(quantity)), it.currency)}` : ''}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <SelectInput label="Item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">— Choose —</option>
          {groups.map((g) => (
            <optgroup key={g.code} label={`${g.name} (${g.list.length})`}>
              {g.list.map((s) => (
                <option key={s.id} value={s.id} disabled={s.onHand <= 0}>
                  {s.name} · {s.onHand > 0 ? `${s.onHand} ${unitWord(s.unit)} in store` : 'none in store'}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectInput>
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Quantity" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))} aside={it ? unitWord(it.unit) : undefined} />
          <SelectInput label="Why" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
            {WASTE_REASONS.map((r) => (
              <option key={r} value={r}>{WASTE_REASON_LABEL[r]}</option>
            ))}
          </SelectInput>
        </div>
        <TextInput label="Note" placeholder="e.g. fridge failed overnight" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
      </div>
    </Dialog>
  );
}

/* ───────── Reberon Intelligence ───────── */

type Msg = { role: 'user' | 'assistant'; content: string };

export function AskPanel({ from, to, recon, focus, onClearFocus }: { from: string; to: string; recon?: StockReconDTO; focus: { id: string; name: string } | null; onClearFocus: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [offline, setOffline] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs]);

  const ask = useMutation({
    mutationFn: (question: string) => post<StockAskResultDTO>('/stock/ask', { question, from, to, history: msgs.slice(-10), itemId: focus?.id }),
    onSuccess: (r, question) => {
      if (!r.configured) return setOffline(r.answer);
      setMsgs((s) => [...s, { role: 'user', content: question }, { role: 'assistant', content: r.answer }]);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Reberon Intelligence did not answer'),
  });

  const top = recon?.items.find((i) => i.status === 'PROBLEM');
  const jump = recon?.items.filter((i) => (i.price.changePercent ?? 0) > 0).sort((a, b) => (b.price.changePercent ?? 0) - (a.price.changePercent ?? 0))[0];
  const suggestions = [
    'Where are we losing money on stock this period?',
    top ? `Why is ${top.name} short, and what should I check?` : 'Which items should I count first?',
    jump ? `Why did ${jump.name} cost more, and is the menu price still right?` : 'Are we paying more for anything than before?',
    'Which menu items make the least profit, and what should we change?',
    'What should we buy this week, and how much?',
    'Compare this period with the previous one in plain words.',
  ];
  const send = (text: string) => {
    const t = text.trim();
    if (t.length < 3 || ask.isPending) return;
    setQ('');
    ask.mutate(t);
  };

  return (
    <div className="card grid gap-3 p-4">
      <div className="-m-4 mb-0 flex flex-wrap items-center justify-between gap-3 rounded-t-[inherit] border-b border-line bg-gradient-to-r from-accent/10 via-accent/5 to-transparent p-4">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-white shadow-sm"><Sparkles className="size-5" /></span>
          <div>
            <h2 className="text-sm font-semibold">Reberon Intelligence</h2>
            <p className="text-[12px] text-fg-muted">
              Reads this period’s figures ({fmtDay(from)} – {fmtDay(to)}) and explains them in plain words. It suggests; it never changes anything. No guest details are sent.
            </p>
          </div>
        </div>
        {focus && (
          <button type="button" onClick={onClearFocus} className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px]">
            Focused on {focus.name} ✕
          </button>
        )}
      </div>
      {offline && <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-[12px]">{offline}</p>}
      <div className="grid max-h-[55vh] min-h-40 gap-3 overflow-y-auto rounded-lg border border-line bg-surface-2/30 p-3">
        {!msgs.length && <p className="text-[12px] text-fg-muted">Tap a question below or type your own — e.g. “we bought 2 bags of Irish, where did they go?”</p>}
        {msgs.map((m, i) => (
          <div key={i} className={cn('flex gap-2', m.role === 'user' && 'flex-row-reverse')}>
            <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-full', m.role === 'user' ? 'bg-fg text-bg' : 'bg-surface border border-line')}>{m.role === 'user' ? <User className="size-3.5" /> : <Bot className="size-3.5" />}</span>
            <div className={cn('max-w-[85%] rounded-xl px-3 py-2', m.role === 'user' ? 'bg-fg text-bg text-[13px]' : 'border border-line bg-surface')}>{m.role === 'user' ? m.content : <AnalystText text={m.content} />}</div>
          </div>
        ))}
        {ask.isPending && <p className="animate-pulse text-[12px] text-fg-muted">Reberon Intelligence is reading the figures…</p>}
        <div ref={end} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((s) => (
          <button key={s} type="button" disabled={ask.isPending} onClick={() => send(s)} className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-fg-muted hover:border-line-strong hover:text-fg disabled:opacity-50">
            {s}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about stock, prices, waste, margins…" maxLength={1000} className="h-9 flex-1 rounded-lg border border-line bg-surface px-3 text-[13px]" />
        <Button type="submit" variant="primary" icon={<Send className="size-3.5" />} loading={ask.isPending} disabled={q.trim().length < 3}>
          Ask
        </Button>
        {msgs.length > 0 && (
          <Button type="button" variant="ghost" onClick={() => setMsgs([])}>
            New chat
          </Button>
        )}
      </form>
    </div>
  );
}

/* ───────── the printed report ───────── */

const t = (head: string[], rows: (string | number)[][], right = 1) =>
  rows.length
    ? `<table class="rb-table"><thead><tr>${head.map((h, i) => `<th style="text-align:${i >= right ? 'right' : 'left'}">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c, i) => `<td style="text-align:${i >= right ? 'right' : 'left'}">${escapeHtml(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '<p><i>Nothing in this period.</i></p>';

const h2 = (s: string) => `<h2 style="margin:18px 0 6px;font-size:14px">${escapeHtml(s)}</h2>`;

export async function printStockReport(r: StockReconDTO, opts: { department?: string; withSummary: boolean }) {
  let summary: StockSummaryDTO | null = null;
  if (opts.withSummary) {
    try {
      summary = await post<StockSummaryDTO>('/stock/summary', { from: r.from, to: r.to });
    } catch {
      summary = null;
    }
  }
  const T = r.totals;
  const active = r.items.filter((i) => i.status !== 'NO_DATA');
  const attention = active.filter((i) => i.status === 'PROBLEM' || i.status === 'WATCH');
  const priced = active.filter((i) => i.price.avg).sort((a, b) => (b.price.changePercent ?? -999) - (a.price.changePercent ?? -999));
  const html = [
    summary
      ? `<div style="border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;margin-bottom:10px;white-space:pre-wrap;font-size:12px;line-height:1.5">${escapeHtml(summary.text.replace(/\*\*/g, ''))}<div style="margin-top:6px;font-size:9.5px;color:#64748b">${summary.model ? `Written by ${escapeHtml(summary.model)} from the figures below.` : 'Written from the figures below.'}</div></div>`
      : '',
    h2('Key figures'),
    t(
      ['Figure', 'Amount'],
      [
        ['Stock in the store now (at average cost)', mm(T.stockValue)],
        ['Bought in the period', mm(T.purchases)],
        ['Sales should have used (recipes)', mm(T.shouldUseValue)],
        ['Written off as waste', mm(T.wasteValue)],
        ['Missing — not explained by sales or waste', mm(T.gapValue)],
        ['Earned from menu items with recipes', mm(T.menuRevenue)],
        ['Food & drink cost %', T.foodCostPercent == null ? '—' : `${T.foodCostPercent}%`],
        ['Items at or below reorder level', T.itemsToReorder],
        ['Menu items sold without a recipe', T.menuItemsWithoutRecipe],
      ],
    ),
    attention.length ? h2('Needs attention') + t(['Item', 'Status', 'What happened'], attention.map((i) => [i.name, STATUS[i.status].label, i.story]), 9) : '',
    h2('Stock reconciliation'),
    t(
      ['Item', 'Opening', 'Bought', 'Sales say used', 'Waste', 'Should be left', 'Closing', 'Gap', 'Gap value', 'Avg cost', 'Status'],
      active.map((i) => [
        i.name,
        qty(i.opening, i.unit),
        qty(i.received, i.unit, i.packUnit, i.packSize),
        qty(i.shouldUse, i.unit),
        qty(i.wasted, i.unit),
        qty(i.expectedClosing, i.unit),
        `${qty(i.closing, i.unit)}${i.closingCounted ? ' ✓' : ' (est.)'}`,
        i.closingCounted ? qty(i.gap, i.unit) : 'count',
        i.closingCounted ? money(i.gapValueMinor, i.currency) : '—',
        money(i.avgCostMinor, i.currency),
        STATUS[i.status].label,
      ]),
    ),
    '<p style="font-size:9.5px;color:#64748b">✓ = counted in the period. “est.” = the system’s figure; count the store before drawing conclusions. Gap = actually used − sales say used (positive means missing).</p>',
    priced.length ? h2('Prices paid') + t(['Item', 'Lowest', 'Highest', 'Average', 'Previous period', 'Change'], priced.map((i) => [i.name, money(i.price.min!, i.currency), money(i.price.max!, i.currency), money(i.price.avg!, i.currency), i.price.previousAvg ? money(i.price.previousAvg, i.currency) : '—', pct(i.price.changePercent)])) : '',
    r.menu.length ? h2('Menu margins') + t(['Menu item', 'Outlet', 'Sold', 'Revenue', 'Recipe cost', 'Margin', 'Food cost'], r.menu.map((m) => [m.name, m.outletName, m.sold, money(m.revenueMinor, m.currency), m.hasRecipe ? money(m.costMinor, m.currency) : 'no recipe', m.hasRecipe ? money(m.marginMinor, m.currency) : '—', m.foodCostPercent == null ? '—' : `${m.foodCostPercent}%`]), 2) : '',
    r.insights.length ? h2('Findings') + t(['', 'Finding', 'Detail'], r.insights.map((i) => [({ BAD: 'Act', WARN: 'Watch', INFO: 'Note' } as const)[i.severity], i.title, i.detail]), 9) : '',
  ].join('');
  await printDocument({
    title: 'Stock & cost report',
    subtitle: `${fmtDay(r.from)} – ${fmtDay(r.to)} ${r.to.slice(0, 4)}`,
    meta: opts.department ? [['Department', opts.department.replace(/_/g, ' ').toLowerCase()]] : [],
    html,
    orientation: 'landscape',
    filename: `reberon-stock-report-${r.from}-to-${r.to}`,
  });
}

export function Explain({ children }: { children: ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-fg-muted">{children}</p>;
}
