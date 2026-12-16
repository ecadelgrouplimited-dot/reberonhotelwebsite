'use client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Camera, CheckCircle2, Clock, Info, MapPin, ShieldCheck, Star, Wrench, XCircle } from 'lucide-react';
import type { CheckItem, CheckpointCheckDTO, RoundScanDTO } from '@reberon/contracts';
import { ApiError, OfflineQueuedError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { Switch, TextArea, TextInput } from '@/components/ui/field';
import { getPosition, type Position } from './capture';
import { SelfieCamera } from './selfie-camera';
import { useRoundsClient } from './client';
import { nfcAvailable, readTag } from './nfc';
import { StaffQueued } from './staff-client';
import { ScanAnswers, ScanFlags, timeOf } from './scan-bits';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const needsTap = (c: { requireTap: boolean; kind: string } | undefined) => !!c?.requireTap && c.kind !== 'DUTY';

function isAlert(it: CheckItem, value: string) {
  if (!value) return false;
  if (it.type === 'YES_NO' || it.type === 'CHOICE' || it.type === 'RATING') return it.alertOn.includes(value);
  if (it.type === 'NUMBER') {
    const n = Number(value);
    return Number.isFinite(n) && ((it.min !== undefined && n < it.min) || (it.max !== undefined && n > it.max));
  }
  return false;
}

/**
 * After a sticker is scanned (or a duty opened): staff answer the checklist and send; a manager
 * standing there sees the work waiting for them and confirms or rejects it (ADR-095).
 */
export function ScanFlow({ token, checkpointId, tappedSerial, onClose }: { token?: string; checkpointId?: string; tappedSerial?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const api = useRoundsClient();
  const [tagSerial, setTagSerial] = useState(tappedSerial);
  const [tapping, setTapping] = useState(false);
  const [clientRef] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : undefined));
  const tap = async () => {
    setTapping(true);
    try {
      setTagSerial((await readTag()).serial);
      toast.success('Tag read');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTapping(false);
    }
  };
  const q = useQuery({
    queryKey: ['rounds', 'at', token ?? checkpointId],
    queryFn: () => api.get<CheckpointCheckDTO>(token ? `/rounds/at?t=${encodeURIComponent(token)}` : `/rounds/at?id=${checkpointId}`),
    retry: false,
  });
  const c = q.data?.checkpoint;
  const isDuty = c?.kind === 'DUTY';
  const opt = c?.options;
  const photoOff = isDuty || opt?.photo === 'OFF';
  const [scannedAt] = useState(() => new Date().toISOString());
  const [pos, setPos] = useState<Position | null | 'waiting'>('waiting');
  const [photo, setPhoto] = useState<string | undefined | 'waiting'>('waiting');
  const [camOpen, setCamOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [report, setReport] = useState(true);
  const [mode, setMode] = useState<'DO' | 'CONFIRM'>('DO');
  const [decisions, setDecisions] = useState<Record<string, { decision: 'CONFIRM' | 'REJECT'; note: string }>>({});

  // The moment of scanning: where the phone is, and the person's photo (not for duties).
  useEffect(() => {
    if (!c) return;
    let live = true;
    if (isDuty) {
      setPos(null);
      setPhoto(undefined);
      return;
    }
    void getPosition().then((p) => live && setPos(p));
    setPhoto(undefined);
    // The person takes their own photo, guided, before the checklist.
    if (!photoOff) setCamOpen(true);
    return () => {
      live = false;
    };
  }, [c?.id, isDuty, photoOff]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.data?.canConfirm && q.data.pending.length) setMode('CONFIRM');
  }, [q.data?.canConfirm, q.data?.pending.length]);

  const items = c?.kind === 'SCAN' ? [] : (c?.items ?? []);
  const alerts = items.filter((it) => isAlert(it, values[it.id] ?? ''));
  const missing = items.filter((it) => it.required && !(values[it.id] ?? '').trim());
  const reasonMissing = alerts.filter((it) => !(reasons[it.id] ?? '').trim());
  const capturing = pos === 'waiting';
  const photoMissing = !photoOff && opt?.photo === 'REQUIRED' && (photo === 'waiting' || !photo);
  const noteMissing = !!opt?.noteRequired && !note.trim();
  const retryPhoto = () => setCamOpen(true);
  const position = pos === 'waiting' ? null : pos;

  const done = (msg: string) => {
    toast.success(msg);
    for (const k of [['rounds'], ['maintenance']]) qc.invalidateQueries({ queryKey: k });
    onClose();
  };

  const send = useMutation({
    mutationFn: () =>
      api.post<RoundScanDTO>('/rounds/scans', {
        token,
        tagSerial,
        clientRef,
        checkpointId: token ? undefined : checkpointId,
        scannedAt,
        ...(position ? { lat: position.lat, lng: position.lng, accuracyM: position.accuracyM } : {}),
        photo: photo === 'waiting' ? undefined : photo,
        answers: items.filter((it) => values[it.id]).map((it) => ({ itemId: it.id, value: values[it.id]!, reason: reasons[it.id]?.trim() || undefined })),
        note: note.trim() || undefined,
        reportIssue: alerts.length > 0 && (report || !!opt?.autoWorkOrder),
      }),
    onSuccess: (r) =>
      done(
        `${c?.name}: ${r.timing === 'ON_TIME' ? 'on time' : r.timing === 'LATE' ? 'late' : 'recorded'}${r.status === 'SUBMITTED' ? ' — waiting for the manager to confirm' : ''}${r.workOrderId ? ' · maintenance told' : ''}${c?.kind === 'CLOCK' || c?.roomId ? (r.note ? ` · ${r.note}` : '') : ''}`,
      ),
    onError: (e) => {
      if (e instanceof OfflineQueuedError || e instanceof StaffQueued) return done(`${c?.name}: saved on this phone — it is sent with its real time when the connection is back`);
      toast.error(errText(e));
    },
  });

  const confirm = useMutation({
    mutationFn: () =>
      api.post<{ confirmed: number; rejected: number }>('/rounds/confirm', {
        token,
        tagSerial,
        scannedAt,
        ...(position ? { lat: position.lat, lng: position.lng, accuracyM: position.accuracyM } : {}),
        photo: photo === 'waiting' ? undefined : photo,
        decisions: Object.entries(decisions).map(([scanId, d]) => ({ scanId, decision: d.decision, note: d.note.trim() || undefined })),
      }),
    onSuccess: (r) => done(`Confirmed ${r.confirmed}${r.rejected ? `, rejected ${r.rejected}` : ''} at ${c?.name}`),
    onError: (e) => {
      if (e instanceof OfflineQueuedError || e instanceof StaffQueued) return done('Saved on this phone — sent when the connection is back');
      toast.error(errText(e));
    },
  });

  const chosen = Object.values(decisions);
  const rejectNoNote = chosen.some((d) => d.decision === 'REJECT' && !d.note.trim());

  return (
    <>
    <Dialog
      open
      onClose={onClose}
      drawer
      title={c ? c.name : 'Checkpoint'}
      description={c ? <span>{c.code}{c.zone ? ` · ${c.zone}` : ''} · {c.scheduleText}</span> : undefined}
      footer={
        q.data && (
          mode === 'DO' ? (
            <>
              <Button variant="ghost" size="lg" onClick={onClose}>Cancel</Button>
              <Button variant="primary" size="touch" icon={<CheckCircle2 className="size-5" />} loading={send.isPending} disabled={!!missing.length || !!reasonMissing.length || photoMissing || noteMissing || (needsTap(c) && !tagSerial)} onClick={() => send.mutate()}>
                {isDuty ? 'Mark done' : 'Send'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="lg" onClick={onClose}>Cancel</Button>
              <Button variant="primary" size="touch" icon={<ShieldCheck className="size-5" />} loading={confirm.isPending} disabled={!chosen.length || rejectNoNote || (needsTap(c) && !tagSerial)} onClick={() => confirm.mutate()}>
                Save {chosen.length || ''} decision{chosen.length === 1 ? '' : 's'}
              </Button>
            </>
          )
        )
      }
    >
      {q.isLoading ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <div className="flex items-start gap-3 rounded-2xl border border-danger/40 bg-danger/10 p-4 text-[13.5px]">
          <XCircle className="size-6 shrink-0 text-danger" />
          <div>
            <p className="font-semibold">This sticker cannot be used</p>
            <p className="text-fg-muted">{errText(q.error)}</p>
          </div>
        </div>
      ) : q.data && c ? (
        <div className="grid gap-5">
          {q.data.canConfirm && (
            <div role="tablist" className="grid grid-cols-2 gap-1.5">
              {(['CONFIRM', 'DO'] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={cn('rounded-xl border px-3 py-2 text-[13px] font-semibold', mode === k ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted')}>
                  {k === 'CONFIRM' ? `Confirm the work (${q.data!.pending.length})` : 'Record a visit myself'}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg-muted">
            {opt?.priority === 'CRITICAL' && <Pill tone="red">Critical point</Pill>}
            {q.data.dueNow ? <Pill tone="amber" dot><Clock className="size-3" /> Due {timeOf(q.data.dueNow.dueAt)}</Pill> : <Pill tone="neutral">No round due right now</Pill>}
            {!isDuty && (
              <>
                <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{pos === 'waiting' ? 'Finding your position…' : position ? `Position ±${position.accuracyM} m` : 'No position (allow Location)'}</span>

              </>
            )}
          </div>

          {!photoOff && (
            <div className={cn('flex items-center gap-3 rounded-2xl border p-2.5', photo && photo !== 'waiting' ? 'border-line' : photoMissing ? 'border-warning/60 bg-warning/10' : 'border-line')}>
              {photo && photo !== 'waiting' ? (
                <img src={photo} alt="Your photo" className="size-14 shrink-0 rounded-xl object-cover" />
              ) : (
                <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-surface-2"><Camera className="size-6 text-fg-muted" /></span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold">{photo && photo !== 'waiting' ? 'Your photo' : opt?.photo === 'REQUIRED' ? 'A photo is required here' : 'No photo yet'}</p>
                <p className="text-[12px] text-fg-muted">{photo && photo !== 'waiting' ? 'Sent with this visit for the manager’s check' : 'Take it with your face in the oval'}</p>
              </div>
              <Button size="sm" variant={photo && photo !== 'waiting' ? 'ghost' : 'primary'} icon={<Camera className="size-3.5" />} onClick={retryPhoto}>{photo && photo !== 'waiting' ? 'Retake' : 'Take photo'}</Button>
            </div>
          )}

          {needsTap(c) && (
            <div className={cn('flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3', tagSerial ? 'border-success/50 bg-success/10' : 'border-warning/60 bg-warning/10')}>
              <p className="text-[13px] font-semibold">{tagSerial ? 'NFC tag read' : nfcAvailable() ? 'This point needs a tap on its NFC tag' : 'This point needs an Android phone with NFC (Chrome)'}</p>
              {!tagSerial && nfcAvailable() && <Button size="sm" variant="primary" loading={tapping} onClick={() => void tap()}>{tapping ? 'Hold phone to the tag…' : 'Tap the tag'}</Button>}
            </div>
          )}

          {mode === 'DO' && opt?.instructions && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-info/40 bg-info/10 p-3 text-[13.5px]">
              <Info className="mt-0.5 size-4 shrink-0 text-info" />
              <p className="whitespace-pre-line">{opt.instructions}</p>
            </div>
          )}

          {mode === 'DO' ? (
            <>
              {items.length > 0 ? (
                <div className="grid gap-3">
                  {items.map((it) => (
                    <ItemInput key={it.id} item={it} value={values[it.id] ?? ''} onChange={(v) => setValues({ ...values, [it.id]: v })} reason={reasons[it.id] ?? ''} onReason={(v) => setReasons({ ...reasons, [it.id]: v })} alert={isAlert(it, values[it.id] ?? '')} />
                  ))}
                </div>
              ) : (
                <p className="rounded-2xl bg-surface-2 p-4 text-[13.5px]">{isDuty ? 'Mark this duty as done. A manager will check it and confirm.' : c.kind === 'CLOCK' ? 'Send to clock in on today’s shift. Scan again when you leave to clock out.' : 'Just the scan: who, where and when are recorded.'}</p>
              )}
              {alerts.length > 0 && (
                <div className="grid gap-2 rounded-2xl border border-warning/50 bg-warning/10 p-3">
                  <p className="flex items-center gap-2 text-[13px] font-semibold"><AlertTriangle className="size-4 text-warning" /> {alerts.length} problem{alerts.length === 1 ? '' : 's'} on this round</p>
                  {opt?.autoWorkOrder ? <p className="flex items-center gap-1.5 text-[12.5px] text-fg-muted"><Wrench className="size-3.5" /> Maintenance is told automatically</p> : <Switch label="Report to maintenance (opens a job for them)" checked={report} onChange={setReport} />}
                </div>
              )}
              <TextArea rows={2} label={opt?.noteRequired ? 'Note (required)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything the manager should know" />
              {!isDuty && <p className="text-[11.5px] text-fg-subtle">{photoOff ? 'Your position is recorded with each scan, for the manager’s check.' : 'A photo of you and your position are recorded with each scan, for the manager’s check. They are not kept on this phone.'}</p>}
              {capturing && <p className="text-[11.5px] text-fg-subtle">You can send now; the photo and position are added if they are ready.</p>}
            </>
          ) : q.data.pending.length === 0 ? (
            <p className="rounded-2xl bg-surface-2 p-4 text-[13.5px]">Nothing here is waiting for confirmation.</p>
          ) : (
            <div className="grid gap-3">
              <p className="text-[12.5px] text-fg-muted">Look at the place, then confirm what was really done. A rejected visit does not count; say why.</p>
              {q.data.pending.map((s) => {
                const d = decisions[s.id];
                return (
                  <div key={s.id} className="grid gap-2 rounded-2xl border border-line p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-[13.5px] font-semibold">{s.userName} · {timeOf(s.scannedAt)}</p>
                      <span className="text-[12px] text-fg-muted">{s.timing === 'ON_TIME' ? 'on time' : s.timing === 'LATE' ? 'late' : 'extra visit'}</span>
                    </div>
                    <ScanFlags s={s} />
                    <ScanAnswers s={s} />
                    <div className="grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => setDecisions({ ...decisions, [s.id]: { decision: 'CONFIRM', note: d?.note ?? '' } })} className={cn('rounded-xl border px-3 py-2 text-[13px] font-semibold', d?.decision === 'CONFIRM' ? 'border-success bg-success text-white' : 'border-line-strong')}>Confirm</button>
                      <button type="button" onClick={() => setDecisions({ ...decisions, [s.id]: { decision: 'REJECT', note: d?.note ?? '' } })} className={cn('rounded-xl border px-3 py-2 text-[13px] font-semibold', d?.decision === 'REJECT' ? 'border-danger bg-danger text-white' : 'border-line-strong')}>Reject</button>
                    </div>
                    {d && <TextInput label={d.decision === 'REJECT' ? 'Why (required)' : 'Note (optional)'} value={d.note} onChange={(e) => setDecisions({ ...decisions, [s.id]: { ...d, note: e.target.value } })} />}
                    {s.workOrderId && <p className="flex items-center gap-1.5 text-[12px] text-fg-muted"><Wrench className="size-3.5" /> Reported to maintenance</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </Dialog>
    <SelfieCamera open={camOpen} required={opt?.photo === 'REQUIRED'} title={mode === 'CONFIRM' ? 'Your photo (manager)' : 'Your photo'} onDone={(p) => { setPhoto(p); setCamOpen(false); }} onSkip={() => setCamOpen(false)} />
    </>
  );
}

function ItemInput({ item, value, onChange, reason, onReason, alert }: { item: CheckItem; value: string; onChange: (v: string) => void; reason: string; onReason: (v: string) => void; alert: boolean }) {
  const choices = useMemo(() => (item.type === 'YES_NO' ? ['YES', 'NO'] : item.type === 'CHOICE' ? item.options : []), [item]);
  return (
    <div className={cn('grid gap-2 rounded-2xl border p-3', alert ? 'border-warning/60 bg-warning/5' : 'border-line')}>
      <p className="text-[14px] font-semibold">{item.label}{!item.required && <span className="font-normal text-fg-subtle"> (optional)</span>}</p>
      {item.hint && <p className="-mt-1 text-[12px] text-fg-muted">{item.hint}</p>}
      {item.type === 'RATING' ? (
        <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={item.label}>
          {['1', '2', '3', '4', '5'].map((o) => (
            <button key={o} type="button" role="radio" aria-checked={value === o} onClick={() => onChange(value === o ? '' : o)} className={cn('flex min-h-12 flex-col items-center justify-center rounded-xl border text-[15px] font-semibold transition', value === o ? (item.alertOn.includes(o) ? 'border-warning bg-warning text-white' : 'border-success bg-success text-white') : 'border-line-strong')}>
              <Star className="size-3.5" />{o}
            </button>
          ))}
        </div>
      ) : choices.length ? (
        <div className={cn('grid gap-1.5', choices.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
          {choices.map((o) => (
            <button key={o} type="button" onClick={() => onChange(value === o ? '' : o)} className={cn('min-h-12 rounded-xl border text-[15px] font-semibold transition', value === o ? (item.alertOn.includes(o) ? 'border-warning bg-warning text-white' : 'border-success bg-success text-white') : 'border-line-strong')}>
              {o === 'YES' ? 'Yes' : o === 'NO' ? 'No' : o}
            </button>
          ))}
        </div>
      ) : item.type === 'NUMBER' ? (
        <TextInput inputMode="decimal" aria-label={item.label} value={value} onChange={(e) => onChange(e.target.value)} hint={item.min !== undefined || item.max !== undefined ? `Should be ${item.min ?? '…'}–${item.max ?? '…'}${item.unit ? ` ${item.unit}` : ''}` : item.unit} />
      ) : (
        <TextInput aria-label={item.label} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      {alert && <TextInput label="Why? (required)" value={reason} onChange={(e) => onReason(e.target.value)} placeholder="e.g. no soap in the store" />}
    </div>
  );
}
