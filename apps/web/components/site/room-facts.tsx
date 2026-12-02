import { BedDouble, Maximize2, Mountain, Users } from 'lucide-react';
import type { RoomTypeCardDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { cn } from '@/lib/cn';

export function RoomFacts({ room, className }: { room: Pick<RoomTypeCardDTO, 'sleepsAdults' | 'sleepsChildren' | 'bedConfig' | 'sizeSqm' | 'view'>; className?: string }) {
  const facts = [
    { icon: Users, label: `Sleeps ${room.sleepsAdults}${room.sleepsChildren ? ` + ${room.sleepsChildren} child` : ''}` },
    { icon: BedDouble, label: t(room.bedConfig) },
    room.sizeSqm ? { icon: Maximize2, label: `${room.sizeSqm} m²` } : null,
    room.view ? { icon: Mountain, label: t(room.view) } : null,
  ].filter(Boolean) as { icon: typeof Users; label: string }[];
  return (
    <ul className={cn('flex flex-wrap gap-x-5 gap-y-2 text-sm text-fg-muted', className)}>
      {facts.map((f, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <f.icon className="size-4 text-fg-subtle" strokeWidth={1.5} aria-hidden />
          {f.label}
        </li>
      ))}
    </ul>
  );
}
