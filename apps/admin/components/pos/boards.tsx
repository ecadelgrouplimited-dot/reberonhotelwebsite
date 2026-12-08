'use client';
import { useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Ban,
  BellRing,
  ChefHat,
  CircleCheckBig,
  CreditCard,
  Edit3,
  FileText,
  Flame,
  Lock,
  PlusCircle,
  Printer,
  Receipt,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { PosOrderDTO, PosOrderStatus, PosOutletDTO, PosTicketDTO } from '@reberon/contracts';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/bits';
import { printDocument } from '@/components/documents/documents-panel';
import { AgeBadge, printPosSlip } from './pos-kit';
import { payLabel } from './split-pay';

const NEXT_STATUS: Partial<Record<PosOrderStatus, { to: PosOrderStatus; label: string }>> = {
  PENDING: { to: 'PREPARING', label: 'Start' },
  PREPARING: { to: 'READY', label: 'Ready' },
  READY: { to: 'COMPLETED', label: 'Served' },
};

const STATUS_LABEL: Record<PosOrderStatus, string> = {
  PENDING: 'New',
  PREPARING: 'Cooking',
  READY: 'Ready',
  COMPLETED: 'Served',
  CANCELLED: 'Void',
};

const STATUS_TONE: Record<PosOrderStatus, 'amber' | 'blue' | 'green' | 'neutral' | 'red'> = {
  PENDING: 'amber',
  PREPARING: 'blue',
  READY: 'green',
  COMPLETED: 'neutral',
  CANCELLED: 'red',
};

const COLUMNS: { status: PosOrderStatus; title: string; icon: typeof Flame; head: string }[] = [
  { status: 'PENDING', title: 'New', icon: BellRing, head: 'border-t-amber-500' },
  { status: 'PREPARING', title: 'Cooking', icon: Flame, head: 'border-t-sky-500' },
  { status: 'READY', title: 'Ready to serve', icon: CircleCheckBig, head: 'border-t-emerald-500' },
];

/** One kitchen/bar ticket on the board, with the bill it belongs to. */
export interface KitchenCard {
  order: PosOrderDTO;
  ticket: PosTicketDTO;
}

const kampalaDay = (iso: string | number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(iso));
/** "Tue 9 Dec, 14:05" — every ticket and bill says when it was made, not only how long ago. */
export const stamp = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Kampala',
      }).format(new Date(iso))
    : '';

type DayFilter = 'ALL' | 'TODAY' | 'YESTERDAY' | 'OLDER';

const clock = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso)) : '');

/**
 * Kitchen display: one card per ticket (KOT) — each round a table orders is its own ticket, cooked
 * and signed off on its own — one column per stage, oldest first, one tap moves a ticket on.
 */
export function KitchenBoard({
  cards,
  outlets,
  now,
  targetOf,
  onAdvance,
  onAddItems,
  busyId,
  onClear,
  clearing = false,
}: {
  cards: KitchenCard[];
  outlets: PosOutletDTO[];
  now: number;
  targetOf: (o: PosOrderDTO) => number;
  onAdvance: (ticketId: string, status: PosOrderStatus) => void;
  /** Add a round (a drink, a plate…) to this bill from this screen */
  onAddItems: (o: PosOrderDTO) => void;
  busyId: string | null;
  /** Managers: mark these tickets served without cooking them (left-over tickets from earlier days). */
  onClear?: (ticketIds: string[]) => void;
  clearing?: boolean;
}) {
  const [outletId, setOutletId] = useState('ALL');
  const [day, setDay] = useState<DayFilter>('ALL');
  const [q, setQ] = useState('');
  const [item, setItem] = useState<string | null>(null);
  // Newest first by default, so the ticket just sent is at the top; the kitchen can flip to oldest first.
  const [newestFirst, setNewestFirst] = useState(true);
  const today = kampalaDay(now);
  const yesterday = kampalaDay(now - 86_400_000);
  const dayOf = (c: KitchenCard): Exclude<DayFilter, 'ALL'> => {
    const d = kampalaDay(c.ticket.createdAt);
    return d === today ? 'TODAY' : d === yesterday ? 'YESTERDAY' : 'OLDER';
  };
  const linesOf = (c: KitchenCard) => c.order.items.filter((it) => c.ticket.itemIds.includes(it.id));
  const byStation = cards.filter((c) => outletId === 'ALL' || c.ticket.outletId === outletId);
  const byDay = byStation.filter((c) => day === 'ALL' || dayOf(c) === day);
  const needle = q.trim().toLowerCase();
  const bySearch = needle
    ? byDay.filter((c) =>
        [c.order.tableOrRoom, c.order.orderNumber, c.order.servedByName, c.order.customerName, `kot ${c.ticket.seq}`, ...linesOf(c).map((l) => l.itemName)]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(needle)),
      )
    : byDay;
  // How many of each item the visible tickets ask for — "12 × Rolex" — and a tap shows only those.
  const itemTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of bySearch) for (const l of linesOf(c)) map.set(l.itemName, (map.get(l.itemName) ?? 0) + l.quantity);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [bySearch]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = bySearch
    .filter((c) => !item || linesOf(c).some((l) => l.itemName === item))
    .sort((a, b) => (Date.parse(a.ticket.createdAt) - Date.parse(b.ticket.createdAt)) * (newestFirst ? -1 : 1));
  const dayCount = (d: DayFilter) => byStation.filter((c) => d === 'ALL' || dayOf(c) === d).length;
  const stale = byStation.filter((c) => dayOf(c) !== 'TODAY');

  return (
    <div className="space-y-3">
      {outlets.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {[{ id: 'ALL', name: 'All stations' }, ...outlets].map((o) => {
            const count = cards.filter((x) => o.id === 'ALL' || x.ticket.outletId === o.id).length;
            return (
              <button
                key={o.id}
                type="button"
                onClick={() => setOutletId(o.id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition',
                  outletId === o.id ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:text-fg',
                )}
              >
                {o.name}
                <span className="rounded-full bg-black/10 px-1.5 text-[10.5px] tabular dark:bg-white/15">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Item, table, bill or waiter…"
            className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-7 text-[12.5px] outline-none focus:border-fg"
            aria-label="Search tickets"
          />
          {q && (
            <button type="button" onClick={() => setQ('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-subtle hover:text-fg" aria-label="Clear search">
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[12px] font-semibold">
          {(
            [
              ['ALL', 'All'],
              ['TODAY', 'Today'],
              ['YESTERDAY', 'Yesterday'],
              ['OLDER', 'Older'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setDay(id)}
              className={cn('rounded-md px-2.5 py-1 transition', day === id ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}
            >
              {label} <span className="tabular opacity-70">{dayCount(id)}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setNewestFirst((v) => !v)}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-fg-muted hover:text-fg"
          title="Change the order of the tickets in each column"
        >
          {newestFirst ? <ArrowDownWideNarrow className="size-3.5" /> : <ArrowUpNarrowWide className="size-3.5" />}
          {newestFirst ? 'Newest first' : 'Oldest first'}
        </button>
        {onClear && stale.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto"
            loading={clearing}
            icon={<Trash2 className="size-3.5" />}
            onClick={() => onClear(stale.map((c) => c.ticket.id))}
            title="Tickets from before today are almost always already served. Mark them served so the board shows only today's work. Bills are not touched."
          >
            Clear {stale.length} old ticket{stale.length === 1 ? '' : 's'}
          </Button>
        )}
      </div>

      {itemTotals.length > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">To make</span>
          {itemTotals.slice(0, 16).map(([name, qty]) => (
            <button
              key={name}
              type="button"
              onClick={() => setItem(item === name ? null : name)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold transition',
                item === name ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:text-fg',
              )}
            >
              <span className="font-mono font-bold tabular">{qty}×</span> {name}
            </button>
          ))}
          {item && (
            <button type="button" onClick={() => setItem(null)} className="text-[11.5px] font-semibold text-fg-subtle underline hover:text-fg">
              Show all
            </button>
          )}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = shown.filter((c) => c.ticket.status === col.status);
          const Icon = col.icon;
          return (
            <section key={col.status} className={cn('min-w-0 rounded-2xl border border-line border-t-4 bg-surface-2/40 p-2.5', col.head)}>
              <header className="mb-2 flex items-center justify-between px-1">
                <h3 className="flex items-center gap-1.5 text-[12.5px] font-bold">
                  <Icon className="size-4" /> {col.title}
                </h3>
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold tabular">{list.length}</span>
              </header>
              {list.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-3 py-8 text-center text-[12px] text-fg-subtle">
                  {needle || item || day !== 'ALL' ? 'No tickets match.' : col.status === 'PENDING' ? 'No new tickets — kitchen is calm.' : 'Nothing here.'}
                </p>
              ) : (
                <div className="grid gap-2">
                  {list.map(({ order: o, ticket: t }) => {
                    const next = NEXT_STATUS[t.status];
                    const lines = o.items.filter((it) => t.itemIds.includes(it.id));
                    const many = o.tickets.length > 1;
                    return (
                      <article key={t.id} className="fade-in rounded-xl border border-line bg-surface p-2.5 shadow-2xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 truncate text-[15px] font-extrabold leading-tight">
                              {o.tableOrRoom || 'Counter'}
                              <span className="rounded-md bg-fg px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-bg">KOT {t.seq}</span>
                              {t.round > 1 && <span className="rounded-md bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold text-accent">Round {t.round}</span>}
                            </p>
                            <p
                              className={cn('text-[11px] font-semibold', dayOf({ order: o, ticket: t }) === 'TODAY' ? 'text-fg-muted' : 'text-warning')}
                              title="When this ticket was ordered (Kampala time)"
                            >
                              {stamp(t.createdAt)}
                            </p>
                            <p className="truncate text-[11px] text-fg-subtle">
                              {o.orderNumber} · {t.outletName} · {o.servedByName || 'Staff'}
                              {t.sentByName && t.sentByName !== o.servedByName ? ` · sent by ${t.sentByName}` : ''}
                            </p>
                          </div>
                          <AgeBadge iso={t.createdAt} now={now} target={targetOf(o)} />
                        </div>
                        <ul className="mt-2 grid gap-1 text-[13px]">
                          {lines.map((it) => (
                            <li key={it.id}>
                              <span className="mr-1.5 inline-block min-w-7 rounded bg-fg px-1.5 text-center font-mono text-[12px] font-bold text-bg">
                                {it.quantity}
                              </span>
                              <span className="font-semibold">{it.itemName}</span>
                              <span className="float-right ml-2 font-mono text-[11.5px] text-fg-muted tabular">{money(it.totalMinor, o.currency)}</span>
                              {it.notes && (
                                <span className="mt-0.5 block pl-9 text-[11.5px] font-semibold text-warning">↳ {it.notes}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                        {o.notes && t.seq === 1 && (
                          <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11.5px] font-medium text-warning">
                            {o.notes}
                          </p>
                        )}
                        {(t.startedByName || t.readyByName) && (
                          <p className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-fg-muted">
                            <ChefHat className="size-3.5" />
                            {t.startedByName && `Cooking: ${t.startedByName} · ${clock(t.startedAt)}`}
                            {t.readyByName && ` · Ready: ${t.readyByName} · ${clock(t.readyAt)}`}
                          </p>
                        )}
                        {many && (
                          <p className="mt-1 text-[10.5px] text-fg-subtle">
                            Same table, other tickets: {o.tickets.filter((x) => x.id !== t.id).map((x) => `KOT ${x.seq} ${STATUS_LABEL[x.status].toLowerCase()}`).join(' · ')}
                          </p>
                        )}
                        <div className="mt-2.5 flex items-center gap-1.5">
                          {next && (
                            <Button
                              size="touch"
                              variant={t.status === 'READY' ? 'dark' : 'primary'}
                              className="flex-1"
                              loading={busyId === t.id}
                              onClick={() => onAdvance(t.id, next.to)}
                            >
                              {next.label}
                            </Button>
                          )}
                          <Button size="touch" variant="secondary" icon={<PlusCircle className="size-3.5" />} onClick={() => onAddItems(o)} title="Add a drink or another item to this bill (a new ticket)">
                            Add
                          </Button>
                          <Button
                            size="touch"
                            variant="secondary"
                            icon={<Printer className="size-3.5" />}
                            onClick={() => printPosSlip(o.id, 'KOT', t.id)}
                            title={`Print KOT ${t.seq}`}
                          >
                            KOT
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** A bill as the waiter sees it: where, how long, how much, and what to do next. */
export function BillCard({
  order: o,
  now,
  canModify = true,
  onCharge,
  onRound,
  onEdit,
  onVoid,
}: {
  order: PosOrderDTO;
  now: number;
  /** False when another staff member owns this unpaid bill and the viewer is not a manager. */
  canModify?: boolean;
  onCharge: () => void;
  onRound: () => void;
  onEdit: () => void;
  onVoid: () => void;
}) {
  const open = !o.isSettled && o.status !== 'CANCELLED';
  const count = o.items.reduce((a, i) => a + i.quantity, 0);
  return (
    <article
      className={cn(
        'card flex flex-col p-3 transition',
        open && 'border-amber-500/45',
        o.status === 'READY' && open && 'border-emerald-500/60 ring-1 ring-emerald-500/30',
        o.status === 'CANCELLED' && 'opacity-60',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-extrabold leading-tight">{o.tableOrRoom || 'Counter'}</p>
          <p className="truncate text-[11.5px] text-fg-muted">
            {o.customerName || 'Walk-in'} · {o.servedByName || 'Staff'}
          </p>
          <p className="truncate text-[11px] text-fg-subtle" title="Opened · paid (Kampala time)">
            {stamp(o.createdAt)}
            {o.settledAt && ` · paid ${kampalaDay(o.settledAt) === kampalaDay(o.createdAt) ? clock(o.settledAt) : stamp(o.settledAt)}`}
          </p>
        </div>
        {open ? (
          <AgeBadge iso={o.createdAt} now={now} target={45} />
        ) : (
          <Pill tone={o.status === 'CANCELLED' ? 'red' : 'green'} dot>
            {o.status === 'CANCELLED' ? 'Void' : `Paid · ${payLabel(o)}`}
          </Pill>
        )}
      </div>

      <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-subtle">
        <span className="shrink-0 whitespace-nowrap font-mono font-semibold">{o.orderNumber}</span>
        <span>·</span>
        <span className="min-w-0 truncate">{o.outletName}</span>
        {o.status !== 'COMPLETED' && o.status !== 'CANCELLED' && (
          <Pill tone={STATUS_TONE[o.status]} dot className="ml-auto shrink-0">
            {o.status === 'READY' ? (
              <>
                <UtensilsCrossed className="size-3" /> Ready
              </>
            ) : o.status === 'PREPARING' ? (
              <>
                <ChefHat className="size-3" /> Cooking
              </>
            ) : (
              STATUS_LABEL[o.status]
            )}
          </Pill>
        )}
      </div>

      <ul className="my-2 grid flex-1 content-start gap-1 border-y border-line/70 py-1.5 text-xs">
        {o.items.slice(0, 5).map((it) => (
          <li key={it.id} className="flex items-start justify-between gap-2">
            <span className="min-w-0">
              <span className="mr-1 font-mono font-bold">{it.quantity}×</span>
              {it.itemName}
              {it.notes && <span className="text-warning"> · {it.notes}</span>}
            </span>
            <span className="shrink-0 font-mono text-[11px] text-fg-muted tabular">{money(it.totalMinor, o.currency)}</span>
          </li>
        ))}
        {o.items.length > 5 && <li className="text-[11px] text-fg-subtle">+ {o.items.length - 5} more lines</li>}
      </ul>

      <div className="flex items-end justify-between">
        <span className="text-[11px] text-fg-muted">
          {count} item{count === 1 ? '' : 's'}
          {o.discountMinor !== '0' && ` · −${money(o.discountMinor, o.currency)}`}
        </span>
        <span className="font-display text-lg font-extrabold tabular">{money(o.totalMinor, o.currency)}</span>
      </div>

      {open ? (
        <>
          {canModify ? (
            <div className="mt-2.5 grid grid-cols-[1fr_auto_auto] gap-1.5">
              <Button size="touch" variant="primary" icon={<CreditCard className="size-3.5" />} onClick={onCharge}>
                Charge
              </Button>
              <Button size="touch" variant="secondary" icon={<PlusCircle className="size-3.5" />} onClick={onRound} title="Add a round">
                Round
              </Button>
              <Button size="touch" variant="secondary" icon={<Edit3 className="size-3.5" />} onClick={onEdit} title="Edit bill" aria-label="Edit bill" />
            </div>
          ) : (
            <div className="mt-2.5 space-y-1.5">
              <div className="grid grid-cols-[1fr_auto] gap-1.5">
                <Button size="touch" variant="primary" icon={<CreditCard className="size-3.5" />} onClick={onCharge}>
                  Charge
                </Button>
                <Button size="touch" variant="secondary" icon={<PlusCircle className="size-3.5" />} onClick={onRound} title="Add a round">
                  Round
                </Button>
              </div>
              <p className="flex items-center gap-1 rounded-lg border border-line bg-surface-2/60 px-2 py-1 text-[10.5px] text-fg-muted">
                <Lock className="size-3 shrink-0" />
                <span className="truncate">Owned by {o.servedByName || 'another server'} · handover to edit</span>
              </p>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between">
            <div className="flex gap-1">
              <SlipButton onClick={() => printPosSlip(o.id, 'BILL')} icon={FileText} label="Bill" />
              <SlipButton onClick={() => printPosSlip(o.id, 'KOT')} icon={Printer} label="KOT" />
            </div>
            {canModify && (
              <button
                type="button"
                onClick={onVoid}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-subtle hover:text-danger"
              >
                <Ban className="size-3" /> Void
              </button>
            )}
          </div>
        </>
      ) : (
        o.status !== 'CANCELLED' && (
          <div className="mt-2.5 flex gap-1">
            {o.documentId && (
              <SlipButton onClick={() => printDocument(o.documentId!, '80MM')} icon={Receipt} label="Receipt" />
            )}
            <SlipButton onClick={() => printPosSlip(o.id, 'BILL')} icon={FileText} label="Bill" />
          </div>
        )
      )}
    </article>
  );
}

function SlipButton({ onClick, icon: Icon, label }: { onClick: () => void; icon: typeof Printer; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2/60 px-2 py-1 text-[11px] font-semibold text-fg-muted hover:border-line-strong hover:text-fg"
    >
      <Icon className="size-3" /> {label}
    </button>
  );
}
