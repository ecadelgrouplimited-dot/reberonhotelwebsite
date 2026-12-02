/**
 * "No sale": open the cash drawer without a sale — for change, a float check, a correction.
 * Needs a reason and the signed-in person's PIN or password (checked on this computer, offline
 * too). Rust opens the drawer and records it in the audit log through the outbox.
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Banknote, X } from 'lucide-react';
import { native } from './native';

const REASONS = ['Change for a customer', 'Float check', 'Correcting a payment', 'Manager check'];

export function NoSaleButton() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const close = () => {
    setOpen(false);
    setNote('');
    setSecret('');
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await native.drawerNoSale(note, secret);
      toast.success(`Cash drawer opened (${r.printer}) — recorded as a No sale`);
      close();
    } catch (err) {
      setError(String(err));
      setSecret('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="rb-chip" style={{ height: 22 }} title="Open the cash drawer without a sale (No sale)" onClick={() => setOpen(true)}>
        <Banknote className="size-3.5" />
        No sale
      </button>
      <dialog ref={ref} onCancel={close} onClose={() => open && close()} aria-labelledby="rb-nosale-title" className="m-auto w-[min(420px,92vw)] rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/40">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-5 [&>*]:shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="rb-nosale-title" className="text-base font-semibold">
                Open the cash drawer
              </h2>
              <p className="text-[12.5px] text-fg-muted">A No sale is recorded under your name with the reason.</p>
            </div>
            <button type="button" aria-label="Close" className="inline-grid size-7 appearance-none place-items-center rounded hover:bg-surface-2" onClick={close}>
              <X className="size-4" />
            </button>
          </div>
          <label className="text-sm font-medium" htmlFor="rb-nosale-note">
            Why?
          </label>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <button key={r} type="button" className={`inline-flex h-7 appearance-none items-center rounded-full border px-2.5 text-[12px] leading-none ${note === r ? 'border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_12%,transparent)]' : 'border-line'}`} onClick={() => setNote(r)}>
                {r}
              </button>
            ))}
          </div>
          <input id="rb-nosale-note" className="h-9 rounded-md border border-line bg-[var(--bg)] px-3 text-sm" placeholder="Or say why" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <label className="text-sm font-medium" htmlFor="rb-nosale-secret">
            Your PIN or password
          </label>
          <input id="rb-nosale-secret" type="password" autoComplete="current-password" className="h-9 rounded-md border border-line bg-[var(--bg)] px-3 text-sm" value={secret} onChange={(e) => setSecret(e.target.value)} />
          {error && (
            <p role="alert" className="text-[13px] text-danger">
              {error}
            </p>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <button type="button" className="inline-flex h-9 appearance-none items-center rounded-md border border-line px-3 text-sm" onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={busy || note.trim().length < 3 || !secret} className="inline-flex h-9 appearance-none items-center rounded-md bg-[var(--accent)] px-3 text-sm font-medium text-white disabled:opacity-50">
              {busy ? 'Opening…' : 'Open the drawer'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
