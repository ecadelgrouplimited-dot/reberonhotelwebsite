'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BellRing,
  Copy,
  Download,
  Lock,
  MessageSquare,
  MonitorCog,
  MonitorSmartphone,
  Plus,
  Printer,
  Radar,
  ScanEye,
  Trash2,
  Undo2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { DeviceCommandDTO, DeviceDTO, DiscoveredPrinterDTO, ManagedConfig, PosOutletDTO, zManagedPrinter } from '@reberon/contracts';
import type { z } from 'zod';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';

/**
 * The hotel's computers (ADR-063): every computer running The House Desktop, live. Set its
 * printers, displays and mode from here — it applies them within seconds — find printers on its
 * network, and act on it remotely (show its name, lock it, update it, print a test page).
 */

type PrinterCfg = z.infer<typeof zManagedPrinter>;
type PrintSettings = NonNullable<ManagedConfig['printers']>;
type Tab = 'overview' | 'printers' | 'displays' | 'mode' | 'history';

const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const CMD: Record<string, string> = {
  identify: 'Show its name',
  scan_printers: 'Search the network for printers',
  test_print: 'Test page',
  lock: 'Lock the screen',
  check_update: 'Check for updates',
  install_update: 'Install the update',
  message: 'Message',
};
const blankPrinter = (): PrinterCfg => ({
  id: `p-${Math.random().toString(36).slice(2, 8)}`,
  name: 'Receipt printer',
  target: { kind: 'network', host: '', port: 9100 },
  paper: 'mm80',
  receipts: true,
  tickets: false,
  stations: [],
  drawer: false,
  logo: true,
  ticketCopies: 1,
});

export default function DevicesPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['devices'], queryFn: () => get<DeviceDTO[]>('/computers'), refetchInterval: 5000 });
  const { data: outlets } = useQuery({ queryKey: ['pos', 'outlets'], queryFn: () => get<PosOutletDTO[]>('/pos/outlets'), staleTime: 60_000 });
  for (const o of outlets ?? []) OUTLET_NAMES.set(o.code, o.name);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = data ?? [];
  const live = list.filter((d) => !d.revoked);
  const online = live.filter((d) => d.online).length;
  const newest = useMemo(() => live.map((d) => d.version ?? '').sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0], [live]);
  const behind = live.filter((d) => d.version && newest && d.version !== newest).length;
  const failing = live.filter((d) => d.appliedError).length;
  const open = list.find((d) => d.id === openId) ?? null;

  return (
    <div className="fade-in">
      <PageHeader
        title="Computers & Printers"
        description="Every computer running The House Desktop, live. Set up its printers, displays and mode from here — it applies them within seconds — and find printers on its network."
      />

      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat label="Online now" value={`${online} / ${live.length}`} />
        <Stat label="Printers set up" value={String(live.reduce((a, d) => a + ((d.managed.printers ?? d.state.printers)?.printers.length ?? 0), 0))} />
        <Stat label="Behind on updates" value={String(behind)} sub={newest ? `newest ${newest}` : undefined} warn={behind > 0} />
        <Stat label="Settings not applied" value={String(failing)} warn={failing > 0} />
      </div>

      {isLoading ? (
        <Skeleton className="h-48" />
      ) : !list.length ? (
        <Empty
          icon={<MonitorCog className="size-4" />}
          title="No computers yet"
          body="A computer appears here the first time someone signs in to The House Desktop on it (version 1.0.8 or newer)."
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((d) => (
            <li key={d.id}>
              <DeviceCard d={d} onOpen={() => setOpenId(d.id)} />
            </li>
          ))}
        </ul>
      )}

      {open && <DeviceDrawer d={open} all={live} onClose={() => setOpenId(null)} onChanged={() => qc.invalidateQueries({ queryKey: ['devices'] })} />}
    </div>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={cn('card px-3.5 py-2.5', warn && 'border-warning/50')}>
      <p className="text-[11px] font-medium text-fg-muted">{label}</p>
      <p className="mt-0.5 text-[1.15rem] font-bold tabular">{value}</p>
      {sub && <p className="text-[11px] text-fg-subtle">{sub}</p>}
    </div>
  );
}

/** Outlet codes → names, filled once the POS outlets load (the cards say "Bar & Coffee Lounge", not "MAIN_BAR"). */
const OUTLET_NAMES = new Map<string, string>();

function modeOf(d: DeviceDTO) {
  const till = d.state.till;
  const where = till ? (OUTLET_NAMES.get(till.outlet) ?? till.outlet) : '';
  if (till) return till.screen === 'kitchen' ? `Kitchen screen · ${where}` : `Till · ${where}`;
  return d.state.kiosk ? 'Kiosk' : null;
}

function DeviceCard({ d, onOpen }: { d: DeviceDTO; onOpen: () => void }) {
  const printers = (d.state.printers?.printers ?? []).length;
  const applying = d.appliedVersion < d.managedVersion;
  const mode = modeOf(d);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn('card group flex w-full flex-col gap-2.5 p-3.5 text-left transition hover:border-line-strong', d.revoked && 'opacity-55')}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[14px] font-semibold">
            <span className={cn('size-2 shrink-0 rounded-full', d.revoked ? 'bg-fg-subtle' : d.online ? 'bg-success' : 'bg-warning')} />
            <span className="truncate">{d.name}</span>
          </p>
          <p className="mt-0.5 text-[11.5px] text-fg-muted">
            {d.revoked ? 'Removed' : d.online ? 'Online' : `Last seen ${ago(d.lastSeenAt)}`} · {d.platform ?? '—'} · {d.version ? `v${d.version}` : '—'}
          </p>
        </div>
        <MonitorCog className="size-5 shrink-0 text-fg-subtle transition group-hover:text-fg" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {d.state.signedIn ? <Pill tone={d.state.locked ? 'neutral' : 'green'} dot>{d.state.locked ? `Locked · ${d.state.signedIn}` : d.state.signedIn}</Pill> : <Pill>Nobody signed in</Pill>}
        {mode && <Pill tone="dark">{mode}</Pill>}
        <Pill>
          <Printer className="size-3" /> {printers} printer{printers === 1 ? '' : 's'}
        </Pill>
        {Object.keys(d.managed ?? {}).length > 0 && <Pill tone="blue">Managed</Pill>}
        {applying && !d.revoked && <Pill tone="amber">Applying…</Pill>}
        {d.appliedError && <Pill tone="red">Not applied</Pill>}
      </div>
    </button>
  );
}

function DeviceDrawer({ d, all, onClose, onChanged }: { d: DeviceDTO; all: DeviceDTO[]; onClose: () => void; onChanged: () => void }) {
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('overview');
  const [draft, setDraft] = useState<ManagedConfig>(d.managed ?? {});
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setDraft(d.managed ?? {});
  }, [d.managed, dirty]);
  const set = (next: ManagedConfig) => {
    setDraft(next);
    setDirty(true);
  };
  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'That didn’t work');

  const save = useMutation({
    mutationFn: () => patch<DeviceDTO>(`/computers/${d.id}`, { managed: draft }),
    onSuccess: () => {
      setDirty(false);
      toast.success(d.online ? `Sent to ${d.name} — it applies it within seconds` : `Saved — ${d.name} applies it when it’s next online`);
      onChanged();
    },
    onError: err,
  });
  const cmd = useMutation({
    mutationFn: (body: Record<string, unknown>) => post<DeviceDTO>(`/computers/${d.id}/commands`, body),
    onSuccess: (_r, body) => {
      toast.success(`${CMD[body.kind as string] ?? 'Sent'} — ${d.online ? 'on its way' : 'waiting for it to come online'}`);
      onChanged();
    },
    onError: err,
  });
  const revoke = useMutation({
    mutationFn: () => (d.revoked ? post(`/computers/${d.id}/restore`) : del(`/computers/${d.id}`)),
    onSuccess: () => {
      toast.success(d.revoked ? `${d.name} can join again` : `${d.name} removed`);
      onChanged();
    },
    onError: err,
  });

  const applying = d.appliedVersion < d.managedVersion;
  const tabs: [Tab, string][] = [
    ['overview', 'Overview'],
    ['printers', 'Printers'],
    ['displays', 'Displays'],
    ['mode', 'Mode'],
    ['history', 'History'],
  ];

  return (
    <Dialog
      open
      onClose={onClose}
      drawer
      title={d.name}
      description={`${d.online ? 'Online' : `Last seen ${ago(d.lastSeenAt)}`} · The House ${d.version ?? '?'} on ${d.platform ?? '?'}`}
      footer={
        tab === 'printers' || tab === 'displays' || tab === 'mode' ? (
          <>
            {dirty && (
              <Button variant="ghost" onClick={() => { setDraft(d.managed ?? {}); setDirty(false); }}>
                Undo changes
              </Button>
            )}
            <Button variant="primary" disabled={!dirty || d.revoked} loading={save.isPending} onClick={() => save.mutate()}>
              {d.online ? 'Send to this computer' : 'Save for when it’s online'}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="grid gap-4">
        <div className="flex rounded-lg border border-line bg-surface-2/50 p-0.5 text-xs" role="tablist">
          {tabs.map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={cn('flex-1 rounded-md py-1.5 font-semibold transition', tab === v ? 'bg-surface text-fg shadow-2xs' : 'text-fg-muted hover:text-fg')}>
              {label}
            </button>
          ))}
        </div>

        {(applying || d.appliedError) && !d.revoked && (
          <p className={cn('rounded-lg px-3 py-2 text-[12.5px]', d.appliedError ? 'bg-danger/10 text-danger' : 'bg-surface-2 text-fg-muted')}>
            {d.appliedError ? `The computer couldn’t apply everything: ${d.appliedError}` : d.online ? 'Applying the latest settings…' : 'The latest settings are waiting for it to come online.'}
          </p>
        )}

        {tab === 'overview' && (
          <Overview d={d} busy={cmd.isPending} send={(b) => cmd.mutate(b)} revoke={async () => {
            if (d.revoked || (await confirm({ title: `Remove ${d.name}?`, body: 'It stops receiving settings and can’t be managed until you let it back in. Nothing on the computer is deleted.', confirm: 'Remove', danger: true }))) revoke.mutate();
          }} />
        )}
        {tab === 'printers' && <PrintersTab d={d} all={all} draft={draft} set={set} send={(b) => cmd.mutate(b)} busy={cmd.isPending} onChanged={onChanged} />}
        {tab === 'displays' && <DisplaysTab d={d} draft={draft} set={set} />}
        {tab === 'mode' && <ModeTab d={d} draft={draft} set={set} />}
        {tab === 'history' && <History commands={d.commands} />}
      </div>
    </Dialog>
  );
}

function Overview({ d, send, busy, revoke }: { d: DeviceDTO; send: (b: Record<string, unknown>) => void; busy: boolean; revoke: () => void }) {
  const [msg, setMsg] = useState('');
  const facts: [string, string][] = [
    ['Signed in', d.state.signedIn ? `${d.state.signedIn}${d.state.locked ? ' (screen locked)' : ''}` : 'Nobody'],
    ['Mode', modeOf(d) ?? 'Normal window'],
    ['Network', [...d.localIps, d.lastIp ? `seen as ${d.lastIp}` : ''].filter(Boolean).join(' · ') || '—'],
    ['Waiting to sync', d.state.waiting !== undefined ? `${d.state.waiting} change${d.state.waiting === 1 ? '' : 's'}${d.state.failed ? `, ${d.state.failed} need attention` : ''}` : '—'],
    ['Installed printers', (d.state.systemPrinters ?? []).join(', ') || 'None'],
    ['Serial ports', (d.state.serialPorts ?? []).join(', ') || 'None'],
    ['Screens', (d.state.monitors ?? []).join(', ') || '—'],
    ['Joined', `${new Date(d.enrolledAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}${d.enrolledByName ? ` · by ${d.enrolledByName}` : ''}`],
  ];
  return (
    <div className="grid gap-4">
      <dl className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
        {facts.map(([k, v]) => (
          <div key={k} className="flex gap-3 px-3 py-2">
            <dt className="w-32 shrink-0 text-fg-muted">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {!d.revoked && (
        <section className="grid gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Do something on it</p>
          <div className="grid grid-cols-2 gap-2">
            <Button icon={<ScanEye className="size-4" />} disabled={busy} onClick={() => send({ kind: 'identify' })} title="Shows its name in big letters on its screen, so you know which box it is">
              Show its name
            </Button>
            <Button icon={<Lock className="size-4" />} disabled={busy} onClick={() => send({ kind: 'lock' })}>
              Lock the screen
            </Button>
            <Button icon={<Download className="size-4" />} disabled={busy} onClick={() => send({ kind: 'check_update' })}>
              Check for updates
            </Button>
            <Button icon={<BellRing className="size-4" />} disabled={busy} onClick={() => send({ kind: 'install_update' })} title="Installs now and restarts The House on it">
              Install update now
            </Button>
          </div>
          <div className="flex gap-2">
            <input className="input !min-h-9 flex-1 text-[13px]" placeholder="A message for its screen…" maxLength={280} value={msg} onChange={(e) => setMsg(e.target.value)} />
            <Button icon={<MessageSquare className="size-4" />} disabled={busy || !msg.trim()} onClick={() => { send({ kind: 'message', text: msg.trim() }); setMsg(''); }}>
              Send
            </Button>
          </div>
        </section>
      )}
      <Button variant={d.revoked ? 'secondary' : 'danger'} size="sm" icon={d.revoked ? <Undo2 className="size-3.5" /> : <Trash2 className="size-3.5" />} onClick={revoke} className="justify-self-start">
        {d.revoked ? 'Let it back in' : 'Remove from the list'}
      </Button>
    </div>
  );
}

/** Managed or left to the computer — one switch per area. */
function ManageSwitch({ on, onChange, what }: { on: boolean; onChange: (v: boolean) => void; what: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-3">
      <Switch
        checked={on}
        onChange={onChange}
        label={`Manage ${what} from here`}
        hint={on ? `This computer uses exactly what you set below; its own screen shows ${what} as managed.` : `Left to the computer: whatever is set on it (shown below) stays.`}
      />
    </div>
  );
}

function PrintersTab({ d, all, draft, set, send, busy, onChanged }: { d: DeviceDTO; all: DeviceDTO[]; draft: ManagedConfig; set: (m: ManagedConfig) => void; send: (b: Record<string, unknown>) => void; busy: boolean; onChanged: () => void }) {
  const managed = !!draft.printers;
  const settings: PrintSettings = draft.printers ?? d.state.printers ?? { printers: [], autoTickets: true, receiptOnSettle: true, drawerOnCash: true };
  const put = (s: PrintSettings) => set({ ...draft, printers: s });
  const upd = (i: number, p: Partial<PrinterCfg>) => put({ ...settings, printers: settings.printers.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const scanning = d.commands.some((c) => c.kind === 'scan_printers' && ['PENDING', 'SENT'].includes(c.status));
  const [copyTo, setCopyTo] = useState<string[]>([]);
  const copy = useMutation({
    mutationFn: () => post<{ copied: number }>('/computers/copy', { fromId: d.id, toIds: copyTo, parts: ['printers'] }),
    onSuccess: (r) => {
      toast.success(`Printers copied to ${r.copied} computer${r.copied === 1 ? '' : 's'}`);
      setCopyTo([]);
      onChanged();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not copy'),
  });
  const known = (f: DiscoveredPrinterDTO) => settings.printers.some((p) => p.target.kind === 'network' && p.target.host === f.host);

  return (
    <div className="grid gap-4">
      <ManageSwitch on={managed} what="the printers" onChange={(v) => set(v ? { ...draft, printers: settings } : (({ printers: _p, ...rest }) => rest)(draft))} />

      {/* the network */}
      <section className="rounded-xl border border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Radar className="size-4 text-accent" /> Printers on its network
          </p>
          <Button size="sm" icon={<Radar className="size-3.5" />} loading={scanning} disabled={busy || scanning || d.revoked} onClick={() => send({ kind: 'scan_printers' })}>
            {scanning ? 'Searching…' : 'Search the network'}
          </Button>
        </div>
        <p className="mt-1 text-[11.5px] text-fg-muted">
          {d.name} looks for receipt printers on its own network (port 9100) and asks each for its model.
          {d.discoveredAt ? ` Last search ${ago(d.discoveredAt)}.` : ''}
        </p>
        {d.discovered.length > 0 && (
          <ul className="mt-2 grid gap-1.5">
            {d.discovered.map((f) => (
              <li key={f.host} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-[12.5px]">
                <span className="min-w-0">
                  <span className="font-mono font-semibold">{f.host}</span>
                  <span className="text-fg-muted"> :{f.port}</span>
                  <span className="block truncate text-[11.5px] text-fg-muted">{f.model ?? 'A printer (it didn’t say its model)'}</span>
                </span>
                {known(f) ? (
                  <Pill tone="green">Added</Pill>
                ) : (
                  <Button
                    size="sm"
                    icon={<Plus className="size-3.5" />}
                    onClick={() => {
                      put({
                        ...settings,
                        printers: [...settings.printers, { ...blankPrinter(), name: (f.model ?? `Printer ${f.host.split('.').pop()}`).slice(0, 60), target: { kind: 'network', host: f.host, port: f.port } }],
                      });
                      if (!managed) toast.info('The printers are now managed from here — send to apply');
                    }}
                  >
                    Add
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {d.discoveredAt && !d.discovered.length && <p className="mt-2 text-[12px] text-fg-muted">No printers answered on port 9100. Check the printer is on the same network and switched on.</p>}
      </section>

      {/* the printers */}
      <fieldset disabled={!managed} className={cn('grid gap-3', !managed && 'opacity-75')}>
        {settings.printers.length === 0 && <p className="text-[12.5px] text-fg-muted">No printers set up on {d.name}.</p>}
        {settings.printers.map((p, i) => (
          <div key={p.id} className="grid gap-2.5 rounded-xl border border-line p-3">
            <div className="flex gap-2">
              <TextInput label="Name" wrapClassName="flex-1" value={p.name} maxLength={60} onChange={(e) => upd(i, { name: e.target.value })} />
              <div className="flex items-end gap-1">
                <Button size="sm" icon={<Printer className="size-3.5" />} disabled={busy || d.revoked} onClick={() => send({ kind: 'test_print', printer: p })} title="Prints a test page on it, from that computer">
                  Test
                </Button>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => put({ ...settings, printers: settings.printers.filter((_, j) => j !== i) })} aria-label={`Remove ${p.name}`} />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
              <SelectInput
                label="Connected by"
                value={p.target.kind}
                onChange={(e) => {
                  const k = e.target.value as PrinterCfg['target']['kind'];
                  upd(i, { target: k === 'network' ? { kind: 'network', host: '', port: 9100 } : k === 'cups' ? { kind: 'cups', queue: d.state.systemPrinters?.[0] ?? '' } : { kind: 'device', path: '' } });
                }}
              >
                <option value="network">Network</option>
                <option value="cups">Installed printer</option>
                <option value="device">USB / serial port</option>
              </SelectInput>
              {p.target.kind === 'network' ? (
                <div className="grid grid-cols-[1fr_5.5rem] gap-2">
                  <TextInput label="Address" placeholder="192.168.1.50" value={p.target.host} onChange={(e) => upd(i, { target: { kind: 'network', host: e.target.value.trim(), port: (p.target as { port: number }).port } })} />
                  <TextInput label="Port" type="number" value={String(p.target.port)} onChange={(e) => upd(i, { target: { kind: 'network', host: (p.target as { host: string }).host, port: Number(e.target.value) || 9100 } })} />
                </div>
              ) : p.target.kind === 'cups' ? (
                <SelectInput label="Printer installed on it" value={p.target.queue} onChange={(e) => upd(i, { target: { kind: 'cups', queue: e.target.value } })}>
                  {[...new Set([p.target.queue, ...(d.state.systemPrinters ?? [])])].filter(Boolean).map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                  {!d.state.systemPrinters?.length && !p.target.queue && <option value="">None reported</option>}
                </SelectInput>
              ) : (
                <TextInput label="Port" placeholder="COM3 or /dev/usb/lp0" value={p.target.path} onChange={(e) => upd(i, { target: { kind: 'device', path: e.target.value.trim() } })} />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
              <label className="flex items-center gap-1.5">
                Paper
                <select className="input !min-h-7 !py-0 text-xs" value={p.paper} onChange={(e) => upd(i, { paper: e.target.value as 'mm58' | 'mm80' })}>
                  <option value="mm80">80 mm</option>
                  <option value="mm58">58 mm</option>
                </select>
              </label>
              <Check label="Bills & receipts" checked={p.receipts} onChange={(v) => upd(i, { receipts: v })} />
              <Check label="Kitchen & bar tickets" checked={p.tickets} onChange={(v) => upd(i, { tickets: v })} />
              <Check label="Cash drawer on it" checked={p.drawer} onChange={(v) => upd(i, { drawer: v })} />
            </div>
            {p.tickets && (
              <TextInput
                label="Stations it prints for"
                hint="Comma-separated, e.g. Kitchen, Bar — empty = every station"
                value={p.stations.join(', ')}
                onChange={(e) => upd(i, { stations: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })}
              />
            )}
          </div>
        ))}
        <Button icon={<Plus className="size-3.5" />} className="justify-self-start" onClick={() => put({ ...settings, printers: [...settings.printers, blankPrinter()] })}>
          Add a printer
        </Button>
        <div className="grid gap-2 rounded-xl border border-line p-3 text-[12.5px]">
          <Check label="Print kitchen and bar tickets for new orders" checked={settings.autoTickets} onChange={(v) => put({ ...settings, autoTickets: v })} />
          <Check label="Print the receipt when a bill is paid" checked={settings.receiptOnSettle} onChange={(v) => put({ ...settings, receiptOnSettle: v })} />
          <Check label="Open the drawer on a cash payment" checked={settings.drawerOnCash} onChange={(v) => put({ ...settings, drawerOnCash: v })} />
        </div>
      </fieldset>

      {/* the same on other computers */}
      {all.length > 1 && (d.managed.printers || d.state.printers?.printers.length) && (
        <section className="rounded-xl border border-line p-3">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Copy className="size-4" /> The same printers on other computers
          </p>
          <p className="mt-0.5 text-[11.5px] text-fg-muted">Copies {d.name}’s saved printers (send first if you just changed them).</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {all.filter((x) => x.id !== d.id).map((x) => (
              <label key={x.id} className={cn('flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]', copyTo.includes(x.id) ? 'border-fg bg-surface-2' : 'border-line')}>
                <input type="checkbox" className="size-3.5" checked={copyTo.includes(x.id)} onChange={(e) => setCopyTo((c) => (e.target.checked ? [...c, x.id] : c.filter((y) => y !== x.id)))} />
                {x.name}
              </label>
            ))}
          </div>
          <Button size="sm" className="mt-2" disabled={!copyTo.length} loading={copy.isPending} onClick={() => copy.mutate()}>
            Copy to {copyTo.length || ''} computer{copyTo.length === 1 ? '' : 's'}
          </Button>
        </section>
      )}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5">
      <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function DisplaysTab({ d, draft, set }: { d: DeviceDTO; draft: ManagedConfig; set: (m: ManagedConfig) => void }) {
  const pole = draft.pole ?? d.state.pole ?? { enabled: false, port: 'COM2', baud: 2400 as const, kind: 'led8' as const };
  const disp = draft.display ?? d.state.display ?? { auto: false, monitor: null };
  const without = (k: keyof ManagedConfig) => {
    const { [k]: _x, ...rest } = draft;
    return rest;
  };
  return (
    <div className="grid gap-4">
      <section className="grid gap-3">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold">
          <MonitorSmartphone className="size-4" /> Customer pole display (the number on the back)
        </p>
        <ManageSwitch on={!!draft.pole} what="the pole display" onChange={(v) => set(v ? { ...draft, pole } : without('pole'))} />
        <fieldset disabled={!draft.pole} className={cn('grid gap-2.5 sm:grid-cols-3', !draft.pole && 'opacity-75')}>
          <SelectInput label="Port" value={pole.port} onChange={(e) => set({ ...draft, pole: { ...pole, port: e.target.value } })}>
            {[...new Set([pole.port, ...(d.state.serialPorts ?? [])])].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </SelectInput>
          <SelectInput label="Speed" value={String(pole.baud)} onChange={(e) => set({ ...draft, pole: { ...pole, baud: Number(e.target.value) as typeof pole.baud } })}>
            {[2400, 9600, 4800, 19200, 1200, 38400, 57600, 115200].map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </SelectInput>
          <SelectInput label="Kind" value={pole.kind} onChange={(e) => set({ ...draft, pole: { ...pole, kind: e.target.value as 'led8' | 'vfd' } })}>
            <option value="led8">Number display (LED, 8 digits)</option>
            <option value="vfd">Two-line text display</option>
          </SelectInput>
          <div className="sm:col-span-3">
            <Switch checked={pole.enabled} onChange={(v) => set({ ...draft, pole: { ...pole, enabled: v } })} label="Use the pole display" />
          </div>
        </fieldset>
      </section>
      <section className="grid gap-3 border-t border-line pt-4">
        <p className="text-[13px] font-semibold">Customer display (a second screen facing the guest)</p>
        <ManageSwitch on={!!draft.display} what="the customer display" onChange={(v) => set(v ? { ...draft, display: disp } : without('display'))} />
        <fieldset disabled={!draft.display} className={cn('grid gap-2.5', !draft.display && 'opacity-75')}>
          <Switch checked={disp.auto} onChange={(v) => set({ ...draft, display: { ...disp, auto: v } })} label="Open it when The House starts" />
          <SelectInput label="On the screen" value={disp.monitor ?? ''} onChange={(e) => set({ ...draft, display: { ...disp, monitor: e.target.value || null } })}>
            <option value="">The second screen</option>
            {(d.state.monitors ?? []).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </SelectInput>
        </fieldset>
      </section>
    </div>
  );
}

function ModeTab({ d, draft, set }: { d: DeviceDTO; draft: ManagedConfig; set: (m: ManagedConfig) => void }) {
  const { data: outlets } = useQuery({ queryKey: ['pos', 'outlets'], queryFn: () => get<PosOutletDTO[]>('/pos/outlets'), staleTime: 60_000 });
  const without = (k: keyof ManagedConfig) => {
    const { [k]: _x, ...rest } = draft;
    return rest;
  };
  const tillValue = !('till' in draft) ? 'local' : draft.till === null ? 'off' : `${draft.till!.screen}:${draft.till!.outlet}`;
  return (
    <div className="grid gap-4">
      <section className="grid gap-2">
        <Switch checked={draft.name !== undefined} onChange={(v) => set(v ? { ...draft, name: d.name } : without('name'))} label="Set its name from here" hint="Shown in the title bar, in People & Access and in the audit log." />
        {draft.name !== undefined && <TextInput label="Name" value={draft.name} maxLength={60} onChange={(e) => set({ ...draft, name: e.target.value })} />}
      </section>
      <section className="grid gap-2 border-t border-line pt-4">
        <p className="text-[13px] font-semibold">What its screen is</p>
        <SelectInput label="Till mode" value={tillValue} onChange={(e) => {
          const v = e.target.value;
          if (v === 'local') return set(without('till'));
          if (v === 'off') return set({ ...draft, till: null });
          const [screen, outlet] = v.split(':') as ['till' | 'kitchen', string];
          set({ ...draft, till: { screen, outlet } });
        }}>
          <option value="local">Left to the computer{d.state.till ? ` (now: ${modeOf(d)})` : ''}</option>
          <option value="off">The full House (no till mode)</option>
          {(outlets ?? []).map((o) => (
            <optgroup key={o.id} label={o.name}>
              <option value={`till:${o.code}`}>Till for {o.name}</option>
              <option value={`kitchen:${o.code}`}>Kitchen screen for {o.name}</option>
            </optgroup>
          ))}
        </SelectInput>
        <p className="text-[11.5px] text-fg-muted">Till mode: the POS only, full screen, can’t be closed. The cashier still signs in with their own PIN; leaving till mode on the computer needs a PIN or password.</p>
      </section>
      <section className="grid gap-3 border-t border-line pt-4">
        <TriState label="Shared terminal (kiosk)" hint="Full screen, starts with the computer, can’t be closed; its settings need a manager." value={draft.kiosk} reported={d.state.kiosk} onChange={(v) => set(v === undefined ? without('kiosk') : { ...draft, kiosk: v })} />
        <TriState label="Start with the computer" hint="The House opens when the computer starts." value={draft.autostart} reported={d.state.autostart} onChange={(v) => set(v === undefined ? without('autostart') : { ...draft, autostart: v })} />
      </section>
    </div>
  );
}

/** On / off / left to the computer. */
function TriState({ label, hint, value, reported, onChange }: { label: string; hint: string; value: boolean | undefined; reported: boolean | undefined; onChange: (v: boolean | undefined) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-[12px] text-fg-muted">{hint}</span>
      </span>
      <span className="inline-flex rounded-lg border border-line p-0.5 text-[12px] font-medium">
        {([
          [undefined, `Computer${reported === undefined ? '' : reported ? ' (on)' : ' (off)'}`],
          [true, 'On'],
          [false, 'Off'],
        ] as [boolean | undefined, string][]).map(([v, l]) => (
          <button key={l} type="button" onClick={() => onChange(v)} className={cn('rounded-md px-2.5 py-1', value === v ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>
            {l}
          </button>
        ))}
      </span>
    </div>
  );
}

function History({ commands }: { commands: DeviceCommandDTO[] }) {
  if (!commands.length) return <p className="text-[12.5px] text-fg-muted">Nothing sent to this computer yet.</p>;
  return (
    <ul className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
      {commands.map((c) => {
        const res = c.result as { error?: string; printed?: string } | DiscoveredPrinterDTO[] | null;
        return (
          <li key={c.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="font-medium">{CMD[c.kind] ?? c.kind}</span>
              {c.kind === 'message' && <span className="text-fg-muted"> — “{String(c.args.text ?? '')}”</span>}
              <span className="block text-[11px] text-fg-muted">
                {c.createdByName ?? '—'} · {ago(c.createdAt)}
                {res && !Array.isArray(res) && res.error ? ` · ${res.error}` : ''}
                {Array.isArray(res) ? ` · found ${res.length}` : ''}
              </span>
            </span>
            <Pill tone={c.status === 'DONE' ? 'green' : c.status === 'FAILED' ? 'red' : c.status === 'EXPIRED' ? 'neutral' : 'amber'}>
              {c.status === 'PENDING' ? 'Waiting' : c.status === 'SENT' ? (
                <>
                  <Wifi className="size-3" /> Sent
                </>
              ) : c.status === 'DONE' ? 'Done' : c.status === 'FAILED' ? 'Failed' : (
                <>
                  <WifiOff className="size-3" /> Expired
                </>
              )}
            </Pill>
          </li>
        );
      })}
    </ul>
  );
}
