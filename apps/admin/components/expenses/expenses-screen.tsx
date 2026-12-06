'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Archive, CheckCircle2, Pencil, Plus, Receipt, Search, Trash2 } from 'lucide-react';
import * as SI from 'lucide-react';
import type {
  ExpenseCategoryItemDTO, ExpenseDTO, ExpensePaymentMethod, HotelDepartmentDTO, SupplierDTO,
} from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { money, toMinorStr } from '@/lib/money';
import { cn } from '@/lib/cn';
import { m, type ExportSpec } from '@/lib/export';
import { ExportMenu } from '@/components/ui/export-menu';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Pill, Section, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextArea, TextInput } from '@/components/ui/field';
import { useScreenActions } from '@/components/os/screen-actions';
import { Kpi, fmtDay, mm } from '@/components/reports/finance-ui';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const PERIODS = {
  month: { label: 'This month', range: () => [monthStart(today()), today()] },
  lastMonth: { label: 'Last month', range: () => { const e = plus(monthStart(today()), -1); return [monthStart(e), e]; } },
  last30: { label: 'Last 30 days', range: () => [plus(today(), -29), today()] },
  ytd: { label: 'Year to date', range: () => [`${today().slice(0, 4)}-01-01`, today()] },
} as const;
type Period = keyof typeof PERIODS | 'custom';

/** Each section is its own page (its own address), so it opens from the launcher, a link or the back button. */
export const EXPENSE_TABS = [
  { id: 'LEDGER', label: 'Expenses', href: '/expenses' },
  { id: 'PAYABLES', label: 'Unpaid bills', href: '/expenses/unpaid' },
  { id: 'CATEGORIES', label: 'Categories', href: '/expenses/categories' },
  { id: 'SUPPLIERS', label: 'Suppliers', href: '/expenses/suppliers' },
] as const;
const TABS = EXPENSE_TABS;
export type ExpenseTab = (typeof TABS)[number]['id'];
type Tab = ExpenseTab;
const hrefOf = (t: Tab) => TABS.find((x) => x.id === t)!.href;

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  MOMO_MTN: 'MTN Mobile Money',
  MOMO_AIRTEL: 'Airtel Money',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  CARD: 'Card',
};
const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : (e as Error).message);
const toMajor = (minor: string, cur: string) => (cur === 'USD' ? (Number(minor) / 100).toString() : minor);
const sumBy = (list: { amountMinor: string; currency: string }[], cur: 'UGX' | 'USD') => list.filter((e) => e.currency === cur).reduce((a, e) => a + BigInt(e.amountMinor), 0n);
const moneyOf = (list: { amountMinor: string; currency: string }[]) => ({ UGX: sumBy(list, 'UGX').toString(), USD: sumBy(list, 'USD').toString() });

export function ExpensesScreen({ tab }: { tab: Tab }) {
  const can = useCan();
  const canManage = can('expenses:manage');
  const router = useRouter();
  const setTab = (t: Tab) => router.push(hrefOf(t), { scroll: false });
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: plus(today(), -30), to: today() });
  const [from, to] = period === 'custom' ? [custom.from, custom.to] : PERIODS[period].range();

  const [editing, setEditing] = useState<ExpenseDTO | 'new' | null>(null);
  const [catEditing, setCatEditing] = useState<ExpenseCategoryItemDTO | 'new' | null>(null);
  const [supEditing, setSupEditing] = useState<SupplierDTO | 'new' | null>(null);

  useScreenActions('Expenses & suppliers', [
    ...(canManage ? [
      { label: 'Record an expense', icon: SI.Plus, key: 'n', onSelect: () => setEditing('new') },
      { label: 'New category', icon: SI.Tags, onSelect: () => { setTab('CATEGORIES'); setCatEditing('new'); } },
      { label: 'New supplier', icon: SI.Truck, onSelect: () => { setTab('SUPPLIERS'); setSupEditing('new'); } },
      { kind: 'separator' as const },
    ] : []),
    { label: 'Expenses', icon: SI.Receipt, key: '1', onSelect: () => setTab('LEDGER') },
    { label: 'Unpaid bills', icon: SI.HandCoins, key: '2', onSelect: () => setTab('PAYABLES') },
    { label: 'Categories', icon: SI.Tags, key: '3', onSelect: () => setTab('CATEGORIES') },
    { label: 'Suppliers', icon: SI.Truck, key: '4', onSelect: () => setTab('SUPPLIERS') },
  ]);

  const expensesQ = useQuery({ queryKey: ['expenses', from, to], queryFn: () => get<ExpenseDTO[]>(`/expenses?from=${from}&to=${to}`), enabled: from <= to, placeholderData: (p) => p });
  const unpaidQ = useQuery({ queryKey: ['expenses', 'unpaid'], queryFn: () => get<ExpenseDTO[]>('/expenses?paymentStatus=UNPAID') });
  const catsQ = useQuery({ queryKey: ['expense-categories'], queryFn: () => get<ExpenseCategoryItemDTO[]>('/expenses/categories') });
  const supsQ = useQuery({ queryKey: ['expense-suppliers'], queryFn: () => get<SupplierDTO[]>('/expenses/suppliers') });
  const deptsQ = useQuery({ queryKey: ['departments'], queryFn: () => get<HotelDepartmentDTO[]>('/departments') });

  const list = expensesQ.data ?? [];
  const unpaid = unpaidQ.data ?? [];
  const cats = catsQ.data ?? [];
  const sups = supsQ.data ?? [];
  const depts = deptsQ.data ?? [];
  const overBudget = cats.filter((c) => c.isActive && BigInt(c.monthlyBudgetMinor) > 0n && BigInt(c.currency === 'USD' ? c.monthSpendUSD : c.monthSpendUGX) > BigInt(c.monthlyBudgetMinor));
  const overdue = unpaid.filter((e) => e.dueDate && e.dueDate < today());

  return (
    <div className="fade-in">
      <PageHeader
        title="Expenses & suppliers"
        description="Record what the hotel spends, who it buys from and what is still owed. Totals feed the Financial reports."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/reports?tab=EXPENSES" className="text-[12px] font-medium text-fg-muted hover:text-fg">Cost analysis in reports →</Link>
            {canManage && <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>Record expense</Button>}
          </div>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Spent in period" value={mm(moneyOf(list))} sub={`${list.length} expense${list.length === 1 ? '' : 's'} · ${fmtDay(from)} – ${fmtDay(to)}`} />
        <Kpi label="Paid out" value={mm(moneyOf(list.filter((e) => e.paymentStatus === 'PAID')))} sub="in the period" />
        <Kpi label="Still owed to suppliers" value={mm(moneyOf(unpaid))} tone={unpaid.length ? 'bad' : 'good'} sub={overdue.length ? `${overdue.length} past due date` : `${unpaid.length} unpaid bill${unpaid.length === 1 ? '' : 's'}`} href="/expenses/unpaid" />
        <Kpi label="Categories over budget" value={overBudget.length} tone={overBudget.length ? 'bad' : 'good'} sub="this month" href="/expenses/categories" />
      </div>

      <div className="no-print mb-4 flex flex-wrap items-center gap-2 border-b border-line pb-3.5">
        <div className="flex flex-wrap gap-1 text-xs font-semibold">
          {TABS.map((t) => (
            <Link key={t.id} href={t.href} scroll={false} aria-current={tab === t.id ? 'page' : undefined} className={cn('rounded-lg border px-3.5 py-2 text-[13px] transition', tab === t.id ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:border-fg/40 hover:text-fg')}>
              {t.label}
              {t.id === 'PAYABLES' && unpaid.length > 0 && <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] text-white">{unpaid.length}</span>}
              {t.id === 'SUPPLIERS' && sups.length > 0 && <span className="ml-1.5 text-[11px] opacity-70">{sups.filter((x) => x.isActive).length}</span>}
              {t.id === 'CATEGORIES' && cats.length > 0 && <span className="ml-1.5 text-[11px] opacity-70">{cats.filter((x) => x.isActive).length}</span>}
            </Link>
          ))}
        </div>
        {tab === 'LEDGER' && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
              {(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => (
                <button key={k} type="button" onClick={() => setPeriod(k)} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === k ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>{PERIODS[k].label}</button>
              ))}
              <button type="button" onClick={() => setPeriod('custom')} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === 'custom' ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>Custom</button>
            </div>
            {period === 'custom' && (
              <div className="flex items-center gap-2">
                <TextInput type="date" aria-label="From" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
                <span className="text-xs text-fg-muted">to</span>
                <TextInput type="date" aria-label="To" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
              </div>
            )}
          </div>
        )}
      </div>

      {tab === 'LEDGER' && <Ledger list={list} loading={expensesQ.isLoading} cats={cats} sups={sups} depts={depts} canManage={canManage} onEdit={setEditing} from={from} to={to} />}
      {tab === 'PAYABLES' && <Ledger list={unpaid} loading={unpaidQ.isLoading} cats={cats} sups={sups} depts={depts} canManage={canManage} onEdit={setEditing} payables />}
      {tab === 'CATEGORIES' && <Categories cats={cats} loading={catsQ.isLoading} depts={depts} canManage={canManage} onEdit={setCatEditing} />}
      {tab === 'SUPPLIERS' && <Suppliers sups={sups} loading={supsQ.isLoading} canManage={canManage} onEdit={setSupEditing} />}

      {editing && <ExpenseDialog expense={editing === 'new' ? null : editing} cats={cats} sups={sups} depts={depts} onClose={() => setEditing(null)} />}
      {catEditing && <CategoryDialog cat={catEditing === 'new' ? null : catEditing} depts={depts} onClose={() => setCatEditing(null)} />}
      {supEditing && <SupplierDialog sup={supEditing === 'new' ? null : supEditing} cats={cats} depts={depts} onClose={() => setSupEditing(null)} />}
    </div>
  );
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ['expenses', 'expense-categories', 'expense-suppliers', 'finance', 'report']) qc.invalidateQueries({ queryKey: [k] });
  };
}

/* ───────────────────────── Ledger / payables ───────────────────────── */

function Ledger({ list, loading, cats, sups, depts, canManage, onEdit, payables, from, to }: {
  list: ExpenseDTO[]; loading: boolean; cats: ExpenseCategoryItemDTO[]; sups: SupplierDTO[]; depts: HotelDepartmentDTO[];
  canManage: boolean; onEdit: (e: ExpenseDTO) => void; payables?: boolean; from?: string; to?: string;
}) {
  const invalidate = useInvalidate();
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [cat, setCat] = useState('');
  const [sup, setSup] = useState('');
  const [status, setStatus] = useState('');

  const rows = useMemo(() => list.filter((e) => {
    if (dept && e.department !== dept) return false;
    if (cat && e.category !== cat) return false;
    if (sup && e.supplierId !== sup) return false;
    if (status && e.paymentStatus !== status) return false;
    if (q.trim()) {
      const s = q.toLowerCase();
      return [e.title, e.number, e.vendor, e.supplierName, e.categoryName, e.referenceNumber, e.recordedByName].some((x) => x?.toLowerCase().includes(s));
    }
    return true;
  }), [list, dept, cat, sup, status, q]);

  const markPaid = useMutation({
    mutationFn: (e: ExpenseDTO) => patch<ExpenseDTO>(`/expenses/${e.id}`, { paymentStatus: 'PAID' }),
    onSuccess: (e) => { toast.success(`${e.number} marked paid`); invalidate(); },
    onError: err,
  });
  const remove = useMutation({
    mutationFn: (e: ExpenseDTO) => del(`/expenses/${e.id}`),
    onSuccess: () => { toast.success('Expense deleted'); invalidate(); },
    onError: err,
  });

  const exportSpec = (): ExportSpec => ({
    title: payables ? 'Unpaid supplier bills' : 'Expense ledger',
    subtitle: payables ? `as of ${today()}` : `${from} to ${to}`,
    filename: payables ? `reberon-unpaid-bills-${today()}` : `reberon-expenses-${from}-to-${to}`,
    columns: ['Number', 'Date', 'Department', 'Category', { label: 'What', width: 30 }, 'Supplier', 'Paid by', 'Status', 'Due', 'Reference', { label: 'Amount', kind: 'money' }, 'Recorded by'],
    rows: rows.map((e) => [e.number, e.date, e.departmentName ?? e.department, e.categoryName ?? e.category, e.title, e.supplierName ?? e.vendor ?? '', PAYMENT_METHOD_LABELS[e.paymentMethod] ?? e.paymentMethod, e.paymentStatus === 'PAID' ? 'Paid' : 'Unpaid', e.dueDate ?? '', e.referenceNumber ?? '', m(e.amountMinor, e.currency), e.recordedByName ?? '']),
  });

  const total = moneyOf(rows);
  return (
    <Section
      title={payables ? 'Bills still to pay' : 'Every expense in the period'}
      description={payables ? 'All unpaid supplier bills, oldest due first — mark them paid when the money goes out' : 'Search, filter, correct or remove — each change is recorded in the audit log'}
      actions={<ExportMenu spec={exportSpec} disabled={!rows.length} />}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-fg-muted" />
          <input type="search" placeholder="Search what, supplier, number, reference…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-3 text-xs placeholder:text-fg-subtle focus:border-fg focus:outline-none" />
        </div>
        <Filter label="Department" all="All departments" value={dept} onChange={setDept} options={depts.map((d) => [d.code, d.name])} />
        <Filter label="Category" all="All categories" value={cat} onChange={setCat} options={cats.map((c) => [c.code, c.name])} />
        <Filter label="Supplier" all="All suppliers" value={sup} onChange={setSup} options={sups.map((s) => [s.id, s.name])} />
        {!payables && <Filter label="Status" all="Paid and unpaid" value={status} onChange={setStatus} options={[['PAID', 'Paid'], ['UNPAID', 'Unpaid']]} />}
      </div>
      {loading ? <Skeleton className="h-40" /> : rows.length === 0 ? (
        <Empty icon={<Receipt className="size-8 text-fg-subtle" />} title={payables ? 'Nothing owed to suppliers' : 'No expenses here'} body={payables ? 'Every recorded bill has been paid.' : 'Change the period or filters, or record an expense.'} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="pb-2">Date</th><th className="pb-2">What</th><th className="pb-2">Category</th><th className="pb-2">Supplier</th><th className="pb-2">Paid by</th><th className="pb-2">Status</th><th className="pb-2 text-right">Amount</th>{canManage && <th className="pb-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(payables ? [...rows].sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date)) : rows).map((e) => {
                const late = e.paymentStatus === 'UNPAID' && e.dueDate && e.dueDate < today();
                return (
                  <tr key={e.id} className="align-top hover:bg-surface-2/40">
                    <td className="py-2.5 pr-3 whitespace-nowrap"><b className="text-fg">{fmtDay(e.date)}</b><span className="block font-mono text-[10.5px] text-fg-subtle">{e.number}</span></td>
                    <td className="py-2.5 pr-3"><span className="font-medium text-fg">{e.title}</span><span className="block text-[11px] text-fg-subtle">{e.departmentName ?? e.department}{e.referenceNumber ? ` · ref ${e.referenceNumber}` : ''} · by {e.recordedByName}</span></td>
                    <td className="py-2.5 pr-3"><span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-fg-muted">{e.categoryName ?? e.category}</span></td>
                    <td className="py-2.5 pr-3 text-fg-muted">{e.supplierName ?? e.vendor ?? '—'}</td>
                    <td className="py-2.5 pr-3 text-fg-muted">{PAYMENT_METHOD_LABELS[e.paymentMethod] ?? e.paymentMethod}</td>
                    <td className="py-2.5 pr-3">{e.paymentStatus === 'PAID' ? <Pill tone="green" dot>Paid</Pill> : <Pill tone={late ? 'red' : 'amber'} dot>{late ? `Overdue · ${fmtDay(e.dueDate!)}` : e.dueDate ? `Due ${fmtDay(e.dueDate)}` : 'Unpaid'}</Pill>}</td>
                    <td className="py-2.5 text-right font-semibold tabular text-fg">{money(e.amountMinor, e.currency)}</td>
                    {canManage && (
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        {e.paymentStatus === 'UNPAID' && <Button size="sm" variant="ghost" icon={<CheckCircle2 className="size-3.5 text-success" />} onClick={() => markPaid.mutate(e)} loading={markPaid.isPending && markPaid.variables?.id === e.id}>Paid</Button>}
                        <Button size="sm" variant="ghost" aria-label={`Edit ${e.number}`} icon={<Pencil className="size-3.5" />} onClick={() => onEdit(e)} />
                        <Button size="sm" variant="ghost" aria-label={`Delete ${e.number}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={() => { if (confirm(`Delete ${e.number} · ${e.title}? This cannot be undone.`)) remove.mutate(e); }} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr className="border-t border-line-strong font-semibold"><td className="pt-2" colSpan={6}>{rows.length} shown</td><td className="pt-2 text-right tabular">{mm(total)}</td>{canManage && <td />}</tr></tfoot>
          </table>
        </div>
      )}
    </Section>
  );
}

function Filter({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn('h-8 max-w-[12rem] rounded-lg border bg-surface px-2.5 text-xs font-medium', value ? 'border-fg' : 'border-line')}>
      <option value="">{all}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

/* ───────────────────────── Categories ───────────────────────── */

function Categories({ cats, loading, depts, canManage, onEdit }: { cats: ExpenseCategoryItemDTO[]; loading: boolean; depts: HotelDepartmentDTO[]; canManage: boolean; onEdit: (c: ExpenseCategoryItemDTO | 'new') => void }) {
  const invalidate = useInvalidate();
  const [showArchived, setShowArchived] = useState(false);
  const toggle = useMutation({
    mutationFn: (c: ExpenseCategoryItemDTO) => patch(`/expenses/categories/${c.id}`, { isActive: !c.isActive }),
    onSuccess: () => invalidate(),
    onError: err,
  });
  const remove = useMutation({
    mutationFn: (c: ExpenseCategoryItemDTO) => del<{ archived: boolean }>(`/expenses/categories/${c.id}`),
    onSuccess: (r) => { toast.success(r?.archived ? 'Category has expenses, so it was archived instead of deleted' : 'Category deleted'); invalidate(); },
    onError: err,
  });
  const deptName = new Map(depts.map((d) => [d.code, d.name]));
  const shown = cats.filter((c) => showArchived || c.isActive);
  return (
    <Section
      title="Expense categories"
      description="What the hotel spends on. Cost of sales (COGS) is stock that is sold on; everything else is an operating expense. A monthly budget shows when spending runs ahead."
      actions={
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-[12px] text-fg-muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
          {canManage && <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => onEdit('new')}>New category</Button>}
        </div>
      }
    >
      {loading ? <Skeleton className="h-40" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle"><th className="pb-2">Category</th><th className="pb-2">Type</th><th className="pb-2">Usual department</th><th className="pb-2">This month vs budget</th><th className="pb-2 text-right">All time</th>{canManage && <th />}</tr></thead>
            <tbody className="divide-y divide-line">
              {shown.map((c) => {
                const spent = BigInt(c.currency === 'USD' ? c.monthSpendUSD : c.monthSpendUGX);
                const budget = BigInt(c.monthlyBudgetMinor);
                const p = budget > 0n ? Math.round(Number((spent * 1000n) / budget)) / 10 : null;
                return (
                  <tr key={c.id} className={cn('align-top', !c.isActive && 'opacity-55')}>
                    <td className="py-2.5 pr-3"><b className="text-fg">{c.name}</b>{!c.isActive && <Pill tone="neutral" className="ml-1.5">Archived</Pill>}<span className="block font-mono text-[10.5px] text-fg-subtle">{c.code}{c.description ? ` · ${c.description}` : ''}</span></td>
                    <td className="py-2.5 pr-3">{c.costType === 'COGS' ? <Pill tone="blue">Cost of sales</Pill> : <Pill tone="neutral">Operating</Pill>}</td>
                    <td className="py-2.5 pr-3 text-fg-muted">{c.defaultDepartment ? deptName.get(c.defaultDepartment) ?? c.departmentName ?? c.defaultDepartment : '—'}</td>
                    <td className="py-2.5 pr-3 min-w-[13rem]">
                      <div className="flex justify-between gap-2 tabular"><span className="font-medium text-fg">{money(spent, c.currency)}</span><span className="text-fg-subtle">{budget > 0n ? `of ${money(budget, c.currency)}` : 'no budget'}</span></div>
                      {p !== null && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn('h-full rounded-full', p > 100 ? 'bg-danger' : p > 85 ? 'bg-warning' : 'bg-success')} style={{ width: `${Math.min(100, p)}%` }} /></div>}
                      {p !== null && p > 100 && <span className="text-[11px] font-medium text-danger">{p}% — over budget</span>}
                    </td>
                    <td className="py-2.5 text-right tabular"><span className="font-medium">{mm({ UGX: c.totalSpendUGX, USD: c.totalSpendUSD })}</span><span className="block text-[11px] text-fg-subtle">{c.expenseCount} expense{c.expenseCount === 1 ? '' : 's'}</span></td>
                    {canManage && (
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${c.name}`} icon={<Pencil className="size-3.5" />} onClick={() => onEdit(c)} />
                        <Button size="sm" variant="ghost" aria-label={c.isActive ? `Archive ${c.name}` : `Restore ${c.name}`} icon={<Archive className="size-3.5" />} onClick={() => toggle.mutate(c)} />
                        <Button size="sm" variant="ghost" aria-label={`Delete ${c.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={() => { if (confirm(c.expenseCount ? `${c.name} has ${c.expenseCount} expense(s). It will be archived so history stays intact. Continue?` : `Delete the category ${c.name}?`)) remove.mutate(c); }} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function CategoryDialog({ cat, depts, onClose }: { cat: ExpenseCategoryItemDTO | null; depts: HotelDepartmentDTO[]; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [f, setF] = useState({
    name: cat?.name ?? '',
    code: cat?.code ?? '',
    costType: cat?.costType ?? 'OPEX',
    defaultDepartment: cat?.defaultDepartment ?? '',
    description: cat?.description ?? '',
    budget: cat && cat.monthlyBudgetMinor !== '0' ? toMajor(cat.monthlyBudgetMinor, cat.currency) : '',
    currency: (cat?.currency ?? 'UGX') as 'UGX' | 'USD',
    sortOrder: String(cat?.sortOrder ?? 0),
    isActive: cat?.isActive ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(),
        costType: f.costType,
        defaultDepartment: f.defaultDepartment || null,
        description: f.description.trim() || null,
        monthlyBudgetMinor: f.budget.trim() ? toMinorStr(f.budget, f.currency) ?? '0' : '0',
        currency: f.currency,
        sortOrder: Number(f.sortOrder) || 0,
        isActive: f.isActive,
      };
      if (cat) return patch(`/expenses/categories/${cat.id}`, body);
      const code = (f.code.trim() || f.name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50);
      return post('/expenses/categories', { ...body, code });
    },
    onSuccess: () => { toast.success(cat ? 'Category saved' : 'Category added'); invalidate(); onClose(); },
    onError: err,
  });
  return (
    <Dialog open onClose={onClose} size="md" title={cat ? `Edit ${cat.name}` : 'New expense category'} description="Categories group spending for the reports and budgets.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <TextInput label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Kitchen gas" />
          <TextInput label="Code" value={f.code} disabled={!!cat} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="from the name" hint={cat ? 'Fixed once created' : undefined} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Type" value={f.costType} onChange={(e) => setF({ ...f, costType: e.target.value as 'COGS' | 'OPEX' })}>
            <option value="OPEX">Operating expense</option>
            <option value="COGS">Cost of sales (stock sold on)</option>
          </SelectInput>
          <SelectInput label="Usual department" value={f.defaultDepartment} onChange={(e) => setF({ ...f, defaultDepartment: e.target.value })}>
            <option value="">— none —</option>
            {depts.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </SelectInput>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem_6rem]">
          <TextInput label="Monthly budget" inputMode="decimal" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} placeholder="optional" />
          <SelectInput label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as 'UGX' | 'USD' })}><option>UGX</option><option>USD</option></SelectInput>
          <TextInput label="Order" inputMode="numeric" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} />
        </div>
        <TextArea label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} />
        <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" hint="Archived categories stay in history but can’t be picked for new expenses" />
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2}>{cat ? 'Save' : 'Add category'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ───────────────────────── Suppliers ───────────────────────── */

function Suppliers({ sups, loading, canManage, onEdit }: { sups: SupplierDTO[]; loading: boolean; canManage: boolean; onEdit: (s: SupplierDTO | 'new') => void }) {
  const invalidate = useInvalidate();
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const remove = useMutation({
    mutationFn: (s: SupplierDTO) => del<{ archived: boolean }>(`/expenses/suppliers/${s.id}`),
    onSuccess: (r) => { toast.success(r?.archived ? 'Supplier has expenses, so they were archived instead of deleted' : 'Supplier deleted'); invalidate(); },
    onError: err,
  });
  const shown = sups.filter((s) => (showArchived || s.isActive) && (!q.trim() || [s.name, s.contactPerson, s.phone, s.categoryName, s.tin].some((x) => x?.toLowerCase().includes(q.toLowerCase()))));
  const exportSpec = (): ExportSpec => ({
    title: 'Suppliers',
    filename: `reberon-suppliers-${today()}`,
    columns: ['Code', 'Name', 'Category', 'Contact', 'Phone', 'Email', 'TIN', { label: 'Spent UGX', kind: 'money' }, { label: 'Owed UGX', kind: 'money' }, 'Last bought'],
    rows: shown.map((s) => [s.code, s.name, s.categoryName ?? '', s.contactPerson ?? '', s.phone ?? '', s.email ?? '', s.tin ?? '', m(s.totalSpendUGX, 'UGX'), m(s.unpaidUGX, 'UGX'), s.lastExpenseDate ?? '']),
  });
  return (
    <Section
      title="Suppliers"
      description="Who the hotel buys from, how much it has spent with each and what is still owed"
      actions={
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12px] text-fg-muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
          <ExportMenu spec={exportSpec} disabled={!shown.length} />
          {canManage && <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => onEdit('new')}>New supplier</Button>}
        </div>
      }
    >
      <div className="relative mb-3 max-w-sm">
        <Search className="absolute left-2.5 top-2.5 size-3.5 text-fg-muted" />
        <input type="search" placeholder="Search name, contact, phone, TIN…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-3 text-xs placeholder:text-fg-subtle focus:border-fg focus:outline-none" />
      </div>
      {loading ? <Skeleton className="h-40" /> : shown.length === 0 ? <Empty title="No suppliers yet" body="Add the people and companies the hotel buys from — then pick them when recording expenses. Archived suppliers are hidden unless you tick “Show archived”." action={canManage ? <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => onEdit('new')}>Add supplier</Button> : undefined} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle"><th className="pb-2">Supplier</th><th className="pb-2">Supplies</th><th className="pb-2">Contact</th><th className="pb-2 text-right">Spent</th><th className="pb-2 text-right">Still owed</th><th className="pb-2">Last bought</th>{canManage && <th />}</tr></thead>
            <tbody className="divide-y divide-line">
              {shown.map((s) => {
                const owed = { UGX: s.unpaidUGX, USD: s.unpaidUSD };
                const owes = BigInt(s.unpaidUGX) > 0n || BigInt(s.unpaidUSD) > 0n;
                return (
                  <tr key={s.id} className={cn('align-top', !s.isActive && 'opacity-55')}>
                    <td className="py-2.5 pr-3">{canManage ? <button type="button" className="font-bold text-fg hover:underline" onClick={() => onEdit(s)}>{s.name}</button> : <b className="text-fg">{s.name}</b>}{!s.isActive && <Pill tone="neutral" className="ml-1.5">Archived</Pill>}<span className="block font-mono text-[10.5px] text-fg-subtle">{s.code}{s.tin ? ` · TIN ${s.tin}` : ''}</span></td>
                    <td className="py-2.5 pr-3 text-fg-muted">{s.categoryName ?? '—'}{s.departmentName ? <span className="block text-[11px] text-fg-subtle">{s.departmentName}</span> : null}</td>
                    <td className="py-2.5 pr-3 text-fg-muted">{s.contactPerson ?? ''}{s.phone && <span className="block">{s.phone}</span>}{s.email && <span className="block text-[11px]">{s.email}</span>}</td>
                    <td className="py-2.5 pr-3 text-right tabular">{mm({ UGX: s.totalSpendUGX, USD: s.totalSpendUSD })}<span className="block text-[11px] text-fg-subtle">{s.expenseCount} bill{s.expenseCount === 1 ? '' : 's'}</span></td>
                    <td className={cn('py-2.5 pr-3 text-right tabular', owes ? 'font-semibold text-danger' : 'text-fg-subtle')}>{owes ? mm(owed) : '—'}</td>
                    <td className="py-2.5 pr-3 text-fg-muted">{s.lastExpenseDate ? fmtDay(s.lastExpenseDate) : '—'}</td>
                    {canManage && (
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${s.name}`} icon={<Pencil className="size-3.5" />} onClick={() => onEdit(s)}>Edit</Button>
                        <Button size="sm" variant="ghost" aria-label={`Delete ${s.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={() => { if (confirm(s.expenseCount ? `${s.name} has ${s.expenseCount} expense(s). They will be archived so history stays intact. Continue?` : `Delete the supplier ${s.name}?`)) remove.mutate(s); }} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function SupplierDialog({ sup, cats, depts, onClose }: { sup: SupplierDTO | null; cats: ExpenseCategoryItemDTO[]; depts: HotelDepartmentDTO[]; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [f, setF] = useState({
    name: sup?.name ?? '', categoryCode: sup?.categoryCode ?? '', department: sup?.department ?? '', contactPerson: sup?.contactPerson ?? '',
    phone: sup?.phone ?? '', email: sup?.email ?? '', tin: sup?.tin ?? '', address: sup?.address ?? '', paymentDetails: sup?.paymentDetails ?? '',
    notes: sup?.notes ?? '', isActive: sup?.isActive ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const n = (v: string) => v.trim() || null;
      const body = { name: f.name.trim(), categoryCode: n(f.categoryCode), department: n(f.department), contactPerson: n(f.contactPerson), phone: n(f.phone), email: n(f.email), tin: n(f.tin), address: n(f.address), paymentDetails: n(f.paymentDetails), notes: n(f.notes), isActive: f.isActive };
      return sup ? patch(`/expenses/suppliers/${sup.id}`, body) : post('/expenses/suppliers', body);
    },
    onSuccess: () => { toast.success(sup ? 'Supplier saved' : 'Supplier added'); invalidate(); onClose(); },
    onError: err,
  });
  return (
    <Dialog open onClose={onClose} size="md" title={sup ? `Edit ${sup.name}` : 'New supplier'} description="Contacts and payment details for someone the hotel buys from.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <TextInput label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Mbale Fresh Market" />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Usually supplies" value={f.categoryCode} onChange={(e) => setF({ ...f, categoryCode: e.target.value })}>
            <option value="">— any —</option>
            {cats.filter((c) => c.isActive || c.code === f.categoryCode).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </SelectInput>
          <SelectInput label="Department" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>
            <option value="">— any —</option>
            {depts.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </SelectInput>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Contact person" value={f.contactPerson} onChange={(e) => setF({ ...f, contactPerson: e.target.value })} />
          <TextInput label="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <TextInput label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="TIN" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} />
          <TextInput label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </div>
        <TextInput label="How to pay them" value={f.paymentDetails} onChange={(e) => setF({ ...f, paymentDetails: e.target.value })} placeholder="e.g. MTN MoMo 0772…, or Stanbic a/c …" />
        <TextArea label="Notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" hint="Archived suppliers stay in history but can’t be picked for new expenses" />
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2}>{sup ? 'Save' : 'Add supplier'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ───────────────────────── Record / edit an expense ───────────────────────── */

function ExpenseDialog({ expense, cats, sups, depts, onClose }: { expense: ExpenseDTO | null; cats: ExpenseCategoryItemDTO[]; sups: SupplierDTO[]; depts: HotelDepartmentDTO[]; onClose: () => void }) {
  const invalidate = useInvalidate();
  const activeCats = cats.filter((c) => c.isActive || c.code === expense?.category);
  const firstCat = activeCats[0];
  const [f, setF] = useState({
    date: expense?.date ?? today(),
    category: expense?.category ?? firstCat?.code ?? '',
    department: expense?.department ?? firstCat?.defaultDepartment ?? depts[0]?.code ?? 'ADMIN_GENERAL',
    title: expense?.title ?? '',
    supplierId: expense?.supplierId ?? '',
    vendor: expense?.supplierId ? '' : expense?.vendor ?? '',
    amount: expense ? toMajor(expense.amountMinor, expense.currency) : '',
    currency: (expense?.currency ?? 'UGX') as 'UGX' | 'USD',
    paymentMethod: (expense?.paymentMethod ?? 'CASH') as ExpensePaymentMethod,
    paymentStatus: (expense?.paymentStatus ?? 'PAID') as 'PAID' | 'UNPAID',
    dueDate: expense?.dueDate ?? '',
    referenceNumber: expense?.referenceNumber ?? '',
    description: expense?.description ?? '',
  });
  const pickCategory = (code: string) => {
    const c = cats.find((x) => x.code === code);
    setF((p) => ({ ...p, category: code, department: !expense && c?.defaultDepartment ? c.defaultDepartment : p.department }));
  };
  const pickSupplier = (id: string) => {
    const s = sups.find((x) => x.id === id);
    setF((p) => ({ ...p, supplierId: id, vendor: '', ...(s?.categoryCode && !expense && !p.title ? { category: s.categoryCode } : {}) }));
  };
  const save = useMutation({
    mutationFn: () => {
      const amountMinor = toMinorStr(f.amount, f.currency);
      if (!amountMinor) throw new Error('Enter the amount');
      if (f.title.trim().length < 2) throw new Error('Say what the money was spent on');
      if (!f.category) throw new Error('Pick a category');
      const body = {
        date: f.date, department: f.department, category: f.category, title: f.title.trim(),
        supplierId: f.supplierId || null, vendor: f.supplierId ? null : f.vendor.trim() || null,
        amountMinor, currency: f.currency, paymentMethod: f.paymentMethod, paymentStatus: f.paymentStatus,
        dueDate: f.paymentStatus === 'UNPAID' && f.dueDate ? f.dueDate : null,
        referenceNumber: f.referenceNumber.trim() || null, description: f.description.trim() || null,
      };
      return expense ? patch<ExpenseDTO>(`/expenses/${expense.id}`, body) : post<ExpenseDTO>('/expenses', body);
    },
    onSuccess: (e) => { toast.success(expense ? `${e.number} updated` : `${e.number} recorded`); invalidate(); onClose(); },
    onError: err,
  });
  return (
    <Dialog open onClose={onClose} size="md" title={expense ? `Edit ${expense.number}` : 'Record an expense'} description="A bill, a purchase or a payment out of the hotel.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <TextInput label="What was it for?" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. 50 litres diesel for the generator" />
        <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
          <TextInput label="Amount" required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="e.g. 250000" />
          <SelectInput label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as 'UGX' | 'USD' })}><option>UGX</option><option>USD</option></SelectInput>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Category" value={f.category} onChange={(e) => pickCategory(e.target.value)}>
            {activeCats.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </SelectInput>
          <SelectInput label="Department" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>
            {depts.filter((d) => d.isActive || d.code === f.department).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </SelectInput>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Supplier" value={f.supplierId} onChange={(e) => pickSupplier(e.target.value)}>
            <option value="">— not on the list —</option>
            {sups.filter((s) => s.isActive || s.id === f.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </SelectInput>
          <TextInput label="Or paid to" disabled={!!f.supplierId} value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} placeholder={f.supplierId ? 'the supplier above' : 'e.g. market vendor'} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput label="Date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <SelectInput label="Paid by" value={f.paymentMethod} onChange={(e) => setF({ ...f, paymentMethod: e.target.value as ExpensePaymentMethod })}>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </SelectInput>
          <TextInput label="Receipt / invoice no." value={f.referenceNumber} onChange={(e) => setF({ ...f, referenceNumber: e.target.value })} />
        </div>
        <div className="grid gap-3 rounded-lg border border-line bg-surface-2/40 p-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 text-xs">
            <span className="font-medium text-fg">Paid already?</span>
            <div className="flex rounded-lg border border-line bg-surface p-0.5">
              {(['PAID', 'UNPAID'] as const).map((s) => (
                <button key={s} type="button" onClick={() => setF({ ...f, paymentStatus: s })} className={cn('flex-1 rounded-md px-2.5 py-1 font-medium', f.paymentStatus === s ? 'bg-fg text-bg' : 'text-fg-muted')}>{s === 'PAID' ? 'Yes, paid' : 'No — owed'}</button>
              ))}
            </div>
          </div>
          {f.paymentStatus === 'UNPAID' && <TextInput label="Pay by" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}
        </div>
        <TextArea label="Notes" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Optional — who approved it, why" />
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>{expense ? 'Save changes' : 'Record expense'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

