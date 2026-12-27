/** This computer → Backups of the offline store. */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { native } from '../native';

const when = (s: string) => (s ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s)) : '—');
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

export function BackupsCard() {
  const [rows, setRows] = useState<{ name: string; bytes: number; madeAt: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const confirm = useConfirm();
  const read = useCallback(() => void native.backupsList().then(setRows).catch(() => undefined), []);
  useEffect(read, [read]);
  const run = async (key: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await f();
      if (ok) toast.success(ok);
      read();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <Archive className="size-4" /> Backups of the offline store
      </h2>
      <p className="mb-3 text-[12.5px] text-fg-muted">
        Made every 6 hours, encrypted like the store itself; the newest 10 are kept. Restoring keeps every change still waiting to be sent. A backup opens only on this computer.
      </p>
      <Button size="sm" loading={busy === 'now'} onClick={() => void run('now', native.backupNow, 'Backup made')}>
        Back up now
      </Button>
      {rows.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {rows.map((r) => (
            <li key={r.name} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="flex-1">
                {when(r.madeAt)} <span className="text-fg-subtle">· {mb(r.bytes)}</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => void run(`x-${r.name}`, async () => toast.success('Backup copied', { description: await native.backupExport(r.name), duration: 12_000 }))}>
                Copy to Documents
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={busy === `r-${r.name}`}
                onClick={async () => {
                  if (!(await confirm({ title: 'Restore this backup?', body: `The offline copy goes back to ${when(r.madeAt)}. Changes still waiting to be sent are kept. A backup of the current store is made first.`, confirm: 'Restore' }))) return;
                  await run(`r-${r.name}`, () => native.backupRestore(r.name), 'Restored — reloading');
                  setTimeout(() => location.reload(), 800);
                }}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
