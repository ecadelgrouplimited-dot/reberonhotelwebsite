'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Eye, EyeOff, ImageIcon, Pencil, Plus, Search, Trash2, X,
} from 'lucide-react';
import {
  GUEST_MENU_ICONS,
  GUEST_MENU_TAGS,
  GUEST_MENU_TAG_LABELS,
  type GuestMenuAdminDTO,
  type GuestMenuDTO,
  type GuestMenuIcon,
  type GuestMenuItemDTO,
  type GuestMenuSectionDTO,
  type GuestMenuTag,
} from '@reberon/contracts';
import { ApiError, del, patch, post, thumb } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Switch, TextArea, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';
import { MediaPicker } from '@/components/media/media-picker';
import { MenuIcon, MENU_ICONS } from './icons';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const fmt = (minor: string | null) => (minor ? BigInt(minor).toLocaleString('en-US') : '—');
const digits = (v: string) => v.replace(/[^\d]/g, '');

type Dlg =
  | { kind: 'menu'; menu: GuestMenuDTO | null }
  | { kind: 'section'; section: GuestMenuSectionDTO | null; menuId: string }
  | { kind: 'item'; item: GuestMenuItemDTO | null; section: GuestMenuSectionDTO };

/** Guest Menu → Menu: the content guests see, menu by menu, section by section (ADR-106). */
export function MenuEditor({ data, onChanged }: { data: GuestMenuAdminDTO; onChanged: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [menuId, setMenuId] = useState<string | null>(data.menus[0]?.id ?? null);
  const menu = data.menus.find((m) => m.id === menuId) ?? data.menus[0] ?? null;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [dlg, setDlg] = useState<Dlg | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['guest-menu'] });
    onChanged();
  };
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e)),
  });

  const needle = q.trim().toLowerCase();
  const sections = useMemo(() => {
    if (!menu) return [];
    if (!needle) return menu.sections;
    return menu.sections
      .map((s) => ({ ...s, items: s.items.filter((i) => `${i.name} ${i.size ?? ''} ${i.description ?? ''}`.toLowerCase().includes(needle)) }))
      .filter((s) => s.items.length || s.title.toLowerCase().includes(needle));
  }, [menu, needle]);

  const move = (kind: 'menus' | 'sections' | 'items', list: { id: string }[], idx: number, d: -1 | 1) => {
    const j = idx + d;
    if (j < 0 || j >= list.length) return;
    const ids = list.map((x) => x.id);
    [ids[idx], ids[j]] = [ids[j]!, ids[idx]!];
    run.mutate(() => post(`/guest-menu/reorder/${kind}`, { ids }));
  };

  const allOpen = menu ? menu.sections.every((s) => open[s.id]) : false;

  return (
    <div className="grid gap-4">
      {/* Menus */}
      <div className="flex flex-wrap items-center gap-2">
        {data.menus.map((m, i) => (
          <div key={m.id} className={cn('group flex items-center rounded-xl border transition', m.id === menu?.id ? 'border-fg bg-fg text-bg' : 'border-line bg-surface hover:border-line-strong')}>
            <button className="flex items-center gap-2 px-3 py-2 text-[13px] font-semibold" onClick={() => setMenuId(m.id)}>
              <MenuIcon name={m.icon} className="size-4" />
              {m.name}
              <span className={cn('rounded px-1.5 text-[10.5px] tabular', m.id === menu?.id ? 'bg-bg/15' : 'bg-surface-2 text-fg-subtle')}>{m.sections.reduce((n, s) => n + s.items.length, 0)}</span>
              {!m.isActive && <EyeOff className="size-3.5 opacity-70" aria-label="Hidden from guests" />}
            </button>
            {m.id === menu?.id && (
              <span className="flex items-center pr-1">
                <IconBtn label="Move left" onClick={() => move('menus', data.menus, i, -1)} disabled={i === 0} dark>
                  <ArrowUp className="size-3.5 -rotate-90" />
                </IconBtn>
                <IconBtn label="Move right" onClick={() => move('menus', data.menus, i, 1)} disabled={i === data.menus.length - 1} dark>
                  <ArrowDown className="size-3.5 -rotate-90" />
                </IconBtn>
                <IconBtn label="Edit menu" onClick={() => setDlg({ kind: 'menu', menu: m })} dark>
                  <Pencil className="size-3.5" />
                </IconBtn>
              </span>
            )}
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setDlg({ kind: 'menu', menu: null })}>
          Menu
        </Button>
      </div>

      {!menu ? (
        <div className="card p-10 text-center text-sm text-fg-muted">No menus yet. Add one — for example Food, Drinks, or Coffee &amp; Tea.</div>
      ) : (
        <>
          <div className="card flex flex-col gap-2 p-2 sm:flex-row sm:items-center">
            <label className="relative block flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find in ${menu.name}…`} className="h-9 w-full rounded-lg border border-line bg-surface pl-8 pr-8 text-sm outline-none focus:border-accent" />
              {q && (
                <button className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle" onClick={() => setQ('')} aria-label="Clear">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
            <div className="flex gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => setOpen(allOpen ? {} : Object.fromEntries(menu.sections.map((s) => [s.id, true])))}>
                {allOpen ? 'Collapse all' : 'Expand all'}
              </Button>
              <Button size="sm" variant="dark" icon={<Plus className="size-3.5" />} onClick={() => setDlg({ kind: 'section', section: null, menuId: menu.id })}>
                Section
              </Button>
            </div>
          </div>

          {sections.length === 0 && <div className="card p-8 text-center text-sm text-fg-muted">{needle ? `Nothing in ${menu.name} matches “${q}”.` : 'No sections yet — add the first one.'}</div>}

          {sections.map((s) => {
            const idx = menu.sections.findIndex((x) => x.id === s.id);
            const isOpen = !!needle || !!open[s.id];
            const cols = Math.max(1, s.priceLabels.length);
            return (
              <section key={s.id} className={cn('card overflow-hidden', !s.isActive && 'opacity-70')}>
                <header className="flex items-center gap-3 px-3 py-2.5">
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setOpen({ ...open, [s.id]: !open[s.id] })}>
                    {isOpen ? <ChevronDown className="size-4 shrink-0 text-fg-subtle" /> : <ChevronRight className="size-4 shrink-0 text-fg-subtle" />}
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-muted">
                      <MenuIcon name={s.icon} className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                        {s.title}
                        <span className="rounded bg-surface-2 px-1.5 text-[10.5px] font-semibold tabular text-fg-subtle">{s.items.length}</span>
                        {s.priceLabels.length > 0 && <span className="text-[11px] font-medium text-fg-subtle">{s.priceLabels.join(' · ')}</span>}
                        {!s.isActive && <span className="rounded bg-surface-2 px-1.5 text-[10.5px] font-semibold text-fg-muted">Hidden</span>}
                      </span>
                      {s.subtitle && <span className="block truncate text-[12px] text-fg-muted">{s.subtitle}</span>}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center">
                    <IconBtn label="Move up" onClick={() => move('sections', menu.sections, idx, -1)} disabled={idx === 0}>
                      <ArrowUp className="size-3.5" />
                    </IconBtn>
                    <IconBtn label="Move down" onClick={() => move('sections', menu.sections, idx, 1)} disabled={idx === menu.sections.length - 1}>
                      <ArrowDown className="size-3.5" />
                    </IconBtn>
                    <IconBtn label={s.isActive ? 'Hide section from guests' : 'Show section to guests'} onClick={() => run.mutate(() => patch(`/guest-menu/sections/${s.id}`, { isActive: !s.isActive }))}>
                      {s.isActive ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                    </IconBtn>
                    <IconBtn label="Edit section" onClick={() => setDlg({ kind: 'section', section: s, menuId: menu.id })}>
                      <Pencil className="size-3.5" />
                    </IconBtn>
                    <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => setDlg({ kind: 'item', item: null, section: s })} className="ml-1">
                      Item
                    </Button>
                  </div>
                </header>
                {isOpen && (
                  <div className="border-t border-line">
                    {s.note && <p className="border-b border-line bg-surface-2/50 px-4 py-2 text-[12px] text-fg-muted">{s.note}</p>}
                    {s.items.length === 0 ? (
                      <p className="px-4 py-5 text-center text-[13px] text-fg-muted">No items yet.</p>
                    ) : (
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="text-left text-[11px] uppercase tracking-wide text-fg-subtle">
                            <th className="px-4 py-1.5 font-semibold">Item</th>
                            {Array.from({ length: cols }, (_, n) => (
                              <th key={n} className="w-24 px-2 py-1.5 text-right font-semibold">
                                {s.priceLabels[n] ?? 'Price'}
                              </th>
                            ))}
                            <th className="w-28 px-2 py-1.5 text-center font-semibold">On today</th>
                            <th className="w-44" />
                          </tr>
                        </thead>
                        <tbody>
                          {s.items.map((it) => {
                            const iIdx = menu.sections[idx]!.items.findIndex((x) => x.id === it.id);
                            const full = menu.sections[idx]!.items;
                            return (
                              <tr key={it.id} className={cn('border-t border-line/70 align-top hover:bg-surface-2/40', it.isHidden && 'opacity-55')}>
                                <td className="px-4 py-2">
                                  <button className="flex items-start gap-2.5 text-left" onClick={() => setDlg({ kind: 'item', item: it, section: s })}>
                                    {it.image ? (
                                      <img src={thumb(it.image.id, 320)} alt="" className="size-9 shrink-0 rounded-md object-cover" />
                                    ) : null}
                                    <span>
                                      <span className="font-semibold">{it.name}</span>
                                      {it.size && <span className="ml-1.5 text-fg-muted">{it.size}</span>}
                                      {it.isHidden && <span className="ml-2 rounded bg-surface-2 px-1.5 text-[10.5px] font-semibold text-fg-muted">Hidden</span>}
                                      {it.tags.length > 0 && <span className="ml-2 text-[11px] text-fg-subtle">{it.tags.map((t) => GUEST_MENU_TAG_LABELS[t]).join(' · ')}</span>}
                                      {it.description && <span className="mt-0.5 block max-w-xl text-[12px] text-fg-muted line-clamp-2">{it.description}</span>}
                                    </span>
                                  </button>
                                </td>
                                {Array.from({ length: cols }, (_, n) => (
                                  <td key={n} className="px-2 py-2 text-right font-semibold tabular">
                                    {fmt(it.prices[n] ?? null)}
                                  </td>
                                ))}
                                <td className="px-2 py-2 text-center">
                                  <button
                                    className={cn('rounded-md px-2 py-1 text-[11.5px] font-semibold', it.isAvailable ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-danger/10 text-danger')}
                                    onClick={() => run.mutate(() => patch(`/guest-menu/items/${it.id}`, { isAvailable: !it.isAvailable }))}
                                    title={it.isAvailable ? 'Mark sold out today' : 'Back on the menu'}
                                  >
                                    {it.isAvailable ? 'Available' : 'Sold out'}
                                  </button>
                                </td>
                                <td className="px-2 py-2">
                                  <div className="flex justify-end">
                                    {!needle && (
                                      <>
                                        <IconBtn label="Move up" onClick={() => move('items', full, iIdx, -1)} disabled={iIdx === 0}>
                                          <ArrowUp className="size-3.5" />
                                        </IconBtn>
                                        <IconBtn label="Move down" onClick={() => move('items', full, iIdx, 1)} disabled={iIdx === full.length - 1}>
                                          <ArrowDown className="size-3.5" />
                                        </IconBtn>
                                      </>
                                    )}
                                    <IconBtn label={it.isHidden ? 'Show to guests' : 'Hide from guests'} onClick={() => run.mutate(() => patch(`/guest-menu/items/${it.id}`, { isHidden: !it.isHidden }))}>
                                      {it.isHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                                    </IconBtn>
                                    <IconBtn label="Copy (starts hidden)" onClick={() => run.mutate(() => post(`/guest-menu/items/${it.id}/duplicate`))}>
                                      <Copy className="size-3.5" />
                                    </IconBtn>
                                    <IconBtn label="Edit" onClick={() => setDlg({ kind: 'item', item: it, section: s })}>
                                      <Pencil className="size-3.5" />
                                    </IconBtn>
                                    <IconBtn
                                      label="Delete"
                                      onClick={async () => {
                                        if (await confirm({ title: `Delete ${it.name}${it.size ? ` ${it.size}` : ''}?`, body: 'It disappears from the guest menu. To take it off for a while, hide it or mark it sold out instead.', confirm: 'Delete', danger: true }))
                                          run.mutate(() => del(`/guest-menu/items/${it.id}`));
                                      }}
                                    >
                                      <Trash2 className="size-3.5" />
                                    </IconBtn>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}

      {dlg?.kind === 'menu' && (
        <MenuDialog
          menu={dlg.menu}
          onClose={() => setDlg(null)}
          onSaved={(id) => {
            refresh();
            if (id) setMenuId(id);
            setDlg(null);
          }}
          onDelete={async (m) => {
            const items = m.sections.reduce((n, s) => n + s.items.length, 0);
            if (await confirm({ title: `Delete the ${m.name} menu?`, body: `Its ${m.sections.length} sections and ${items} items go with it. To take it off for a while, hide it instead.`, confirm: 'Delete menu', danger: true })) {
              run.mutate(() => del(`/guest-menu/menus/${m.id}`));
              setDlg(null);
              setMenuId(null);
            }
          }}
        />
      )}
      {dlg?.kind === 'section' && (
        <SectionDialog
          section={dlg.section}
          menuId={dlg.menuId}
          menus={data.menus}
          onClose={() => setDlg(null)}
          onSaved={(id) => {
            refresh();
            if (id) setOpen((o) => ({ ...o, [id]: true }));
            setDlg(null);
          }}
          onDelete={async (s) => {
            if (await confirm({ title: `Delete the ${s.title} section?`, body: `Its ${s.items.length} items go with it.`, confirm: 'Delete section', danger: true })) {
              run.mutate(() => del(`/guest-menu/sections/${s.id}`));
              setDlg(null);
            }
          }}
        />
      )}
      {dlg?.kind === 'item' && (
        <ItemDialog
          item={dlg.item}
          section={dlg.section}
          sections={data.menus.flatMap((m) => m.sections.map((s) => ({ s, menu: m.name })))}
          onClose={() => setDlg(null)}
          onSaved={() => {
            refresh();
            setDlg(null);
          }}
        />
      )}
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children, dark }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; dark?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className={cn('grid size-7 place-items-center rounded-md transition disabled:opacity-30', dark ? 'hover:bg-bg/15' : 'text-fg-muted hover:bg-surface-2 hover:text-fg')}>
      {children}
    </button>
  );
}

function IconPicker({ value, onChange }: { value: GuestMenuIcon | null; onChange: (v: GuestMenuIcon) => void }) {
  return (
    <div>
      <span className="label mb-1.5 block">Icon</span>
      <div className="flex flex-wrap gap-1">
        {GUEST_MENU_ICONS.map((k) => {
          const Icon = MENU_ICONS[k];
          return (
            <button key={k} type="button" title={k} onClick={() => onChange(k)} className={cn('grid size-9 place-items-center rounded-lg border transition', value === k ? 'border-fg bg-fg text-bg' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg')}>
              <Icon className="size-4" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ImageField({ id, url, onChange, label }: { id: string | null; url: string | null; onChange: (id: string | null) => void; label: string }) {
  const [picker, setPicker] = useState(false);
  const src = id ? thumb(id, 320) : url;
  return (
    <div>
      <span className="label mb-1.5 block">{label}</span>
      <div className="flex items-center gap-3">
        <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface-2">
          {src ? <img src={src} alt="" className="size-full object-cover" /> : <ImageIcon className="size-5 text-fg-subtle" />}
        </div>
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="secondary" onClick={() => setPicker(true)}>
            {id ? 'Change' : 'Choose a photo'}
          </Button>
          {id && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
              Remove
            </Button>
          )}
        </div>
      </div>
      <MediaPicker open={picker} onClose={() => setPicker(false)} onPick={(ids) => { onChange(ids[0] ?? null); setPicker(false); }} initial={id ? [id] : []} />
    </div>
  );
}

function MenuDialog({ menu, onClose, onSaved, onDelete }: { menu: GuestMenuDTO | null; onClose: () => void; onSaved: (id?: string) => void; onDelete: (m: GuestMenuDTO) => void }) {
  const [f, setF] = useState({ name: menu?.name ?? '', slug: menu?.slug ?? '', tagline: menu?.tagline ?? '', icon: menu?.icon ?? ('utensils' as GuestMenuIcon), isActive: menu?.isActive ?? true });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, tagline: f.tagline || null, icon: f.icon, isActive: f.isActive, ...(f.slug ? { slug: f.slug } : {}) };
      return menu ? patch<{ id: string }>(`/guest-menu/menus/${menu.id}`, body) : post<{ id: string }>('/guest-menu/menus', body);
    },
    onSuccess: (r) => {
      toast.success(menu ? 'Menu saved' : `${f.name} added`);
      onSaved(r?.id);
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open onClose={onClose} title={menu ? `Edit · ${menu.name}` : 'New menu'} description="A book of the guest menu, like Food or Drinks" size="md">
      <form className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Name" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Drinks" />
          <TextInput label="Web address" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="made from the name" hint={f.slug ? `…/?m=${f.slug}` : undefined} />
        </div>
        <TextInput label="Tagline" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} placeholder="Cocktails, wines, spirits and more" />
        <IconPicker value={f.icon} onChange={(icon) => setF({ ...f, icon })} />
        <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Shown to guests" hint="Turn off to hide the whole menu without deleting it." />
        <div className="flex items-center justify-between border-t border-line pt-3">
          {menu ? <Button type="button" size="sm" variant="danger" onClick={() => onDelete(menu)}>Delete menu</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2}>{menu ? 'Save' : 'Add menu'}</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

const COLUMN_PRESETS: { label: string; cols: string[] }[] = [
  { label: 'One price', cols: [] },
  { label: 'Bottle · Shot', cols: ['Bottle', 'Shot'] },
  { label: 'Bottle · Glass', cols: ['Bottle', 'Glass'] },
  { label: 'Bottle · Glass · Shot', cols: ['Bottle', 'Glass', 'Shot'] },
  { label: 'Small · Large', cols: ['Small', 'Large'] },
  { label: 'Single · Double', cols: ['Single', 'Double'] },
];

function SectionDialog({ section, menuId, menus, onClose, onSaved, onDelete }: { section: GuestMenuSectionDTO | null; menuId: string; menus: GuestMenuDTO[]; onClose: () => void; onSaved: (id?: string) => void; onDelete: (s: GuestMenuSectionDTO) => void }) {
  const [f, setF] = useState({
    menuId: section?.menuId ?? menuId,
    title: section?.title ?? '',
    subtitle: section?.subtitle ?? '',
    icon: section?.icon ?? ('utensils' as GuestMenuIcon),
    priceLabels: section?.priceLabels ?? [],
    note: section?.note ?? '',
    imageId: section?.image?.id ?? null,
    isActive: section?.isActive ?? true,
  });
  const [col, setCol] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, subtitle: f.subtitle || null, note: f.note || null };
      return section ? patch<{ id: string }>(`/guest-menu/sections/${section.id}`, body) : post<{ id: string }>('/guest-menu/sections', body);
    },
    onSuccess: (r) => {
      toast.success(section ? 'Section saved' : `${f.title} added`);
      onSaved(r?.id);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const addCol = () => {
    const c = col.trim();
    if (c && f.priceLabels.length < 4 && !f.priceLabels.includes(c)) setF({ ...f, priceLabels: [...f.priceLabels, c] });
    setCol('');
  };
  return (
    <Dialog open onClose={onClose} title={section ? `Edit · ${section.title}` : 'New section'} description="A heading on the menu, like Breakfast or House Wines" size="lg">
      <form className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Title" required autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Breakfast" />
          <TextInput label="Line under the title" value={f.subtitle} onChange={(e) => setF({ ...f, subtitle: e.target.value })} placeholder="A delicious start to your day" />
        </div>
        {section && menus.length > 1 && (
          <label className="grid gap-1.5">
            <span className="label">In the menu</span>
            <select className="input" value={f.menuId} onChange={(e) => setF({ ...f, menuId: e.target.value })}>
              {menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}
        <div>
          <span className="label mb-1.5 block">Price columns</span>
          <div className="flex flex-wrap gap-1.5">
            {COLUMN_PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => setF({ ...f, priceLabels: p.cols })} className={cn('rounded-lg border px-2.5 py-1.5 text-[12px] font-medium', f.priceLabels.join('|') === p.cols.join('|') ? 'border-fg bg-fg text-bg' : 'border-line text-fg-muted hover:text-fg')}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {f.priceLabels.map((c, i) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-md bg-surface-2 py-1 pl-2 pr-1 text-[12px] font-semibold">
                {c}
                <button type="button" onClick={() => setF({ ...f, priceLabels: f.priceLabels.filter((_, j) => j !== i) })} aria-label={`Remove ${c}`}><X className="size-3" /></button>
              </span>
            ))}
            {f.priceLabels.length < 4 && (
              <input value={col} onChange={(e) => setCol(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCol(); } }} onBlur={addCol} placeholder="+ own column, Enter" className="h-7 w-36 rounded-md border border-dashed border-line bg-transparent px-2 text-[12px] outline-none focus:border-accent" />
            )}
          </div>
          <p className="hint mt-1">Items carry one price per column. Leave it as one price for most food.</p>
        </div>
        <IconPicker value={f.icon} onChange={(icon) => setF({ ...f, icon })} />
        <TextArea label="Note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Shown in a box under the title, e.g. which sides come with mains" />
        <ImageField label="Banner photo (optional)" id={f.imageId} url={section?.image?.url ?? null} onChange={(imageId) => setF({ ...f, imageId })} />
        <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Shown to guests" />
        <div className="flex items-center justify-between border-t border-line pt-3">
          {section ? <Button type="button" size="sm" variant="danger" onClick={() => onDelete(section)}>Delete section</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={f.title.trim().length < 2}>{section ? 'Save' : 'Add section'}</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

function ItemDialog({ item, section, sections, onClose, onSaved }: { item: GuestMenuItemDTO | null; section: GuestMenuSectionDTO; sections: { s: GuestMenuSectionDTO; menu: string }[]; onClose: () => void; onSaved: () => void }) {
  const [sectionId, setSectionId] = useState(section.id);
  const target = sections.find((x) => x.s.id === sectionId)?.s ?? section;
  const cols = target.priceLabels.length ? target.priceLabels : ['Price (UGX)'];
  const [f, setF] = useState({
    name: item?.name ?? '',
    size: item?.size ?? '',
    description: item?.description ?? '',
    prices: (item?.prices ?? []).map((p) => p ?? ''),
    tags: item?.tags ?? ([] as GuestMenuTag[]),
    imageId: item?.image?.id ?? null,
    isAvailable: item?.isAvailable ?? true,
    isHidden: item?.isHidden ?? false,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        sectionId,
        name: f.name,
        size: f.size || null,
        description: f.description || null,
        prices: cols.map((_, n) => (digits(f.prices[n] ?? '') ? digits(f.prices[n]!) : null)),
        tags: f.tags,
        imageId: f.imageId,
        isAvailable: f.isAvailable,
        isHidden: f.isHidden,
      };
      return item ? patch(`/guest-menu/items/${item.id}`, body) : post('/guest-menu/items', body);
    },
    onSuccess: () => {
      toast.success(item ? `${f.name} saved` : `${f.name} added to ${target.title}`);
      onSaved();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const noPrice = cols.every((_, n) => !digits(f.prices[n] ?? ''));
  return (
    <Dialog open onClose={onClose} title={item ? `Edit · ${item.name}` : `New item in ${section.title}`} description="What guests see on their phone" size="lg">
      <form className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <TextInput label="Name" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Classic Mojito" />
          <TextInput label="Size" value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} placeholder="1L, 750ml, ½ kg" />
        </div>
        <TextArea label="Description" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What’s in it and how it’s served" />
        <div className={cn('grid gap-3', cols.length === 1 ? 'sm:grid-cols-2' : cols.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
          {cols.map((c, n) => (
            <TextInput
              key={c}
              label={target.priceLabels.length ? `${c} (UGX)` : c}
              inputMode="numeric"
              value={f.prices[n] ? BigInt(digits(f.prices[n]!) || '0').toLocaleString('en-US') : ''}
              onChange={(e) => {
                const next = [...f.prices];
                next[n] = digits(e.target.value);
                setF({ ...f, prices: next });
              }}
              placeholder={target.priceLabels.length ? '— not served' : '15,000'}
            />
          ))}
        </div>
        {noPrice && <p className="hint -mt-2">With no price, guests see “Ask” — fine for market prices.</p>}
        <div>
          <span className="label mb-1.5 block">Labels</span>
          <div className="flex flex-wrap gap-1.5">
            {GUEST_MENU_TAGS.map((t) => {
              const on = f.tags.includes(t);
              return (
                <button key={t} type="button" onClick={() => setF({ ...f, tags: on ? f.tags.filter((x) => x !== t) : [...f.tags, t].slice(0, 6) })} className={cn('rounded-lg border px-2.5 py-1.5 text-[12px] font-medium', on ? 'border-fg bg-fg text-bg' : 'border-line text-fg-muted hover:text-fg')}>
                  {GUEST_MENU_TAG_LABELS[t]}
                </button>
              );
            })}
          </div>
        </div>
        <ImageField label="Photo (optional)" id={f.imageId} url={item?.image?.url ?? null} onChange={(imageId) => setF({ ...f, imageId })} />
        <label className="grid gap-1.5">
          <span className="label">Section</span>
          <select className="input" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            {sections.map(({ s, menu }) => <option key={s.id} value={s.id}>{menu} · {s.title}{s.priceLabels.length ? ` (${s.priceLabels.join(' · ')})` : ''}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Switch checked={f.isAvailable} onChange={(v) => setF({ ...f, isAvailable: v })} label="Available today" hint="Off: guests see “Sold out today”." />
          <Switch checked={!f.isHidden} onChange={(v) => setF({ ...f, isHidden: !v })} label="Shown to guests" hint="Off: not on the menu at all." />
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={f.name.trim().length < 2}>{item ? 'Save' : 'Add item'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
