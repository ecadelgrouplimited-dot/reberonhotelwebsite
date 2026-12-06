'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, EyeOff, ExternalLink, Globe, Lock, MessageCircle, MessageSquareReply, Phone, RotateCcw, Search, Star, ThumbsUp, X } from 'lucide-react';
import { REVIEW_CATEGORIES, REVIEW_SOURCE_LABEL, STAR_WORDS, TRAVEL_TYPE_LABEL, type ReviewDTO, type ReviewStatsDTO, type ReviewStatus } from '@reberon/contracts';
import { whatsappLink } from '@reberon/utils';
import { ApiError, WEB_URL, get, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { ago, dateRange } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Pill, Skeleton, Tabs } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { TextArea } from '@/components/ui/field';
import { ExportMenu } from '@/components/ui/export-menu';

type Filter = 'approve' | 'unhappy' | 'published' | 'private' | 'hidden' | 'all';
const FILTERS: Filter[] = ['approve', 'unhappy', 'published', 'private', 'hidden', 'all'];
const STATUS: Record<ReviewStatus, { label: string; tone: 'amber' | 'green' | 'red' | 'neutral' }> = {
  PENDING: { label: 'To approve', tone: 'amber' },
  APPROVED: { label: 'Published', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'red' },
  HIDDEN: { label: 'Hidden', tone: 'neutral' },
};

const country = (code: string) => {
  if (code.length !== 2) return code;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
};

function Stars({ value, size = 'size-4' }: { value: number; size?: string }) {
  return (
    <span className="inline-flex gap-0.5" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn(size, n <= Math.round(value) ? 'fill-[#D76E1B] text-[#D76E1B]' : 'text-fg/20')} />)}
    </span>
  );
}

/** Ratings & Reviews (ADR-079): approve what goes on the website, answer publicly, call unhappy guests. */
export default function ReviewsPage() {
  const qc = useQueryClient();
  const can = useCan();
  const manage = can('feedback:manage');
  const [filter, setFilter] = useState<Filter>('approve');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReviewDTO | null>(null);
  const [rejecting, setRejecting] = useState<ReviewDTO | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const f = p.get('filter') as Filter | null;
    if (f && FILTERS.includes(f)) setFilter(f);
    const o = p.get('open');
    if (o) {
      setOpenId(o);
      setFilter('all');
    }
  }, []);
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(id);
  }, [typed]);

  const stats = useQuery({ queryKey: ['reviews', 'stats'], queryFn: () => get<ReviewStatsDTO>('/reviews/stats') });
  const list = useQuery({ queryKey: ['reviews', filter, q], queryFn: () => get<ReviewDTO[]>(`/reviews?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}`) });
  useEffect(() => {
    if (openId && list.data?.some((r) => r.id === openId)) requestAnimationFrame(() => document.getElementById(`rv-${openId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [openId, list.data]);

  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Could not save');
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ['reviews'] });
    toast.success(msg);
  };
  const moderate = useMutation({
    mutationFn: (v: { id: string; action: 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE'; reason?: string }) => post(`/reviews/${v.id}/moderate`, { action: v.action, reason: v.reason }),
    onSuccess: (_, v) => {
      done({ APPROVE: 'Published on the website', REJECT: 'Rejected', HIDE: 'Hidden from the website', RESTORE: 'Back in “To approve”' }[v.action]);
      setRejecting(null);
    },
    onError: err,
  });
  const handled = useMutation({ mutationFn: (id: string) => post(`/reviews/${id}/handled`), onSuccess: () => done('Marked as dealt with'), onError: err });

  const st = stats.data;
  const s = st?.summary;
  const rows = list.data ?? [];

  return (
    <div className="fade-in">
      <PageHeader
        title="Ratings & Reviews"
        description="What guests rated their stay. Approve the reviews that go on the website, answer them in public, and call the unhappy ones before they post elsewhere."
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`${WEB_URL}/reviews`} target="_blank" rel="noreferrer"><Button size="sm" variant="secondary" icon={<ExternalLink className="size-3.5" />}>Public page</Button></a>
            <ExportMenu
              disabled={!rows.length}
              spec={() => ({
                title: 'Ratings & reviews',
                subtitle: `Filter: ${filter}`,
                filename: `reberon-reviews-${new Date().toISOString().slice(0, 10)}`,
                columns: ['Received', 'Guest', 'Booking', 'Stay', 'Stars', ...REVIEW_CATEGORIES.map((c) => c.label), 'Recommends', 'Title', { label: 'Review', width: 48 }, 'Public?', 'Status', 'Reply', 'Source'],
                rows: rows.map((r) => [
                  r.createdAt.slice(0, 10),
                  r.guest.name,
                  r.reservation.code,
                  dateRange(r.reservation.arrival, r.reservation.departure),
                  r.rating,
                  ...REVIEW_CATEGORIES.map((c) => r.ratings[c.key] ?? ''),
                  r.wouldRecommend == null ? '' : r.wouldRecommend ? 'Yes' : 'No',
                  r.title ?? '',
                  r.comment ?? '',
                  r.allowPublic ? 'Yes' : 'Private',
                  STATUS[r.status].label,
                  r.reply ?? '',
                  REVIEW_SOURCE_LABEL[r.source],
                ]),
              })}
            />
          </div>
        }
      />

      {!st ? (
        <Skeleton className="mb-5 h-40" />
      ) : (
        <div className="mb-5 grid gap-4 xl:grid-cols-[1.1fr_1fr_1fr]">
          <div className="card flex items-center gap-5 p-5">
            <div>
              <p className="font-serif text-[3.2rem] leading-none tabular">{s?.average?.toFixed(1) ?? '–'}</p>
              {s?.average != null && <div className="mt-2"><Stars value={s.average} /></div>}
            </div>
            <div className="grid flex-1 gap-1">
              {[5, 4, 3, 2, 1].map((n) => {
                const c = s?.distribution[n as 1] ?? 0;
                const max = Math.max(1, ...Object.values(s?.distribution ?? { 1: 0 }));
                return (
                  <div key={n} className="grid grid-cols-[1.2rem_1fr_2rem] items-center gap-2 text-[12px]">
                    <span className="text-fg-muted">{n}★</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-surface-2"><span className={cn('block h-full rounded-full', n <= 2 ? 'bg-danger' : n === 3 ? 'bg-warning' : 'bg-success')} style={{ width: `${(c / max) * 100}%` }} /></span>
                    <span className="text-right tabular text-fg-muted">{c}</span>
                  </div>
                );
              })}
              <p className="mt-1 text-[12px] text-fg-muted">{s?.count ?? 0} ratings in all</p>
            </div>
          </div>
          <div className="card grid grid-cols-2 gap-3 p-5 text-[13px]">
            <Kpi label="To approve" value={st.counts.toApprove} tone={st.counts.toApprove ? 'amber' : undefined} onClick={() => setFilter('approve')} />
            <Kpi label="Unhappy, not dealt with" value={st.counts.unhappyOpen} tone={st.counts.unhappyOpen ? 'red' : undefined} onClick={() => setFilter('unhappy')} />
            <Kpi label="Published" value={st.counts.published} onClick={() => setFilter('published')} />
            <Kpi label="Answered in public" value={st.replyRate == null ? '–' : `${st.replyRate}%`} />
            <Kpi label="Would recommend" value={s?.recommendPercent == null ? '–' : `${s.recommendPercent}%`} />
            <Kpi label="Kept private by guests" value={st.counts.private} onClick={() => setFilter('private')} />
          </div>
          <div className="card p-5">
            <p className="text-[12px] font-semibold uppercase tracking-wider text-fg-subtle">By category</p>
            {s?.categories.length ? (
              <ul className="mt-3 grid gap-2">
                {s.categories.map((c) => (
                  <li key={c.key} className="grid grid-cols-[8.5rem_1fr_2rem] items-center gap-2 text-[12.5px]">
                    <span className="truncate">{c.label}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-surface-2"><span className={cn('block h-full rounded-full', c.average < 3 ? 'bg-danger' : c.average < 4 ? 'bg-warning' : 'bg-success')} style={{ width: `${(c.average / 5) * 100}%` }} /></span>
                    <b className="text-right tabular">{c.average.toFixed(1)}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[12.5px] text-fg-muted">Category scores appear once guests rate with the new form.</p>
            )}
            {st.trend.length > 1 && (
              <div className="mt-4 flex h-14 items-end gap-1" aria-label="Average rating by month">
                {st.trend.map((m) => (
                  <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: ${m.average} from ${m.count}`}>
                    <div className="w-full rounded-t bg-fg/70" style={{ height: `${(m.average / 5) * 40}px` }} />
                    <span className="text-[9.5px] text-fg-subtle">{new Date(`${m.month}-15T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-3">
          <Tabs
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'approve', label: 'To approve', count: st?.counts.toApprove },
              { value: 'unhappy', label: 'Unhappy', count: st?.counts.unhappyOpen },
              { value: 'published', label: 'Published', count: st?.counts.published },
              { value: 'private', label: 'Private', count: st?.counts.private },
              { value: 'hidden', label: 'Hidden & rejected', count: st?.counts.hiddenOrRejected },
              { value: 'all', label: 'All', count: st?.counts.all },
            ]}
          />
          <label className="relative mb-2 w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Guest, booking or words…" className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-[13px]" />
          </label>
        </div>
        <div className="grid gap-3 p-4">
          {list.isLoading ? (
            <Skeleton className="h-60" />
          ) : !rows.length ? (
            <Empty icon={<Star className="size-5" />} title={filter === 'approve' ? 'Nothing waiting' : 'No reviews here'} body={filter === 'approve' ? 'New public reviews appear here for someone to read before they go on the website.' : undefined} />
          ) : (
            rows.map((r) => (
              <ReviewCard
                key={r.id}
                r={r}
                highlight={openId === r.id}
                manage={manage}
                busy={moderate.isPending || handled.isPending}
                onApprove={() => moderate.mutate({ id: r.id, action: 'APPROVE' })}
                onHide={() => moderate.mutate({ id: r.id, action: 'HIDE' })}
                onRestore={() => moderate.mutate({ id: r.id, action: 'RESTORE' })}
                onReject={() => setRejecting(r)}
                onReply={() => setReplyTo(r)}
                onHandled={() => handled.mutate(r.id)}
              />
            ))
          )}
        </div>
      </div>

      <ReplyDialog r={replyTo} onClose={() => setReplyTo(null)} onSaved={() => { setReplyTo(null); done('Reply saved'); }} />
      <RejectDialog r={rejecting} busy={moderate.isPending} onClose={() => setRejecting(null)} onReject={(reason) => rejecting && moderate.mutate({ id: rejecting.id, action: 'REJECT', reason })} />
    </div>
  );
}

function Kpi({ label, value, tone, onClick }: { label: string; value: number | string; tone?: 'amber' | 'red'; onClick?: () => void }) {
  const C = onClick ? 'button' : 'div';
  return (
    <C type={onClick ? 'button' : undefined} onClick={onClick} className={cn('rounded-xl bg-surface-2/60 px-3 py-2 text-left', onClick && 'transition hover:bg-surface-2')}>
      <span className={cn('block text-[1.35rem] font-semibold tabular', tone === 'red' && 'text-danger', tone === 'amber' && 'text-warning')}>{value}</span>
      <span className="text-[11.5px] text-fg-muted">{label}</span>
    </C>
  );
}

function ReviewCard({ r, highlight, manage, busy, onApprove, onHide, onRestore, onReject, onReply, onHandled }: { r: ReviewDTO; highlight: boolean; manage: boolean; busy: boolean; onApprove: () => void; onHide: () => void; onRestore: () => void; onReject: () => void; onReply: () => void; onHandled: () => void }) {
  const low = r.rating <= 3;
  const cats = REVIEW_CATEGORIES.filter((c) => r.ratings[c.key]);
  const phone = r.guest.phone;
  return (
    <article id={`rv-${r.id}`} className={cn('rounded-2xl border p-4 transition sm:p-5', highlight ? 'border-fg ring-2 ring-fg/20' : low && !r.handledAt ? 'border-danger/40 bg-danger/[0.03]' : 'border-line')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Stars value={r.rating} size="size-[18px]" />
          <span className="text-[13px] font-medium">{STAR_WORDS[r.rating]}</span>
          {(r.allowPublic || r.status === 'REJECTED' || r.status === 'HIDDEN') && <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>}
          {r.allowPublic ? <span className="inline-flex items-center gap-1 text-[11.5px] text-fg-muted"><Globe className="size-3.5" /> May be published</span> : <span className="inline-flex items-center gap-1 text-[11.5px] text-fg-muted"><Lock className="size-3.5" /> Private</span>}
          {low && (r.handledAt ? <Pill tone="neutral">Dealt with</Pill> : <Pill tone="red">Call the guest</Pill>)}
        </div>
        <span className="text-[12px] text-fg-subtle" title={r.createdAt}>{ago(r.createdAt)} · {REVIEW_SOURCE_LABEL[r.source]}</span>
      </div>

      {r.title && <p className="mt-3 font-serif text-[1.15rem] leading-snug">{r.title}</p>}
      {r.comment ? <p className="mt-1.5 whitespace-pre-line text-[14px] leading-relaxed">{r.comment}</p> : <p className="mt-2 text-[13px] italic text-fg-subtle">No words — stars only.</p>}

      {(cats.length > 0 || r.wouldRecommend != null) && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {cats.map((c) => (
            <span key={c.key} className={cn('rounded-full px-2.5 py-1 text-[11.5px]', (r.ratings[c.key] ?? 5) <= 2 ? 'bg-danger/10 text-danger' : 'bg-surface-2')}>
              {c.label} <b>{r.ratings[c.key]}</b>
            </span>
          ))}
          {r.wouldRecommend != null && <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px]', r.wouldRecommend ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning')}><ThumbsUp className="size-3" /> {r.wouldRecommend ? 'Would recommend' : 'Would not recommend yet'}</span>}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-fg-muted">
        <span><b className="text-fg">{r.guest.name}</b>{r.allowPublic && r.displayName ? ` (shown as ${r.displayName})` : ''}</span>
        <Link href={`/reservations/${r.reservation.id}`} className="underline-offset-2 hover:underline">{r.reservation.code}</Link>
        <span>{dateRange(r.reservation.arrival, r.reservation.departure)}{r.reservation.room ? ` · ${r.reservation.room}` : ''}</span>
        {(r.comingFrom || r.guest.country) && <span>From {r.comingFrom ?? country(r.guest.country!)}</span>}
        {r.travelType && <span>{TRAVEL_TYPE_LABEL[r.travelType]}</span>}
      </div>

      {r.rejectionReason && r.status === 'REJECTED' && <p className="mt-3 rounded-lg bg-danger/5 px-3 py-2 text-[12.5px]">Rejected{r.moderatedBy ? ` by ${r.moderatedBy}` : ''}: {r.rejectionReason}</p>}
      {r.reply && (
        <div className="mt-3 rounded-xl border-l-2 border-[#D76E1B] bg-surface-2/60 px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Hotel’s public reply{r.repliedBy ? ` · ${r.repliedBy}` : ''}</p>
          <p className="mt-1 whitespace-pre-line text-[13px]">{r.reply}</p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {manage && r.status === 'PENDING' && r.allowPublic && <Button size="sm" variant="dark" icon={<Check className="size-3.5" />} disabled={busy} onClick={onApprove}>Approve & publish</Button>}
        {manage && r.status === 'APPROVED' && r.allowPublic && <Button size="sm" variant="secondary" icon={<EyeOff className="size-3.5" />} disabled={busy} onClick={onHide}>Hide from website</Button>}
        {manage && r.status === 'PENDING' && r.allowPublic && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} disabled={busy} onClick={onReject}>Reject</Button>}
        {manage && (r.status === 'REJECTED' || r.status === 'HIDDEN') && <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} disabled={busy} onClick={onRestore}>Back to “To approve”</Button>}
        {manage && r.allowPublic && <Button size="sm" variant="ghost" icon={<MessageSquareReply className="size-3.5" />} onClick={onReply}>{r.reply ? 'Edit reply' : 'Reply publicly'}</Button>}
        <span className="ml-auto flex flex-wrap gap-2">
          {phone && <a href={`tel:${phone}`}><Button size="sm" variant="ghost" icon={<Phone className="size-3.5" />}>Call</Button></a>}
          {phone && <a href={whatsappLink(phone, `Hello ${r.guest.name.split(' ')[0]}, thank you for rating your stay at Reberon.`)} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" icon={<MessageCircle className="size-3.5" />}>WhatsApp</Button></a>}
          {manage && low && !r.handledAt && <Button size="sm" variant="secondary" icon={<Check className="size-3.5" />} disabled={busy} onClick={onHandled}>Dealt with</Button>}
        </span>
      </div>
    </article>
  );
}

function ReplyDialog({ r, onClose, onSaved }: { r: ReviewDTO | null; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState('');
  useEffect(() => setText(r?.reply ?? ''), [r]);
  const save = useMutation({ mutationFn: () => post(`/reviews/${r!.id}/reply`, { reply: text }), onSuccess: onSaved, onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save') });
  const first = r?.displayName?.split(' ')[0] ?? r?.guest.name.split(' ')[0] ?? '';
  return (
    <Dialog
      open={!!r}
      onClose={onClose}
      title="Reply publicly"
      description="Shown under the review on the website, signed by the hotel. Thank them, answer the point they raised, and never share booking details."
      footer={
        <div className="flex w-full items-center gap-2">
          {r?.reply && <Button variant="ghost" onClick={() => { setText(''); }}>Clear</Button>}
          <span className="ml-auto" />
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="dark" loading={save.isPending} disabled={text === (r?.reply ?? '')} onClick={() => save.mutate()}>{!text.trim() && r?.reply ? 'Remove reply' : 'Save reply'}</Button>
        </div>
      }
    >
      {r && (
        <div className="grid gap-3">
          <div className="rounded-xl bg-surface-2/60 px-3 py-2 text-[13px]">
            <Stars value={r.rating} /> {r.title && <b className="ml-1">{r.title}</b>}
            {r.comment && <p className="mt-1 line-clamp-4 text-fg-muted">{r.comment}</p>}
          </div>
          <TextArea label="Your reply" rows={6} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={`Thank you, ${first}! …`} />
        </div>
      )}
    </Dialog>
  );
}

function RejectDialog({ r, busy, onClose, onReject }: { r: ReviewDTO | null; busy: boolean; onClose: () => void; onReject: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  useEffect(() => setReason(''), [r]);
  return (
    <Dialog
      open={!!r}
      onClose={onClose}
      size="sm"
      title="Reject this review?"
      description="It stays in the House but never goes on the website. Only staff see the reason. Low scores are not a reason to reject — answer them instead."
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={() => onReject(reason.trim())}>Reject</Button>
        </div>
      }
    >
      <div className="grid gap-2">
        <div className="flex flex-wrap gap-1.5">
          {['Offensive language', 'Personal details of staff or guests', 'Not about the stay', 'Spam or advertising'].map((x) => (
            <button key={x} type="button" onClick={() => setReason(x)} className={cn('rounded-full border px-2.5 py-1 text-[12px]', reason === x ? 'border-fg bg-fg text-bg' : 'border-line hover:border-fg/40')}>{x}</button>
          ))}
        </div>
        <TextArea label="Reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </div>
    </Dialog>
  );
}
