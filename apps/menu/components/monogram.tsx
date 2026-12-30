import { MONOGRAM_PATHS } from './monogram-paths';

/** The Reberon "RH" monogram, drawn in the current text colour. */
export function Monogram({ className, title = 'Reberon Hotel' }: { className?: string; title?: string }) {
  return (
    <svg viewBox="214 65 168 160" className={className} role="img" aria-label={title} fill="currentColor">
      {MONOGRAM_PATHS.map((d) => (
        <path key={d.slice(0, 24)} d={d} />
      ))}
    </svg>
  );
}
