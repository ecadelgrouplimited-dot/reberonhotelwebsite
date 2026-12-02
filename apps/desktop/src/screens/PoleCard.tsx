/** This computer → Customer pole display: the small LED / VFD display on the back of a POS terminal. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Gauge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { native, type PoleSettings } from '../native';

const input = 'block h-9 w-full rounded-md border border-line bg-[var(--bg)] px-3 text-sm';

export function PoleCard() {
  const [s, setS] = useState<PoleSettings | null>(null);
  const [ports, setPorts] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void native.poleGet().then((r) => {
      setS(r.settings);
      setPorts(r.ports);
    });
  }, []);
  if (!s) return null;
  const run = async (key: string, f: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await f();
      toast.success(ok);
    } catch (e) {
      toast.error(String(e), { duration: 12_000 });
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <Gauge className="size-4" /> Customer pole display
      </h2>
      <p className="mb-3 text-[12.5px] text-fg-muted">
        The small display facing the guest on many POS terminals (a red LED number, or two lines of text). It shows the total as the bill is rung up, the cash given, and the change.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm">
          Port
          <input className={`${input} font-mono`} list="rb-com-ports" value={s.port} onChange={(e) => setS({ ...s, port: e.target.value.trim() })} />
          <datalist id="rb-com-ports">
            {ports.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <span className="text-[12px] text-fg-muted">{ports.length ? `Found: ${ports.join(', ')}` : 'No serial ports found.'}</span>
        </label>
        <label className="text-sm">
          Speed
          <select className={input} value={s.baud} onChange={(e) => setS({ ...s, baud: Number(e.target.value) })}>
            {[2400, 9600, 4800, 19200, 1200, 38400, 57600, 115200].map((b) => (
              <option key={b} value={b}>
                {b} baud{b === 2400 ? ' (most LED displays)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Kind
          <select className={input} value={s.kind} onChange={(e) => setS({ ...s, kind: e.target.value as PoleSettings['kind'] })}>
            <option value="led8">Number display (LED, 8 digits)</option>
            <option value="vfd">Text display (2 lines)</option>
          </select>
        </label>
      </div>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
        Use the customer pole display on this computer
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" loading={busy === 'test'} onClick={() => void run('test', () => native.poleTest(s), 'Sent — the display should show 8888.88 (or a test line)')}>
          Test
        </Button>
        <Button size="sm" variant="primary" loading={busy === 'save'} onClick={() => void run('save', () => native.poleSave(s), 'Saved')}>
          Save
        </Button>
      </div>
      <p className="mt-2 text-[12px] text-fg-muted">Nothing on the display? Try the other COM ports and 9600 baud — the terminal’s manual or its “LED” test tool says which one it uses.</p>
    </section>
  );
}
