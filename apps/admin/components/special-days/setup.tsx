'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Download, Plus, Trash2 } from 'lucide-react';
import { GUEST_MENU_THEME_PRESETS, GUEST_MENU_THEMES, type OccasionAdminDTO, type OccasionConfig, type OccasionInput } from '@reberon/contracts';
import { ApiError, del, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Section } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { SelectInput, Switch, TextArea, TextInput } from '@/components/ui/field';
import { ImageField } from '@/components/guest-menu/menu-editor';
import { cardPng, cardsPdf, openPdf, saveFile, type CardOptions } from '@/components/guest-menu/card-art';
import { QR_STYLES } from '@/components/guest-menu/qr-art';

const newId = () => Math.random().toString(36).slice(2, 10);
const digits = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 11);
const grouped = (v: string | number) => (v === '' || v === 0 ? '' : Number(v).toLocaleString('en-US'));
const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** A blank day, wearing the same contacts and numbers as the last one. */
function blank(base: OccasionAdminDTO | null): OccasionInput {
  return {
    name: '',
    slug: '',
    isOpen: false,
    config: {
      theme: 'classic', greeting: null, subline: null, message: null, coverId: null, prefix: 'RB',
      days: [{ id: newId(), label: '', date: '', time: null, note: null, capacity: null, walkIns: 0, isOpen: true }],
      options: [], useMenu: true, maxParty: 20, closesAt: null, editUntil: null, deposit: { kind: 'NONE', value: 0 },
      payTo: base?.config.payTo ?? [], payNote: base?.config.payNote ?? null, phone: base?.config.phone ?? null, whatsapp: base?.config.whatsapp ?? null, terms: null,
    },
  };
}

export function SetupTab({ data, base, onSaved, onCancel }: { data: OccasionAdminDTO | null; base: OccasionAdminDTO | null; onSaved: (o: OccasionAdminDTO) => void; onCancel: (() => void) | null }) {
  const confirm = useConfirm();
  const [saved, setSaved] = useState<OccasionInput>(() => (data ? { name: data.name, slug: data.slug, isOpen: data.isOpen, config: data.config } : blank(base)));
  const [f, setF] = useState(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const c = f.config;
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);
  const set = <K extends keyof OccasionConfig>(k: K, v: OccasionConfig[K]) => setF((p) => ({ ...p, config: { ...p.config, [k]: v } }));
  const row = <K extends 'days' | 'options' | 'payTo'>(k: K, i: number, v: Partial<OccasionConfig[K][number]>) => set(k, (c[k] as object[]).map((x, n) => (n === i ? { ...x, ...v } : x)) as OccasionConfig[K]);
  const drop = (k: 'days' | 'options' | 'payTo', i: number) => set(k, (c[k] as object[]).filter((_, n) => n !== i) as never);
  const err = (path: string) => errors[path] ?? errors[`config.${path}`];

  const save = async () => {
    setBusy(true);
    setErrors({});
    // Opening and closing has its own button; a save must not undo it
    const body = { ...f, isOpen: data?.isOpen ?? false };
    try {
      const o = data ? await patch<OccasionAdminDTO>(`/occasions/${data.id}`, body) : await post<OccasionAdminDTO>('/occasions', body);
      const next = { name: o.name, slug: o.slug, isOpen: o.isOpen, config: o.config };
      setSaved(next);
      setF(next);
      toast.success('Saved');
      onSaved(o);
    } catch (e) {
      const a = e as ApiError;
      setErrors(a.fieldErrors?.() ?? {});
      toast.error(a.errors?.length ? `Check: ${a.errors.slice(0, 3).map((x) => x.message).join(', ')}` : a.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!data || !(await confirm({ title: `Delete ${data.name}?`, body: 'Only a day without reservations can be deleted.', confirm: 'Delete', danger: true }))) return;
    try {
      await del(`/occasions/${data.id}`);
      window.location.href = '/special-days';
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="grid gap-4 pb-40">
      {data && <Poster o={data} />}

      <Section title="The day" description="What guests read first">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Name" value={f.name} error={err('name')} onChange={(e) => setF({ ...f, name: e.target.value, ...(data ? {} : { slug: slugify(e.target.value) }) })} placeholder="Valentine’s Dinner" />
          <TextInput label="Web address" value={f.slug} error={err('slug')} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} hint={data ? 'Changing it breaks links and codes already shared.' : `Guests open …/reserve/${f.slug || 'name'}`} />
          <TextInput label="Greeting" value={c.greeting ?? ''} onChange={(e) => set('greeting', e.target.value || null)} placeholder="Welcome 2027 with us" />
          <TextInput label="Line under the name" value={c.subline ?? ''} onChange={(e) => set('subline', e.target.value || null)} />
        </div>
        <TextArea wrapClassName="mt-4" label="Message" rows={3} value={c.message ?? ''} onChange={(e) => set('message', e.target.value || null)} />
        <div className="mt-4"><ImageField label="Photo (optional)" id={c.coverId} url={data?.cover?.url ?? null} onChange={(id) => set('coverId', id)} /></div>
      </Section>

      <Section title="Theme" description="Colours and effects on the guest page and the ticket">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {GUEST_MENU_THEMES.map((k) => {
            const t = GUEST_MENU_THEME_PRESETS[k];
            const on = c.theme === k;
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => set('theme', k)} className={cn('overflow-hidden rounded-xl border-2 text-left', on ? 'border-accent' : 'border-line hover:border-line-strong')}>
                <span className="flex h-14 items-center gap-1.5 px-3" style={{ background: `linear-gradient(120deg, ${t.colors.bg}, ${t.colors.bg2})` }}>
                  {[t.colors.accent, t.colors.band, t.colors.ink].map((x, i) => <i key={i} className="size-4 rounded-full" style={{ background: x }} />)}
                </span>
                <span className="flex items-center justify-between px-3 py-2 text-[13px] font-semibold">{t.name}{on && <Check className="size-4 text-accent" />}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Days" description="Guests choose one of these" actions={<Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('days', [...c.days, { id: newId(), label: '', date: '', time: null, note: null, capacity: null, walkIns: 0, isOpen: true }])}>Add a day</Button>}>
        <div className="grid gap-3">
          {c.days.map((d, i) => (
            <div key={d.id} className="rounded-xl border border-line p-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <TextInput label="Name" value={d.label} error={err(`days.${i}.label`)} onChange={(e) => row('days', i, { label: e.target.value })} placeholder="New Year’s Eve" />
                <TextInput label="Date" type="date" value={d.date} error={err(`days.${i}.date`)} onChange={(e) => row('days', i, { date: e.target.value })} />
                <TextInput label="Time" value={d.time ?? ''} onChange={(e) => row('days', i, { time: e.target.value || null })} placeholder="From 7 pm" />
                <TextInput label="Note for guests" value={d.note ?? ''} onChange={(e) => row('days', i, { note: e.target.value || null })} placeholder="Live band, fireworks at midnight" />
                <TextInput label="Most guests by reservation" inputMode="numeric" value={d.capacity ?? ''} onChange={(e) => row('days', i, { capacity: Number(digits(e.target.value)) || null })} placeholder="No limit" />
                <TextInput label="Walk-ins you expect" inputMode="numeric" value={d.walkIns || ''} onChange={(e) => row('days', i, { walkIns: Number(digits(e.target.value)) || 0 })} hint="Only you see this. Added to the number to plan for." />
                <div className="self-center lg:col-span-2 flex items-center justify-between gap-4">
                  <Switch checked={d.isOpen} onChange={(v) => row('days', i, { isOpen: v })} label="Taking reservations" />
                  {c.days.length > 1 && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => drop('days', i)}>Remove</Button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="What guests can pick" actions={<Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('options', [...c.options, { id: newId(), name: '', description: null, priceMinor: '0', per: 'PERSON', isAvailable: true }])}>Add a package</Button>}>
        <Switch checked={c.useMenu} onChange={(v) => set('useMenu', v)} label="The guest menu" hint="Guests can pick any dish or drink that is on the menu today, at its menu price." />
        <div className="mt-4 grid gap-3">
          {c.options.map((x, i) => (
            <div key={x.id} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
              <TextInput label="Package" value={x.name} error={err(`options.${i}.name`)} onChange={(e) => row('options', i, { name: e.target.value })} placeholder="New Year buffet" />
              <TextInput label="Price (UGX)" inputMode="numeric" value={grouped(x.priceMinor)} error={err(`options.${i}.priceMinor`)} onChange={(e) => row('options', i, { priceMinor: digits(e.target.value) || '0' })} />
              <SelectInput label="Priced" value={x.per} onChange={(e) => row('options', i, { per: e.target.value as 'PERSON' | 'EACH' })}><option value="PERSON">Per person</option><option value="EACH">Each</option></SelectInput>
              <TextInput label="What is included" value={x.description ?? ''} maxLength={400} onChange={(e) => row('options', i, { description: e.target.value || null })} />
              <div className="flex items-center justify-between gap-4 sm:col-span-2 lg:col-span-4">
                <Switch checked={x.isAvailable} onChange={(v) => row('options', i, { isAvailable: v })} label="Offered now" />
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => drop('options', i)}>Remove</Button>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Payment" description="Guests send mobile money to these numbers and type their reservation number as the reference" actions={<Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('payTo', [...c.payTo, { network: '', number: '', name: null }])}>Add a number</Button>}>
        {!c.payTo.length && <p className="mb-3 text-[13px] text-fg-muted">No number yet, so guests are told to pay at the hotel.</p>}
        <div className="grid gap-3">
          {c.payTo.map((x, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <TextInput label="Network" value={x.network} error={err(`payTo.${i}.network`)} onChange={(e) => row('payTo', i, { network: e.target.value })} placeholder="MTN MoMo" />
              <TextInput label="Number or merchant code" value={x.number} error={err(`payTo.${i}.number`)} onChange={(e) => row('payTo', i, { number: e.target.value })} />
              <TextInput label="Name guests will see" value={x.name ?? ''} onChange={(e) => row('payTo', i, { name: e.target.value || null })} />
              <Button variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => drop('payTo', i)}>Remove</Button>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <SelectInput label="To confirm a place" value={c.deposit.kind} onChange={(e) => set('deposit', { kind: e.target.value as OccasionConfig['deposit']['kind'], value: 0 })}>
            <option value="NONE">No payment needed</option><option value="PERCENT">Part of the order</option><option value="PER_GUEST">An amount per guest</option>
          </SelectInput>
          {c.deposit.kind !== 'NONE' && <TextInput label={c.deposit.kind === 'PERCENT' ? 'Percent of the order' : 'Per guest (UGX)'} inputMode="numeric" value={grouped(c.deposit.value)} error={err('deposit.value')} onChange={(e) => set('deposit', { ...c.deposit, value: Number(digits(e.target.value)) || 0 })} />}
          <TextInput label="Note about payment" value={c.payNote ?? ''} onChange={(e) => set('payNote', e.target.value || null)} />
        </div>
      </Section>

      <Section title="Rules and contacts">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextInput label="Letters in the reservation number" value={c.prefix} maxLength={4} error={err('prefix')} onChange={(e) => set('prefix', e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} hint={`Numbers read ${c.prefix || 'NY'}-48213`} />
          <TextInput label="Most guests in one reservation" type="number" min={1} max={500} value={c.maxParty} onChange={(e) => set('maxParty', Math.max(1, Number(e.target.value) || 1))} />
          <TextInput label="Stop taking reservations at" type="datetime-local" value={c.closesAt ?? ''} onChange={(e) => set('closesAt', e.target.value || null)} hint="Empty: until each day is over." />
          <TextInput label="Guests can make changes until" type="datetime-local" value={c.editUntil ?? ''} onChange={(e) => set('editUntil', e.target.value || null)} hint="Empty: until they arrive. Set it to when the kitchen needs final numbers." />
          <TextInput label="Phone for questions" value={c.phone ?? ''} onChange={(e) => set('phone', e.target.value || null)} placeholder="+256 …" />
          <TextInput label="WhatsApp" value={c.whatsapp ?? ''} onChange={(e) => set('whatsapp', e.target.value || null)} placeholder="+256 …" />
        </div>
        <TextArea wrapClassName="mt-4" label="Terms (optional)" rows={2} value={c.terms ?? ''} onChange={(e) => set('terms', e.target.value || null)} placeholder="Refunds, dress code, children" />
      </Section>

      {data && data.plan.every((p) => !p.reservations) && <div><Button variant="danger" onClick={() => void remove()}>Delete this special day</Button></div>}

      {(dirty || !data) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center p-3">
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 shadow-lg">
            <span className="text-[13px] text-fg-muted">{data ? 'Unsaved changes' : 'New special day'}</span>
            <Button variant="ghost" onClick={() => (onCancel ? onCancel() : setF(saved))}>{onCancel ? 'Cancel' : 'Undo'}</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The link and a code to share: posters, tables, WhatsApp status. */
function Poster({ o }: { o: OccasionAdminDTO }) {
  const [busy, setBusy] = useState(false);
  const card = { label: o.name, url: o.url };
  const opts: CardOptions = { look: 'classic', style: QR_STYLES.classic!.style, host: o.url.replace(/^https?:\/\//, ''), heading: 'RESERVE NOW', script: 'Scan, choose, celebrate' };
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Share it" description="The page guests reserve on">
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded-lg bg-surface-2 px-3 py-1.5 text-[13px]">{opts.host}</code>
        <Button icon={<Copy className="size-3.5" />} onClick={() => void navigator.clipboard.writeText(o.url).then(() => toast.success('Link copied'))}>Copy link</Button>
        <Button icon={<Download className="size-3.5" />} loading={busy} onClick={() => void run(async () => saveFile(await cardPng(card, opts), `Reberon - ${o.name}.png`))}>QR card (PNG)</Button>
        <Button loading={busy} onClick={() => void run(async () => openPdf(await cardsPdf([card], opts, 'a4'), `Reberon - ${o.name} poster.pdf`))}>A4 poster (PDF)</Button>
      </div>
      {!o.isOpen && <p className="mt-2 text-[13px] text-fg-muted">The link works for guests once you open reservations.</p>}
    </Section>
  );
}
