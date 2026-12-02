'use client';

import { useState } from 'react';
import { Barcode, Camera, Plus, X } from 'lucide-react';
import { zBarcodeCode } from '@reberon/contracts';
import { scanBeep, useBarcodeScanner } from '@/lib/barcode-scan';
import { Button } from './button';
import { CameraScanDialog, cameraScanAvailable } from './camera-scan';

export interface BarcodeRow {
  code: string;
  packQuantity: number;
  label: string | null;
}

/**
 * Barcodes on a product: scan (USB scanner or camera) or type them. A scanner types into the
 * box and presses Enter, which adds the code. `withPack` shows "units per scan" for stock items
 * (the crate's own barcode = 24).
 */
export function BarcodeField({
  value,
  onChange,
  withPack = false,
  inherited = [],
  inheritedNote,
  takenBy,
  intercept,
  label = 'Barcodes',
  hint,
}: {
  value: BarcodeRow[];
  onChange: (next: BarcodeRow[]) => void;
  withPack?: boolean;
  /** Read-only codes that also work for this item (a menu item's stock item barcodes) */
  inherited?: BarcodeRow[];
  inheritedNote?: string;
  /** Name of another product already using the code, if any (checked before the server does) */
  takenBy?: (code: string) => string | null;
  /** Handle a code some other way (link the product it belongs to); true = done */
  intercept?: (code: string) => boolean;
  label?: string;
  hint?: string;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);

  const add = (raw: string) => {
    const r = zBarcodeCode.safeParse(raw);
    if (!r.success) {
      scanBeep('error');
      setError(r.error.issues[0]?.message ?? 'That is not a barcode');
      return false;
    }
    const code = r.data;
    if (value.some((b) => b.code === code) || inherited.some((b) => b.code === code)) {
      scanBeep('unknown');
      setError(`${code} is already here`);
      setDraft('');
      return false;
    }
    if (intercept?.(code)) {
      scanBeep('ok');
      setDraft('');
      setError(null);
      return true;
    }
    const other = takenBy?.(code);
    if (other) {
      scanBeep('error');
      setError(`${code} is already on ${other}`);
      return false;
    }
    scanBeep('ok');
    onChange([...value, { code, packQuantity: 1, label: null }]);
    setDraft('');
    setError(null);
    return true;
  };

  // A scan anywhere in the form (the Name box, say) lands here, not in that box.
  useBarcodeScanner((code) => add(code));

  const update = (code: string, patch: Partial<BarcodeRow>) =>
    onChange(value.map((b) => (b.code === code ? { ...b, ...patch } : b)));

  return (
    <div className="grid gap-1.5">
      <span className="text-[12px] font-medium text-fg">{label}</span>
      <div className="flex gap-1.5" data-scan-field>
        <label className="relative block flex-1">
          <Barcode className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <input
            className="input !min-h-9 pl-8 font-mono text-[13px]"
            placeholder="Scan or type the barcode, then Enter"
            value={draft}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={!!error}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || (e.key === 'Tab' && draft.trim())) {
                e.preventDefault();
                if (draft.trim()) add(draft);
              }
            }}
          />
        </label>
        <Button size="icon" className="!size-9" icon={<Plus className="size-4" />} disabled={!draft.trim()} onClick={() => add(draft)} aria-label="Add barcode" />
        {cameraScanAvailable() && (
          <Button size="icon" className="!size-9" icon={<Camera className="size-4" />} onClick={() => setCamera(true)} aria-label="Scan with the camera" />
        )}
      </div>
      {error ? (
        <p className="text-[11.5px] text-danger">{error}</p>
      ) : (
        hint && <p className="text-[11.5px] text-fg-muted">{hint}</p>
      )}

      {(value.length > 0 || inherited.length > 0) && (
        <ul className="grid gap-1">
          {value.map((b) => (
            <li key={b.code} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12.5px]">
              <span className="font-mono font-semibold tabular">{b.code}</span>
              {withPack && (
                <>
                  <label className="flex items-center gap-1 text-fg-muted">
                    one scan =
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      className="input !min-h-7 w-16 px-1.5 py-0 text-center text-[12.5px]"
                      value={b.packQuantity}
                      onChange={(e) => update(b.code, { packQuantity: Math.max(1, Math.min(10000, Number(e.target.value) || 1)) })}
                    />
                    {b.packQuantity === 1 ? 'unit' : 'units'}
                  </label>
                  <input
                    className="input !min-h-7 min-w-0 flex-1 px-2 py-0 text-[12.5px]"
                    placeholder={b.packQuantity > 1 ? 'e.g. Crate of 24' : 'Note (optional)'}
                    maxLength={60}
                    value={b.label ?? ''}
                    onChange={(e) => update(b.code, { label: e.target.value || null })}
                  />
                </>
              )}
              <button
                type="button"
                className="ml-auto rounded p-1 text-fg-subtle hover:bg-danger/10 hover:text-danger"
                onClick={() => onChange(value.filter((x) => x.code !== b.code))}
                aria-label={`Remove ${b.code}`}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
          {inherited.map((b) => (
            <li key={`i-${b.code}`} className="flex items-center gap-2 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[12.5px] text-fg-muted">
              <span className="font-mono tabular">{b.code}</span>
              {b.packQuantity > 1 && <span>· {b.packQuantity} per scan</span>}
              <span className="ml-auto text-[11px]">{inheritedNote ?? 'from the stock item'}</span>
            </li>
          ))}
        </ul>
      )}

      <CameraScanDialog open={camera} onClose={() => setCamera(false)} onScan={(c) => add(c)} title="Scan the product's barcode" />
    </div>
  );
}
