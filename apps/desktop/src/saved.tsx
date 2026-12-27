/** "Saved": says exactly where a file went, and lets you open it, find it or keep another copy. */
import { toast } from 'sonner';
import { native } from './native';

const fail = (e: unknown) => void toast.error(String(e));
const link = 'rounded-md border border-current/25 px-2 py-1 text-[12px] font-semibold hover:bg-black/5';

export function showSaved(path: string, o: { id?: string | number; title?: string; brief?: boolean } = {}) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? path;
  const dir = path.slice(0, path.length - name.length - 1);
  const id = o.id ?? `saved-${path}`;
  toast.success(o.title ?? 'Saved', {
    id,
    duration: o.brief ? 8_000 : 30_000,
    description: (
      <div className="grid gap-1.5 pt-0.5" data-saved-path={path}>
        <span className="break-words text-[12.5px] font-semibold">{name}</span>
        <span className="break-all text-[11.5px] opacity-80">in {dir}</span>
        <span className="flex flex-wrap gap-1.5 pt-0.5">
          <button type="button" className={link} onClick={() => void native.openSaved(path).catch(fail)}>Open</button>
          <button type="button" className={link} onClick={() => void native.openSaved(path, true).catch(fail)}>Show in folder</button>
          <button type="button" className={link} onClick={() => void saveCopy(path)}>Save a copy…</button>
        </span>
      </div>
    ),
  });
}

/** Keeps another copy where the person chooses. */
export async function saveCopy(path: string) {
  try {
    const to = await native.copySaved(path);
    if (to !== 'CANCELLED') showSaved(to, { title: 'Copy saved' });
    return to !== 'CANCELLED';
  } catch (e) {
    fail(e);
    return false;
  }
}
