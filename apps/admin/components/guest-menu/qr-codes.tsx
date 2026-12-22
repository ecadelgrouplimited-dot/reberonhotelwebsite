'use client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, FileDown, ImageDown, Layers, Pencil, Plus, Printer, QrCode, Trash2 } from 'lucide-react';
import { GUEST_MENU_PLACEMENTS, type GuestMenuAdminDTO, type GuestMenuPlacement, type GuestMenuQrDTO } from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Switch, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';
import { QR_STYLES, downloadPng, downloadSvg, qrSvg } from './qr-art';
import { PAPERS, cardFileName, cardPng, cardsPdf, cardsZip, drawCard, inDesktop, saveFile, type Card, type CardLook, type Paper } from './card-art';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const PLACEMENT_LABEL: Record<GuestMenuPlacement, string> = {
  TABLE: 'Table', ROOM: 'Room', BAR: 'Bar', LOUNGE: 'Lounge', POOL: 'Pool', LOBBY: 'Lobby', EVENT: 'Event', TAKEAWAY: 'Takeaway', OTHER: 'Other',
};
const ago = (iso: string | null) => {
  if (!iso) return 'Never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Kampala' });
};

/** Guest Menu → QR codes: one code per table, room or spot, so scans tell you where guests read the menu. */
export function QrCodes({ data }: { data: GuestMenuAdminDTO }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const codes = useQuery({ queryKey: ['guest-menu', 'qr'], queryFn: () => get<GuestMenuQrDTO[]>('/guest-menu/qr') });
  const history = useQuery({ queryKey: ['guest-menu', 'scans'], queryFn: () => get<{ day: string; scans: number }[]>('/guest-menu/scans?days=14') });
  const [styleKey, setStyleKey] = useState<keyof typeof QR_STYLES>('classic');
  const style = QR_STYLES[styleKey]!.style;
  const [look, setLook] = useState<CardLook>('classic');
  const [paper, setPaper] = useState<Paper>('a6');
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<{ kind: 'one'; qr: GuestMenuQrDTO | null } | { kind: 'bulk' } | null>(null);
  const [filter, setFilter] = useState<GuestMenuPlacement | 'ALL'>('ALL');
  const host = data.menuUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const refresh = () => void qc.invalidateQueries({ queryKey: ['guest-menu'] });
  const remove = useMutation({ mutationFn: (id: string) => del(`/guest-menu/qr/${id}`), onSuccess: () => { toast.success('Code deleted'); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const toggle = useMutation({ mutationFn: (q: GuestMenuQrDTO) => patch(`/guest-menu/qr/${q.id}`, { isActive: !q.isActive }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });

  const list = useMemo(() => (codes.data ?? []).filter((q) => filter === 'ALL' || q.placement === filter), [codes.data, filter]);
  const used = useMemo(() => new Set((codes.data ?? []).map((q) => q.placement)), [codes.data]);
  const chosen = list.filter((q) => sel.has(q.id));
  const totalScans = (codes.data ?? []).reduce((n, q) => n + q.scans, 0);
  const max = Math.max(1, ...(history.data ?? []).map((d) => d.scans));
  const days = useMemo(() => {
    const byDay = new Map((history.data ?? []).map((d) => [d.day.slice(0, 10), d.scans]));
    return Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.now() - (13 - i) * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' });
      return { day: d, scans: byDay.get(d) ?? 0 };
    });
  }, [history.data]);

  const opts = { look, style, host };
  const general: Card = { label: 'Welcome', url: data.menuUrl };
  const asCards = (qs: GuestMenuQrDTO[]) => qs.map((q) => ({ label: q.label, url: q.url }));

  /** Runs an export with a progress toast; one at a time. */
  const job = async (what: string, fn: (progress: (msg: string) => void) => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    const id = toast.loading(what);
    try {
      const done = await fn((msg) => toast.loading(msg, { id }));
      toast.success(done || 'Ready', { id });
    } catch (e) {
      toast.error(errText(e), { id });
    } finally {
      setBusy(false);
    }
  };
  const pngCard = (c: Card) => job(`Drawing the ${c.label} card…`, async () => { saveFile(await cardPng(c, opts), cardFileName(c.label, 'png')); return `${c.label} card saved as PNG`; });
  const zipCards = (cs: Card[]) => job(`Drawing ${cs.length} cards…`, async () => { saveFile(await cardsZip(cs, opts), `Reberon menu cards (${cs.length}).zip`); return `${cs.length} card PNGs saved in one .zip`; });
  /** The PDF, to print (opened) or to keep (saved). */
  const pdfCards = (cs: Card[], open: boolean) => {
    // A browser tab opened now, while the click still counts, so pop-up blockers allow it.
    const tab = open && !inDesktop() ? window.open('', '_blank') : null;
    if (tab) tab.document.write('<p style="font:16px system-ui;padding:24px;color:#555">Preparing the cards…</p>');
    const name = cs.length === 1 ? `${cardFileName(cs[0]!.label, 'pdf').replace(/\.pdf$/, '')} - ${PAPERS[paper].name}.pdf` : `Reberon menu cards (${cs.length}) - ${PAPERS[paper].name}.pdf`;
    return job(cs.length > 1 ? `Laying out ${cs.length} cards…` : 'Laying out the card…', async (progress) => {
      try {
        const blob = await cardsPdf(cs, opts, paper, (n) => cs.length > 3 && progress(`Drawing card ${n} of ${cs.length}…`));
        if (tab) tab.location.href = URL.createObjectURL(blob);
        else saveFile(blob, name, open);
        return open ? 'Opened: print it at 100% (actual size)' : 'PDF saved';
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  };

  // What the card looks like, drawn exactly as it exports
  const sample: Card = chosen[0] ? { label: chosen[0].label, url: chosen[0].url } : list[0] ? { label: list[0].label, url: list[0].url } : { label: 'Table 1', url: data.menuUrl };
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void drawCard(sample, opts).then((c) => live && setPreview(c.toDataURL('image/jpeg', 0.85)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sample.label, sample.url, look, styleKey, host]);

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_20rem]">
      <div className="grid content-start gap-4">
        {/* The general code */}
        <div className="card flex flex-col items-center gap-5 p-5 sm:flex-row">
          <div className="size-36 shrink-0 overflow-hidden rounded-xl border border-line" dangerouslySetInnerHTML={{ __html: qrSvg(data.menuUrl, style, 144) }} />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">The menu’s own code</div>
            <div className="mt-0.5 text-lg font-semibold">{host}</div>
            <p className="mt-1 text-[13px] text-fg-muted">For flyers, social media and the website. It opens the menu without a table name. For tables and rooms, make codes below so each scan says where it came from.</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" icon={<Download className="size-3.5" />} onClick={() => void downloadPng(data.menuUrl, 'menu', style)}>PNG</Button>
              <Button size="sm" variant="secondary" icon={<Download className="size-3.5" />} onClick={() => downloadSvg(data.menuUrl, 'menu', style)}>SVG</Button>
              <Button size="sm" variant="secondary" icon={<ImageDown className="size-3.5" />} disabled={busy} onClick={() => void pngCard(general)}>Card PNG</Button>
              <Button size="sm" variant="secondary" icon={<Printer className="size-3.5" />} disabled={busy} onClick={() => void pdfCards([general], true)}>Print card</Button>
              <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => { void navigator.clipboard.writeText(data.menuUrl); toast.success('Link copied'); }}>Copy link</Button>
              <a href={data.menuUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"><ExternalLink className="size-3.5" />Open</a>
            </div>
          </div>
        </div>

        {/* Codes */}
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-2.5">
            <div className="flex flex-wrap gap-1">
              {(['ALL', ...GUEST_MENU_PLACEMENTS.filter((p) => used.has(p))] as const).map((p) => (
                <button key={p} onClick={() => setFilter(p)} className={cn('rounded-lg px-2.5 py-1 text-[12px] font-semibold', filter === p ? 'bg-fg text-bg' : 'text-fg-muted hover:bg-surface-2')}>
                  {p === 'ALL' ? `All ${codes.data?.length ?? ''}` : PLACEMENT_LABEL[p]}
                </button>
              ))}
            </div>
            <div className="ml-auto flex gap-1.5">
              {chosen.length > 0 && (
                <>
                  <Button size="sm" variant="primary" icon={<Printer className="size-3.5" />} disabled={busy} onClick={() => void pdfCards(asCards(chosen), true)}>
                    Print {chosen.length}
                  </Button>
                  <Button size="sm" variant="secondary" icon={<FileDown className="size-3.5" />} disabled={busy} onClick={() => void pdfCards(asCards(chosen), false)}>
                    PDF
                  </Button>
                  <Button size="sm" variant="secondary" icon={<ImageDown className="size-3.5" />} disabled={busy} onClick={() => void (chosen.length === 1 ? pngCard(asCards(chosen)[0]!) : zipCards(asCards(chosen)))}>
                    {chosen.length === 1 ? 'Card PNG' : 'Card PNGs'}
                  </Button>
                </>
              )}
              <Button size="sm" variant="secondary" icon={<Layers className="size-3.5" />} onClick={() => setDlg({ kind: 'bulk' })}>Many at once</Button>
              <Button size="sm" variant="dark" icon={<Plus className="size-3.5" />} onClick={() => setDlg({ kind: 'one', qr: null })}>Code</Button>
            </div>
          </div>
          {codes.isLoading ? (
            <div className="p-8 text-center text-sm text-fg-muted">Loading…</div>
          ) : list.length === 0 ? (
            <div className="grid place-items-center gap-2 p-10 text-center">
              <QrCode className="size-8 text-fg-subtle" />
              <p className="max-w-sm text-sm text-fg-muted">No codes yet. Use <b>Many at once</b> to make Table 1 to Table 20 in one go, then print them as table cards.</p>
            </div>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-fg-subtle">
                  <th className="w-9 px-3 py-2">
                    <input type="checkbox" aria-label="Select all" checked={chosen.length === list.length} onChange={(e) => setSel(e.target.checked ? new Set(list.map((q) => q.id)) : new Set())} />
                  </th>
                  <th className="py-2 font-semibold">Code</th>
                  <th className="hidden px-2 py-2 font-semibold md:table-cell">Opens</th>
                  <th className="px-2 py-2 text-right font-semibold">Scans</th>
                  <th className="hidden px-2 py-2 font-semibold sm:table-cell">Last scan</th>
                  <th className="w-56" />
                </tr>
              </thead>
              <tbody>
                {list.map((q) => (
                  <tr key={q.id} className={cn('border-t border-line/70 hover:bg-surface-2/40', !q.isActive && 'opacity-55')}>
                    <td className="px-3 py-2">
                      <input type="checkbox" aria-label={`Select ${q.label}`} checked={sel.has(q.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(q.id); else n.delete(q.id); setSel(n); }} />
                    </td>
                    <td className="py-2">
                      <div className="flex items-center gap-2.5">
                        <div className="size-10 shrink-0 overflow-hidden rounded-md border border-line" dangerouslySetInnerHTML={{ __html: qrSvg(q.url, style, 40) }} />
                        <div>
                          <div className="font-semibold">{q.label}{!q.isActive && <span className="ml-2 rounded bg-surface-2 px-1.5 text-[10.5px] text-fg-muted">Off</span>}</div>
                          <div className="font-mono text-[11px] text-fg-subtle">{PLACEMENT_LABEL[q.placement]} · /q/{q.code}</div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-2 py-2 text-fg-muted md:table-cell">{q.menuSlug ? data.menus.find((m) => m.slug === q.menuSlug)?.name ?? q.menuSlug : 'All menus'}</td>
                    <td className="px-2 py-2 text-right font-semibold tabular">{q.scans.toLocaleString()}</td>
                    <td className="hidden px-2 py-2 text-fg-muted sm:table-cell">{ago(q.lastScannedAt)}</td>
                    <td className="px-2 py-2">
                      <div className="flex justify-end gap-0.5">
                        <Mini label="Card as PNG: share it, or print it as it is" onClick={() => void pngCard({ label: q.label, url: q.url })}><ImageDown className="size-3.5" /></Mini>
                        <Mini label={`Print the card (${PAPERS[paper].name})`} onClick={() => void pdfCards([{ label: q.label, url: q.url }], true)}><Printer className="size-3.5" /></Mini>
                        <Mini label="The code alone as PNG" onClick={() => void downloadPng(q.url, q.label, style)}><Download className="size-3.5" /></Mini>
                        <Mini label="The code alone as SVG (for a print shop or engraver)" onClick={() => downloadSvg(q.url, q.label, style)}><span className="text-[10px] font-bold">SVG</span></Mini>
                        <Mini label="Edit" onClick={() => setDlg({ kind: 'one', qr: q })}><Pencil className="size-3.5" /></Mini>
                        <Mini label="Delete" onClick={async () => { if (await confirm({ title: `Delete the code for ${q.label}?`, body: 'Printed copies of this code stop opening the menu. To pause it, turn it off instead.', confirm: 'Delete', danger: true })) remove.mutate(q.id); }}><Trash2 className="size-3.5" /></Mini>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Side: style and scans */}
      <aside className="grid content-start gap-4">
        <div className="card p-4">
          <div className="text-[13px] font-semibold">Code style</div>
          <div className="mt-2.5 grid grid-cols-5 gap-1.5">
            {Object.entries(QR_STYLES).map(([k, s]) => (
              <button key={k} title={s.name} onClick={() => setStyleKey(k as keyof typeof QR_STYLES)} className={cn('overflow-hidden rounded-lg border-2 transition', styleKey === k ? 'border-accent' : 'border-transparent hover:border-line-strong')}>
                <div dangerouslySetInnerHTML={{ __html: qrSvg('https://menu.reberonhotel.com', s.style, 52) }} className="[&>svg]:h-auto [&>svg]:w-full" />
              </button>
            ))}
          </div>
          <div className="mt-1.5 text-[12px] text-fg-muted">{QR_STYLES[styleKey]!.name}</div>
        </div>

        <div className="card p-4">
          <div className="flex items-baseline justify-between">
            <div className="text-[13px] font-semibold">Table cards</div>
            <div className="text-[11px] text-fg-subtle">A6 · 300 dpi</div>
          </div>
          <div className="mt-2.5 overflow-hidden rounded-lg shadow-md ring-1 ring-line" style={{ aspectRatio: '105 / 148' }}>
            {preview ? <img src={preview} alt={`The card for ${sample.label}`} className="size-full" /> : <div className="size-full animate-pulse bg-surface-2" />}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {(['classic', 'light'] as const).map((l) => (
              <button key={l} onClick={() => setLook(l)} className={cn('rounded-lg border-2 px-2 py-1.5 text-left transition', look === l ? 'border-accent' : 'border-line hover:border-line-strong')}>
                <div className="text-[12px] font-semibold">{l === 'classic' ? 'Maroon' : 'Light'}</div>
                <div className="text-[11px] text-fg-muted">{l === 'classic' ? 'Like the menu' : 'Saves ink'}</div>
              </button>
            ))}
          </div>
          <div className="mt-3 text-[12px] font-semibold">Print on</div>
          <div className="mt-1.5 grid gap-1">
            {(Object.keys(PAPERS) as Paper[]).map((p) => (
              <label key={p} className={cn('flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 transition', paper === p ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
                <input type="radio" name="paper" className="mt-0.5" checked={paper === p} onChange={() => setPaper(p)} />
                <span>
                  <span className="block text-[12.5px] font-semibold">{PAPERS[p].name}</span>
                  <span className="block text-[11px] text-fg-muted">{PAPERS[p].hint}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="hint mt-2.5">Tick codes in the list to print or save several at once. <b>Card PNG</b> is the finished card: send it on WhatsApp or print it as it is, nothing to crop. Print PDFs at 100% (actual size).</p>
        </div>

        <div className="card p-4">
          <div className="flex items-baseline justify-between">
            <div className="text-[13px] font-semibold">Scans, last 14 days</div>
            <div className="text-[12px] text-fg-muted tabular">{data.stats.scans.toLocaleString()} in all</div>
          </div>
          <div className="mt-3 flex h-24 items-end gap-1" role="img" aria-label="Scans per day">
            {days.map((d) => (
              <div key={d.day} className="group relative flex-1">
                <div className="rounded-t bg-accent/80 transition group-hover:bg-accent" style={{ height: `${Math.max(3, (d.scans / max) * 92)}px`, opacity: d.scans ? 1 : 0.25 }} />
                <div className="pointer-events-none absolute -top-7 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-fg px-1.5 py-0.5 text-[10.5px] text-bg group-hover:block">
                  {new Date(d.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: {d.scans}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10.5px] text-fg-subtle"><span>2 weeks ago</span><span>Today</span></div>
          {totalScans > 0 && (
            <div className="mt-4 grid gap-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Most scanned</div>
              {[...(codes.data ?? [])].sort((a, b) => b.scans - a.scans).slice(0, 5).filter((q) => q.scans > 0).map((q) => (
                <div key={q.id} className="flex items-center justify-between text-[12.5px]">
                  <span className="truncate">{q.label}</span>
                  <span className="font-semibold tabular">{q.scans}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {dlg?.kind === 'one' && <QrDialog qr={dlg.qr} menus={data.menus} onClose={() => setDlg(null)} onSaved={() => { refresh(); setDlg(null); }} />}
      {dlg?.kind === 'bulk' && <BulkDialog menus={data.menus} existing={codes.data ?? []} onClose={() => setDlg(null)} onSaved={() => { refresh(); setDlg(null); }} />}
    </div>
  );
}

function Mini({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="grid size-7 place-items-center rounded-md text-fg-muted transition hover:bg-surface-2 hover:text-fg">
      {children}
    </button>
  );
}

function MenuSelect({ value, onChange, menus }: { value: string; onChange: (v: string) => void; menus: GuestMenuAdminDTO['menus'] }) {
  return (
    <label className="grid gap-1.5">
      <span className="label">Opens</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All menus (starts on the first)</option>
        {menus.map((m) => <option key={m.id} value={m.slug}>Straight to {m.name}</option>)}
      </select>
    </label>
  );
}

function PlacementSelect({ value, onChange }: { value: GuestMenuPlacement; onChange: (v: GuestMenuPlacement) => void }) {
  return (
    <label className="grid gap-1.5">
      <span className="label">Where it goes</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value as GuestMenuPlacement)}>
        {GUEST_MENU_PLACEMENTS.map((p) => <option key={p} value={p}>{PLACEMENT_LABEL[p]}</option>)}
      </select>
    </label>
  );
}

function QrDialog({ qr, menus, onClose, onSaved }: { qr: GuestMenuQrDTO | null; menus: GuestMenuAdminDTO['menus']; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ label: qr?.label ?? '', placement: qr?.placement ?? ('TABLE' as GuestMenuPlacement), menuSlug: qr?.menuSlug ?? '', isActive: qr?.isActive ?? true });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, menuSlug: f.menuSlug || null };
      return qr ? patch(`/guest-menu/qr/${qr.id}`, body) : post('/guest-menu/qr', body);
    },
    onSuccess: () => { toast.success(qr ? 'Code saved' : `Code for ${f.label} made`); onSaved(); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open onClose={onClose} title={qr ? `Edit · ${qr.label}` : 'New QR code'} description={qr ? 'The code itself stays the same, so printed copies keep working.' : 'Guests who scan it see this name at the top of the menu.'}>
      <form className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <TextInput label="Name" required autoFocus value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Table 7, Room 204, Pool bar" />
        <div className="grid gap-3 sm:grid-cols-2">
          <PlacementSelect value={f.placement} onChange={(placement) => setF({ ...f, placement })} />
          <MenuSelect value={f.menuSlug} onChange={(menuSlug) => setF({ ...f, menuSlug })} menus={menus} />
        </div>
        {qr && <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="On" hint="Off: scanning still opens the menu, but it isn’t counted against this code." />}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!f.label.trim()}>{qr ? 'Save' : 'Make code'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function BulkDialog({ menus, existing, onClose, onSaved }: { menus: GuestMenuAdminDTO['menus']; existing: GuestMenuQrDTO[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ prefix: 'Table', from: '1', to: '20', placement: 'TABLE' as GuestMenuPlacement, menuSlug: '' });
  const from = Number(f.from) || 0;
  const to = Number(f.to) || 0;
  const n = to >= from ? to - from + 1 : 0;
  const taken = new Set(existing.map((q) => q.label.toLowerCase()));
  const clashes = n > 0 && n <= 200 ? Array.from({ length: n }, (_, i) => `${f.prefix.trim()} ${from + i}`).filter((l) => taken.has(l.toLowerCase())) : [];
  const save = useMutation({
    mutationFn: () => post<GuestMenuQrDTO[]>('/guest-menu/qr/bulk', { prefix: f.prefix, from, to, placement: f.placement, menuSlug: f.menuSlug || null }),
    onSuccess: (r) => { toast.success(`${r.length} code${r.length === 1 ? '' : 's'} made${clashes.length ? `, ${clashes.length} already existed` : ''}`); onSaved(); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open onClose={onClose} title="Many codes at once" description="One code per table or room, numbered.">
      <form className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid grid-cols-[1fr_5rem_5rem] gap-3">
          <TextInput label="Name" value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value, placement: /room/i.test(e.target.value) ? 'ROOM' : f.placement })} />
          <TextInput label="From" inputMode="numeric" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value.replace(/\D/g, '') })} />
          <TextInput label="To" inputMode="numeric" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value.replace(/\D/g, '') })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <PlacementSelect value={f.placement} onChange={(placement) => setF({ ...f, placement })} />
          <MenuSelect value={f.menuSlug} onChange={(menuSlug) => setF({ ...f, menuSlug })} menus={menus} />
        </div>
        <p className={cn('rounded-lg px-3 py-2 text-[12.5px]', n > 200 || n === 0 ? 'bg-danger/10 text-danger' : 'bg-surface-2 text-fg-muted')}>
          {n === 0 ? '“To” must be at least “From”.' : n > 200 ? 'Up to 200 codes at a time.' : <>Makes <b>{f.prefix.trim()} {from}</b>{n > 1 && <> to <b>{f.prefix.trim()} {to}</b></>}: {n} code{n === 1 ? '' : 's'}{clashes.length ? `; ${clashes.length} already exist and are skipped` : ''}.</>}
        </p>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!f.prefix.trim() || n === 0 || n > 200 || clashes.length === n}>Make {n - clashes.length} codes</Button>
        </div>
      </form>
    </Dialog>
  );
}
