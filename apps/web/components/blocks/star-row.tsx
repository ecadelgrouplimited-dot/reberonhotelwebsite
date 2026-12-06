import { Star } from 'lucide-react';
import { cn } from '@/lib/cn';

/** Stars with partial fill (4.3 shows a third of the fifth star). */
export function StarRow({ value, className, size = 'size-4' }: { value: number; className?: string; size?: string }) {
  return (
    <span className={cn('inline-flex gap-0.5', className)} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = Math.max(0, Math.min(1, value - n + 1));
        return (
          <span key={n} className={cn('relative inline-block', size)}>
            <Star className={cn('absolute inset-0', size, 'text-current opacity-25')} strokeWidth={1.5} />
            {fill > 0 && (
              <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                <Star className={cn(size, 'fill-[var(--accent)] text-[var(--accent)]')} strokeWidth={1.5} />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}
