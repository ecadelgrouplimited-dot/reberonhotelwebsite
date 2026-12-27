/**
 * Saving a file, the same way from every Export button.
 *
 * - The browser: the usual download, or with `ask` its own "Save as" window (Chrome and Edge).
 * - The House Desktop (bridge.ts takes the click): the filing folder, or with `ask` the system's
 *   Save window; either way it says where the file went.
 */
export const IS_DESKTOP = !!process.env.NEXT_PUBLIC_DESKTOP;

type Picker = (o: { suggestedName: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ name: string; createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>;
const picker = () => (typeof window === 'undefined' ? undefined : (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker);
/** Can this computer ask where to put a file? */
export const canAskWhere = () => IS_DESKTOP || !!picker();

export type SaveMode = { ask?: boolean; openNow?: boolean };
/** 'saved' with the chosen name, 'cancelled', or 'downloaded' (the desktop reports for itself). */
export async function saveFile(blob: Blob, name: string, mode: SaveMode = {}): Promise<{ how: 'saved' | 'cancelled' | 'downloaded'; name: string }> {
  const pick = picker();
  if (mode.ask && !IS_DESKTOP && pick) {
    try {
      const ext = name.slice(name.lastIndexOf('.'));
      const handle = await pick.call(window, { suggestedName: name, types: [{ description: ext.slice(1).toUpperCase(), accept: { [blob.type.split(';')[0] || 'application/octet-stream']: [ext] } }] });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return { how: 'saved', name: handle.name };
    } catch (e) {
      if ((e as Error).name === 'AbortError') return { how: 'cancelled', name };
      // Not allowed here: fall back to a normal download.
      if (!['SecurityError', 'NotAllowedError'].includes((e as Error).name)) throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  if (mode.openNow) a.dataset.openNow = '1';
  if (mode.ask) a.dataset.ask = '1';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { how: 'downloaded', name };
}
