import { SALES_DEPTS, type SalesDept, type SalesLedgerDTO, type SalesPay, type SalesRowDTO } from '@reberon/contracts';
import { m, type Cell, type Column, type ExportSpec } from '@/lib/export';

/**
 * The sales ledger's tables. Each view is built once, as columns and cells, and used for both
 * the screen and the exports, so a file always says exactly what the screen said.
 * A view covers one currency: UGX and USD are never added together.
 */
export type Cur = 'UGX' | 'USD';
export type ViewKey = 'items' | 'departments' | 'lines' | 'bills' | 'days' | 'staff' | 'pay' | 'movers' | 'unsold' | 'unpaid' | 'reconcile';
export interface ViewRow { key: string; cells: Cell[]; href?: string | null }
export interface ViewGroup { title: string; rows: ViewRow[]; totals?: Cell[] }
export interface View { title: string; columns: Column[]; groups: ViewGroup[]; totals?: Cell[]; empty: string }

export const VIEWS: { key: ViewKey; label: string; hint: string }[] = [
  { key: 'items', label: 'Items sold', hint: 'Every item that sold, how many, at what price and what it earned.' },
  { key: 'departments', label: 'Departments', hint: 'Each department and its menu categories, against the period before.' },
  { key: 'lines', label: 'Every sale', hint: 'The full ledger: one line per item on every bill, room night and charge.' },
  { key: 'bills', label: 'Bills', hint: 'One line per bill, to tick off against receipts.' },
  { key: 'days', label: 'Day by day', hint: 'What each department sold each day.' },
  { key: 'staff', label: 'By staff', hint: 'Who rang up what, and the discounts on it.' },
  { key: 'pay', label: 'How it was paid', hint: 'Cash, mobile money, card, bank or on the room bill, for each department.' },
  { key: 'movers', label: 'Rising & falling', hint: 'What sold more or less than in the same number of days just before.' },
  { key: 'unsold', label: 'Not selling', hint: 'On a menu and available, but not sold once in this period.' },
  { key: 'unpaid', label: 'Open & cancelled', hint: 'Ordered but not paid, or cancelled. None of this is counted as sold.' },
  { key: 'reconcile', label: 'Reconcile', hint: 'Follow the sales through to the money collected, and see what needs checking.' },
];
export const PAY: Record<SalesPay, string> = { CASH: 'Cash', MOBILE_MONEY: 'Mobile money', CARD: 'Card', BANK: 'Bank', ROOM_BILL: 'Room bill', SPLIT: 'Split', UNKNOWN: 'Not recorded' };
export const deptLabel = (d: SalesDept) => SALES_DEPTS.find((x) => x.code === d)?.label ?? d;

export interface Filters { q: string; dept: SalesDept | ''; category: string; staff: string; pay: SalesPay | ''; discounted: boolean }
export const NO_FILTERS: Filters = { q: '', dept: '', category: '', staff: '', pay: '', discounted: false };
export const applyFilters = (rows: SalesRowDTO[], f: Filters) => {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.dept && r.dept !== f.dept) return false;
    if (f.category && r.category !== f.category) return false;
    if (f.staff && r.staff !== f.staff) return false;
    if (f.pay && r.pay !== f.pay) return false;
    if (f.discounted && r.discountMinor === '0') return false;
    if (!words.length) return true;
    const hay = `${r.item} ${r.category} ${r.ref} ${r.receipt ?? ''} ${r.place ?? ''} ${r.guest ?? ''} ${r.staff ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
};
/** The period before can only be compared when the filters exist there too. */
export const comparable = (f: Filters) => !f.staff && !f.pay && !f.discounted;
const prevFiltered = (d: SalesLedgerDTO, f: Filters, cur: Cur) => {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return d.previous.filter((p) => p.currency === cur && (!f.dept || p.dept === f.dept) && (!f.category || p.category === f.category) && words.every((w) => `${p.item} ${p.category}`.toLowerCase().includes(w)));
};

export interface Agg { qty: number; gross: bigint; disc: bigint; net: bigint; cost: bigint; costed: bigint; bills: Set<string> }
export const agg = (rows: SalesRowDTO[]): Agg => {
  const a: Agg = { qty: 0, gross: 0n, disc: 0n, net: 0n, cost: 0n, costed: 0n, bills: new Set() };
  for (const r of rows) {
    a.qty += r.quantity;
    a.gross += BigInt(r.grossMinor);
    a.disc += BigInt(r.discountMinor);
    a.net += BigInt(r.netMinor);
    if (r.costMinor !== null) {
      a.cost += BigInt(r.costMinor);
      a.costed += BigInt(r.netMinor);
    }
    a.bills.add(r.ref);
  }
  return a;
};
const by = <K,>(rows: SalesRowDTO[], key: (r: SalesRowDTO) => K) => {
  const map = new Map<K, SalesRowDTO[]>();
  for (const r of rows) {
    const k = key(r);
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  return map;
};
export const pct = (a: bigint | number, b: bigint | number) => (Number(b) ? Math.round((Number(a) / Number(b)) * 1000) / 10 : null);
const change = (now: number | bigint, before: number | bigint) => (Number(before) ? Math.round(((Number(now) - Number(before)) / Math.abs(Number(before))) * 1000) / 10 : null);
const desc = (a: bigint, b: bigint) => (a > b ? -1 : a < b ? 1 : 0);
const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso)) : '');
const text = (label: string, width?: number): Column => ({ label, kind: 'text', width });
const num = (label: string): Column => ({ label, kind: 'number', width: 9 });
const cash = (label: string): Column => ({ label, kind: 'money', width: 15 });
const per = (label: string): Column => ({ label, kind: 'percent', width: 10 });

const LINE_COLS: Column[] = [{ label: 'Date', kind: 'date', width: 12 }, text('Time', 7), text('Bill', 18), text('Item', 28), num('Qty'), cash('Price'), cash('Discount'), cash('Sold for'), text('Paid by', 13), text('Table / room', 14), text('Rung up by', 18), text('Guest', 20), text('Department', 20), text('Category', 18), text('Receipt', 17), cash('Before discount')];
const lineRow = (r: SalesRowDTO): ViewRow => ({
  key: r.id, href: r.href,
  cells: [r.date, time(r.at), r.ref, r.item, r.quantity, m(r.unitMinor, r.currency), m(r.discountMinor, r.currency), m(r.netMinor, r.currency), r.state === 'SOLD' ? PAY[r.pay] : r.state === 'OPEN' ? 'Not paid' : 'Cancelled', r.place ?? '', r.staff ?? '', r.guest ?? '', deptLabel(r.dept), r.category, r.receipt ?? '', m(r.grossMinor, r.currency)],
});
const lineTotals = (rows: SalesRowDTO[], cur: Cur, label = 'Total'): Cell[] => {
  const a = agg(rows);
  return [label, '', `${a.bills.size} bills`, '', a.qty, '', m(a.disc, cur), m(a.net, cur), '', '', '', '', '', '', '', m(a.gross, cur)];
};

export function buildView(key: Exclude<ViewKey, 'reconcile'>, d: SalesLedgerDTO, f: Filters, cur: Cur, grouped = true): View {
  const filtered = applyFilters(d.rows.filter((r) => r.currency === cur), f);
  const sold = filtered.filter((r) => r.state === 'SOLD');
  const all = agg(sold);
  const compare = comparable(f);
  const prev = prevFiltered(d, f, cur);
  const empty = 'Nothing sold with these choices.';
  const one = (rows: ViewRow[]): ViewGroup[] => (rows.length ? [{ title: '', rows }] : []);
  const inDepts = <T extends { dept: SalesDept }>(list: T[], make: (dept: SalesDept, mine: T[]) => ViewGroup): ViewGroup[] =>
    SALES_DEPTS.map(({ code }) => make(code, list.filter((x) => x.dept === code))).filter((g) => g.rows.length);

  if (key === 'items') {
    const before = new Map(prev.map((p) => [p.itemKey, p.quantity]));
    const cells = (a: Agg): Cell[] => [a.qty, m(a.net, cur), pct(a.net, all.net), m(a.qty ? a.net / BigInt(a.qty) : 0n, cur), m(a.disc, cur), a.costed ? m(a.cost, cur) : '', a.costed ? m(a.costed - a.cost, cur) : '', a.costed ? pct(a.costed - a.cost, a.costed) : null, m(a.gross, cur)];
    const list = [...by(sold, (r) => r.itemKey)].map(([k, rows]) => ({ k, dept: rows[0]!.dept, rows, a: agg(rows) })).sort((x, y) => desc(x.a.net, y.a.net) || y.a.qty - x.a.qty);
    const row = (x: (typeof list)[number]): ViewRow => ({ key: x.k, cells: [x.rows[0]!.item, ...(grouped ? [] : [deptLabel(x.dept)]), x.rows[0]!.category, ...cells(x.a), ...(compare ? [before.get(x.k) ?? 0] : [])] });
    const totals = (label: string, rows: SalesRowDTO[], dept?: SalesDept): Cell[] => [label, ...(grouped ? [] : ['']), '', ...cells(agg(rows)), ...(compare ? [prev.filter((p) => !dept || p.dept === dept).reduce((a, p) => a + p.quantity, 0)] : [])];
    return {
      title: 'Items sold', empty,
      columns: [text('Item', 30), ...(grouped ? [] : [text('Department', 20)]), text('Category', 20), num('Qty'), cash('Sold for'), per('Share'), cash('Average price'), cash('Discount'), cash('Stock cost'), cash('Margin'), per('Margin %'), cash('Before discount'), ...(compare ? [num('Qty before')] : [])],
      groups: grouped ? inDepts(list, (dept, mine) => ({ title: deptLabel(dept), rows: mine.map(row), totals: totals('Subtotal', mine.flatMap((x) => x.rows), dept) })) : one(list.map(row)),
      totals: totals('Total', sold),
    };
  }

  if (key === 'departments') {
    const cells = (rows: SalesRowDTO[], before: bigint): Cell[] => {
      const a = agg(rows);
      return [a.bills.size, a.qty, m(a.gross, cur), m(a.disc, cur), m(a.net, cur), pct(a.net, all.net), a.costed ? m(a.costed - a.cost, cur) : '', ...(compare ? [m(before, cur), change(a.net, before)] : [])];
    };
    const was = (dept?: SalesDept, cat?: string) => prev.filter((p) => (!dept || p.dept === dept) && (!cat || p.category === cat)).reduce((a, p) => a + BigInt(p.netMinor), 0n);
    return {
      title: 'Sales by department', empty,
      columns: [text('Category', 28), num('Bills'), num('Qty'), cash('Before discount'), cash('Discount'), cash('Sold for'), per('Share'), cash('Margin'), ...(compare ? [cash('Period before'), per('Change')] : [])],
      groups: SALES_DEPTS.map(({ code, label }) => {
        const mine = sold.filter((r) => r.dept === code);
        const cats = [...by(mine, (r) => r.category)].sort((x, y) => desc(agg(x[1]).net, agg(y[1]).net));
        return { title: label, rows: cats.map(([c, rows]) => ({ key: `${code}:${c}`, cells: [c, ...cells(rows, was(code, c))] })), totals: [`${label} total`, ...cells(mine, was(code))] };
      }).filter((g) => g.rows.length),
      totals: ['Total', ...cells(sold, was())],
    };
  }

  if (key === 'lines') {
    return { title: 'Every sale', empty, columns: LINE_COLS, groups: grouped ? inDepts(sold, (dept, mine) => ({ title: deptLabel(dept), rows: mine.map(lineRow), totals: lineTotals(mine, cur, 'Subtotal') })) : one(sold.map(lineRow)), totals: lineTotals(sold, cur) };
  }

  if (key === 'bills') {
    const bills = [...by(sold.filter((r) => r.dept !== 'ROOMS' || r.at), (r) => r.ref)];
    const nights = [...by(sold.filter((r) => r.dept === 'ROOMS' && !r.at), (r) => r.ref)];
    const row = ([ref, rows]: [string, SalesRowDTO[]], stay: boolean): ViewRow => {
      const a = agg(rows);
      const r = rows[0]!;
      const items = stay ? `${a.qty} room night${a.qty === 1 ? '' : 's'}` : rows.map((x) => `${x.quantity} × ${x.item}`).join(', ');
      return { key: `${stay ? 'n' : 'b'}${ref}`, href: r.href, cells: [r.date, time(r.at), ref, r.receipt ?? '', items, a.qty, m(a.gross, cur), m(a.disc, cur), m(a.net, cur), PAY[r.pay], r.place ?? '', r.guest ?? '', [...new Set(rows.map((x) => x.staff).filter(Boolean))].join(', ')] };
    };
    return {
      title: 'Bills', empty,
      columns: [{ label: 'Date', kind: 'date', width: 12 }, text('Time', 7), text('Bill', 18), text('Receipt', 17), text('Items', 46), num('Qty'), cash('Before discount'), cash('Discount'), cash('Total'), text('Paid by', 13), text('Table / room', 14), text('Guest', 20), text('Rung up by', 18)],
      groups: [
        ...(bills.length ? [{ title: nights.length ? 'Bills and charges' : '', rows: bills.map((b) => row(b, false)) }] : []),
        ...(nights.length ? [{ title: 'Stays (nights slept in this period)', rows: nights.map((b) => row(b, true)) }] : []),
      ],
      totals: ['Total', '', `${bills.length + nights.length} bills`, '', '', all.qty, m(all.gross, cur), m(all.disc, cur), m(all.net, cur), '', '', '', ''],
    };
  }

  if (key === 'days') {
    const depts = SALES_DEPTS.filter((x) => sold.some((r) => r.dept === x.code));
    const cells = (rows: SalesRowDTO[]): Cell[] => [...depts.map((x) => m(agg(rows.filter((r) => r.dept === x.code)).net, cur)), m(agg(rows).net, cur), agg(rows).qty, agg(rows).bills.size];
    return {
      title: 'Sales day by day', empty,
      columns: [{ label: 'Date', kind: 'date', width: 12 }, ...depts.map((x) => cash(x.label)), cash('Total'), num('Qty'), num('Bills')],
      groups: one([...by(sold, (r) => r.date)].sort((a, b) => b[0].localeCompare(a[0])).map(([date, rows]) => ({ key: date, cells: [date, ...cells(rows)] }))),
      totals: ['Total', ...cells(sold)],
    };
  }

  if (key === 'staff') {
    // Nights aren't rung up by anyone, so they would only drown the people out.
    const mine = sold.filter((r) => r.dept !== 'ROOMS');
    const total = agg(mine);
    const cells = (a: Agg): Cell[] => [a.bills.size, a.qty, m(a.gross, cur), m(a.disc, cur), a.gross ? pct(a.disc, a.gross) : null, m(a.net, cur), m(a.bills.size ? a.net / BigInt(a.bills.size) : 0n, cur), pct(a.net, total.net)];
    return {
      title: 'Sales by staff', empty,
      columns: [text('Rung up by', 26), num('Bills'), num('Qty'), cash('Before discount'), cash('Discount'), per('Discount %'), cash('Sold for'), cash('Per bill'), per('Share')],
      groups: one([...by(mine, (r) => r.staff ?? 'Not recorded')].map(([who, rows]) => ({ who, a: agg(rows) })).sort((x, y) => desc(x.a.net, y.a.net)).map((x) => ({ key: x.who, cells: [x.who, ...cells(x.a)] }))),
      totals: ['Total (without room nights)', ...cells(total)],
    };
  }

  if (key === 'pay') {
    const ways = (Object.keys(PAY) as SalesPay[]).filter((p) => sold.some((r) => r.pay === p));
    const cells = (rows: SalesRowDTO[]): Cell[] => [...ways.map((p) => m(agg(rows.filter((r) => r.pay === p)).net, cur)), m(agg(rows).net, cur)];
    return {
      title: 'How sales were paid', empty,
      columns: [text('Department', 28), ...ways.map((p) => cash(PAY[p])), cash('Total')],
      groups: one(SALES_DEPTS.map((x) => ({ x, rows: sold.filter((r) => r.dept === x.code) })).filter((g) => g.rows.length).map((g) => ({ key: g.x.code, cells: [g.x.label, ...cells(g.rows)] }))),
      totals: ['Total', ...cells(sold)],
    };
  }

  if (key === 'movers') {
    const now = by(sold, (r) => r.itemKey);
    const before = new Map(prev.map((p) => [p.itemKey, p]));
    const list = (compare ? [...new Set([...now.keys(), ...before.keys()])] : []).map((k) => {
      const a = agg(now.get(k) ?? []);
      const p = before.get(k);
      const r = now.get(k)?.[0] ?? p!;
      return { k, r, a, pq: p?.quantity ?? 0, pn: BigInt(p?.netMinor ?? '0') };
    }).filter((x) => x.a.qty !== x.pq);
    const row = (x: (typeof list)[number]): ViewRow => ({ key: x.k, cells: [x.r.item, deptLabel(x.r.dept), x.a.qty, x.pq, x.a.qty - x.pq, m(x.a.net, cur), m(x.pn, cur), m(x.a.net - x.pn, cur), change(x.a.net, x.pn)] });
    const diff = (x: (typeof list)[number]) => x.a.net - x.pn;
    const up = list.filter((x) => diff(x) > 0n).sort((a, b) => desc(diff(a), diff(b)));
    const down = list.filter((x) => diff(x) < 0n).sort((a, b) => desc(diff(b), diff(a)));
    return {
      title: 'Rising and falling', empty: compare ? 'No change from the period before.' : 'Clear the staff, payment and discount filters to compare with the period before.',
      columns: [text('Item', 30), text('Department', 20), num('Qty'), num('Before'), num('Change'), cash('Sold for'), cash('Before'), cash('Difference'), per('Change')],
      groups: [{ title: 'Rising', rows: up.map(row) }, { title: 'Falling', rows: down.map(row) }].filter((g) => g.rows.length),
    };
  }

  if (key === 'unsold') {
    const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = cur === 'UGX' ? d.unsold.filter((u) => (!f.dept || u.dept === f.dept) && (!f.category || u.category === f.category) && words.every((w) => `${u.item} ${u.category}`.toLowerCase().includes(w))) : [];
    return {
      title: 'Not selling', empty: 'Everything on the menus sold at least once.',
      columns: [text('Item', 30), text('Category', 24), cash('Menu price'), text('Last sold', 14)],
      groups: inDepts(list, (dept, mine) => ({ title: deptLabel(dept), rows: mine.map((u) => ({ key: u.itemKey, cells: [u.item, u.category, m(u.priceMinor, 'UGX'), u.lastSold ?? 'Never'] })) })),
    };
  }

  const open = filtered.filter((r) => r.state === 'OPEN');
  const voided = filtered.filter((r) => r.state === 'VOID');
  return {
    title: 'Open and cancelled bills', empty: 'No open or cancelled bills.', columns: LINE_COLS,
    groups: [
      { title: 'Still open: ordered, not paid', rows: open.map(lineRow), totals: lineTotals(open, cur, 'Open') },
      { title: 'Cancelled', rows: voided.map(lineRow), totals: lineTotals(voided, cur, 'Cancelled') },
    ].filter((g) => g.rows.length),
  };
}

export function toSpec(v: View, cur: Cur, opts: { subtitle: string; meta?: [string, string][]; filename?: string; tab?: string }): ExportSpec {
  const flat = v.groups.length === 1 && !v.groups[0]!.title;
  return {
    title: cur === 'USD' ? `${v.title} (USD)` : v.title, sheetName: `${opts.tab ?? v.title}${cur === 'USD' ? ' USD' : ''}`.replace(/[&/]/g, 'and').slice(0, 30), subtitle: opts.subtitle, meta: opts.meta, filename: opts.filename,
    columns: v.columns, orientation: v.columns.length > 6 ? 'landscape' : 'portrait',
    rows: v.groups.flatMap((g) => g.rows.map((r) => r.cells)),
    sections: flat ? undefined : v.groups.map((g) => ({ title: g.title, rows: g.rows.map((r) => r.cells), totals: g.totals })),
    totals: v.totals,
  };
}

/** The walk from what was sold to what was collected. */
export function reconcileSteps(d: SalesLedgerDTO, cur: Cur) {
  const r = d.reconciliation;
  const v = (x: { UGX: string; USD: string }) => BigInt(x[cur]);
  return [
    { label: 'Everything sold', amount: v(r.gross), note: 'All departments, after bill discounts', strong: true },
    { label: 'Less discounts, credits and write-offs on room bills', amount: -v(r.allowances), note: '' },
    { label: 'Net sales', amount: v(r.net), note: 'Same as net revenue in Financial reports', strong: true },
    { label: 'Less put on room bills', amount: -v(r.onRoomBills), note: 'Room nights, extras and bills charged to a room; paid through the stay' },
    { label: 'Less accepted event quotations', amount: -v(r.onQuotations), note: 'Paid against their own invoice' },
    { label: 'Paid at the till', amount: v(r.tillTotal), note: r.till.filter((t) => v(t.amount) !== 0n).map((t) => PAY[t.pay]).join(', '), strong: true },
    { label: 'Plus money received on room bills', amount: v(r.roomMoney), note: 'Includes deposits for later stays and payments for earlier ones' },
    { label: 'Less refunds', amount: -v(r.refunds), note: '' },
    { label: 'Should have been collected', amount: v(r.expected), note: 'Worked out from the sales', strong: true },
    { label: 'Cash report says collected', amount: v(r.collected), note: 'From Cash & rails', strong: true },
    { label: 'Difference', amount: v(r.collected) - v(r.expected), note: v(r.collected) === v(r.expected) ? 'Agrees' : 'Needs checking', strong: true },
  ];
}
export function reconcileSpec(d: SalesLedgerDTO, cur: Cur, subtitle: string): ExportSpec {
  const steps = reconcileSteps(d, cur).map((s): Cell[] => [s.label, m(s.amount, cur), s.note]);
  const depts = d.reconciliation.departments.filter((x) => x.ledger[cur] !== '0' || x.report[cur] !== '0').map((x): Cell[] => [deptLabel(x.dept), m(x.ledger[cur], cur), x.ok ? 'Agrees with the revenue report' : `Revenue report says ${cur} ${x.report[cur]}`]);
  const till = d.reconciliation.till.filter((x) => x.amount[cur] !== '0').map((x): Cell[] => [PAY[x.pay], m(x.amount[cur], cur), '']);
  const checks = d.reconciliation.checks.map((c): Cell[] => [c.title, '', `${c.ok ? 'OK' : 'Check'}${c.refs.length ? `: ${c.refs.join(', ')}` : ''}`]);
  const sections = [{ title: 'From sales to money', rows: steps }, { title: 'Sold by department', rows: depts }, { title: 'Paid at the till', rows: till }, { title: 'Checks', rows: checks }].filter((s) => s.rows.length);
  return { title: cur === 'USD' ? 'Reconciliation (USD)' : 'Reconciliation', sheetName: cur === 'USD' ? 'Reconcile USD' : 'Reconcile', subtitle, columns: [text('', 48), cash('Amount'), text('Notes', 60)], rows: sections.flatMap((s) => s.rows), sections, orientation: 'portrait' };
}
