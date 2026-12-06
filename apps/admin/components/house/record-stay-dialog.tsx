'use client';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { History } from 'lucide-react';
import type { DeskStayDTO } from '@reberon/contracts';
import { ApiError, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { money } from '@/lib/money';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { TextInput } from '@/components/ui/field';

/** "YYYY-MM-DDTHH:mm" in Kampala (UTC+3 all year). */
const kLocal = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 16);
const fromKLocal = (v: string) => `${v}:00+03:00`;

/**
 * The guest came, stayed and left, but nobody pressed Check In / Check Out — usually
 * because the booking was typed in after they arrived. Records both in one step.
 */
export function RecordStayDialog({ stay, open, onClose, onDone }: { stay: DeskStayDTO | null; open: boolean; onClose: () => void; onDone: () => void }) {
  const can = useCan();
  const [inAt, setInAt] = useState('');
  const [outAt, setOutAt] = useState('');
  const [note, setNote] = useState('');
  const [writeOff, setWriteOff] = useState('');
  useEffect(() => {
    if (!stay || !open) return;
    const now = new Date();
    const dep = new Date(`${stay.departure}T11:00:00+03:00`);
    const out = dep < now ? dep : now;
    let arr = new Date(`${stay.arrival}T14:00:00+03:00`);
    if (arr >= out) arr = new Date(out.getTime() - 3600_000);
    setInAt(kLocal(arr));
    setOutAt(kLocal(out));
    setNote('');
    setWriteOff('');
  }, [stay, open]);

  const balance = stay ? BigInt(stay.balanceMinor) : 0n;
  const canWriteOff = can('payments:refund');
  const save = useMutation({
    mutationFn: () =>
      post(`/desk/reservations/${stay!.id}/record-stay`, {
        checkedInAt: fromKLocal(inAt),
        checkedOutAt: fromKLocal(outAt),
        note: note.trim() || undefined,
        writeOffReason: balance > 0n && writeOff.trim() ? writeOff.trim() : undefined,
      }),
    onSuccess: () => {
      toast.success(`${stay?.guest.name}'s stay is recorded`, { description: 'Checked in and out, rooms released, final bill issued.' });
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not record the stay'),
  });
  const blocked = balance > 0n && !(canWriteOff && writeOff.trim().length >= 3);
  const rooms = stay?.rooms.flatMap((r) => r.assigned.map((a) => a.number)) ?? [];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Guest already left — record the stay"
      description={stay ? `${stay.code} · ${stay.guest.name} · booked ${stay.arrival} → ${stay.departure}${rooms.length ? ` · room${rooms.length > 1 ? 's' : ''} ${rooms.join(', ')}` : ''}` : undefined}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<History className="size-4" />} loading={save.isPending} disabled={!inAt || !outAt || blocked} onClick={() => save.mutate()}>
            Record stay
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 text-[13px]">
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-fg-muted">
          Use this when the guest stayed but was never checked in on the system. It checks them in and out at the times below, keeps the nights charged, releases the rooms and closes the bill. A no-show is only for a guest who never came.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput type="datetime-local" label="Arrived (Kampala time)" value={inAt} max={outAt} onChange={(e) => setInAt(e.target.value)} />
          <TextInput type="datetime-local" label="Left (Kampala time)" value={outAt} min={inAt} max={kLocal(new Date())} onChange={(e) => setOutAt(e.target.value)} />
        </div>
        {balance > 0n ? (
          <div className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2">
            <p className="font-semibold text-danger">{money(stay!.balanceMinor, stay!.currency)} is still owed.</p>
            <p className="text-fg-muted">Take the balance with <b>Folio / Pay</b> first{canWriteOff ? ', or write it off below with a reason.' : '. Only the owner or a manager can write it off.'}</p>
            {canWriteOff && <TextInput wrapClassName="mt-2" label="Write off the balance — reason" value={writeOff} onChange={(e) => setWriteOff(e.target.value)} placeholder="e.g. agreed discount with the manager" />}
          </div>
        ) : (
          <p className="text-success">The bill is fully paid.</p>
        )}
        <TextInput label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Booking entered after arrival; checked in/out recorded late" />
      </div>
    </Dialog>
  );
}
