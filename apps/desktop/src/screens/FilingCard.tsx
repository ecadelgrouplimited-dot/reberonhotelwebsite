/** This computer → Saving files: where downloads and PDF copies of printed documents go. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FolderOpen } from 'lucide-react';
import { open as pickFolder } from '@tauri-apps/plugin-dialog';
import { Button } from '@/components/ui/button';
import { native } from '../native';
import { forgetFiling, KINDS } from '../filing';

type Filing = { on: boolean; folder: string; custom: boolean; byMonth: boolean; kinds: string[] };

export function FilingCard() {
  const [f, setF] = useState<Filing | null>(null);
  const read = () => void native.filingGet().then(setF);
  useEffect(read, []);
  if (!f) return null;

  const save = async (next: Partial<Omit<Filing, 'folder'>> & { folder?: string | null }) => {
    const merged = { ...f, ...next };
    try {
      await native.filingSet({ on: merged.on, folder: next.folder === undefined ? (f.custom ? f.folder : null) : next.folder, byMonth: merged.byMonth, kinds: merged.kinds });
      forgetFiling();
      read();
    } catch (e) {
      toast.error(String(e));
    }
  };
  const toggleKind = (k: string, on: boolean) => void save({ kinds: on ? [...new Set([...f.kinds, k])] : f.kinds.filter((x) => x !== k) });

  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <FolderOpen className="size-4" /> Saving files
      </h2>
      <p className="mb-3 text-[12.5px] text-fg-muted">Files are named for you — “Receipt RCT-2026-00148.pdf”, “Occupancy report 2026-12-02 14.05.pdf” — and never overwrite each other.</p>

      <div className="rounded-lg border border-line bg-[var(--bg)] px-3 py-2 font-mono text-[12.5px]">{f.folder}</div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void native.openSaved('').catch((e) => toast.error(String(e)))}>
          Open the folder
        </Button>
        <Button
          size="sm"
          onClick={async () => {
            const picked = await pickFolder({ directory: true, title: 'Where should The House save files?' });
            if (typeof picked === 'string') await save({ folder: picked });
          }}
        >
          Change…
        </Button>
        {f.custom && (
          <Button size="sm" variant="ghost" onClick={() => void save({ folder: null })}>
            Back to Documents › Reberon
          </Button>
        )}
      </div>

      <div className="mt-4 grid gap-2">
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={f.on} onChange={(e) => void save({ on: e.target.checked })} />
          <span>
            Save downloads and exports here without asking
            <span className="block text-[12px] text-fg-muted">Into a folder named after the screen they came from (Reservations, Reports, Guests…). Off: you choose where, each time.</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={f.byMonth} onChange={(e) => void save({ byMonth: e.target.checked })} />
          <span>Sort into a folder per month (Receipts › 2026-12)</span>
        </label>
      </div>

      <p className="mt-4 text-sm font-medium">Keep a PDF of everything printed</p>
      <p className="text-[12px] text-fg-muted">Each time one of these is printed — on paper or the receipt printer — a PDF copy is saved here too.</p>
      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {KINDS.map((k) => (
          <label key={k.key} className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={f.kinds.includes(k.key)} onChange={(e) => toggleKind(k.key, e.target.checked)} />
            {k.label}
            <span className="text-[12px] text-fg-subtle">› {k.folder || 'its own folder'}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
