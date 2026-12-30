'use client';
import { useState } from 'react';
import type { OccasionAdminDTO } from '@reberon/contracts';
import { money } from '@/lib/money';
import type { ExportSpec } from '@/lib/export';
import { ExportMenu } from '@/components/ui/export-menu';
import { Empty, Tabs } from '@/components/ui/bits';
import { dayDate } from './shared';

/** The numbers to cook, pour and staff for, day by day. */
export function PlanTab({ o }: { o: OccasionAdminDTO }) {
  const [dayId, setDayId] = useState(o.plan.find((p) => p.reserved)?.dayId ?? o.plan[0]!.dayId);
  const day = o.config.days.find((d) => d.id === dayId) ?? o.config.days[0]!;
  const p = o.plan.find((x) => x.dayId === day.id)!;
  const groups = [...new Set(p.items.map((i) => i.group))];
  const spec = (): ExportSpec => ({
    title: `${o.name}: what to prepare`,
    subtitle: `${day.label}, ${dayDate(day.date)}`,
    meta: [['Guests reserved', String(p.reserved)], ['Walk-ins expected', String(p.walkIns)], ['Plan for', String(p.planFor)]],
    columns: ['Section', 'Item', { label: 'Quantity', kind: 'number' }, { label: 'Value', kind: 'money' }],
    rows: p.items.map((i) => [i.group, i.detail ? `${i.name} (${i.detail})` : i.name, i.qty, { money: i.amountMinor, currency: 'UGX' }]),
    totals: ['Total', '', p.items.reduce((n, i) => n + i.qty, 0), { money: p.expectedMinor, currency: 'UGX' }],
    filename: `reberon-${o.slug}-prepare-${day.date}`,
  });
  return (
    <div className="grid gap-4">
      <div className="flex items-end justify-between gap-3">
        <Tabs className="flex-1" value={day.id} onChange={setDayId} items={o.config.days.map((d) => ({ value: d.id, label: `${d.label}, ${dayDate(d.date)}` }))} />
        <ExportMenu spec={spec} />
      </div>
      <div className="card flex flex-wrap items-baseline gap-x-8 gap-y-2 p-5">
        <div><div className="text-4xl font-semibold tabular">{p.planFor.toLocaleString()}</div><div className="text-[13px] text-fg-muted">guests to plan for</div></div>
        <p className="text-[13.5px] text-fg-muted">
          {p.reserved.toLocaleString()} reserved ({p.reservations} reservation{p.reservations === 1 ? '' : 's'}) + {p.walkIns.toLocaleString()} expected without one.
          {p.capacity !== null && ` Reservations stop at ${p.capacity.toLocaleString()}.`}
          {!p.walkIns && ' Set the walk-ins you expect in Set up, so the kitchen and bar plan for them too.'}
        </p>
      </div>
      {!p.items.length ? (
        <Empty title="Nothing ordered ahead yet" body="What guests pick when they reserve is added up here for the kitchen and the bar." />
      ) : (
        <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => (
            <section key={g} className="card p-4">
              <h3 className="mb-2 text-[13.5px] font-semibold">{g}</h3>
              <ul className="divide-y divide-line">
                {p.items.filter((i) => i.group === g).map((i) => (
                  <li key={`${i.name}|${i.detail}`} className="flex items-baseline gap-3 py-1.5 text-[13.5px]">
                    <b className="w-12 shrink-0 text-right tabular">{i.qty}</b>
                    <span className="min-w-0 flex-1">{i.name}{i.detail && <span className="text-fg-muted"> ({i.detail})</span>}</span>
                    <span className="text-[12px] text-fg-muted tabular">{money(i.amountMinor, 'UGX')}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="text-[12.5px] text-fg-muted">Counts reservations waiting for payment, confirmed and arrived. Cancelled ones are left out. Walk-ins’ orders are not guessed.</p>
    </div>
  );
}
