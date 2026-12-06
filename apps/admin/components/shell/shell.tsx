'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReberonMonogramIcon } from './brand-logo';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  Lock,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Sun,
  UserRound,
  TrendingUp,
  X,
} from 'lucide-react';
import { ROLE_LABELS, type AdminPulseDTO } from '@reberon/contracts';
import { get, lockState, post, WEB_URL } from '@/lib/api';
import { setStorageOwner } from '@/lib/owner';
import { MeProvider, useMeQuery } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { ConfirmProvider } from '@/components/ui/confirm';
import { Kbd, Skeleton } from '@/components/ui/bits';
import { NAV, type NavBadgeKey } from './nav';
import { CommandPalette } from './command-palette';
import { WebsiteHealth } from './website-health';
import { LiveAlertCenterButton } from './live-alerts';
import { ApiError } from '@/lib/api';
import { printScreen, setDocumentAuthor } from '@/lib/print';
import { PwaProvider, usePwa } from '@/components/pwa/pwa-provider';
import { ConnectionPill, InstallNudge, OfflineBanner, SyncCenter, UpdateBar } from '@/components/pwa/pwa-ui';
import { CloudOff } from 'lucide-react';

export { computeBadges, useAdminPulse, type BadgeInfo } from './badges';
import { ContextMenuProvider } from '@/components/os/context-menu';
import { DesktopHandlers } from '@/components/os/desktop';
import { Navigator } from '@/components/os/navigator';
import { LockScreen, lockShortcut } from '@/components/os/lock-screen';
import { reannounceTill, useTillMode } from '@/lib/till-mode';

const readTillFlag = () => {
  try {
    return !!localStorage.getItem('rb-till');
  } catch {
    return false;
  }
};
import { shellAction } from '@/components/os/actions';
import { Dock, useDockVisible } from '@/components/os/dock';
import { GroupNav } from '@/components/os/group-nav';
import { computeBadges, useAdminPulse, type BadgeInfo } from './badges';

function NavBadge({ badge, compact = false }: { badge?: BadgeInfo; compact?: boolean }) {
  if (!badge || badge.count <= 0) return null;

  // Passive counts (green/neutral) are rendered in calm muted gray text without a pill background
  if (badge.tone === 'green' || badge.tone === 'neutral') {
    return (
      <span
        title={badge.tooltip}
        className={cn(
          'tabular font-medium text-[var(--sidebar-muted)] select-none opacity-80',
          compact ? 'text-[10px] px-1' : 'text-[11px] px-1.5',
        )}
      >
        {badge.count}
      </span>
    );
  }

  const toneStyles: Record<'red' | 'amber', { pill: string; dot: string }> = {
    red: {
      pill: 'bg-rose-500/22 text-rose-200 ring-1 ring-inset ring-rose-400/40',
      dot: 'bg-rose-400',
    },
    amber: {
      pill: 'bg-amber-500/20 text-amber-200 ring-1 ring-inset ring-amber-400/35',
      dot: 'bg-amber-400',
    },
  };
  const style = toneStyles[badge.tone];
  return (
    <span
      title={badge.tooltip}
      className={cn(
        'inline-flex items-center justify-center gap-1 rounded-full font-semibold tabular leading-none transition-all',
        compact ? 'h-4 min-w-4 px-1.5 text-[9.5px]' : 'h-4.5 min-w-[1.25rem] px-1.5 text-[10px]',
        style.pill,
      )}
    >
      <span className={cn('size-1.5 rounded-full', style.dot)} />
      {badge.count}
    </span>
  );
}

function SidebarContent({ onNavigate, onToggleCollapse }: { onNavigate?: () => void; onToggleCollapse?: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentTab = searchParams.get('tab');
  const { data: me } = useMeQuery();
  const { data: pulse } = useAdminPulse(!!me);
  const badges = useMemo(() => computeBadges(pulse), [pulse]);
  const can = (p: string) => !!me?.permissions.includes(p);

  const isItemActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href.includes('?')) {
      const [basePath, qs] = href.split('?');
      const params = new URLSearchParams(qs);
      return pathname === basePath && currentTab === params.get('tab');
    }
    if (href === '/hr') {
      return pathname === '/hr' && !currentTab;
    }
    if (href === '/inventory') {
      return pathname === '/inventory';
    }
    if (href === '/pos') {
      return pathname === '/pos';
    }
    if (href === '/settings') {
      return pathname === '/settings';
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  // Collapsible group state persisted in localStorage
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const g of NAV) {
      initial[g.id] = g.defaultOpen ?? true;
    }
    return initial;
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem('rb-admin-sidebar-groups');
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, boolean>;
        setOpenGroups((prev) => ({ ...prev, ...parsed }));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Automatically ensure the group containing the active route is expanded
  useEffect(() => {
    for (const g of NAV) {
      if (g.items.some((i) => isItemActive(i.href))) {
        setOpenGroups((prev) => (prev[g.id] ? prev : { ...prev, [g.id]: true }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, currentTab]);

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem('rb-admin-sidebar-groups', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const visibleGroups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.perm || can(i.perm)),
  })).filter((g) => g.items.length > 0);

  const allExpanded = visibleGroups.every((g) => openGroups[g.id]);
  const toggleAllGroups = () => {
    const nextState = !allExpanded;
    const next: Record<string, boolean> = {};
    for (const g of visibleGroups) next[g.id] = nextState;
    setOpenGroups(next);
    try {
      localStorage.setItem('rb-admin-sidebar-groups', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  // Total red critical badges, amber pending badges, and green active badges across visible items
  const totals = useMemo(() => {
    let red = 0;
    let amber = 0;
    let green = 0;
    for (const g of visibleGroups) {
      for (const item of g.items) {
        const b = item.badge ? badges[item.badge] : undefined;
        if (!b) continue;
        if (b.tone === 'red') red += b.count;
        else if (b.tone === 'amber') amber += b.count;
        else if (b.tone === 'green') green += b.count;
      }
    }
    return { red, amber, green };
  }, [visibleGroups, badges]);

  return (
    <div className="flex h-full flex-col bg-[var(--sidebar)] text-[var(--sidebar-fg)] select-none">
      {/* Brand Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-3.5">
        <Link href="/" onClick={onNavigate} className="flex items-center gap-2.5 min-w-0">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#D76E1B]/35 bg-[#10132B] shadow-inner">
            <ReberonMonogramIcon className="h-6 w-6" color="#D76E1B" />
          </div>
          <span className="leading-none truncate">
            <span className="block font-display text-[14.5px] font-bold tracking-tight text-white truncate">Reberon Hotel</span>
            <span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-[0.18em] text-[#E88432]">The House · PMS</span>
          </span>
        </Link>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={toggleAllGroups}
            title={allExpanded ? 'Collapse sidebar sections' : 'Expand all sidebar sections'}
            className="grid size-7 place-items-center rounded-md text-[var(--sidebar-muted)] transition-colors hover:bg-white/8 hover:text-white"
          >
            {allExpanded ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
          </button>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Collapse sidebar for full screen (⌘B)"
              className="grid size-7 place-items-center rounded-md text-[var(--sidebar-muted)] transition-colors hover:bg-white/8 hover:text-white"
            >
              <PanelLeftClose className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Notification Summary Strip (Strict Urgency Tiers) */}
      <div className="flex items-center justify-between gap-1 border-b border-white/8 bg-white/[0.03] px-2.5 py-2 text-[10px]">
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-[var(--sidebar-muted)] transition hover:bg-white/5 hover:text-white"
          title="Immediate overdue or critical operational alerts"
        >
          <span className={cn('size-2 rounded-full', totals.red > 0 ? 'bg-rose-500 animate-pulse' : 'bg-white/25')} />
          <span className={cn('font-semibold tabular', totals.red > 0 ? 'text-rose-300' : 'text-white/70')}>{totals.red}</span>
          <span>urgent</span>
        </Link>
        <span className="text-white/15">·</span>
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-[var(--sidebar-muted)] transition hover:bg-white/5 hover:text-white"
          title="Pending operational tasks (arrivals, unread inbox, cleaning)"
        >
          <span className={cn('size-2 rounded-full', totals.amber > 0 ? 'bg-amber-400' : 'bg-white/25')} />
          <span className={cn('font-semibold tabular', totals.amber > 0 ? 'text-amber-300' : 'text-white/70')}>{totals.amber}</span>
          <span>pending</span>
        </Link>
        <span className="text-white/15">·</span>
        <div
          className="flex items-center gap-1 px-1.5 py-0.5 text-[var(--sidebar-muted)]"
          title="Active operational counts (ready rooms, in-house stays, active staff)"
        >
          <span className="size-2 rounded-full bg-emerald-400" />
          <span className="font-semibold text-emerald-300 tabular">{totals.green}</span>
          <span>active</span>
        </div>
      </div>

      {/* Grouped Navigation */}
      <nav className="scrollbar-thin flex-1 space-y-2 overflow-y-auto px-2 py-2.5" aria-label="Main">
        {visibleGroups.map((g) => {
          const isOpen = !!openGroups[g.id];
          const hasActiveChild = g.items.some((i) => isItemActive(i.href));

          // Group-level badge rollup
          let groupRed = 0;
          let groupAmber = 0;
          let groupGreen = 0;
          for (const i of g.items) {
            const b = i.badge ? badges[i.badge] : undefined;
            if (!b) continue;
            if (b.tone === 'red') groupRed += b.count;
            else if (b.tone === 'amber') groupAmber += b.count;
            else if (b.tone === 'green') groupGreen += b.count;
          }

          return (
            <div
              key={g.id}
              className={cn(
                'rounded-lg transition-colors',
                isOpen ? 'bg-white/[0.02]' : 'hover:bg-white/[0.03]',
              )}
            >
              <button
                type="button"
                onClick={() => toggleGroup(g.id)}
                className={cn(
                  'group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                  hasActiveChild ? 'text-white' : 'text-[var(--sidebar-muted)] hover:text-white',
                )}
              >
                <g.icon className="size-3.5 shrink-0 opacity-75 transition-opacity group-hover:opacity-100" strokeWidth={1.8} />
                <span className="flex-1 truncate text-[10.5px] font-bold uppercase tracking-[0.11em]">
                  {g.label}
                </span>
                {!isOpen && groupRed > 0 && (
                  <NavBadge
                    compact
                    badge={{
                      count: groupRed,
                      tone: 'red',
                      tooltip: `${groupRed} critical item(s) in ${g.label}`,
                    }}
                  />
                )}
                {!isOpen && groupRed === 0 && groupAmber > 0 && (
                  <NavBadge
                    compact
                    badge={{
                      count: groupAmber,
                      tone: 'amber',
                      tooltip: `${groupAmber} pending task(s) in ${g.label}`,
                    }}
                  />
                )}
                {isOpen ? (
                  <ChevronDown className="size-3 shrink-0 opacity-60" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 opacity-60" />
                )}
              </button>

              {isOpen && (
                <ul className="mt-0.5 grid gap-0.5 pb-1 pl-2 pr-1">
                  {g.items.map((i) => {
                    const active = isItemActive(i.href);
                    const badge = i.badge ? badges[i.badge] : undefined;
                    if (i.later) {
                      return (
                        <li
                          key={i.label}
                          className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[12px] text-[var(--sidebar-muted)]/70"
                          title={`Arrives in Movement ${i.later}`}
                        >
                          <i.icon className="size-3.5 opacity-60" strokeWidth={1.7} />
                          <span className="flex-1 truncate">{i.label}</span>
                          <span className="rounded border border-white/10 px-1 text-[9.5px] font-semibold">{i.later}</span>
                        </li>
                      );
                    }
                    return (
                      <li key={i.href}>
                        <Link
                          href={i.href}
                          onClick={onNavigate}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition-all',
                            active
                              ? 'bg-[var(--sidebar-active)] text-white font-semibold shadow-xs'
                              : 'text-[var(--sidebar-fg)]/85 hover:bg-white/6 hover:text-white',
                          )}
                        >
                          {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-white" />}
                          <i.icon className="size-3.5 shrink-0 opacity-85" strokeWidth={1.75} />
                          <span className="flex-1 truncate">{i.label}</span>
                          <NavBadge badge={badge} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Links: Sipi Concierge + Public Website */}
      <div className="grid gap-1.5 border-t border-white/8 p-2.5">
        <a
          href={`${WEB_URL}/concierge`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] font-medium text-[var(--sidebar-fg)] transition hover:border-white/20 hover:bg-white/6 hover:text-white"
        >
          <span className="flex items-center gap-2">
            <Sparkles className="size-3.5 opacity-80" />
            <span>Sipi AI Concierge</span>
          </span>
          <ExternalLink className="size-3 opacity-75" />
        </a>
        <a
          href={WEB_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-2 text-[12px] text-[var(--sidebar-muted)] transition hover:border-white/20 hover:bg-white/5 hover:text-white"
        >
          <span>View public website</span>
          <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  );
}

function Sidebar({
  onNavigate,
  onToggleCollapse,
}: {
  onNavigate?: () => void;
  onToggleCollapse?: () => void;
}) {
  return (
    <Suspense fallback={<div className="h-full bg-[var(--sidebar)]" />}>
      <SidebarContent onNavigate={onNavigate} onToggleCollapse={onToggleCollapse} />
    </Suspense>
  );
}

function AccountMenu() {
  const { data: me } = useMeQuery();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const qc = useQueryClient();
  const pwa = usePwa();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.getAttribute('data-theme') === 'dark');
    const sync = () => setDark(document.documentElement.getAttribute('data-theme') === 'dark');
    window.addEventListener('rb:theme-changed', sync);
    return () => window.removeEventListener('rb:theme-changed', sync);
  }, []);
  if (!me) return <Skeleton className="size-9 rounded-full" />;
  const initials = me.name.split(' ').map((p) => p[0]).slice(0, 2).join('');
  const toggleTheme = () => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('rb-admin-theme', next);
    setDark(!dark);
  };

  const roleDisplay = me.customRoleName || me.jobTitle || ROLE_LABELS[me.role] || me.role;

  return (
    <div className="flex items-center gap-2">
      <LiveAlertCenterButton />
      <button
        type="button"
        onClick={() => shellAction('lock')}
        className="inline-flex size-8 items-center justify-center rounded-lg border border-line-strong bg-surface text-fg hover:bg-surface-2"
        title={`Lock the screen (${lockShortcut()}) — the next person signs in with their PIN`}
        aria-label="Lock the screen"
      >
        <Lock className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-semibold text-fg hover:bg-surface-2"
        title={dark ? 'Switch to Light theme' : 'Switch to Dark theme'}
      >
        {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
        <span className="hidden sm:inline">{dark ? 'Light' : 'Dark'}</span>
      </button>
      <div className="relative">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 hover:bg-surface-2" aria-expanded={open}>
          <span className="grid size-8 place-items-center rounded-full bg-fg text-[12px] font-semibold text-bg">{initials}</span>
          <span className="hidden text-left leading-tight sm:block">
            <span className="block text-[13px] font-semibold">{me.name}</span>
            <span className="block text-[11px] text-fg-subtle">{roleDisplay}</span>
          </span>
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="fade-in absolute right-0 top-12 z-50 w-60 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)]">
              <div className="border-b border-line px-3 py-2">
                <p className="truncate text-[12.5px] font-semibold text-fg">{me.name}</p>
                <p className="truncate text-[11.5px] text-fg-subtle">{me.email}</p>
                <span className="mt-1 inline-block rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                  {roleDisplay}
                </span>
              </div>
              <Link href="/account" onClick={() => setOpen(false)} className="mt-1 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium hover:bg-surface-2">
                <UserRound className="size-4" /> Your account
              </Link>
              <Link href="/account/performance" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium hover:bg-surface-2">
                <TrendingUp className="size-4" /> My performance
              </Link>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium hover:bg-surface-2"
                onClick={toggleTheme}
              >
                {dark ? <Sun className="size-4" /> : <Moon className="size-4" />} {dark ? 'Light mode' : 'Dark mode'}
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium hover:bg-surface-2"
                onClick={() => {
                  setOpen(false);
                  shellAction('lock');
                }}
              >
                <Lock className="size-4" /> Lock screen
                <span className="ml-auto text-[11px] text-fg-subtle">{lockShortcut()}</span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-danger hover:bg-danger/10"
                onClick={async () => {
                  if (pwa && pwa.pending > 0 && !window.confirm(`${pwa.pending} change(s) made offline have not synced yet. Signing out now discards them from this device. Sign out anyway?`)) return;
                  await post('/auth/logout').catch(() => undefined);
                  await pwa?.clearOfflineData().catch(() => undefined);
                  qc.clear();
                  router.replace('/login');
                }}
              >
                <LogOut className="size-4" /> Sign out
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { data: me, isError, error } = useMeQuery();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  // Till mode: this screen is a dedicated till — the POS only, no way elsewhere (lib/till-mode).
  const till = useTillMode();
  useEffect(() => {
    if (till && pathname !== '/pos') router.replace('/pos');
  }, [till, pathname, router]);
  useEffect(() => reannounceTill(), []);

  // Load persisted collapse state from localStorage
  useEffect(() => {
    try {
      // New people start with the clean desktop (dock + Home); the sidebar is one click or ⌘B away.
      const saved = localStorage.getItem('rb-admin-sidebar-collapsed');
      if (saved !== 'false') {
        setSidebarCollapsed(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('rb-admin-sidebar-collapsed', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const dockVis = useDockVisible();
  const dockRoom = !!me && dockVis.show && !dockVis.autohide && !till;

  // Menus, shortcuts and the dock ask the shell to open search or toggle the sidebar.
  useEffect(() => {
    const palette = (e: Event) => {
      if (readTillFlag()) return;
      setPaletteQuery((e as CustomEvent<{ q?: string } | undefined>).detail?.q ?? '');
      setPaletteOpen(true);
    };
    const sidebar = () => toggleSidebar();
    window.addEventListener('rb:palette', palette);
    window.addEventListener('rb:sidebar', sidebar);
    return () => {
      window.removeEventListener('rb:palette', palette);
      window.removeEventListener('rb:sidebar', sidebar);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Offline with nothing saved yet is not a signed-out session — only the server can say that.
  const offlineNoMe = isError && !(error instanceof ApiError && (error.status === 401 || error.status === 403));
  useEffect(() => {
    if (isError && !offlineNoMe && !lockState.locked) router.replace('/login?expired=1');
  }, [isError, offlineNoMe, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lockState.locked) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!readTillFlag()) setPaletteOpen((v) => !v);
      }
      // Ctrl/Cmd+P prints a clean branded document: the open dialog if there is one, else the screen.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        const dlg = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop();
        const panel = dlg?.querySelector<HTMLElement>('.panel') ?? dlg;
        void printScreen(panel ? { node: panel } : {});
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setDocumentAuthor(me?.name ?? null), [me?.name]);
  // Recents and learned suggestions on this device belong to whoever is signed in.
  if (me) setStorageOwner(me.id);

  return (
    <ContextMenuProvider>
    <PwaProvider me={me}>
    <div
      data-till={till ? '' : undefined}
      className={cn(
        'min-h-dvh transition-[grid-template-columns] duration-200 ease-in-out',
        sidebarCollapsed ? 'lg:grid lg:grid-cols-[0px_1fr]' : 'lg:grid lg:grid-cols-[15.25rem_1fr]',
      )}
    >
      <aside
        data-shell-chrome
        className={cn(
          'sticky top-0 hidden h-dvh overflow-hidden transition-all duration-200 ease-in-out lg:block',
          sidebarCollapsed ? 'w-0 border-none' : 'w-[15.25rem]',
        )}
      >
        <div className="h-full w-[15.25rem]">
          <Sidebar onToggleCollapse={toggleSidebar} />
        </div>
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <div className="fade-in absolute inset-y-0 left-0 w-64">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
            <button type="button" onClick={() => setMobileOpen(false)} className="absolute -right-12 top-3 grid size-10 place-items-center rounded-full bg-white/90 text-basalt-950" aria-label="Close menu">
              <X className="size-5" />
            </button>
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <header data-shell-chrome className="sticky top-0 z-30 flex h-13 items-center gap-2.5 border-b border-line bg-[color-mix(in_oklab,var(--bg)_88%,transparent)] px-4 backdrop-blur-lg sm:px-6">
          <button type="button" onClick={() => setMobileOpen(true)} className="grid size-8 place-items-center rounded-lg hover:bg-surface-2 lg:hidden" aria-label="Open menu">
            <Menu className="size-4" />
          </button>

          {/* Desktop Sidebar Toggle Button */}
          <button
            type="button"
            onClick={toggleSidebar}
            className={cn(
              'hidden h-8 items-center gap-1.5 rounded-lg border border-line bg-surface text-xs font-semibold transition hover:border-line-strong hover:bg-surface-2 lg:inline-flex',
              sidebarCollapsed ? 'px-2.5 text-fg shadow-2xs' : 'px-2 text-fg-muted',
            )}
            title={sidebarCollapsed ? 'Expand sidebar (⌘B)' : 'Collapse sidebar for full screen (⌘B)'}
          >
            {sidebarCollapsed ? (
              <>
                <PanelLeftOpen className="size-4 text-[#D76E1B]" />
                <span className="hidden sm:inline">Sidebar</span>
                <span className="ml-0.5"><Kbd>⌘B</Kbd></span>
              </>
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>

          <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search" className="flex h-8 w-auto items-center gap-2 rounded-lg border border-line bg-surface px-3 text-[12.5px] text-fg-subtle hover:border-line-strong sm:w-full sm:max-w-sm">
            <Search className="size-3.5" />
            <span className="hidden flex-1 truncate text-left sm:inline">Jump to page or search…</span>
            <span className="hidden sm:inline"><Kbd>⌘K</Kbd></span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <ConnectionPill />
            <AccountMenu />
          </div>
        </header>
        {!till && <OfflineBanner />}
        {me && !till && (
          <MeProvider me={me}>
            <WebsiteHealth />
          </MeProvider>
        )}
        <main className={cn('w-full max-w-none flex-1 px-4 py-4 sm:px-6 lg:px-7 lg:py-5', dockRoom && 'pb-28 lg:pb-28', till && '!p-3 sm:!p-4')}>
          {me ? (
            <MeProvider me={me}>
              <GroupNav />
              <ConfirmProvider>{children}</ConfirmProvider>
            </MeProvider>
          ) : offlineNoMe ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-line bg-surface p-6 text-center text-[13px]">
              <CloudOff className="mx-auto size-8 text-warning" />
              <p className="mt-3 text-base font-semibold">Offline, and this device has nothing saved yet</p>
              <p className="mt-1 text-fg-muted">Open The House once while connected — after that it keeps working without internet.</p>
              <button type="button" onClick={() => location.reload()} className="mt-4 rounded-full bg-brand px-4 py-2 font-semibold text-white">Try again</button>
            </div>
          ) : (
            <div className="grid gap-4">
              <Skeleton className="h-10 w-64" />
              <Skeleton className="h-40" />
              <Skeleton className="h-64" />
            </div>
          )}
        </main>
      </div>
      <CommandPalette open={paletteOpen && !till} initialQuery={paletteQuery} onClose={() => { setPaletteOpen(false); setPaletteQuery(''); }} />
      <ConfirmProvider>
        <SyncCenter />
      </ConfirmProvider>
      <UpdateBar />
      <InstallNudge />
      {me && (
        <Suspense>
          <DesktopHandlers />
          {!till && <Dock />}
          {!till && <Navigator />}
          <MeProvider me={me}>
            <LockScreen />
          </MeProvider>
        </Suspense>
      )}
    </div>
    </PwaProvider>
    </ContextMenuProvider>
  );
}
