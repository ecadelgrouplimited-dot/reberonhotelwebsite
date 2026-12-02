/** This computer → Customer display: the guest-facing screen at the till or front desk. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { MonitorSmartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { native, type DesktopInfo } from '../native';

export function DisplayCard({ info, onChange }: { info: DesktopInfo; onChange: () => void }) {
  const [monitors, setMonitors] = useState<{ name: string; width: number; height: number; main: boolean }[]>([]);
  const [pick, setPick] = useState<string>('');
  useEffect(() => {
    void native.displayMonitors().then((m) => {
      setMonitors(m);
      setPick(info.displayMonitor ?? m.find((x) => !x.main)?.name ?? m[0]?.name ?? '');
    });
  }, [info.displayMonitor]);
  const one = monitors.length <= 1;
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <MonitorSmartphone className="size-4" /> Customer display
      </h2>
      <p className="mb-3 text-[12.5px] text-fg-muted">
        A screen facing the guest: the bill as it’s rung up, the amount due and their change, then a thank-you. It shows nothing else from The House.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          Show it on
          <select className="block h-9 min-w-64 rounded-md border border-line bg-[var(--bg)] px-3 text-sm" value={pick} onChange={(e) => setPick(e.target.value)}>
            {monitors.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name} · {m.width}×{m.height}
                {m.main ? ' (The House is here)' : ''}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="primary" onClick={() => void native.displayOpen(pick || null).then(onChange).catch((e) => toast.error(String(e)))}>
          Open the display
        </Button>
        <Button size="sm" onClick={() => void native.displayClose()}>
          Close it
        </Button>
      </div>
      {one && <p className="mt-2 text-[12px] text-warning">Only one screen is connected — the display opens as a window so you can try it. Plug in the guest-facing screen for full screen.</p>}
      <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-[var(--accent)]"
          checked={info.displayAuto}
          onChange={(e) => void native.displayAuto(e.target.checked).then(onChange)}
        />
        <span>
          Open it when The House starts
          <span className="block text-[12px] text-fg-muted">On the screen chosen above.</span>
        </span>
      </label>
    </section>
  );
}
