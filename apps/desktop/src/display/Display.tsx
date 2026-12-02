/**
 * The customer display window: welcome → the bill as it's built → amount due (and change) →
 * thank you → welcome. Large type for across the counter. Reads nothing; only listens.
 */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { emit, listen } from '@tauri-apps/api/event';
import { formatMoney, type Currency } from '@reberon/utils';
import logo from '../../../admin/public/brand/logo-full-dark.png';
import type { DisplayMsg } from './relay';

const money = (m: string, c: string) => formatMoney(BigInt(m), c as Currency).replace(/\.00$/, '');

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <p className="text-[clamp(18px,2.4vw,30px)] text-white/70">
      {new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(now)}
    </p>
  );
}

function Welcome({ hotel }: { hotel: string }) {
  return (
    <div className="grid h-full place-items-center text-center">
      <div className="grid justify-items-center gap-6">
        <img src={logo} alt={hotel} className="w-[min(46vw,560px)]" />
        <p className="text-[clamp(22px,3vw,40px)] font-light text-white">Welcome</p>
        <Clock />
      </div>
    </div>
  );
}

function Display() {
  const [msg, setMsg] = useState<DisplayMsg>({ kind: 'view', view: null, hotel: 'Reberon Hotel' });
  const thanksTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const un = listen<DisplayMsg>('rb-display', (e) => {
      if (e.payload.kind === 'thanks') {
        clearTimeout(thanksTimer.current);
        setMsg(e.payload);
        thanksTimer.current = setTimeout(() => setMsg((m) => (m.kind === 'thanks' ? { kind: 'view', view: null, hotel: m.hotel } : m)), 12_000);
        return;
      }
      // Keep the thank-you up while the cashier starts the next ticket's first seconds.
      const next = e.payload;
      setMsg((m) => (m.kind === 'thanks' && next.kind === 'view' && !next.view ? m : next));
    });
    void emit('rb-display-ready');
    return () => void un.then((f) => f());
  }, []);

  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  });

  if (msg.kind === 'thanks') {
    return (
      <div className="grid h-full place-items-center text-center">
        <div className="grid gap-5">
          <p className="text-[clamp(40px,7vw,96px)] font-semibold text-white">Thank you</p>
          <p className="text-[clamp(20px,2.6vw,34px)] text-white/75">Paid {money(msg.totalMinor, msg.currency)}</p>
          {msg.changeMinor && (
            <p className="text-[clamp(28px,4.5vw,60px)] font-semibold text-[#F0A35E]">Your change: {money(msg.changeMinor, msg.currency)}</p>
          )}
          <p className="mt-4 text-[clamp(16px,2vw,26px)] text-white/60">We hope to see you again at {msg.hotel}.</p>
        </div>
      </div>
    );
  }
  const v = msg.view;
  if (!v || !v.lines.length) return <Welcome hotel={msg.hotel} />;
  const due = BigInt(v.totalMinor);
  const change = v.tenderedMinor && BigInt(v.tenderedMinor) > due ? (BigInt(v.tenderedMinor) - due).toString() : null;
  return (
    <div className="grid h-full grid-cols-[1.35fr_1fr]">
      <section className="flex min-h-0 flex-col p-[4vh_4vw]">
        <header className="mb-[3vh] border-b border-white/15 pb-[2vh]">
          <div className="flex items-baseline justify-between gap-4">
            <h1 className="text-[clamp(22px,2.8vw,38px)] font-semibold text-white">{v.outletName || msg.hotel}</h1>
            {v.guestName && <p className="text-[clamp(16px,1.8vw,24px)] text-white/70">{v.guestName}</p>}
          </div>
          {v.subtitle && <p className="mt-1 text-[clamp(14px,1.5vw,21px)] text-white/60">{v.subtitle}</p>}
        </header>
        <ul ref={list} className="min-h-0 flex-1 space-y-[1.6vh] overflow-y-auto pr-2">
          {v.lines.map((l, i) => {
            const amt = BigInt(l.amountMinor);
            const neg = amt < 0n;
            return (
              <li key={i} className="flex items-baseline justify-between gap-6 text-[clamp(18px,2.2vw,30px)] text-white">
                <span>
                  {l.quantity > 1 && <b className="mr-3 tabular-nums text-[#F0A35E]">{l.quantity}×</b>}
                  {l.name}
                </span>
                <span className={`tabular-nums whitespace-nowrap ${neg ? 'text-[#9BE3B4]' : ''}`}>{neg ? `− ${money((-amt).toString(), v.currency)}` : money(l.amountMinor, v.currency)}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <aside className="flex flex-col justify-center gap-[2.5vh] bg-white/[0.06] p-[4vh_4vw]">
        <div className="flex justify-between text-[clamp(16px,1.9vw,26px)] text-white/75">
          <span>{v.paidMinor ? 'Total charges' : 'Subtotal'}</span>
          <span className="tabular-nums">{money(v.subtotalMinor, v.currency)}</span>
        </div>
        {BigInt(v.discountMinor) > 0n && (
          <div className="flex justify-between text-[clamp(16px,1.9vw,26px)] text-[#9BE3B4]">
            <span>Discount</span>
            <span className="tabular-nums">− {money(v.discountMinor, v.currency)}</span>
          </div>
        )}
        {v.paidMinor && BigInt(v.paidMinor) > 0n && (
          <div className="flex justify-between text-[clamp(16px,1.9vw,26px)] text-[#9BE3B4]">
            <span>Paid</span>
            <span className="tabular-nums">− {money(v.paidMinor, v.currency)}</span>
          </div>
        )}
        <div className="border-t border-white/20 pt-[2.5vh]">
          <p className="text-[clamp(16px,1.9vw,26px)] uppercase tracking-[0.2em] text-white/60">{v.totalLabel ?? (v.paying ? 'Amount due' : 'Total')}</p>
          <p className="tabular-nums text-[clamp(40px,6vw,88px)] font-semibold leading-tight text-white">{due <= 0n && v.totalLabel === 'Settled' ? 'Settled' : money(v.totalMinor, v.currency)}</p>
        </div>
        {v.tenderedMinor && (
          <div className="grid gap-1 text-[clamp(18px,2.2vw,30px)] text-white/80">
            <div className="flex justify-between">
              <span>Cash given</span>
              <span className="tabular-nums">{money(v.tenderedMinor, v.currency)}</span>
            </div>
            {change && (
              <div className="flex justify-between font-semibold text-[#F0A35E]">
                <span>Change</span>
                <span className="tabular-nums">{money(change, v.currency)}</span>
              </div>
            )}
          </div>
        )}
        <div className="mt-auto pt-[3vh]">
          <Clock />
        </div>
      </aside>
    </div>
  );
}

export function mountDisplay() {
  document.documentElement.classList.add('rb-display-window');
  createRoot(document.getElementById('root')!).render(<Display />);
}
