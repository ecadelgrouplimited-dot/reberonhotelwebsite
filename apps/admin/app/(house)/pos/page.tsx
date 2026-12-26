'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BedDouble,
  Armchair,
  ArrowLeft,
  BarChart3,
  ChefHat,
  Clock,
  Coffee,
  CreditCard,
  Dumbbell,
  Edit3,
  Flame,
  FolderPlus,
  LayoutGrid,
  ListFilter,
  Minus,
  Pencil,
  Plus,
  Presentation,
  Printer,
  Receipt,
  Search,
  Settings2,
  ShoppingBag,
  Trash2,
  UserRound,
  Wine,
  X,
  Split as SplitIcon,
  List as ListIcon,
  PackageX,
  Archive,
  RotateCcw,
  type LucideIcon,
  Boxes,
} from 'lucide-react';
import { useRouter as useNavRouter } from 'next/navigation';
import type {
  CurrencyCode,
  PosInHouseGuestDTO,
  PosItemDTO,
  PosOrderDTO,
  PosRemovedItemDTO,
  PosOrderStatus,
  PosOutletDTO,
  PosOutletType,
  PosPaymentMethod,
  PosStaffDTO,
  PosTableDTO,
} from '@reberon/contracts';
import { ApiError, OfflineQueuedError, del, get, patch, post } from '@/lib/api';
import { useMe, useCan } from '@/lib/providers';
import { money } from '@/lib/money';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, Kbd, Pill, Skeleton } from '@/components/ui/bits';
import { useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { DeleteConfirmDialog } from '@/components/ui/delete-dialog';
import { printDocument } from '@/components/documents/documents-panel';
import {
  AgeBadge,
  CashPad,
  CATEGORY_DOTS,
  PAYMENT_LABELS,
  PayMethodPicker,
  QUICK_MODIFIERS,
  businessDay,
  parseMajor,
  printPosSlip,
  toMajorStr,
  unitPrice,
  useNow,
  printOfflineSlip,
} from '@/components/pos/pos-kit';
import { BillCard, KitchenBoard } from '@/components/pos/boards';
import { SettleDialog } from '@/components/pos/settle-dialog';
import { RoomGuestPicker } from '@/components/pos/room-guest';
import { SplitEditor, payLabel, paymentParts, splitState, startSplit, type SplitRow } from '@/components/pos/split-pay';
import { CategoryDialog, MenuItemDialog, type BarcodeOwner, type PosStockItem } from '@/components/pos/menu-dialogs';
import { normalizeBarcode } from '@reberon/contracts';
import { scanBeep, useBarcodeScanner } from '@/lib/barcode-scan';
import { ShiftDialog } from '@/components/pos/shift-dialog';
import { Armchair as _Armchair, ChefHat as _ChefHat, Store as _Store, Wallet as _Wallet } from 'lucide-react';
import { useScreenActions } from '@/components/os/screen-actions';
import { enterTill, useTillMode } from '@/lib/till-mode';
import { TillBar } from '@/components/pos/till';
import { SLIP_WIDTHS, getAutoPrint, getSlipWidth, setAutoPrint, setSlipWidth, type SlipWidth } from '@/lib/slip-width';
import { playAlertChime } from '@/components/shell/live-alerts';
import { Flame as _Flame, Monitor as _Monitor } from 'lucide-react';
import { publishCustomerView } from '@/lib/customer-display';
import { sendMenuToCounterHelper } from '@/lib/counter-link';
import type { MenuItem } from '@/components/os/context-menu';
import { FloorView, TableChips } from '@/components/pos/floor';
import type { KitchenCard } from '@/components/pos/boards';

interface CartLine {
  item: PosItemDTO;
  quantity: number;
  notes: string;
}

type View = 'SELL' | 'TABLES' | 'BILLS' | 'KITCHEN' | 'BAR' | 'MY_SALES';
type BillFilter = 'OPEN' | 'PAID' | 'ALL';

const OUTLET_ICON: Record<PosOutletType, LucideIcon> = {
  KITCHEN: ChefHat,
  BAR: Wine,
  HEALTH_CLUB: Dumbbell,
  CONFERENCE: Presentation,
};

const ACTIVE_KITCHEN: PosOrderStatus[] = ['PENDING', 'PREPARING', 'READY'];
const DISCOUNT_STEPS = [0, 5, 10, 15, 100];

export default function PosPage() {
  const qc = useQueryClient();
  const me = useMe();
  const can = useCan();
  const navRouter = useNavRouter();
  const canStock = can('inventory:manage');
  const confirm = useConfirm();
  const canDeleteRecords = can('records:delete');
  const canManageTables = can('pos:manage');
  const now = useNow();
  const searchRef = useRef<HTMLInputElement>(null);
  const ticketRef = useRef<HTMLDivElement>(null);

  const [view, setView] = useState<View>(me.role === 'KITCHEN' ? 'KITCHEN' : 'SELL');
  const [outletCode, setOutletCode] = useState<string | null>(null);
  const till = useTillMode();
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('UGX');
  const [manage, setManage] = useState(false);

  // Ticket
  const [cart, setCart] = useState<CartLine[]>([]);
  const [noteLineId, setNoteLineId] = useState<string | null>(null);
  const [targetOpenOrder, setTargetOpenOrder] = useState<PosOrderDTO | null>(null);
  const [editingOpenOrder, setEditingOpenOrder] = useState<PosOrderDTO | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [tableOrRoom, setTableOrRoom] = useState('');
  const [tableId, setTableId] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [discountPercent, setDiscountPercent] = useState(0);
  const [customDiscount, setCustomDiscount] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>('CASH');
  const [reservationId, setReservationId] = useState('');
  const [roomPicking, setRoomPicking] = useState(false);
  const [cashTendered, setCashTendered] = useState('');
  /** Pay now in parts (null: one method) */
  const [splitRows, setSplitRows] = useState<SplitRow[] | null>(null);

  // Bills & My sales
  const [billFilter, setBillFilter] = useState<BillFilter>('OPEN');
  const [myFilter, setMyFilter] = useState<BillFilter>('PAID');
  const [billLayout, setBillLayout] = useState<'CARDS' | 'TABLE'>('CARDS');
  // The menu as tiles or as a compact list — each till remembers its own choice.
  const [menuLayout, setMenuLayoutState] = useState<'CARDS' | 'LIST'>('CARDS');
  useEffect(() => {
    if (localStorage.getItem('rb.pos.menuLayout') === 'LIST') setMenuLayoutState('LIST');
  }, []);
  const setMenuLayout = (v: 'CARDS' | 'LIST') => {
    setMenuLayoutState(v);
    localStorage.setItem('rb.pos.menuLayout', v);
  };
  const [billDay, setBillDay] = useState('');
  const [removedOpen, setRemovedOpen] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');

  // Dialogs
  const [settleOrder, setSettleOrder] = useState<PosOrderDTO | null>(null);
  const [itemDialog, setItemDialog] = useState<{ item: PosItemDTO | null; barcode?: string; mode?: 'manual' | 'import' } | null>(null);
  const [catOpen, setCatOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [slipWidth, setSlipWidthState] = useState<SlipWidth>('fit');
  const [autoPrint, setAutoPrintState] = useState(false);
  /** This sale's drinks were handed over at the till. Asked every time, so an order never skips the line by accident. */
  const [handedOver, setHandedOver] = useState(false);
  const [showExtras, setShowExtras] = useState<{ discount: boolean; note: boolean }>({ discount: false, note: false });
  const [lastOrder, setLastOrder] = useState<{
    id: string;
    orderNumber: string;
    documentId: string | null;
    where: string;
    totalMinor: string;
    currency: CurrencyCode;
    isSettled: boolean;
  } | null>(null);
  useEffect(() => {
    setSlipWidthState(getSlipWidth());
    setAutoPrintState(getAutoPrint());
  }, []);
  const [deletingMenuItem, setDeletingMenuItem] = useState<PosItemDTO | null>(null);
  const [deletingCat, setDeletingCat] = useState<{ id: string; name: string } | null>(null);

  const { data: outlets, isLoading } = useQuery({
    queryKey: ['pos', 'outlets'],
    queryFn: () => get<PosOutletDTO[]>('/pos/outlets'),
    // Stock counts change as other tills sell: keep them fresh.
    refetchInterval: 30_000,
  });
  const { data: orders, isLoading: ordersLoading } = useQuery({
    queryKey: ['pos', 'orders'],
    queryFn: () => get<PosOrderDTO[]>('/pos/orders'),
    refetchInterval: 10_000,
  });
  // Bills of one chosen day (any day, however old) for the Bills tab.
  const { data: dayOrders, isLoading: dayLoading } = useQuery({
    queryKey: ['pos', 'orders', 'day', billDay],
    queryFn: () => get<PosOrderDTO[]>(`/pos/orders?day=${billDay}`),
    enabled: !!billDay,
  });
  const { data: removedItems } = useQuery({
    queryKey: ['pos', 'removed-items'],
    queryFn: () => get<PosRemovedItemDTO[]>('/pos/items/removed'),
    enabled: removedOpen,
  });
  const restoreItem = useMutation({
    mutationFn: (id: string) => post(`/pos/items/${id}/restore`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      qc.invalidateQueries({ queryKey: ['pos', 'removed-items'] });
      toast.success('Back on the menu');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not put it back'),
  });
  const { data: inHouseGuests } = useQuery({
    queryKey: ['pos', 'in-house-guests'],
    queryFn: () => get<PosInHouseGuestDTO[]>('/pos/in-house-guests'),
  });
  const { data: tables } = useQuery({
    queryKey: ['pos', 'tables'],
    queryFn: () => get<PosTableDTO[]>('/pos/tables'),
    refetchInterval: 15_000,
  });
  const { data: staff } = useQuery({
    queryKey: ['pos', 'staff'],
    queryFn: () => get<PosStaffDTO[]>('/pos/staff'),
    staleTime: 5 * 60_000,
  });
  const { data: stockItems } = useQuery({
    queryKey: ['pos', 'stock-items'],
    queryFn: () => get<PosStockItem[]>('/pos/stock-items'),
    enabled: manage || !!itemDialog,
  });

  const currentOutlet = useMemo(
    () => outlets?.find((o) => o.code === outletCode) ?? outlets?.[0],
    [outlets, outletCode],
  );
  const categories = currentOutlet?.categories ?? [];
  // Till mode keeps the till on the outlet it was opened for.
  useEffect(() => {
    // …except while adding a round to someone's bill: then any outlet's menu may be used.
    if (till && !targetOpenOrder && outlets?.some((o) => o.code === till.outlet) && outletCode !== till.outlet) setOutletCode(till.outlet);
  }, [till, outlets, outletCode, targetOpenOrder]);
  useEffect(() => {
    if (till) setManage(false);
  }, [till]);
  // The kitchen/bar screen: this outlet's order queue only, nothing else.
  const kitchenScreen = till?.screen === 'kitchen';
  const boardView: View = currentOutlet?.type === 'BAR' ? 'BAR' : 'KITCHEN';
  useEffect(() => {
    if (kitchenScreen) setView(boardView);
  }, [kitchenScreen, boardView]);

  const menuById = useMemo(
    () => new Map((outlets ?? []).flatMap((o) => o.categories.flatMap((c) => c.items.map((it) => [it.id, it] as const)))),
    [outlets],
  );

  // Best sellers here, from the bills on hand: one tap to add.
  const popular = useMemo(() => {
    if (!currentOutlet) return [];
    const here = new Map(currentOutlet.categories.flatMap((c, ci) => c.items.map((it) => [it.id, { ...it, dot: CATEGORY_DOTS[ci % CATEGORY_DOTS.length]! }] as const)));
    const counts = new Map<string, number>();
    for (const o of orders ?? []) {
      if (o.outletId !== currentOutlet.id || o.status === 'CANCELLED') continue;
      for (const l of o.items) if (here.has(l.itemId)) counts.set(l.itemId, (counts.get(l.itemId) ?? 0) + l.quantity);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => here.get(id)!)
      .filter((it) => it.isAvailable && unitPrice(it, currency) !== null)
      .slice(0, 6);
  }, [orders, currentOutlet, currency]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories.flatMap((c, ci) =>
      c.items
        .filter((it) => selectedCat === 'ALL' || it.categoryId === selectedCat)
        .filter(
          (it) =>
            !q ||
            it.name.toLowerCase().includes(q) ||
            it.sku.toLowerCase().includes(q) ||
            it.barcodes.some((b) => b.code.toLowerCase().includes(q)) ||
            (it.description ?? '').toLowerCase().includes(q),
        )
        .map((it) => ({ ...it, dot: CATEGORY_DOTS[ci % CATEGORY_DOTS.length]! })),
    );
  }, [categories, selectedCat, search]);

  // ── Derived order lists ──
  const today = businessDay(now);
  const openTabs = useMemo(
    () => (orders ?? []).filter((o) => !o.isSettled && o.status !== 'CANCELLED'),
    [orders],
  );
  // "Today" for money means paid today, whenever the bill was opened.
  const paidToday = useMemo(
    () =>
      (orders ?? []).filter(
        (o) => o.isSettled && o.status !== 'CANCELLED' && businessDay(o.settledAt ?? o.createdAt) === today,
      ),
    [orders, today],
  );
  const voidedToday = useMemo(
    () => (orders ?? []).filter((o) => o.status === 'CANCELLED' && businessDay(o.createdAt) === today).length,
    [orders, today],
  );
  // Every ticket (KOT) still being cooked or waiting to go out — one per round per station. The
  // kitchen screen sees only its own station's tickets, whichever outlet the bill belongs to.
  const stationCards = useMemo<KitchenCard[]>(
    () =>
      (orders ?? [])
        .filter((o) => o.status !== 'CANCELLED')
        .flatMap((o) => o.tickets.filter((t) => ACTIVE_KITCHEN.includes(t.status)).map((ticket) => ({ order: o, ticket })))
        .filter((c) => till?.screen !== 'kitchen' || !currentOutlet || c.ticket.outletId === currentOutlet.id),
    [orders, till, currentOutlet],
  );
  // The bar has its own line, apart from the kitchen's (ADR-110).
  const barIds = useMemo(() => new Set((outlets ?? []).filter((o) => o.type === 'BAR').map((o) => o.id)), [outlets]);
  const barCards = useMemo(() => stationCards.filter((c) => barIds.has(c.ticket.outletId)), [stationCards, barIds]);
  const kitchenCards = useMemo(() => stationCards.filter((c) => !barIds.has(c.ticket.outletId)), [stationCards, barIds]);
  // A new order on the kitchen screen: a chime, and the screen says so for a moment.
  const seenOrders = useRef<Set<string> | null>(null);
  const [freshOrder, setFreshOrder] = useState(false);
  useEffect(() => {
    if (till?.screen !== 'kitchen') return void (seenOrders.current = null);
    if (!orders) return; // still loading: orders already waiting are not new
    const ids = new Set(stationCards.map((c) => c.ticket.id));
    const before = seenOrders.current;
    seenOrders.current = ids;
    if (!before || ![...ids].some((id) => !before.has(id))) return;
    playAlertChime('ding');
    setFreshOrder(true);
    const t = setTimeout(() => setFreshOrder(false), 4000);
    return () => clearTimeout(t);
  }, [stationCards, till, orders]);
  const sumUgx = (list: PosOrderDTO[]) =>
    list.filter((o) => o.currency === 'UGX').reduce((s, o) => s + BigInt(o.totalMinor), 0n);
  const sumUsd = (list: PosOrderDTO[]) =>
    list.filter((o) => o.currency === 'USD').reduce((s, o) => s + BigInt(o.totalMinor), 0n);
  const paidTodayUgx = sumUgx(paidToday);
  const waitingUgx = sumUgx(openTabs);
  const readyIn = (list: KitchenCard[]) => list.filter((c) => c.ticket.status === 'READY').length;
  const readyCount = readyIn(stationCards);

  // Individual server ownership & My Sales metrics (never mix UGX & USD).
  const isMyBill = (o: PosOrderDTO) =>
    o.servedById ? o.servedById === me.id : Boolean(o.servedByName && o.servedByName === me.name);
  const canModifyBill = (o: PosOrderDTO) => canManageTables || isMyBill(o);
  const myOrders = useMemo(() => (orders ?? []).filter(isMyBill), [orders, me.id, me.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const myOpenTabs = useMemo(() => openTabs.filter(isMyBill), [openTabs, me.id, me.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const myPaidToday = useMemo(() => paidToday.filter(isMyBill), [paidToday, me.id, me.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const myVoidedToday = useMemo(
    () => myOrders.filter((o) => o.status === 'CANCELLED' && businessDay(o.createdAt) === today).length,
    [myOrders, today],
  );
  const myPaidTodayUgx = sumUgx(myPaidToday);
  const myPaidTodayUsd = sumUsd(myPaidToday);
  const myWaitingUgx = sumUgx(myOpenTabs);
  const myMethodTotals = useMemo(() => {
    const map = new Map<PosPaymentMethod, bigint>();
    for (const o of myPaidToday) {
      if (o.currency !== 'UGX') continue;
      for (const p of paymentParts(o)) map.set(p.method, (map.get(p.method) ?? 0n) + BigInt(p.amountMinor));
    }
    return [...map.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1));
  }, [myPaidToday]);
  const myBills = useMemo(
    () => (myFilter === 'OPEN' ? myOpenTabs : myFilter === 'PAID' ? myPaidToday : myOrders),
    [myFilter, myOpenTabs, myPaidToday, myOrders],
  );
  const editableOpenTabs = useMemo(() => openTabs.filter(canModifyBill), [openTabs, canManageTables, me.id, me.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const prepTarget = (o: PosOrderDTO) =>
    Math.max(10, ...o.items.map((i) => menuById.get(i.itemId)?.prepMinutes ?? 0));

  // ── Ticket maths ──
  const lineUnit = (l: CartLine) => unitPrice(l.item, currency) ?? 0n;
  const subtotal = cart.reduce((acc, l) => acc + lineUnit(l) * BigInt(l.quantity), 0n);
  const customDiscountMinor = customDiscount.trim() ? parseMajor(customDiscount, currency) : null;
  const discountMinor = (() => {
    const d = customDiscount.trim()
      ? (customDiscountMinor ?? 0n)
      : (subtotal * BigInt(discountPercent)) / 100n;
    return d > subtotal ? subtotal : d;
  })();
  const total = subtotal - discountMinor;
  const itemCount = cart.reduce((a, l) => a + l.quantity, 0);
  const tendered = paymentMethod === 'CASH' ? parseMajor(cashTendered, currency) : null;
  const splitPay = splitRows ? splitState(splitRows, total, currency) : null;
  const payToRoom = splitPay ? splitPay.hasRoom : paymentMethod === 'ROOM_FOLIO';
  const shortPaid = tendered !== null && tendered > 0n && tendered < total;
  const pickedTable = (tables ?? []).find((t) => t.id === tableId) ?? null;
  const pickedTableBill = pickedTable?.openBills[0]
    ? openTabs.find((o) => o.id === pickedTable.openBills[0]!.id) ?? null
    : null;
  const ticketLocked = !!(editingOpenOrder || targetOpenOrder);
  // A new bill is yours; a bill you add to or edit keeps whoever opened it.
  const servedBy = (editingOpenOrder ?? targetOpenOrder)?.servedByName || me.name || 'Staff';

  // ── What the guest sees on a customer display (The House Desktop) ──
  useEffect(() => {
    const base = editingOpenOrder ?? targetOpenOrder;
    if (!cart.length && !base) return publishCustomerView(null);
    const existing = (base?.items ?? []).map((i) => ({ name: i.itemName, quantity: i.quantity, amountMinor: i.totalMinor }));
    const added = cart.map((l) => ({ name: l.item.name, quantity: l.quantity, amountMinor: (lineUnit(l) * BigInt(l.quantity)).toString() }));
    const baseSub = base ? BigInt(base.subtotalMinor) : 0n;
    const baseDisc = base ? BigInt(base.discountMinor) : 0n;
    publishCustomerView({
      outletName: currentOutlet?.name ?? '',
      currency: base?.currency ?? currency,
      lines: [...existing, ...added],
      subtotalMinor: (baseSub + subtotal).toString(),
      discountMinor: (baseDisc + discountMinor).toString(),
      totalMinor: (baseSub - baseDisc + total).toString(),
      tenderedMinor: checkout && tendered !== null && tendered > 0n ? tendered.toString() : null,
      paying: checkout,
      guestName: customerName.trim() || base?.customerName || null,
    });
  }, [cart, editingOpenOrder, targetOpenOrder, currentOutlet, currency, subtotal, discountMinor, total, tendered, checkout, customerName]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => publishCustomerView(null), []);
  // The till's menu for the customer display's idle loop (Windows 7 tills' Counter Helper).
  useEffect(() => {
    if (!currentOutlet) return;
    sendMenuToCounterHelper({
      outlet: currentOutlet.name,
      items: currentOutlet.categories.flatMap((c) => c.items).filter((i) => i.isAvailable && BigInt(i.priceMinorUGX) > 0n).map((i) => ({ name: i.name, priceMinor: i.priceMinorUGX, currency: 'UGX' as const })),
    });
  }, [currentOutlet]);

  // ── Right-click & keys on this screen ──
  useScreenActions('Point of Sale', [
    { label: 'New bill', icon: Plus, key: 'n', onSelect: () => { resetTicket(); setView('SELL'); setTimeout(() => searchRef.current?.focus(), 50); } },
    { label: 'Search the menu', icon: Search, hint: '/', onSelect: () => { setView('SELL'); setTimeout(() => searchRef.current?.focus(), 50); } },
    { kind: 'separator' },
    { label: 'Sell', icon: ShoppingBag, key: 's', onSelect: () => setView('SELL') },
    { label: 'Tables', icon: _Armchair, key: 't', onSelect: () => setView('TABLES') },
    { label: 'Open bills', icon: Receipt, key: 'b', onSelect: () => { setView('BILLS'); setBillFilter('OPEN'); } },
    { label: 'Kitchen orders', icon: _ChefHat, key: 'k', onSelect: () => setView('KITCHEN') },
    { label: 'Bar orders', icon: Wine, key: 'w', onSelect: () => setView('BAR') },
    { label: 'Paid today', icon: _Wallet, onSelect: () => { setView('BILLS'); setBillFilter('PAID'); } },
    { kind: 'separator' },
    ...((till ? [] : outlets ?? []).slice(0, 4).map((o, i) => ({ label: `Outlet: ${o.name}`, icon: _Store, key: String(i + 1), onSelect: () => { setOutletCode(o.code); setView('SELL'); } })) as MenuItem[]),
    { kind: 'separator' },
    { label: manage ? 'Done editing the menu' : 'Manage the menu', icon: Settings2, key: 'm', onSelect: () => { setView('SELL'); setManage((v) => !v); } },
    { label: 'Shift report & handover', icon: BarChart3, key: 'h', onSelect: () => setShiftOpen(true) },
  ]);

  // ── Keyboard: "/" jumps to search; F2 holds bill; F4 charges; Esc exits checkout ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (view !== 'SELL') return;
      const el = e.target as HTMLElement;
      const inField = Boolean(el.closest('input, textarea, select, [contenteditable="true"]'));
      if (e.key === '/' && !inField) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === 'Escape' && checkout) {
        e.preventDefault();
        setCheckout(false);
        return;
      }
      if (e.key === 'F2' && cart.length > 0 && !placeOrder.isPending && !editingOpenOrder && !targetOpenOrder) {
        e.preventDefault();
        placeOrder.mutate(false);
        return;
      }
      if (e.key === 'F4' && cart.length > 0 && !placeOrder.isPending && !editingOpenOrder && !targetOpenOrder) {
        e.preventDefault();
        if (!checkout) setCheckout(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, checkout, cart.length, editingOpenOrder, targetOpenOrder]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Stock (ADR-091) ──
  // A menu item tied to a stock item sells only what the store holds. Editing a bill, its own lines
  // were already taken from the store, so they count as available again.
  const stockLimit = (item: PosItemDTO): number | null => {
    const live = menuById.get(item.id)?.stockOnHand ?? item.stockOnHand;
    if (live == null) return null;
    const already = editingOpenOrder ? editingOpenOrder.items.filter((l) => l.itemId === item.id).reduce((a, l) => a + l.quantity, 0) : 0;
    return live + already;
  };
  const adjustStock = (item: PosItemDTO) => {
    const st = stockItems?.find((x) => x.id === item.inventoryItemId);
    navRouter.push(`/inventory?q=${encodeURIComponent(st?.name ?? item.name)}`);
  };
  const stockAllows = (item: PosItemDTO, wanted: number): boolean => {
    const limit = stockLimit(item);
    if (limit == null || wanted <= limit) return true;
    toast.error(limit <= 0 ? `${item.name} is out of stock` : `Only ${limit} ${item.name} left in stock`, {
      id: `stock-${item.id}`,
      description: canStock
        ? 'If more has arrived, adjust the stock first (count it or record the delivery), then sell.'
        : 'If more has arrived, ask a manager to adjust the stock in Inventory before selling it.',
      duration: 8000,
      ...(canStock ? { action: { label: 'Adjust stock', onClick: () => adjustStock(item) } } : {}),
    });
    return false;
  };

  // ── Cart handlers ──
  const addToCart = (item: PosItemDTO, qty = 1): boolean => {
    if (!item.isAvailable) {
      toast.error(`${item.name} is sold out`);
      return false;
    }
    if (unitPrice(item, currency) === null) {
      toast.error(`${item.name} has no ${currency} price`);
      return false;
    }
    const inCart = cart.find((c) => c.item.id === item.id)?.quantity ?? 0;
    if (!stockAllows(item, inCart + qty)) return false;
    setCart((prev) => {
      const idx = prev.findIndex((x) => x.item.id === item.id);
      if (idx < 0) return [...prev, { item, quantity: qty, notes: '' }];
      const copy = [...prev];
      copy[idx] = { ...copy[idx]!, quantity: copy[idx]!.quantity + qty };
      return copy;
    });
    return true;
  };

  // ── Scan and sell (ADR-057) ──
  // Every barcode on every outlet's menu, from the menu already loaded: a scan resolves at once,
  // and offline too. A menu item's own barcode beats one it has through its stock item.
  const scanIndex = useMemo(() => {
    const map = new Map<string, { item: PosItemDTO; outlet: PosOutletDTO; pack: number; own: boolean }[]>();
    for (const o of outlets ?? [])
      for (const c of o.categories)
        for (const it of c.items)
          for (const b of it.barcodes) {
            const list = map.get(b.code) ?? [];
            list.push({ item: it, outlet: o, pack: b.packQuantity, own: !b.fromStock });
            map.set(b.code, list);
          }
    for (const list of map.values()) list.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.item.isAvailable) - Number(a.item.isAvailable));
    return map;
  }, [outlets]);

  const barcodeOwner = (code: string): BarcodeOwner | null => {
    const st = stockItems?.find((s) => s.barcodes.some((b) => b.code === code));
    if (st) return { kind: 'stock', id: st.id, name: st.name };
    const own = scanIndex.get(code)?.find((h) => h.own);
    return own ? { kind: 'menu', id: own.item.id, name: own.item.name } : null;
  };

  const onScan = async (code: string) => {
    if (!currentOutlet) return;
    if (view !== 'SELL') setView('SELL');
    const hits = scanIndex.get(code) ?? [];
    const here = hits.filter((h) => h.outlet.id === currentOutlet.id);
    if (here.length) {
      const h = here[0]!;
      if (addToCart(h.item, h.pack)) {
        scanBeep('ok');
        toast.success(h.pack > 1 ? `${h.pack} × ${h.item.name}` : h.item.name, { id: 'pos-scan', duration: 1500 });
      } else scanBeep('error');
      return;
    }
    scanBeep('unknown');
    if (hits.length) {
      const names = [...new Set(hits.map((h) => h.outlet.name))].join(' and ');
      toast.error(`${hits[0]!.item.name} is sold at ${names}, not ${currentOutlet.name}`, { id: 'pos-scan' });
      return;
    }
    // Not on any menu. Is it a stock item that just isn't for sale yet?
    let stock: PosStockItem | undefined;
    try {
      const list = await qc.fetchQuery({ queryKey: ['pos', 'stock-items'], queryFn: () => get<PosStockItem[]>('/pos/stock-items'), staleTime: 60_000 });
      stock = list.find((s) => s.barcodes.some((b) => b.code === code));
    } catch {
      /* offline with nothing cached: treat as unknown */
    }
    const addable = !till && currentOutlet.categories.length > 0;
    toast.error(stock ? `${stock.name} is in stock but not on the ${currentOutlet.name} menu` : `No product has the barcode ${code}`, {
      id: 'pos-scan',
      duration: 8000,
      ...(addable
        ? { action: { label: stock ? 'Put it on the menu' : 'Add it to the menu', onClick: () => setItemDialog({ item: null, barcode: code }) } }
        : { description: till ? 'Ask a manager to add it to the menu.' : undefined }),
    });
  };

  useBarcodeScanner((code) => void onScan(code), {
    enabled: !kitchenScreen && view !== 'KITCHEN' && view !== 'BAR' && !itemDialog && !settleOrder && !shiftOpen && !catOpen,
  });

  const updateQty = (itemId: string, delta: number) => {
    if (delta > 0) {
      const line = cart.find((c) => c.item.id === itemId);
      if (line && !stockAllows(line.item, line.quantity + delta)) return;
    }
    setCart((prev) =>
      prev
        .map((l) => (l.item.id === itemId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  };

  const setLineNote = (itemId: string, notes: string) =>
    setCart((prev) => prev.map((l) => (l.item.id === itemId ? { ...l, notes } : l)));

  const toggleModifier = (itemId: string, mod: string) =>
    setCart((prev) =>
      prev.map((l) => {
        if (l.item.id !== itemId) return l;
        const parts = l.notes.split(',').map((s) => s.trim()).filter(Boolean);
        const next = parts.includes(mod) ? parts.filter((p) => p !== mod) : [...parts, mod];
        return { ...l, notes: next.join(', ') };
      }),
    );

  const switchCurrency = (c: CurrencyCode) => {
    if (c === currency) return;
    if (ticketLocked) return toast.info('A held bill keeps the currency it was opened in');
    const unpriced = cart.filter((l) => unitPrice(l.item, c) === null);
    if (unpriced.length) {
      return toast.error(`${unpriced.map((l) => l.item.name).join(', ')} ${unpriced.length > 1 ? 'have' : 'has'} no ${c} price`);
    }
    setCurrency(c);
    setCashTendered('');
  };

  /** A room guest on the bill: their name, and the room as the spot unless a table was chosen. */
  const pickRoomGuest = (g: PosInHouseGuestDTO | null) => {
    setReservationId(g?.reservationId ?? '');
    if (!g) return;
    setCustomerName(g.guestName);
    if (g.guestPhone && !customerPhone.trim()) setCustomerPhone(g.guestPhone);
    if (!tableId && g.rooms && (!tableOrRoom.trim() || /^room\b/i.test(tableOrRoom.trim()))) setTableOrRoom(`Room ${g.rooms}`);
  };

  const resetTicket = () => {
    setHandedOver(false);
    if (kitchenScreen) setView(boardView); // a round sent (or dropped) from the kitchen screen returns to its orders
    setCart([]);
    setTargetOpenOrder(null);
    setEditingOpenOrder(null);
    setCustomerName('');
    setCustomerPhone('');
    setTableOrRoom('');
    setTableId(null);
    setOrderNotes('');
    setDiscountPercent(0);
    setCustomDiscount('');
    setCashTendered('');
    setSplitRows(null);
    setReservationId('');
    setRoomPicking(false);
    setPaymentMethod('CASH');
    setCheckout(false);
    setNoteLineId(null);
    setShowExtras({ discount: false, note: false });
  };

  const focusOutletOf = (o: PosOrderDTO) => {
    const out = outlets?.find((x) => x.id === o.outletId);
    if (out) setOutletCode(out.code);
    setSelectedCat('ALL');
    setView('SELL');
  };

  // A round is open to every till: the kitchen adds a drink, the bar a plate. The menu stays on this
  // till's own outlet (switchable above the menu); only editing, voiding and moving a bill stay owned.
  const startRound = (o: PosOrderDTO) => {
    resetTicket();
    setTargetOpenOrder(o);
    setCurrency(o.currency);
    setTableOrRoom(o.tableOrRoom ?? '');
    setTableId(o.tableId);
    setCustomerName(o.customerName ?? '');
    setReservationId(o.reservationId ?? '');
    if (!till) focusOutletOf(o);
    else {
      setSelectedCat('ALL');
      setView('SELL');
    }
    toast.info(`Adding a round to ${o.tableOrRoom || o.orderNumber}${isMyBill(o) ? '' : ` (${o.servedByName || 'another server'}'s bill)`}`);
  };

  const editBill = (o: PosOrderDTO) => {
    if (!canModifyBill(o)) {
      toast.error(`Only ${o.servedByName || 'the server'} or a manager can edit ${o.orderNumber}. Ask them to hand it over first.`);
      return;
    }
    resetTicket();
    setEditingOpenOrder(o);
    setCurrency(o.currency);
    setCart(
      o.items.map((line) => ({
        item: menuById.get(line.itemId) ?? {
          id: line.itemId,
          categoryId: '',
          sku: 'POS',
          name: line.itemName,
          description: null,
          priceMinorUGX: line.unitPriceMinor,
          priceMinorUSD: line.unitPriceMinor,
          isAvailable: true,
          prepMinutes: null,
          inventoryItemId: null,
          barcodes: [],
        },
        quantity: line.quantity,
        notes: line.notes ?? '',
      })),
    );
    setTableOrRoom(o.tableOrRoom ?? '');
    setTableId(o.tableId);
    setCustomerName(o.customerName ?? '');
    setCustomerPhone(o.customerPhone ?? '');
    setReservationId(o.reservationId ?? '');
    setOrderNotes(o.notes ?? '');
    setCustomDiscount(o.discountMinor !== '0' ? toMajorStr(o.discountMinor, o.currency) : '');
    focusOutletOf(o);
  };

  // ── Mutations ──
  const lines = () => cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity, notes: l.notes.trim() || undefined }));

  // A Health Club membership on the bill enrols the guest when it is paid (ADR-072): their name is needed.
  const membershipInCart = cart.some((l) => (l.item.clubDays ?? 0) > 1);

  const placeOrder = useMutation({
    mutationFn: (settleNow: boolean) => {
      if (settleNow && membershipInCart && !customerName.trim() && !(targetOpenOrder ?? editingOpenOrder)?.customerName) {
        throw new Error('This bill has a membership: type the member’s name (and phone) first — they become a Health Club member when it is paid.');
      }
      if (editingOpenOrder) {
        return patch<PosOrderDTO>(`/pos/orders/${editingOpenOrder.id}`, {
          tableOrRoom: tableOrRoom.trim() || null,
          tableId,
          customerName: customerName.trim() || null,
          customerPhone: customerPhone.trim() || null,
          reservationId: reservationId || null,
          discountMinor: discountMinor.toString(),
          notes: orderNotes.trim() || null,
          items: cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity, notes: l.notes.trim() || null })),
        });
      }
      if (targetOpenOrder) {
        return post<PosOrderDTO>(`/pos/orders/${targetOpenOrder.id}/items`, {
          outletId: currentOutlet?.id,
          notes: orderNotes.trim() || undefined,
          items: lines(),
        });
      }
      if (!currentOutlet) throw new Error('Choose an outlet');
      return post<PosOrderDTO>('/pos/orders', {
        outletId: currentOutlet.id,
        // A bill tagged with a room guest stays linked to the stay (so it shows at their check-out), paid or not.
        reservationId: reservationId || undefined,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        tableOrRoom: tableOrRoom.trim() || undefined,
        tableId: tableId ?? undefined,
        paymentMethod: settleNow ? (splitRows ? splitRows[0]!.method : paymentMethod) : 'CASH',
        split: settleNow && splitPay ? splitPay.parts : undefined,
        currency,
        discountMinor: discountMinor.toString(),
        notes: orderNotes.trim() || undefined,
        settleNow,
        // Given to the guest at the till: it skips the bar's line. Kitchen food on the bill still queues.
        status: settleNow && handedOver && currentOutlet.type === 'BAR' ? 'COMPLETED' : undefined,
        items: lines(),
      });
    },
    onSuccess: (order, settleNow) => {
      qc.invalidateQueries({ queryKey: ['pos', 'orders'] });
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['admin-pulse'] });
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
      const where = order.tableOrRoom || order.orderNumber;
      setLastOrder({
        id: order.id,
        orderNumber: order.orderNumber,
        documentId: order.documentId ?? null,
        where,
        totalMinor: order.totalMinor,
        currency: order.currency,
        isSettled: Boolean(order.isSettled || settleNow),
      });
      if (autoPrint) {
        if (settleNow && order.documentId) printDocument(order.documentId, '80MM');
        else if (settleNow) printPosSlip(order.id, 'BILL');
        else {
          // Only the tickets this send created: a round is its own KOT, never the whole table again.
          const before = Math.max(0, ...((editingOpenOrder ?? targetOpenOrder)?.tickets ?? []).map((t) => t.seq));
          for (const t of order.tickets.filter((x) => x.seq > before)) printPosSlip(order.id, 'KOT', t.id);
        }
      }
      const printBill = { label: 'Print bill', onClick: () => printPosSlip(order.id, 'BILL') };
      if (editingOpenOrder) toast.success(`${where} bill updated`, { action: printBill });
      else if (targetOpenOrder) toast.success(`Round sent for ${where}`, { action: printBill });
      else if (!settleNow) toast.success(`${where} sent to the ${currentOutlet?.type === 'BAR' ? 'bar' : 'kitchen'} · waiting payment`, { action: printBill });
      else
        toast.success(`${where} paid · ${money(order.totalMinor, order.currency)}`, {
          description: membershipInCart ? `${order.customerName ?? 'The guest'} is now a Health Club member — see Health Club › Members` : undefined,
          action: order.documentId
            ? { label: 'Print receipt', onClick: () => printDocument(order.documentId!, '80MM') }
            : printBill,
        });
      if (membershipInCart) qc.invalidateQueries({ queryKey: ['healthclub'] });
      resetTicket();
    },
    onError: (e, settleNow) => {
      // Offline: the till keeps selling. The bill is kept on this device, a provisional slip
      // can be printed now, and the real bill number and receipt arrive when it syncs.
      if (e instanceof OfflineQueuedError) {
        const where = tableOrRoom.trim() || targetOpenOrder?.tableOrRoom || editingOpenOrder?.tableOrRoom || 'Walk-up';
        const slip = {
          ref: `OFF-${e.item.id.slice(0, 6).toUpperCase()}`,
          outlet: currentOutlet?.name ?? 'POS',
          where,
          servedBy: servedBy,
          currency,
          lines: cart.map((l) => ({ name: l.item.name, qty: l.quantity, unit: (unitPrice(l.item, currency) ?? 0n).toString(), notes: l.notes })),
          discount: (discountMinor ?? 0n).toString(),
          total: total.toString(),
          paid: settleNow ? (splitRows ? splitRows[0]!.method : paymentMethod) : null,
          at: new Date().toISOString(),
        };
        toast.success(`${where} saved offline · ${money(slip.total, currency)}`, {
          description: settleNow ? 'Paid — the receipt is issued when the connection is back.' : 'It joins the order list when the connection is back.',
          action: { label: 'Print slip', onClick: () => printOfflineSlip(slip) },
          duration: 10_000,
        });
        resetTicket();
        return;
      }
      toast.error(e instanceof ApiError || e instanceof Error ? e.message : 'Could not save the bill');
    },
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: PosOrderStatus }) =>
      patch<PosOrderDTO>(`/pos/orders/${id}/status`, { status }),
    onSuccess: (o) => {
      qc.invalidateQueries({ queryKey: ['pos', 'orders'] });
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
      if (o.status === 'READY') toast.success(`${o.tableOrRoom || o.orderNumber} is ready to serve`);
      if (o.status === 'CANCELLED') toast.success(`${o.orderNumber} voided`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not update the ticket'),
  });

  const ticketStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: PosOrderStatus }) => post<PosOrderDTO>(`/pos/tickets/${id}/status`, { status }),
    onSuccess: (o, v) => {
      qc.invalidateQueries({ queryKey: ['pos', 'orders'] });
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
      const t = o.tickets.find((x) => x.id === v.id);
      if (v.status === 'READY') toast.success(`${o.tableOrRoom || o.orderNumber}: ${t && barIds.has(t.outletId) ? 'BOT' : 'KOT'} ${t?.seq ?? ''} is ready to serve`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not update the ticket'),
  });

  const clearTickets = useMutation({
    mutationFn: (ids: string[]) => post<{ cleared: number }>('/pos/tickets/clear', { ids }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['pos', 'orders'] });
      qc.invalidateQueries({ queryKey: ['pos', 'tables'] });
      toast.success(`${r?.cleared ?? 'Old'} ticket${r?.cleared === 1 ? '' : 's'} marked served`, {
        description: 'Their bills are unchanged; unpaid ones are still in Bills.',
      });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not clear the tickets'),
  });
  const askClearTickets = async (ids: string[]) => {
    const ok = await confirm({
      title: `Clear ${ids.length} old ticket${ids.length === 1 ? '' : 's'}?`,
      body: 'Tickets from before today are marked served and leave the board. Bills, payments and stock are not changed, and the clear is recorded in the audit log.',
      confirm: 'Mark served',
    });
    if (ok) clearTickets.mutate(ids);
  };

  const toggleAvailability = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) => patch(`/pos/items/${id}`, { isAvailable }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      toast.success(v.isAvailable ? 'Back on the menu' : 'Marked sold out');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not update the item'),
  });

  const deleteMenuItem = useMutation({
    mutationFn: (id: string) => del<{ deleted: boolean; archived?: boolean; bills?: number }>(`/pos/items/${id}`),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      qc.invalidateQueries({ queryKey: ['pos', 'removed-items'] });
      setItemDialog(null);
      setDeletingMenuItem(null);
      if (r?.archived)
        toast.success('Removed from the menu', {
          description: `It is on ${r.bills ?? 'some'} past bill line${r.bills === 1 ? '' : 's'}, so it is kept for those records — but it no longer shows anywhere on the POS. Find it under Removed items.`,
        });
      else toast.success('Menu item deleted');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not remove the item'),
  });

  const deleteCategory = useMutation({
    mutationFn: (id: string) => del(`/pos/categories/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      setDeletingCat(null);
      setSelectedCat('ALL');
      toast.success('Category removed');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not remove the category'),
  });

  const voidBill = async (o: PosOrderDTO) => {
    if (!canModifyBill(o)) {
      toast.error(`Only ${o.servedByName || 'the server'} or a manager can void ${o.orderNumber}. Ask them to hand it over first.`);
      return;
    }
    const ok = await confirm({
      title: `Void ${o.orderNumber}?`,
      body: `${o.tableOrRoom || 'Counter'} · ${money(o.totalMinor, o.currency)}. The bill is cancelled and kept in the record; this cannot be undone.`,
      confirm: 'Void bill',
      danger: true,
    });
    if (ok) updateStatus.mutate({ id: o.id, status: 'CANCELLED' });
  };

  const bills = useMemo(() => {
    let list = billDay
      ? (dayOrders ?? [])
      : billFilter === 'OPEN' ? openTabs : billFilter === 'PAID' ? paidToday : (orders ?? []);
    const q = orderSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          (o.tableOrRoom ?? '').toLowerCase().includes(q) ||
          (o.customerName ?? '').toLowerCase().includes(q) ||
          (o.servedByName ?? '').toLowerCase().includes(q) ||
          o.items.some((i) => i.itemName.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [orders, openTabs, paidToday, billFilter, orderSearch, billDay, dayOrders]);

  const modes: { id: View; label: string; icon: LucideIcon; count?: number; hot?: boolean }[] = [
    { id: 'SELL', label: 'Sell', icon: ShoppingBag, count: cart.length ? itemCount : undefined },
    { id: 'TABLES', label: 'Tables', icon: Armchair, count: (tables ?? []).filter((t) => t.openBills.length).length || undefined },
    { id: 'BILLS', label: 'Bills', icon: Receipt, count: openTabs.length || undefined },
    { id: 'KITCHEN', label: 'Kitchen', icon: ChefHat, count: kitchenCards.length || undefined, hot: readyIn(kitchenCards) > 0 },
    { id: 'BAR', label: 'Bar', icon: Wine, count: barCards.length || undefined, hot: readyIn(barCards) > 0 },
    { id: 'MY_SALES', label: 'My sales', icon: UserRound, count: myOpenTabs.length || undefined },
  ];

  return (
    <div className="fade-in pb-24 lg:pb-4">
      {till && (
        <TillBar outletName={`${currentOutlet?.name ?? 'Point of Sale'}${kitchenScreen ? ' · Orders' : ''}`} personName={me.name} />
      )}

      {freshOrder && (
        <div role="status" className="mb-2 animate-pulse rounded-xl bg-[#D76E1B] px-4 py-2 text-center text-base font-semibold text-white">
          New order
        </div>
      )}

      {/* Compact single-row POS bar: mode switch + live totals + till controls */}
      <div className={cn('mb-2.5 flex flex-wrap items-center justify-between gap-2', kitchenScreen && 'hidden')}>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <div role="tablist" aria-label="POS mode" className="inline-flex max-w-full overflow-x-auto rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
            {modes.map((m) => (
              <button
                key={m.id}
                role="tab"
                type="button"
                aria-selected={view === m.id}
                onClick={() => setView(m.id)}
                className={cn(
                  'relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition',
                  view === m.id ? 'bg-fg text-bg shadow-xs' : 'text-fg-muted hover:text-fg',
                )}
              >
                <m.icon className="size-3.5" />
                {m.label}
                {m.count !== undefined && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[10px] font-bold tabular',
                      view === m.id ? 'bg-bg/20' : 'bg-surface-2',
                    )}
                  >
                    {m.count}
                  </span>
                )}
                {m.hot && <span className="absolute right-1 top-1 size-1.5 animate-pulse rounded-full bg-emerald-500" />}
              </button>
            ))}
          </div>

          <div className="hidden items-center gap-1.5 text-[11.5px] xl:flex">
            <StatChip label="Paid" value={money(paidTodayUgx, 'UGX')} dot="bg-emerald-500" onClick={() => { setView('BILLS'); setBillFilter('PAID'); }} />
            <StatChip
              label={`Open · ${openTabs.length}`}
              value={money(waitingUgx, 'UGX')}
              dot="bg-amber-500"
              onClick={() => { setView('BILLS'); setBillFilter('OPEN'); }}
            />
            {readyCount > 0 && (
              <StatChip label="Ready" value={String(readyCount)} dot="bg-emerald-500 animate-pulse" onClick={() => setView(readyIn(kitchenCards) ? 'KITCHEN' : 'BAR')} />
            )}
          </div>
        </div>

        {!till && (
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex items-center gap-1 text-[11.5px] text-fg-muted" title="Thermal slip print width on this till (e.g. 58 mm for POS58)">
              <Printer className="size-3.5 shrink-0" />
              <select
                aria-label="Slip paper width on this till"
                className="input !min-h-8 w-auto max-w-[168px] !py-0.5 text-[11.5px]"
                value={slipWidth}
                onChange={(e) => {
                  const v = e.target.value as SlipWidth;
                  setSlipWidth(v);
                  setSlipWidthState(v);
                  toast.success(v === 'fit' ? 'Slips auto-fit printer' : `Slips print ${v} mm wide on this till`);
                }}
              >
                {SLIP_WIDTHS.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              aria-pressed={autoPrint}
              onClick={() => {
                const next = !autoPrint;
                setAutoPrint(next);
                setAutoPrintState(next);
                toast.success(next ? 'Auto-print enabled on this till' : 'Auto-print turned off');
              }}
              title="Automatically print receipt when charging or KOT when holding"
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-semibold transition',
                autoPrint ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-surface text-fg-muted hover:text-fg',
              )}
            >
              <Printer className="size-3" />
              <span>Auto</span>
            </button>
            <Button variant="secondary" size="sm" icon={<BarChart3 className="size-3.5" />} onClick={() => setShiftOpen(true)}>
              Shift
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<_Monitor className="size-3.5" />}
              disabled={!currentOutlet}
              title="Full-screen till mode locked by PIN/password"
              onClick={() => currentOutlet && enterTill(currentOutlet.code)}
            >
              Till
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={boardView === 'BAR' ? <Wine className="size-3.5" /> : <ChefHat className="size-3.5" />}
              disabled={!currentOutlet}
              title={`Full-screen order list for ${currentOutlet?.name ?? 'this outlet'}`}
              onClick={() => currentOutlet && enterTill(currentOutlet.code, 'kitchen')}
            >
              {boardView === 'BAR' ? 'Bar screen' : 'Kitchen'}
            </Button>
          </div>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-96" />
      ) : view === 'TABLES' ? (
        <FloorView
          tables={tables ?? []}
          outlet={currentOutlet ?? null}
          openTabs={openTabs}
          now={now}
          canManage={canManageTables}
          onNewOrder={(t) => {
            resetTicket();
            setTableId(t.id);
            setTableOrRoom(t.name);
            setView('SELL');
            toast.info(`New order for ${t.name} — tap items to add them`);
          }}
          onCharge={setSettleOrder}
          onRound={startRound}
          onEdit={editBill}
        />
      ) : view === 'KITCHEN' || view === 'BAR' ? (
        ordersLoading ? (
          <Skeleton className="h-80" />
        ) : (
          <div style={kitchenScreen ? { zoom: 1.15 } : undefined}>
          <KitchenBoard
            key={view}
            station={view}
            cards={view === 'BAR' ? barCards : kitchenCards}
            outlets={kitchenScreen && currentOutlet ? [currentOutlet] : (outlets ?? []).filter((o) => (o.type === 'BAR') === (view === 'BAR'))}
            now={now}
            targetOf={prepTarget}
            busyId={ticketStatus.isPending ? (ticketStatus.variables?.id ?? null) : null}
            onAdvance={(id, status) => ticketStatus.mutate({ id, status })}
            onAddItems={startRound}
            onClear={canManageTables ? askClearTickets : undefined}
            clearing={clearTickets.isPending}
          />
          </div>
        )
      ) : view === 'MY_SALES' ? (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="card p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">My paid today · {me.name}</p>
              <p className="mt-1 font-display text-2xl font-extrabold tabular">{money(myPaidTodayUgx, 'UGX')}</p>
              {myPaidTodayUsd > 0n && (
                <p className="font-mono text-xs font-bold text-fg-muted tabular">{money(myPaidTodayUsd, 'USD')}</p>
              )}
              <p className="mt-0.5 text-[11px] text-fg-muted">
                {myPaidToday.length} settled bill{myPaidToday.length === 1 ? '' : 's'}
              </p>
              {myMethodTotals.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {myMethodTotals.map(([m, amt]) => (
                    <span key={m} className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-fg-muted tabular">
                      {PAYMENT_LABELS[m]} · {money(amt, 'UGX')}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="card flex flex-col justify-between p-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">My open bills</p>
                <p className="mt-1 font-display text-2xl font-extrabold tabular">{money(myWaitingUgx, 'UGX')}</p>
                <p className="mt-0.5 text-[11px] text-fg-muted">
                  {myOpenTabs.length} bill{myOpenTabs.length === 1 ? '' : 's'} waiting payment
                </p>
              </div>
              {myOpenTabs.length > 0 && (
                <div className="mt-2">
                  <Button size="sm" variant="secondary" icon={<BarChart3 className="size-3.5" />} onClick={() => setShiftOpen(true)}>
                    Hand over my bills
                  </Button>
                </div>
              )}
            </div>

            <div className="card flex flex-col justify-between p-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Activity today</p>
                <p className="mt-1 font-display text-2xl font-extrabold tabular">
                  {myPaidToday.length + myOpenTabs.length}
                </p>
                <p className="mt-0.5 text-[11px] text-fg-muted">
                  {myVoidedToday > 0 ? `${myVoidedToday} voided today` : 'No voided bills today'}
                </p>
              </div>
              <div className="mt-2">
                <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setView('SELL')}>
                  New bill
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[12px] font-semibold">
              {(
                [
                  ['PAID', `Paid today (${myPaidToday.length})`],
                  ['OPEN', `My open (${myOpenTabs.length})`],
                  ['ALL', `All mine (${myOrders.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMyFilter(id)}
                  className={cn(
                    'rounded-md px-3 py-1.5 transition',
                    myFilter === id ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {!myBills.length ? (
            <div className="card">
              <Empty
                icon={<UserRound className="size-5" />}
                title={myFilter === 'OPEN' ? 'You have no open bills' : 'No sales recorded under your name yet'}
                body="Every bill you ring up (or receive via shift handover) appears here."
                action={
                  <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setView('SELL')}>
                    Start selling
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {myBills.map((o) => (
                <BillCard
                  key={o.id}
                  order={o}
                  now={now}
                  canModify={canModifyBill(o)}
                  onCharge={() => setSettleOrder(o)}
                  onRound={() => startRound(o)}
                  onEdit={() => editBill(o)}
                  onVoid={() => voidBill(o)}
                />
              ))}
            </div>
          )}
        </div>
      ) : view === 'BILLS' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[12px] font-semibold">
              {(
                [
                  ['OPEN', `Waiting payment (${openTabs.length})`],
                  ['PAID', `Paid today (${paidToday.length})`],
                  ['ALL', 'All recent'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setBillFilter(id);
                    setBillDay('');
                  }}
                  className={cn(
                    'rounded-md px-3 py-1.5 transition',
                    billFilter === id && !billDay ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border bg-surface px-2 text-[12px] font-semibold',
                billDay ? 'border-fg' : 'border-line text-fg-muted',
              )}
              title="Every bill opened or paid on one day — any day, however long ago"
            >
              <Clock className="size-3.5" />
              <span className="hidden sm:inline">{billDay ? 'Day' : 'Pick a day'}</span>
              <input
                type="date"
                value={billDay}
                max={today}
                onChange={(e) => setBillDay(e.target.value)}
                className="bg-transparent text-[12px] outline-none"
                aria-label="Bills of one day"
              />
              {billDay && (
                <button type="button" onClick={() => setBillDay('')} className="rounded p-0.5 hover:bg-surface-2" aria-label="Clear the day">
                  <X className="size-3" />
                </button>
              )}
            </label>
            <div className="flex items-center gap-2">
              <label className="relative w-60 max-w-[60vw]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  className="input !min-h-8 !py-1 pl-8 text-xs"
                  placeholder="Table, guest, waiter, item…"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                />
              </label>
              <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
                <IconToggle active={billLayout === 'CARDS'} onClick={() => setBillLayout('CARDS')} icon={LayoutGrid} label="Cards" />
                <IconToggle active={billLayout === 'TABLE'} onClick={() => setBillLayout('TABLE')} icon={ListFilter} label="Register" />
              </div>
            </div>
          </div>

          {ordersLoading || (billDay && dayLoading) ? (
            <Skeleton className="h-64" />
          ) : !bills.length ? (
            <div className="card">
              <Empty
                icon={<Receipt className="size-5" />}
                title={billDay ? 'No bills on that day' : billFilter === 'OPEN' ? 'No bills waiting — every table is settled' : 'No bills match'}
                body={billFilter === 'OPEN' ? 'Held bills appear here until the guest pays.' : undefined}
                action={
                  <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setView('SELL')}>
                    New order
                  </Button>
                }
              />
            </div>
          ) : billLayout === 'CARDS' ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {bills.map((o) => (
                <BillCard
                  key={o.id}
                  order={o}
                  now={now}
                  canModify={canModifyBill(o)}
                  onCharge={() => setSettleOrder(o)}
                  onRound={() => startRound(o)}
                  onEdit={() => editBill(o)}
                  onVoid={() => voidBill(o)}
                />
              ))}
            </div>
          ) : (
            <div className="card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-[12.5px]">
                  <thead className="border-b border-line bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <tr>
                      <th className="px-3.5 py-2.5">Bill</th>
                      <th className="px-3.5 py-2.5">Table / guest</th>
                      <th className="px-3.5 py-2.5">Items</th>
                      <th className="px-3.5 py-2.5">State</th>
                      <th className="px-3.5 py-2.5 text-right">Total</th>
                      <th className="px-3.5 py-2.5 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {bills.map((o) => {
                      const open = !o.isSettled && o.status !== 'CANCELLED';
                      return (
                        <tr key={o.id} className="align-middle hover:bg-surface-2/30">
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <p className="font-mono text-[12px] font-bold">{o.orderNumber}</p>
                            <p className="text-[11px] text-fg-subtle">
                              {o.outletName} · {dateTime(o.createdAt)}
                            </p>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <p className="font-medium">{o.tableOrRoom || 'Counter'}</p>
                            <p className="text-[11px] text-fg-subtle">
                              {o.customerName || 'Walk-in'} · {o.servedByName || 'Staff'}
                            </p>
                          </td>
                          <td className="max-w-xs px-3.5 py-2.5 text-[12px] text-fg-muted">
                            <span className="line-clamp-2">
                              {o.items.map((i) => `${i.quantity}× ${i.itemName}`).join(', ')}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {open ? (
                              <AgeBadge iso={o.createdAt} now={now} target={45} />
                            ) : (
                              <Pill tone={o.status === 'CANCELLED' ? 'red' : 'green'} dot>
                                {o.status === 'CANCELLED' ? 'Void' : payLabel(o)}
                              </Pill>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-bold tabular whitespace-nowrap">
                            {money(o.totalMinor, o.currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {open && (
                                <>
                                  {canModifyBill(o) && (
                                    <Button size="sm" variant="ghost" icon={<Edit3 className="size-3" />} onClick={() => editBill(o)}>
                                      Edit
                                    </Button>
                                  )}
                                  <Button size="sm" variant="primary" onClick={() => setSettleOrder(o)}>
                                    Charge
                                  </Button>
                                </>
                              )}
                              {o.documentId ? (
                                <Button size="sm" variant="secondary" icon={<Receipt className="size-3" />} onClick={() => printDocument(o.documentId!, '80MM')}>
                                  Receipt
                                </Button>
                              ) : (
                                <Button size="sm" variant="ghost" icon={<Printer className="size-3" />} onClick={() => printPosSlip(o.id, 'BILL')}>
                                  Bill
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
          {/* ── Menu ── */}
          <div className="min-w-0 space-y-2">
            <div className={cn('flex items-center justify-between gap-2', till && !targetOpenOrder && 'hidden')}>
              <div className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1">
                {(outlets ?? []).map((o) => {
                  const Icon = OUTLET_ICON[o.type] ?? Coffee;
                  const active = currentOutlet?.id === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      disabled={!!editingOpenOrder && !active}
                      onClick={() => {
                        setOutletCode(o.code);
                        setSelectedCat('ALL');
                      }}
                      className={cn(
                        'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-semibold transition disabled:opacity-40',
                        active
                          ? 'border-accent bg-accent text-accent-fg shadow-xs'
                          : 'border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg',
                      )}
                    >
                      <Icon className="size-3.5" />
                      {o.name}
                    </button>
                  );
                })}
              </div>
              {!till && <button
                type="button"
                onClick={() => setManage((v) => !v)}
                aria-pressed={manage}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11.5px] font-semibold transition',
                  manage ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:text-fg',
                )}
              >
                <Settings2 className="size-3.5" />
                <span className="hidden sm:inline">{manage ? 'Done' : 'Menu'}</span>
              </button>}
            </div>

            {manage && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-accent/50 bg-accent/5 px-3 py-1.5 text-[12px]">
                <span className="text-fg-muted">
                  <strong className="text-fg">Editing {currentOutlet?.name}.</strong> Tap an item to change it, or mark it sold out.
                </span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="ghost" icon={<Archive className="size-3.5" />} onClick={() => setRemovedOpen(true)} title="Items deleted from the menu but kept for past bills">
                    Removed items
                  </Button>
                  <Button size="sm" variant="secondary" icon={<FolderPlus className="size-3.5" />} onClick={() => setCatOpen(true)}>
                    Category
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Boxes className="size-3.5" />} onClick={() => setItemDialog({ item: null, mode: 'import' })} title="Put a stock item on the menu: search the inventory, then set its price">
                    From inventory
                  </Button>
                  <Button size="sm" variant="dark" icon={<Plus className="size-3.5" />} onClick={() => setItemDialog({ item: null })}>
                    Item
                  </Button>
                </div>
              </div>
            )}

            <div className="card sticky top-14 z-10 flex flex-col gap-1.5 p-1.5 sm:flex-row sm:items-center">
              <label className="relative block sm:w-56 sm:shrink-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  ref={searchRef}
                  className="input !min-h-8 !py-1 pl-8 pr-8 text-[12px]"
                  placeholder="Search or scan barcode…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearch('');
                      e.currentTarget.blur();
                    }
                    if (e.key === 'Enter' && !manage) {
                      // A barcode typed by hand (a label the scanner can't read) sells like a scan.
                      const code = normalizeBarcode(search);
                      if (scanIndex.has(code) || (/^\d{8,14}$/.test(code) && !visibleItems.some((it) => it.name.toLowerCase().includes(search.trim().toLowerCase())))) {
                        e.preventDefault();
                        setSearch('');
                        void onScan(code);
                        return;
                      }
                      if (visibleItems.length >= 1) {
                        e.preventDefault();
                        addToCart(visibleItems[0]!);
                        setSearch('');
                      }
                    }
                  }}
                />
                <span className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 sm:block">
                  <Kbd>/</Kbd>
                </span>
              </label>
              <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
                <CatChip active={selectedCat === 'ALL'} onClick={() => setSelectedCat('ALL')}>
                  All
                </CatChip>
                {categories.map((c, ci) => (
                  <CatChip key={c.id} active={selectedCat === c.id} onClick={() => setSelectedCat(c.id)} dot={CATEGORY_DOTS[ci % CATEGORY_DOTS.length]}>
                    {c.name}
                    <span className="opacity-60">{c.items.length}</span>
                    {manage && canDeleteRecords && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Delete ${c.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingCat({ id: c.id, name: c.name });
                        }}
                        className="-mr-1 rounded p-0.5 hover:bg-danger/15 hover:text-danger"
                      >
                        <X className="size-3" />
                      </span>
                    )}
                  </CatChip>
                ))}
              </div>
              {!manage && (
                <div className="hidden shrink-0 rounded-lg border border-line bg-surface-2 p-0.5 sm:inline-flex" title="Show the menu as tiles or as a list">
                  <IconToggle active={menuLayout === 'CARDS'} onClick={() => setMenuLayout('CARDS')} icon={LayoutGrid} label="Cards" />
                  <IconToggle active={menuLayout === 'LIST'} onClick={() => setMenuLayout('LIST')} icon={ListIcon} label="List" />
                </div>
              )}
            </div>

            {popular.length > 0 && !search && selectedCat === 'ALL' && !manage && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <_Flame className="size-3 text-[#D76E1B]" /> Top
                </span>
                {popular.slice(0, 5).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => addToCart(it)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 font-semibold shadow-2xs transition hover:border-accent active:scale-95',
                      till ? 'h-9 text-[13px]' : 'h-7 text-[11.5px]',
                    )}
                  >
                    <span className={cn('size-1.5 rounded-full', it.dot)} />
                    {it.name}
                    <span className="font-mono text-[10.5px] text-fg-muted">{money(unitPrice(it, currency)!, currency)}</span>
                  </button>
                ))}
              </div>
            )}

            {visibleItems.length === 0 ? (
              <div className="card">
                <Empty
                  icon={<Search className="size-5" />}
                  title={search ? `Nothing matches “${search}”` : 'No items in this section yet'}
                  action={
                    manage ? (
                      <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setItemDialog({ item: null })}>
                        Add item
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div
                className={cn(
                  menuLayout === 'LIST' && !manage
                    ? 'card divide-y divide-line overflow-hidden'
                    : 'grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
                )}
              >
                {visibleItems.map((it) => {
                  const qty = cart.find((c) => c.item.id === it.id)?.quantity ?? 0;
                  const price = unitPrice(it, currency);
                  const limit = stockLimit(it);
                  // Stock-tracked and none left (beyond what is already on this ticket): it can't be sold
                  // until someone adjusts the stock. Not "sold out" — the store count says zero.
                  const out = limit != null && limit - qty <= 0;
                  const blocked = !it.isAvailable || price === null;
                  const lowStock = limit != null && limit <= 5;
                  const outHint = `No ${it.name} left in the store count. ${canStock ? 'If more has arrived, adjust the stock in Inventory first.' : 'If more has arrived, ask a manager to adjust the stock.'}`;
                  const stockBadge = it.stockOnHand != null && (
                    <span
                      className={cn(
                        'rounded px-1 font-mono font-semibold',
                        out ? 'bg-rose-500/15 text-danger' : lowStock && 'bg-amber-500/15 text-warning',
                      )}
                    >
                      {Math.max(0, (limit ?? 0) - qty)} left
                    </span>
                  );
                  if (menuLayout === 'LIST' && !manage)
                    return (
                      <button
                        key={it.id}
                        type="button"
                        disabled={blocked}
                        onClick={() => addToCart(it)}
                        title={out ? outHint : undefined}
                        className={cn(
                          'group relative flex w-full items-center gap-3 px-3 text-left transition hover:bg-surface-2/60 disabled:cursor-not-allowed',
                          till ? 'min-h-14 py-2.5' : 'min-h-11 py-1.5',
                          qty > 0 && 'bg-accent/5',
                          (blocked || out) && 'opacity-60',
                        )}
                      >
                        <span className={cn('h-7 w-1 shrink-0 rounded-full', it.dot)} />
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate font-semibold', till ? 'text-[15px]' : 'text-[13px]')}>{it.name}</span>
                          {it.description && <span className="block truncate text-[11px] text-fg-muted">{it.description}</span>}
                        </span>
                        {!it.isAvailable ? (
                          <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase text-white">Sold out</span>
                        ) : out ? (
                          <span className="inline-flex items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-bold uppercase text-danger">
                            <PackageX className="size-3" /> Out of stock
                          </span>
                        ) : null}
                        <span className="hidden items-center gap-2 whitespace-nowrap text-[11px] text-fg-subtle sm:flex">
                          {it.prepMinutes ? (
                            <span className="inline-flex items-center gap-0.5">
                              <Clock className="size-3" />
                              {it.prepMinutes}m
                            </span>
                          ) : null}
                          {stockBadge}
                        </span>
                        <span className={cn('w-24 shrink-0 text-right font-mono font-bold tabular', till ? 'text-[15px]' : 'text-[13px]')}>
                          {price === null ? <span className="text-[10.5px] font-semibold text-fg-subtle">No {currency}</span> : money(price, currency)}
                        </span>
                        <span
                          className={cn(
                            'grid size-7 shrink-0 place-items-center rounded-full font-mono text-[11px] font-bold',
                            qty > 0 ? 'bg-accent text-white' : 'border border-line text-fg-subtle group-hover:border-accent group-hover:text-accent',
                          )}
                        >
                          {qty > 0 ? qty : <Plus className="size-3.5" />}
                        </span>
                      </button>
                    );
                  return (
                    <div key={it.id} className="relative">
                      <button
                        type="button"
                        disabled={blocked && !manage}
                        onClick={() => (manage ? setItemDialog({ item: it }) : addToCart(it))}
                        title={out && !manage ? outHint : undefined}
                        className={cn(
                          'group relative flex h-full min-h-[82px] w-full flex-col justify-between overflow-hidden rounded-xl border bg-surface p-2.5 pl-3.5 text-left shadow-2xs transition active:scale-[0.97]',
                          till && 'min-h-[108px] p-3.5 pl-4',
                          'hover:border-line-strong hover:shadow-md disabled:cursor-not-allowed',
                          qty > 0 ? 'border-accent ring-1 ring-accent' : 'border-line',
                          (blocked || (out && !manage)) && 'opacity-55',
                          manage && 'border-dashed',
                        )}
                      >
                        <span className={cn('absolute inset-y-0 left-0 w-1', it.dot)} />
                        <span>
                          <span className={cn('line-clamp-2 font-semibold leading-snug', till ? 'text-[15px]' : 'text-[12.5px]')}>{it.name}</span>
                          {out && !manage ? (
                            <span className="mt-0.5 line-clamp-1 text-[10.5px] font-semibold text-danger">Adjust stock to sell</span>
                          ) : (
                            it.description && <span className="mt-0.5 line-clamp-1 text-[10.5px] text-fg-muted">{it.description}</span>
                          )}
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-end justify-between gap-x-2 gap-y-0.5">
                          <span className={cn('font-mono font-bold tabular', till ? 'text-[15px]' : 'text-[12.5px]')}>
                            {price === null ? <span className="text-[10.5px] font-semibold text-fg-subtle">No {currency} price</span> : money(price, currency)}
                          </span>
                          <span className="flex items-center gap-1.5 whitespace-nowrap text-[10.5px] text-fg-subtle">
                            {it.prepMinutes ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="size-2.5" />
                                {it.prepMinutes}m
                              </span>
                            ) : null}
                            {stockBadge}
                          </span>
                        </span>
                        {!it.isAvailable ? (
                          <span className="absolute right-2 top-2 rounded bg-rose-600 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide text-white">
                            Sold out
                          </span>
                        ) : (
                          out &&
                          !manage && (
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide text-danger">
                              <PackageX className="size-3" /> Out of stock
                            </span>
                          )
                        )}
                        {manage && (
                          <span className="absolute right-2 top-2 hidden rounded bg-fg p-1 text-bg group-hover:block">
                            <Pencil className="size-3" />
                          </span>
                        )}
                      </button>
                      {qty > 0 && !manage && (
                        <span
                          key={qty}
                          className="fade-in pointer-events-none absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-accent font-mono text-[11px] font-bold text-white shadow-md"
                        >
                          {qty}
                        </span>
                      )}
                      {manage && (
                        <button
                          type="button"
                          onClick={() => toggleAvailability.mutate({ id: it.id, isAvailable: !it.isAvailable })}
                          title={it.isAvailable ? 'Hide it for now (e.g. the kitchen ran out). To take it off the menu for good, open it and Delete.' : 'Back on sale'}
                          className={cn(
                            'absolute bottom-2 right-2 rounded-md border px-1.5 py-0.5 text-[10px] font-bold transition',
                            it.isAvailable
                              ? 'border-line bg-surface text-fg-muted hover:border-danger hover:text-danger'
                              : 'border-emerald-500/40 bg-emerald-500/10 text-success',
                          )}
                        >
                          {it.isAvailable ? 'Sold out' : 'Restore'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Ticket ── */}
          <div ref={ticketRef} className="scroll-mt-16 lg:sticky lg:top-14 lg:self-start">
            <section className="card flex flex-col overflow-hidden lg:max-h-[calc(100dvh-4.5rem-var(--dock-space,0px))]">
              <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                <div className="min-w-0">
                  <h2 className="truncate text-[13.5px] font-bold">
                    {editingOpenOrder
                      ? `Editing ${editingOpenOrder.tableOrRoom || editingOpenOrder.orderNumber}`
                      : targetOpenOrder
                        ? `New round · ${targetOpenOrder.tableOrRoom || targetOpenOrder.orderNumber}`
                        : 'New bill'}
                  </h2>
                  <p className="text-[11px] text-fg-subtle">
                    {editingOpenOrder?.orderNumber ?? targetOpenOrder?.orderNumber ?? currentOutlet?.name}
                    {targetOpenOrder && ` · on bill ${money(targetOpenOrder.totalMinor, targetOpenOrder.currency)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md border border-line bg-surface-2 p-0.5 text-[11px] font-bold">
                    {(['UGX', 'USD'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => switchCurrency(c)}
                        className={cn('rounded px-1.5 py-0.5', currency === c ? 'bg-surface text-fg shadow-2xs' : 'text-fg-muted')}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  {(cart.length > 0 || ticketLocked) && (
                    <button
                      type="button"
                      onClick={resetTicket}
                      className="rounded-md p-1 text-fg-subtle hover:bg-danger/10 hover:text-danger"
                      title={ticketLocked ? 'Cancel and start a new bill' : 'Clear ticket'}
                      aria-label="Clear ticket"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </header>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
                {/* Open bills: compact wrapped chips (only your own bills unless manager) */}
                {!ticketLocked && openTabs.length > 0 && (
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <p className="text-[11px] font-semibold text-fg-muted">
                        Add to an open bill
                      </p>
                      {openTabs.length > 4 && (
                        <button type="button" onClick={() => { setView(canManageTables ? 'BILLS' : 'MY_SALES'); if (canManageTables) setBillFilter('OPEN'); else setMyFilter('OPEN'); }} className="text-[10.5px] font-semibold text-accent hover:underline">
                          All {openTabs.length} →
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {openTabs.slice(0, 4).map((o) => (
                        <div key={o.id} className="flex items-stretch overflow-hidden rounded-lg border border-amber-500/40 bg-amber-500/8">
                          <button type="button" onClick={() => startRound(o)} className="px-2 py-1 text-left hover:bg-amber-500/15">
                            <span className="block text-[11.5px] font-bold leading-tight">{o.tableOrRoom || o.orderNumber}</span>
                            <span className="block font-mono text-[10px] text-fg-muted tabular">{money(o.totalMinor, o.currency)}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => editBill(o)}
                            className="border-l border-amber-500/30 px-1.5 text-fg-subtle hover:bg-amber-500/15 hover:text-fg"
                            title="Edit this bill"
                            aria-label={`Edit ${o.orderNumber}`}
                          >
                            <Pencil className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Where & who */}
                {!targetOpenOrder && (
                  <div className="space-y-2">
                    <TableChips
                      tables={tables ?? []}
                      outlet={currentOutlet ?? null}
                      value={tableId}
                      onPick={(t) => {
                        setTableId(t.id);
                        setTableOrRoom(t.name);
                      }}
                    />
                    {pickedTableBill && !editingOpenOrder && (
                      <div className="fade-in flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11.5px]">
                        <span className="min-w-0 truncate">
                          <strong>{pickedTable!.name}</strong> already has a bill · {money(pickedTableBill.totalMinor, pickedTableBill.currency)}
                        </span>
                        <button type="button" onClick={() => startRound(pickedTableBill)} className="shrink-0 font-bold text-accent hover:underline">
                          Add to it
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        className="input !min-h-8 !py-1 text-xs"
                        aria-label="Table or spot"
                        placeholder="Table / spot"
                        value={tableOrRoom}
                        onChange={(e) => {
                          setTableOrRoom(e.target.value);
                          const match = (tables ?? []).find((t) => t.name.toLowerCase() === e.target.value.trim().toLowerCase());
                          setTableId(match?.id ?? null);
                        }}
                      />
                      <input className="input !min-h-8 !py-1 text-xs" aria-label="Guest name" placeholder={membershipInCart ? 'Member name (required)' : 'Guest name'} value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                    </div>
                    {reservationId || roomPicking ? (
                      <RoomGuestPicker
                        guests={inHouseGuests ?? []}
                        value={reservationId}
                        billCurrency={currency}
                        autoFocus={roomPicking}
                        onChange={(g) => { pickRoomGuest(g); setRoomPicking(false); }}
                      />
                    ) : (
                      <button type="button" onClick={() => setRoomPicking(true)} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-accent hover:underline">
                        <BedDouble className="size-3.5" /> Room guest — put this bill on a room
                      </button>
                    )}
                    {membershipInCart && (
                      <div className="grid gap-1.5 rounded-lg border border-accent/30 bg-accent/5 p-2">
                        <input className="input !min-h-8 !py-1 text-xs" aria-label="Member phone" placeholder="Member phone, e.g. +256 77…" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
                        <p className="text-[11px] text-fg-muted">A membership is on this bill: when it is paid, the guest is enrolled in the Health Club (starting today) — or, if the phone matches an existing member, renewed with the same member number. Print their member card from Health Club › Members.</p>
                      </div>
                    )}
                    {/* Who serves is who is signed in — not a choice (ADR-062). To sell as someone
                        else, they sign in: Switch person (till mode) or the lock screen. */}
                    <p
                      className="flex items-center gap-2 text-[11px] text-fg-muted"
                      title={editingOpenOrder || targetOpenOrder ? 'This bill stays with whoever opened it; moving it is a shift handover.' : 'You are serving: bills are in the name of whoever is signed in. Someone else signs in to sell as themselves.'}
                    >
                      <span className="shrink-0">Served by</span>
                      <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-line bg-surface-2/60 px-2 py-1 font-semibold text-fg">
                        <UserRound className="size-3 shrink-0 text-fg-subtle" />
                        <span className="truncate">{servedBy}</span>
                        {!editingOpenOrder && !targetOpenOrder && <span className="font-normal text-fg-subtle">(you)</span>}
                      </span>
                    </p>
                  </div>
                )}

                {/* Lines */}
                {!cart.length ? (
                  <div className="space-y-2">
                    <div className="grid place-items-center rounded-xl border border-dashed border-line px-3 py-4 text-center">
                      <div className="mb-1.5 grid size-9 place-items-center rounded-full bg-accent/10 text-accent">
                        <ShoppingBag className="size-4" />
                      </div>
                      <p className="text-[12.5px] font-semibold">Tap items to start</p>
                      <p className="mt-0.5 max-w-[16rem] text-[11px] text-fg-muted">
                        <Kbd>/</Kbd> search · <Kbd>F2</Kbd> hold · <Kbd>F4</Kbd> charge
                      </p>
                    </div>
                    {lastOrder && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/50 px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">Last: {lastOrder.where}</p>
                          <p className="truncate font-mono text-[10px] text-fg-muted">
                            {lastOrder.orderNumber} · {money(lastOrder.totalMinor, lastOrder.currency)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              lastOrder.documentId
                                ? printDocument(lastOrder.documentId, '80MM')
                                : printPosSlip(lastOrder.id, 'BILL')
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-semibold hover:border-accent hover:text-accent"
                          >
                            <Printer className="size-3" /> {lastOrder.documentId ? 'Receipt' : 'Bill'}
                          </button>
                          <button
                            type="button"
                            onClick={() => printPosSlip(lastOrder.id, 'KOT')}
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-semibold hover:border-accent hover:text-accent"
                          >
                            KOT
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-line">
                    {cart.map((l) => {
                      const open = noteLineId === l.item.id;
                      return (
                        <li key={l.item.id} className="py-2">
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => setNoteLineId(open ? null : l.item.id)} className="min-w-0 flex-1 text-left">
                              <span className="block truncate text-[12.5px] font-semibold hover:text-accent">{l.item.name}</span>
                              <span className="block truncate text-[11px] text-fg-muted">
                                <span className="font-mono">{money(lineUnit(l), currency)}</span>
                                {l.notes ? <span className="text-warning"> · {l.notes}</span> : <span className="text-fg-subtle"> · + note</span>}
                              </span>
                            </button>
                            <div className="flex items-center rounded-lg border border-line">
                              <button type="button" onClick={() => updateQty(l.item.id, -1)} className="grid size-7 place-items-center hover:bg-surface-2" aria-label="One less">
                                {l.quantity === 1 ? <Trash2 className="size-3 text-danger" /> : <Minus className="size-3" />}
                              </button>
                              <span className="w-6 text-center font-mono text-[12px] font-bold tabular">{l.quantity}</span>
                              <button type="button" onClick={() => updateQty(l.item.id, 1)} className="grid size-7 place-items-center hover:bg-surface-2" aria-label="One more">
                                <Plus className="size-3" />
                              </button>
                            </div>
                            <span className="w-20 text-right font-mono text-[12px] font-semibold tabular">
                              {money(lineUnit(l) * BigInt(l.quantity), currency)}
                            </span>
                          </div>
                          {open && (
                            <div className="fade-in mt-2 rounded-lg border border-line bg-surface-2/60 p-2">
                              <div className="mb-1.5 flex flex-wrap gap-1">
                                {QUICK_MODIFIERS.map((mod) => (
                                  <button
                                    key={mod}
                                    type="button"
                                    onClick={() => toggleModifier(l.item.id, mod)}
                                    className={cn(
                                      'rounded px-1.5 py-0.5 text-[10.5px] font-medium transition',
                                      l.notes.includes(mod) ? 'bg-accent text-white' : 'bg-surface text-fg-muted hover:text-fg',
                                    )}
                                  >
                                    {mod}
                                  </button>
                                ))}
                              </div>
                              <input
                                autoFocus
                                className="input !min-h-7 !py-1 text-[11.5px]"
                                placeholder="Instruction for the kitchen…"
                                value={l.notes}
                                onChange={(e) => setLineNote(l.item.id, e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && setNoteLineId(null)}
                              />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {cart.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {!targetOpenOrder && (
                        <button
                          type="button"
                          onClick={() => setShowExtras((s) => ({ ...s, discount: !s.discount }))}
                          className={cn(
                            'rounded-md border px-2 py-0.5 font-semibold transition',
                            showExtras.discount || discountMinor > 0n
                              ? 'border-accent/50 bg-accent/10 text-accent'
                              : 'border-line bg-surface-2/60 text-fg-muted hover:text-fg',
                          )}
                        >
                          {discountMinor > 0n ? `Discount −${money(discountMinor, currency)}` : '+ Discount'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowExtras((s) => ({ ...s, note: !s.note }))}
                        className={cn(
                          'rounded-md border px-2 py-0.5 font-semibold transition',
                          showExtras.note || orderNotes.trim()
                            ? 'border-accent/50 bg-accent/10 text-accent'
                            : 'border-line bg-surface-2/60 text-fg-muted hover:text-fg',
                        )}
                      >
                        {orderNotes.trim() ? 'Note added' : '+ Order note'}
                      </button>
                    </div>
                    {!targetOpenOrder && (showExtras.discount || discountMinor > 0n) && (
                      <div className="flex flex-wrap items-center gap-1 text-[11px]">
                        {DISCOUNT_STEPS.map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              setDiscountPercent(pct);
                              setCustomDiscount('');
                            }}
                            className={cn(
                              'rounded px-1.5 py-0.5 font-semibold',
                              discountPercent === pct && !customDiscount ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-muted hover:text-fg',
                            )}
                          >
                            {pct === 0 ? 'None' : pct === 100 ? 'Comp' : `${pct}%`}
                          </button>
                        ))}
                        <input
                          inputMode="decimal"
                          aria-label={`Discount amount in ${currency}`}
                          placeholder="Amount"
                          className={cn('input !min-h-6 w-20 !py-0 font-mono text-[11px]', customDiscount && customDiscountMinor === null && '!border-danger')}
                          value={customDiscount}
                          onChange={(e) => setCustomDiscount(e.target.value)}
                        />
                      </div>
                    )}
                    {(showExtras.note || orderNotes.trim().length > 0) && (
                      <input
                        className="input !min-h-8 !py-1 text-xs"
                        placeholder="Order note — allergies, timing…"
                        value={orderNotes}
                        onChange={(e) => setOrderNotes(e.target.value)}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Totals & actions */}
              {cart.length > 0 && (
                <footer className="space-y-2.5 border-t border-line bg-surface-2/40 px-4 py-3">
                  <div>
                    {discountMinor > 0n && (
                      <div className="flex justify-between text-[11.5px] text-fg-muted">
                        <span>
                          {itemCount} items · {money(subtotal, currency)}
                        </span>
                        <span className="font-mono text-success">−{money(discountMinor, currency)}</span>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between">
                      <span className="text-[12px] font-semibold text-fg-muted">
                        {targetOpenOrder ? 'This round' : discountMinor > 0n ? 'Total' : `Total · ${itemCount} item${itemCount === 1 ? '' : 's'}`}
                      </span>
                      <span className="font-display text-2xl font-extrabold tabular">{money(total, currency)}</span>
                    </div>
                  </div>

                  {editingOpenOrder ? (
                    <div className="grid grid-cols-[1fr_auto] gap-2">
                      <Button variant="primary" size="lg" loading={placeOrder.isPending} onClick={() => placeOrder.mutate(false)}>
                        Save changes
                      </Button>
                      <Button variant="secondary" size="lg" icon={<Printer className="size-4" />} onClick={() => printPosSlip(editingOpenOrder.id, 'BILL')} aria-label="Print bill" />
                    </div>
                  ) : targetOpenOrder ? (
                    <Button variant="primary" size="lg" className="w-full" icon={<Flame className="size-4" />} loading={placeOrder.isPending} onClick={() => placeOrder.mutate(false)}>
                      Send round
                    </Button>
                  ) : !checkout ? (
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="secondary" size="lg" icon={<Flame className="size-4" />} loading={placeOrder.isPending && placeOrder.variables === false} onClick={() => placeOrder.mutate(false)}>
                        Hold · pay later
                      </Button>
                      <Button variant="primary" size="lg" icon={<CreditCard className="size-4" />} onClick={() => { if (reservationId) setPaymentMethod('ROOM_FOLIO'); setCheckout(true); }}>
                        Charge
                      </Button>
                    </div>
                  ) : (
                    <div className="fade-in space-y-2.5">
                      {splitRows ? (
                        <SplitEditor total={total} currency={currency} rows={splitRows} onChange={setSplitRows} />
                      ) : (
                        <PayMethodPicker value={paymentMethod} onChange={setPaymentMethod} />
                      )}
                      <button
                        type="button"
                        onClick={() => setSplitRows(splitRows ? null : startSplit())}
                        className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-accent hover:underline"
                      >
                        <SplitIcon className="size-3.5" /> {splitRows ? 'Pay by one method instead' : 'Split payment'}
                      </button>
                      {!splitRows && paymentMethod === 'CASH' && (
                        <CashPad totalMinor={total} currency={currency} tendered={cashTendered} onTendered={setCashTendered} />
                      )}
                      {payToRoom && (
                        <RoomGuestPicker guests={inHouseGuests ?? []} value={reservationId} billCurrency={currency} autoFocus={!reservationId} onChange={pickRoomGuest} />
                      )}
                      {!payToRoom && !splitRows && reservationId && (
                        <button type="button" onClick={() => setPaymentMethod('ROOM_FOLIO')} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-accent hover:underline">
                          <BedDouble className="size-3.5" /> Charge it to {(inHouseGuests ?? []).find((g) => g.reservationId === reservationId)?.rooms ? `room ${(inHouseGuests ?? []).find((g) => g.reservationId === reservationId)!.rooms}` : 'the room'} instead
                        </button>
                      )}
                      {currentOutlet?.type === 'BAR' && (
                        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px]">
                          <input type="checkbox" className="mt-0.5 size-4 accent-current" checked={handedOver} onChange={(e) => setHandedOver(e.target.checked)} />
                          <span>
                            <span className="block font-semibold">Already handed over</span>
                            <span className="text-fg-muted">{handedOver ? 'It won’t join the bar’s order list.' : 'Leave off to put it in the bar’s order list.'}</span>
                          </span>
                        </label>
                      )}
                      <div className="grid grid-cols-[auto_1fr] gap-2">
                        <Button variant="ghost" size="lg" icon={<ArrowLeft className="size-4" />} onClick={() => setCheckout(false)} aria-label="Back" />
                        <Button
                          variant="primary"
                          size="lg"
                          loading={placeOrder.isPending}
                          disabled={(splitPay ? !!splitPay.error : shortPaid) || (payToRoom && !reservationId)}
                          onClick={() => placeOrder.mutate(true)}
                        >
                          {splitPay
                            ? `Confirm split · ${money(total, currency)}`
                            : paymentMethod === 'ROOM_FOLIO'
                            ? `Post ${money(total, currency)} to room`
                            : `Confirm ${PAYMENT_LABELS[paymentMethod].toLowerCase()} · ${money(total, currency)}`}
                        </Button>
                      </div>
                    </div>
                  )}
                </footer>
              )}
            </section>
          </div>

          {/* Phone & tablet: keep the bill one tap away */}
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth' })}
              className="fade-in fixed inset-x-3 bottom-3 z-30 flex items-center justify-between rounded-2xl bg-fg px-4 py-3 text-bg shadow-[var(--shadow-lift)] lg:hidden"
            >
              <span className="flex items-center gap-2 text-[13px] font-semibold">
                <span className="grid size-6 place-items-center rounded-full bg-accent text-[11px] font-bold text-white">{itemCount}</span>
                View bill
              </span>
              <span className="font-display text-base font-extrabold tabular">{money(total, currency)}</span>
            </button>
          )}
        </div>
      )}

      <SettleDialog order={settleOrder} inHouseGuests={inHouseGuests ?? []} onClose={() => setSettleOrder(null)} />

      <MenuItemDialog
        open={!!itemDialog}
        item={itemDialog?.item ?? null}
        outlet={currentOutlet}
        defaultCategoryId={selectedCat !== 'ALL' ? selectedCat : ''}
        stockItems={stockItems ?? []}
        canDelete={canDeleteRecords}
        onClose={() => setItemDialog(null)}
        onDelete={setDeletingMenuItem}
        initialBarcode={itemDialog?.barcode}
        barcodeOwner={barcodeOwner}
        outlets={outlets ?? []}
        initialMode={itemDialog?.mode ?? 'manual'}
        onOpenExisting={(existing) => setItemDialog({ item: existing })}
      />
      <CategoryDialog open={catOpen} outlet={currentOutlet} onClose={() => setCatOpen(false)} />

      <ShiftDialog
        open={shiftOpen}
        onClose={() => setShiftOpen(false)}
        paidToday={paidToday}
        voidedToday={voidedToday}
        openTabs={openTabs}
        staff={staff ?? []}
        defaultFrom={me.name || ''}
        me={{ id: me.id, name: me.name }}
        manager={canManageTables}
      />

      {removedOpen && (
        <Dialog
          open
          onClose={() => setRemovedOpen(false)}
          title="Removed from the menu"
          description="Items deleted while past bills name them. They never show on the POS; the bills keep their names. Put one back if it was removed by mistake."
          footer={
            <Button variant="secondary" onClick={() => setRemovedOpen(false)}>
              Close
            </Button>
          }
        >
          {!removedItems ? (
            <Skeleton className="h-40" />
          ) : removedItems.length === 0 ? (
            <Empty icon={<Archive className="size-5" />} title="Nothing removed" body="Deleted menu items that were on bills appear here." />
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {removedItems.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{r.name}</p>
                    <p className="truncate text-[11px] text-fg-subtle">
                      {r.outletName} · {r.categoryName} · on {r.bills} bill line{r.bills === 1 ? '' : 's'} · removed {dateTime(r.archivedAt)}
                    </p>
                  </div>
                  <span className="font-mono text-[12px] text-fg-muted">{money(r.priceMinorUGX, 'UGX')}</span>
                  <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} loading={restoreItem.isPending && restoreItem.variables === r.id} onClick={() => restoreItem.mutate(r.id)}>
                    Put back
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
      {deletingMenuItem && (
        <DeleteConfirmDialog
          open
          onClose={() => setDeletingMenuItem(null)}
          onConfirm={() => deleteMenuItem.mutate(deletingMenuItem.id)}
          title={`Delete ${deletingMenuItem.name}?`}
          itemName={`${deletingMenuItem.name} (${deletingMenuItem.sku})`}
          itemType="POS menu item"
          warning="It disappears from every POS screen. If it is on past bills it is kept for them (under Removed items, where it can be put back), never shown as sold out."
          requireMatch="DELETE"
          loading={deleteMenuItem.isPending}
        />
      )}
      {deletingCat && (
        <DeleteConfirmDialog
          open
          onClose={() => setDeletingCat(null)}
          onConfirm={() => deleteCategory.mutate(deletingCat.id)}
          title={`Delete ${deletingCat.name}?`}
          itemName={deletingCat.name}
          itemType="POS menu category"
          warning="Only empty categories can be deleted — move or remove its items first."
          requireMatch="DELETE"
          loading={deleteCategory.isPending}
        />
      )}
    </div>
  );
}

function StatChip({ label, value, dot, onClick }: { label: string; value: string; dot: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 shadow-2xs transition hover:border-line-strong"
    >
      <span className={cn('size-2 rounded-full', dot)} />
      <span className="text-fg-muted">{label}</span>
      <span className="font-mono font-bold tabular">{value}</span>
    </button>
  );
}

function CatChip({ active, onClick, dot, children }: { active: boolean; onClick: () => void; dot?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold transition',
        active ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-muted hover:text-fg',
      )}
    >
      {dot && <span className={cn('size-2 rounded-full', dot)} />}
      {children}
    </button>
  );
}

function IconToggle({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold', active ? 'bg-surface text-fg shadow-xs' : 'text-fg-muted')}
    >
      <Icon className="size-3.5" /> {label}
    </button>
  );
}
