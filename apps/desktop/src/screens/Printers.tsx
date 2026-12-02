/**
 * This computer → Printers: receipt and kitchen printers, the cash drawer, and what prints by
 * itself. Saved on this computer (each till has its own printers).
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Banknote, Plus, Printer as PrinterIcon, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { native, type PrintSettings, type PrinterCfg, type PrinterTarget } from '../native';
import { forgetPrintSettings } from '../counter';

const input = 'h-9 w-full rounded-md border border-line bg-[var(--bg)] px-3 text-sm';
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

function blank(n: number): PrinterCfg {
  return { id: newId(), name: n === 0 ? 'Receipt printer' : `Printer ${n + 1}`, target: { kind: 'network', host: '', port: 9100 }, paper: 'mm80', receipts: n === 0, tickets: n > 0, stations: [], drawer: n === 0, logo: true, ticketCopies: 1 };
}

function Check({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-[12px] text-fg-muted">{hint}</span>}
      </span>
    </label>
  );
}

function PrinterEditor({ p, onChange, onRemove, systemPrinters, devices, stations }: { p: PrinterCfg; onChange: (p: PrinterCfg) => void; onRemove: () => void; systemPrinters: string[]; devices: string[]; stations: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const set = (patch: Partial<PrinterCfg>) => onChange({ ...p, ...patch });
  const setTarget = (t: PrinterTarget) => set({ target: t });
  const test = async (drawer: boolean) => {
    setBusy(drawer ? 'drawer' : 'page');
    try {
      await native.printTest(p, drawer);
      toast.success(drawer ? `Test page sent to ${p.name} — the drawer should open` : `Test page sent to ${p.name}`);
    } catch (e) {
      toast.error(String(e), { duration: 12_000 });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="rounded-lg border border-line p-4">
      <div className="flex items-center gap-2">
        <PrinterIcon className="size-4 text-fg-subtle" />
        <input className={`${input} max-w-xs font-medium`} value={p.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} aria-label="Printer name" />
        <span className="flex-1" />
        <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={onRemove}>
          Remove
        </Button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[180px_1fr]">
        <label className="text-sm">
          Connected by
          <select
            className={input}
            value={p.target.kind}
            onChange={(e) => {
              const k = e.target.value as PrinterTarget['kind'];
              setTarget(k === 'network' ? { kind: 'network', host: '', port: 9100 } : k === 'device' ? { kind: 'device', path: devices[0] ?? '' } : { kind: 'cups', queue: systemPrinters[0] ?? '' });
            }}
          >
            <option value="network">Network</option>
            <option value="cups">Installed printer</option>
            <option value="device">USB or serial port</option>
          </select>
        </label>
        {p.target.kind === 'network' && (
          <div className="grid grid-cols-[1fr_90px] gap-2">
            <label className="text-sm">
              Address
              <input className={`${input} font-mono`} placeholder="192.168.1.50" value={p.target.host} onChange={(e) => setTarget({ kind: 'network', host: e.target.value.trim(), port: (p.target as { port: number }).port })} />
            </label>
            <label className="text-sm">
              Port
              <input className={`${input} font-mono`} inputMode="numeric" value={p.target.port} onChange={(e) => setTarget({ kind: 'network', host: (p.target as { host: string }).host, port: Number(e.target.value.replace(/\D/g, '')) || 9100 })} />
            </label>
          </div>
        )}
        {p.target.kind === 'cups' && (
          <label className="text-sm">
            Printer
            <select className={input} value={p.target.queue} onChange={(e) => setTarget({ kind: 'cups', queue: e.target.value })}>
              {!systemPrinters.length && <option value="">No printers installed on this computer</option>}
              {systemPrinters.map((q) => (
                <option key={q}>{q}</option>
              ))}
            </select>
          </label>
        )}
        {p.target.kind === 'device' && (
          <label className="text-sm">
            Port
            <input className={`${input} font-mono`} list={`dev-${p.id}`} placeholder="/dev/usb/lp0" value={p.target.path} onChange={(e) => setTarget({ kind: 'device', path: e.target.value.trim() })} />
            <datalist id={`dev-${p.id}`}>
              {devices.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
            <span className="text-[12px] text-fg-muted">{devices.length ? `Found: ${devices.join(', ')}` : 'No USB printer found. On Windows, choose “Installed printer”.'}</span>
          </label>
        )}
        <label className="text-sm">
          Paper
          <select className={input} value={p.paper} onChange={(e) => set({ paper: e.target.value as PrinterCfg['paper'] })}>
            <option value="mm80">80 mm</option>
            <option value="mm58">58 mm</option>
          </select>
        </label>
        <div className="grid gap-2 pt-1">
          <Check on={p.receipts} set={(v) => set({ receipts: v })} label="Prints bills and receipts" />
          <Check on={p.tickets} set={(v) => set({ tickets: v })} label="Prints kitchen and bar tickets" />
          {p.tickets && (
            <div className="ml-6 grid gap-2 sm:grid-cols-[1fr_120px]">
              <label className="text-[13px]">
                For stations <span className="text-fg-muted">(empty = every station)</span>
                <input className={input} list={`st-${p.id}`} placeholder={stations.join(', ') || 'Kitchen, Bar'} value={p.stations.join(', ')} onChange={(e) => set({ stations: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                <datalist id={`st-${p.id}`}>
                  {stations.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </label>
              <label className="text-[13px]">
                Copies
                <input className={input} type="number" min={1} max={5} value={p.ticketCopies} onChange={(e) => set({ ticketCopies: Math.min(5, Math.max(1, Number(e.target.value) || 1)) })} />
              </label>
            </div>
          )}
          <Check on={p.drawer} set={(v) => set({ drawer: v })} label="The cash drawer is plugged into this printer" />
          <Check on={p.logo} set={(v) => set({ logo: v })} label="Print the hotel’s logo on receipts" />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button size="sm" icon={<PrinterIcon className="size-3.5" />} loading={busy === 'page'} onClick={() => void test(false)}>
          Print a test page
        </Button>
        {p.drawer && (
          <Button size="sm" icon={<Banknote className="size-3.5" />} loading={busy === 'drawer'} onClick={() => void test(true)}>
            Test the drawer
          </Button>
        )}
      </div>
    </div>
  );
}

export function PrintersCard() {
  const [s, setS] = useState<PrintSettings | null>(null);
  const [saved, setSaved] = useState('');
  const [sys, setSys] = useState<{ systemPrinters: string[]; devices: string[] }>({ systemPrinters: [], devices: [] });
  const [stations, setStations] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void native.printersGet().then((r) => {
      setS(r.settings);
      setSaved(JSON.stringify(r.settings));
      setSys({ systemPrinters: r.systemPrinters, devices: r.devices });
    });
    // The outlets' stations, to route kitchen tickets (only when signed in).
    void fetch('/v1/admin/pos/outlets')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { name: string; deviceStation?: string | null }[]) => setStations([...new Set((Array.isArray(rows) ? rows : []).map((o) => o.deviceStation || o.name).filter(Boolean))]))
      .catch(() => undefined);
  }, []);

  if (!s) return null;
  const dirty = JSON.stringify(s) !== saved;
  const save = async () => {
    setBusy(true);
    try {
      await native.printersSave(s);
      forgetPrintSettings();
      window.dispatchEvent(new Event('rb:printers-saved'));
      setSaved(JSON.stringify(s));
      toast.success('Printers saved for this computer');
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <PrinterIcon className="size-4" /> Receipt printers and cash drawer
      </h2>
      <p className="mb-4 text-[12.5px] text-fg-muted">
        Thermal (ESC/POS) printers on this computer. Bills, receipts and kitchen tickets print on them with no dialog; everything else still uses the print window. Every opening of the cash drawer is recorded in the audit log — offline too.
      </p>
      <div className="grid gap-3">
        {s.printers.map((p, i) => (
          <PrinterEditor
            key={p.id}
            p={p}
            systemPrinters={sys.systemPrinters}
            devices={sys.devices}
            stations={stations}
            onChange={(np) => setS({ ...s, printers: s.printers.map((x, j) => (j === i ? np : x)) })}
            onRemove={() => setS({ ...s, printers: s.printers.filter((_, j) => j !== i) })}
          />
        ))}
        <div>
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setS({ ...s, printers: [...s.printers, blank(s.printers.length)] })}>
            Add a printer
          </Button>
        </div>
      </div>
      {s.printers.length > 0 && (
        <div className="mt-4 grid gap-2 border-t border-line pt-4">
          <Check on={s.autoTickets} set={(v) => setS({ ...s, autoTickets: v })} label="Print kitchen and bar tickets by themselves" hint="When an order is opened, or items are added to it." />
          <Check on={s.receiptOnSettle} set={(v) => setS({ ...s, receiptOnSettle: v })} label="Print the receipt when a bill is paid" />
          <Check on={s.drawerOnCash} set={(v) => setS({ ...s, drawerOnCash: v })} label="Open the cash drawer when a bill is paid in cash" hint="Offline too — the printer is on this computer." />
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button size="sm" variant="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>
          Save printers
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setS(JSON.parse(saved))}>
            Undo changes
          </Button>
        )}
      </div>
    </section>
  );
}
