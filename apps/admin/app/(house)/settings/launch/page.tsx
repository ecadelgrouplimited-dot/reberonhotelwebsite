'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, ListChecks, Lock, LockOpen, Rocket, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import { LAUNCH_GROUPS, LAUNCH_PART_INFO, LAUNCH_PARTS, LAUNCH_PHRASE, type LaunchBackupDTO, type LaunchPart, type LaunchPartPreviewDTO, type LaunchPreviewDTO, type LaunchRecordsDTO, type LaunchResultDTO } from '@reberon/contracts';
import { ApiError, get, post } from '@/lib/api';
import { money } from '@/lib/money';
import { ago, dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { PageHeader, Pill, Skeleton } from '@/components/ui/bits';
import { TextInput } from '@/components/ui/field';

/**
 * Launch (ADR-065): start the money side fresh. Owner only. Choose what to clear and up to when;
 * what will go is shown first; clearing needs your password again and a typed phrase; everything
 * deleted is first written to a private safety copy.
 */

/** "2026-12-04T14:05" — now, in Kampala, to the minute. */
const kampalaNow = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date()).replace(' ', 'T');
const toIso = (local: string) => new Date(`${local}:00+03:00`).toISOString();
const DAY = 86_400_000;

async function downloadCopy(b: LaunchBackupDTO) {
  const res = await fetch(`/v1/admin/launch/backups/${b.id}`, { headers: { 'x-reberon-client': 'admin' } });
  if (!res.ok) throw new Error('The safety copy could not be downloaded');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `reberon-launch-safety-copy-${b.createdAt.slice(0, 10)}-${b.id.slice(0, 8)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function LaunchPage() {
  const qc = useQueryClient();
  const [cutoff, setCutoff] = useState(kampalaNow);
  const [chosen, setChosen] = useState<Set<LaunchPart>>(new Set());
  const [includeOpen, setIncludeOpen] = useState(false);
  const [restart, setRestart] = useState(false);
  /** Hand-picked records per kind (instead of everything up to the cut-off) */
  const [picks, setPicks] = useState<Partial<Record<LaunchPart, Set<string>>>>({});
  const [listOpen, setListOpen] = useState<LaunchPart | null>(null);
  const [phrase, setPhrase] = useState('');
  const [secret, setSecret] = useState('');
  const [unlockSecret, setUnlockSecret] = useState('');
  const [result, setResult] = useState<LaunchResultDTO | null>(null);
  const iso = useMemo(() => toIso(cutoff), [cutoff]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['launch', iso, includeOpen],
    queryFn: () => get<LaunchPreviewDTO>(`/launch/preview?cutoff=${encodeURIComponent(iso)}&includeOpenBills=${includeOpen ? 1 : 0}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['launch'] });
  const byPart = (p: LaunchPart) => data?.parts.find((x) => x.part === p);
  const pickedParts = LAUNCH_PARTS.filter((p) => (picks[p]?.size ?? 0) > 0);
  const activeParts = LAUNCH_PARTS.filter((p) => chosen.has(p) || pickedParts.includes(p));
  const countOf = (p: LaunchPart) => (picks[p]?.size ? picks[p]!.size : chosen.has(p) ? (byPart(p)?.count ?? 0) : 0);
  const total = activeParts.reduce((a, p) => a + countOf(p), 0);
  const ready = total > 0 && phrase === LAUNCH_PHRASE && secret.length > 0;
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'That did not work');

  const clear = useMutation({
    mutationFn: () =>
      post<LaunchResultDTO>('/launch/clear', {
        parts: activeParts,
        // Hand-picked records are cleared exactly as picked, so the cut-off moves to "now" for them.
        cutoff: pickedParts.length ? toIso(kampalaNow()) : iso,
        includeOpenBills: includeOpen && chosen.has('pos'),
        restartNumbers: restart,
        picks: pickedParts.length ? Object.fromEntries(pickedParts.map((p) => [p, [...picks[p]!]])) : undefined,
        phrase,
        secret,
      }),
    onSuccess: (r) => {
      setResult(r);
      setChosen(new Set());
      setPicks({});
      setListOpen(null);
      setPhrase('');
      setSecret('');
      qc.invalidateQueries(); // every screen: reports, desk, receipts…
      toast.success('Cleared. A safety copy was saved first.');
    },
    onError: fail,
  });
  const lock = useMutation({
    mutationFn: (locked: boolean) => post<{ locked: unknown }>('/launch/lock', { locked, secret: locked ? undefined : unlockSecret }),
    onSuccess: (_r, locked) => {
      setUnlockSecret('');
      toast.success(locked ? 'Locked. The clear-out tools are off until you unlock them.' : 'Unlocked');
      refresh();
    },
    onError: fail,
  });

  // "All up to the cut-off" and "these ones" are alternatives for one kind: choosing one drops the other.
  const toggle = (p: LaunchPart) => {
    setPicks((x) => ({ ...x, [p]: undefined }));
    setChosen((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  };
  const setPicked = (p: LaunchPart, next: Set<string>) => {
    setChosen((s) => { const n = new Set(s); n.delete(p); return n; });
    setPicks((x) => ({ ...x, [p]: next }));
  };

  return (
    <div className="fade-in max-w-3xl">
      <PageHeader title="Launch · start fresh" description="Clear the test bookings and money records before the hotel goes live, so the first real receipt is the first one on the books." />

      <p className="mb-5 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3.5 text-[12.5px]">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-danger" />
        <span>
          <b>This permanently deletes records.</b> Owner only. Nothing is ticked for you: below is everything found that feeds the figures, and you choose what goes. A safety copy of everything deleted is saved first, but it can only be put back by us, not by a button. Guests, staff, rooms, stock on hand, the menu and the website are never touched, and neither is the audit log.
        </span>
      </p>

      {error && <p className="mb-4 text-sm text-danger">{error instanceof ApiError ? error.message : 'Could not load'}</p>}

      {data?.locked ? (
        <section className="card grid gap-3 p-5">
          <p className="flex items-center gap-2 text-[14px] font-semibold"><Lock className="size-4 text-success" /> Locked — the hotel is live</p>
          <p className="text-[13px] text-fg-muted">
            These tools were locked {ago(data.locked.at)}{data.locked.by ? ` by ${data.locked.by}` : ''}, so no record can be cleared by accident. Unlock them with your password if you really need them.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <TextInput label="Your password or PIN" type="password" autoComplete="current-password" wrapClassName="w-64" value={unlockSecret} onChange={(e) => setUnlockSecret(e.target.value)} />
            <Button icon={<LockOpen className="size-4" />} loading={lock.isPending} disabled={!unlockSecret} onClick={() => lock.mutate(false)}>
              Unlock
            </Button>
          </div>
        </section>
      ) : (
        <div className="grid gap-5">
          {/* 1 */}
          <section className="card grid gap-3 p-5">
            <Step n={1} title="Up to when?" />
            <p className="text-[13px] text-fg-muted">Everything entered up to this moment can be cleared. <b>Anything entered after it is never touched</b> — so a real payment taken while you are here is safe.</p>
            <div className="flex flex-wrap items-end gap-2">
              <TextInput label="Cut-off (Kampala time)" type="datetime-local" max={kampalaNow()} wrapClassName="w-64" value={cutoff} onChange={(e) => e.target.value && setCutoff(e.target.value)} />
              <Button variant="secondary" onClick={() => setCutoff(kampalaNow())}>Now</Button>
            </div>
          </section>

          {/* 2 */}
          <section className="card grid gap-3 p-5">
            <Step n={2} title="What to clear" />
            <p className="text-[13px] text-fg-muted">
              Every kind of record that feeds the reports, the owner brief, the dashboards and the team figures is listed here, with what it affects. Clearing bookings also removes the payments made on them and gives their rooms back.
            </p>
            {data && <Found parts={data.parts} />}
            {isLoading || !data ? (
              <Skeleton className="h-64" />
            ) : (
              <div className="grid gap-5">
                {LAUNCH_GROUPS.map((g) => {
                  const inGroup = LAUNCH_PARTS.filter((p) => LAUNCH_PART_INFO[p].group === g && byPart(p));
                  if (!inGroup.length) return null;
                  const withRecords = inGroup.filter((p) => (byPart(p)?.count ?? 0) > 0);
                  const allOn = withRecords.length > 0 && withRecords.every((p) => chosen.has(p));
                  const tickAll = () => {
                    setPicks((x) => ({ ...x, ...Object.fromEntries(withRecords.map((p) => [p, undefined])) }));
                    setChosen((s) => { const n = new Set(s); for (const p of withRecords) if (allOn) n.delete(p); else n.add(p); return n; });
                  };
                  return (
                    <div key={g}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">{g}</p>
                        {withRecords.length > 1 && (
                          <button type="button" className="text-[12px] font-semibold hover:underline" onClick={tickAll}>{allOn ? 'Untick this group' : 'Tick this group'}</button>
                        )}
                      </div>
                      <ul className="grid gap-2.5">
                        {inGroup.map((p) => (
                          <PartRow key={p} part={byPart(p)!} on={chosen.has(p)} picked={picks[p]?.size ?? 0} listOpen={listOpen === p} onList={() => setListOpen((o) => (o === p ? null : p))} onToggle={() => toggle(p)}>
                            {listOpen === p && <RecordList part={p} cutoff={iso} includeOpen={includeOpen} picked={picks[p] ?? new Set()} onChange={(n) => setPicked(p, n)} />}
                            {p === 'pos' && chosen.has('pos') && (
                              <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12.5px]">
                                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={includeOpen} onChange={(e) => setIncludeOpen(e.target.checked)} />
                                Also delete bills that are still open (unpaid)
                              </label>
                            )}
                          </PartRow>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
            <label className="flex cursor-pointer items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={restart} onChange={(e) => setRestart(e.target.checked)} />
              <span>
                Start the numbers again at 1 <span className="text-fg-muted">(RCT-…-00001, INV-…, quotations, POS bills). Only for a kind where nothing is left, so a number is never used twice.</span>
              </span>
            </label>
          </section>

          {/* 3 */}
          <section className={cn('card grid gap-3 p-5', total > 0 && 'border-danger/40')}>
            <Step n={3} title="Confirm" />
            <p className="text-[13px]">
              {total > 0 ? (
                <>You are about to permanently delete <b>{total.toLocaleString('en-GB')}</b> record{total === 1 ? '' : 's'}: {activeParts.map((p) => `${countOf(p).toLocaleString('en-GB')} ${LAUNCH_PART_INFO[p].label.toLowerCase()}${picks[p]?.size ? ' (picked)' : ''}`).join(', ')}.</>
              ) : (
                <span className="text-fg-muted">Choose something in step 2 first.</span>
              )}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label={`Type ${LAUNCH_PHRASE}`} value={phrase} autoComplete="off" spellCheck={false} onChange={(e) => setPhrase(e.target.value)} />
              <TextInput label="Your password or PIN" type="password" autoComplete="current-password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </div>
            <div>
              <Button variant="danger" icon={<Rocket className="size-4" />} loading={clear.isPending} disabled={!ready} onClick={() => clear.mutate()}>
                {total > 0 ? `Delete ${total.toLocaleString('en-GB')} record${total === 1 ? '' : 's'} permanently` : 'Delete permanently'}
              </Button>
            </div>
          </section>
        </div>
      )}

      {result && <Done r={result} onLock={() => lock.mutate(true)} locking={lock.isPending} />}

      {(data?.backups.length ?? 0) > 0 && (
        <section className="mt-6">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle"><ShieldCheck className="size-3.5" /> Safety copies</p>
          <ul className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
            {data!.backups.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  {dateTime(b.createdAt)} · {b.byName} <span className="text-fg-muted">· {Object.entries(b.counts).map(([k, v]) => `${v} ${LAUNCH_PART_INFO[k as LaunchPart]?.label ?? k}`).join(', ') || 'nothing'} · {(b.bytes / 1024).toFixed(0)} KB</span>
                </span>
                <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => void downloadCopy(b).catch(fail)}>Download</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && !data.locked && (
        <p className="mt-6 text-[12.5px] text-fg-muted">
          Once the hotel is live, <button type="button" className="font-semibold underline underline-offset-2 hover:text-fg" onClick={() => lock.mutate(true)}>lock these tools</button> so nothing can be cleared by accident.
        </p>
      )}
    </div>
  );
}

function Step({ n, title }: { n: number; title: string }) {
  return (
    <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
      <span className="grid size-6 place-items-center rounded-full bg-fg text-[12px] text-bg">{n}</span>
      {title}
    </h2>
  );
}

function PartRow({ part, on, picked, listOpen, onList, onToggle, children }: { part: LaunchPartPreviewDTO; on: boolean; picked: number; listOpen: boolean; onList: () => void; onToggle: () => void; children?: React.ReactNode }) {
  const info = LAUNCH_PART_INFO[part.part];
  const empty = part.count === 0;
  const today = part.newest && Date.now() - Date.parse(part.newest) < DAY;
  return (
    <li className={cn('rounded-xl border p-3.5 transition', on || picked > 0 ? 'border-danger/50 bg-danger/[0.04]' : 'border-line', empty && 'opacity-60')}>
      <label className={cn('flex gap-3', empty ? 'cursor-not-allowed' : 'cursor-pointer')}>
        <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={on && !empty} disabled={empty} onChange={onToggle} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
            {info.label}
            {info.optional && <Pill>Optional</Pill>}
            <span className="ml-auto text-[13px] font-bold tabular">{empty ? 'Nothing to clear' : `${part.count.toLocaleString('en-GB')}`}</span>
          </span>
          <span className="mt-0.5 block text-[12.5px] text-fg-muted">{info.what}</span>
          {!empty && (
            <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              {part.byCurrency.map((c) => <b key={c.currency} className="tabular">{money(c.minor, c.currency)}</b>)}
              {part.breakdown.length > 0 && <span className="text-fg-muted">{part.breakdown.join(' · ')}</span>}
              {part.oldest && part.newest && <span className="text-fg-muted">{dateTime(part.oldest)} → {dateTime(part.newest)}</span>}
            </span>
          )}
          {!empty && today && (
            <span className="mt-1.5 flex items-center gap-1.5 text-[12px] font-medium text-warning">
              <TriangleAlert className="size-3.5" /> Includes records from the last 24 hours — check they are tests.
            </span>
          )}
          {info.affects.length > 0 && (
            <span className="mt-1.5 flex flex-wrap items-center gap-1 text-[11.5px]">
              <span className="text-fg-subtle">Affects:</span>
              {info.affects.map((a) => <span key={a} className="rounded-full border border-line px-2 py-0.5 text-fg-muted">{a}</span>)}
            </span>
          )}
          {part.kept > 0 && <span className="mt-1 block text-[12px] text-fg-muted">{part.kept.toLocaleString('en-GB')} {info.keptNote ?? 'kept'}.</span>}
          {on && !empty && <span className="mt-1.5 block text-[12px]"><b>What changes:</b> {info.effect}{part.staysAffected > 0 && ` ${part.staysAffected.toLocaleString('en-GB')} stays are set back to unpaid.`}</span>}
        </span>
      </label>
      {!empty && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-7">
          <Button size="sm" variant="secondary" icon={<ListChecks className="size-3.5" />} onClick={onList}>
            {listOpen ? 'Hide the list' : 'Choose individually'}
          </Button>
          {picked > 0 && <span className="text-[12px] font-semibold text-danger">{picked.toLocaleString('en-GB')} picked</span>}
        </div>
      )}
      {children}
    </li>
  );
}

/** What was found up to the cut-off: the kinds that still hold records that feed the figures. */
function Found({ parts }: { parts: LaunchPartPreviewDTO[] }) {
  const live = parts.filter((p) => p.count > 0);
  const records = live.reduce((a, p) => a + p.count, 0);
  if (!live.length) return <p className="rounded-xl border border-success/40 bg-success/[0.05] p-3 text-[12.5px]"><b>Nothing found.</b> No record up to this cut-off feeds the figures.</p>;
  return (
    <p className="rounded-xl border border-warning/40 bg-warning/[0.06] p-3 text-[12.5px]">
      <b>Found {records.toLocaleString('en-GB')} record{records === 1 ? '' : 's'} in {live.length} of {parts.length} kinds</b> that still count in the figures: {live.map((p) => `${LAUNCH_PART_INFO[p.part].label.toLowerCase()} (${p.count.toLocaleString('en-GB')})`).join(', ')}. Nothing is ticked — tick what is test data.
    </p>
  );
}

function Done({ r, onLock, locking }: { r: LaunchResultDTO; onLock: () => void; locking: boolean }) {
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : 'That did not work');
  return (
    <section className="card mt-5 grid gap-3 border-success/40 bg-success/[0.04] p-5">
      <p className="flex items-center gap-2 text-[15px] font-semibold"><ShieldCheck className="size-4 text-success" /> Cleared</p>
      <ul className="grid gap-1 text-[13px]">
        {(Object.entries(r.deleted) as [LaunchPart, number][]).map(([k, v]) => (
          <li key={k}><b className="tabular">{v.toLocaleString('en-GB')}</b> {LAUNCH_PART_INFO[k].label.toLowerCase()} deleted</li>
        ))}
        {r.staysReset > 0 && <li><b className="tabular">{r.staysReset.toLocaleString('en-GB')}</b> stays set back to unpaid</li>}
        {r.numbersRestarted.length > 0 && <li>Numbering starts again at 1 for {r.numbersRestarted.join(', ')}</li>}
        {r.numbersKept.length > 0 && <li className="text-fg-muted">Numbering kept for {r.numbersKept.join(', ')} (some remain, so no number is used twice)</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button icon={<Download className="size-4" />} onClick={() => void downloadCopy(r.backup).catch(fail)}>Download the safety copy</Button>
        <Button variant="secondary" icon={<Lock className="size-4" />} loading={locking} onClick={onLock}>Lock these tools now</Button>
      </div>
      <p className="text-[12px] text-fg-muted">Keep the safety copy somewhere safe: it holds the guests’ names and payment details that were deleted.</p>
    </section>
  );
}

/** The individual records of one kind, newest first, to tick the ones that should go. */
function RecordList({ part, cutoff, includeOpen, picked, onChange }: { part: LaunchPart; cutoff: string; includeOpen: boolean; picked: Set<string>; onChange: (n: Set<string>) => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['launch', 'records', part, cutoff, includeOpen],
    queryFn: () => get<LaunchRecordsDTO>(`/launch/records?part=${part}&cutoff=${encodeURIComponent(cutoff)}&includeOpenBills=${includeOpen ? 1 : 0}`),
  });
  const items = data?.items ?? [];
  const flip = (id: string) => { const n = new Set(picked); if (n.has(id)) n.delete(id); else n.add(id); onChange(n); };
  return (
    <div className="mt-2 rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[12px]">
        <span className="text-fg-muted">{isLoading ? 'Loading…' : data ? `Showing the newest ${items.length.toLocaleString('en-GB')} of ${data.total.toLocaleString('en-GB')}` : ''}</span>
        <span className="flex gap-3 font-semibold">
          <button type="button" className="hover:underline" onClick={() => onChange(new Set(items.map((i) => i.id)))}>Pick all shown</button>
          <button type="button" className="hover:underline" onClick={() => onChange(new Set())}>Pick none</button>
        </span>
      </div>
      {error && <p className="p-3 text-[12.5px] text-danger">{error instanceof ApiError ? error.message : 'Could not load'}</p>}
      <ul className="max-h-80 divide-y divide-line overflow-y-auto">
        {items.map((r) => (
          <li key={r.id}>
            <label className={cn('flex cursor-pointer items-start gap-2.5 px-3 py-2 text-[12.5px]', picked.has(r.id) && 'bg-danger/[0.05]')}>
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={picked.has(r.id)} onChange={() => flip(r.id)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.title}</span>
                <span className="block truncate text-fg-muted">{r.sub} · {dateTime(r.at)}</span>
              </span>
              {r.amountMinor && r.currency && <b className="shrink-0 tabular">{money(r.amountMinor, r.currency)}</b>}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
