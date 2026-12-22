'use client';
import { useEffect, useRef } from 'react';
import type { GuestMenuEffect } from '@reberon/contracts';

type P = { x: number; y: number; vx: number; vy: number; r: number; a: number; life: number; max: number; c: string; rot: number; vr: number; ph: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;

/**
 * The theme's atmosphere, drawn behind the menu: snow, fireworks, hearts… Light on the phone:
 * capped density, paused when the tab is hidden, and off for anyone who asked for less motion.
 */
export function Effects({ effect, colors, on }: { effect: GuestMenuEffect; colors: string[]; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const palette = colors.join('|');

  useEffect(() => {
    const colors = palette ? palette.split('|') : [];
    const canvas = ref.current;
    if (!canvas || !on || effect === 'none' || !colors.length) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const area = () => (w * h) / (390 * 844); // 1 = a typical phone
    const target = () => {
      const k = Math.min(2.2, Math.max(0.6, area()));
      return Math.round(({ embers: 26, stars: 70, snow: 60, fireworks: 0, hearts: 16, petals: 22, confetti: 46, none: 0 } as const)[effect] * k);
    };
    const parts: P[] = [];
    const spawn = (initial: boolean): P => {
      const c = pick(colors);
      switch (effect) {
        case 'snow':
          return { x: rand(0, w), y: initial ? rand(0, h) : -10, vx: rand(-0.25, 0.25), vy: rand(0.35, 1.1), r: rand(1, 3.4), a: rand(0.45, 0.95), life: 0, max: 1e9, c, rot: 0, vr: 0, ph: rand(0, 6.28) };
        case 'embers':
          return { x: rand(0, w), y: initial ? rand(0, h) : h + 10, vx: rand(-0.15, 0.15), vy: -rand(0.2, 0.6), r: rand(0.8, 2.2), a: rand(0.25, 0.7), life: 0, max: rand(400, 900), c, rot: 0, vr: 0, ph: rand(0, 6.28) };
        case 'stars':
          return { x: rand(0, w), y: rand(0, h), vx: 0, vy: 0, r: rand(0.4, 1.6), a: rand(0.2, 0.9), life: 0, max: 1e9, c, rot: 0, vr: rand(0.01, 0.04), ph: rand(0, 6.28) };
        case 'hearts':
          return { x: rand(0, w), y: initial ? rand(0, h) : h + 20, vx: 0, vy: -rand(0.3, 0.8), r: rand(5, 11), a: rand(0.25, 0.6), life: 0, max: 1e9, c, rot: rand(-0.3, 0.3), vr: 0, ph: rand(0, 6.28) };
        case 'petals':
          return { x: rand(0, w), y: initial ? rand(0, h) : -14, vx: rand(-0.3, 0.5), vy: rand(0.4, 1), r: rand(4, 8), a: rand(0.5, 0.9), life: 0, max: 1e9, c, rot: rand(0, 6.28), vr: rand(-0.03, 0.03), ph: rand(0, 6.28) };
        case 'confetti':
          return { x: rand(0, w), y: initial ? rand(0, h) : -12, vx: rand(-0.4, 0.4), vy: rand(0.8, 1.8), r: rand(3, 6), a: rand(0.65, 1), life: 0, max: 1e9, c, rot: rand(0, 6.28), vr: rand(-0.12, 0.12), ph: rand(0, 6.28) };
        default:
          return { x: 0, y: 0, vx: 0, vy: 0, r: 0, a: 0, life: 0, max: 0, c, rot: 0, vr: 0, ph: 0 };
      }
    };
    for (let i = 0; i < target(); i++) parts.push(spawn(true));

    // Fireworks: rockets that burst into sparks
    const rockets: { x: number; y: number; vy: number; tY: number; c: string }[] = [];
    const sparks: P[] = [];
    let nextRocket = 0;
    let shooting: { x: number; y: number; vx: number; vy: number; life: number } | null = null;

    const heart = (x: number, y: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y + s * 0.3);
      ctx.bezierCurveTo(x, y - s * 0.3, x - s, y - s * 0.3, x - s, y + s * 0.25);
      ctx.bezierCurveTo(x - s, y + s * 0.75, x, y + s, x, y + s * 1.25);
      ctx.bezierCurveTo(x, y + s, x + s, y + s * 0.75, x + s, y + s * 0.25);
      ctx.bezierCurveTo(x + s, y - s * 0.3, x, y - s * 0.3, x, y + s * 0.3);
      ctx.fill();
    };

    let raf = 0;
    let last = performance.now();
    let running = true;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!running) return;
      const dt = Math.min(3, (now - last) / 16.67);
      last = now;
      ctx.clearRect(0, 0, w, h);

      if (effect === 'fireworks') {
        if (now > nextRocket && rockets.length < 3) {
          rockets.push({ x: rand(w * 0.15, w * 0.85), y: h + 6, vy: -rand(7, 10), tY: rand(h * 0.12, h * 0.45), c: pick(colors) });
          nextRocket = now + rand(900, 2200);
        }
        for (let i = rockets.length - 1; i >= 0; i--) {
          const r = rockets[i]!;
          r.y += r.vy * dt;
          r.vy *= 0.985;
          ctx.globalAlpha = 0.8;
          ctx.fillStyle = r.c;
          ctx.fillRect(r.x - 1, r.y, 2, 7);
          if (r.y <= r.tY || r.vy > -1.2) {
            const n = Math.round(rand(46, 72));
            const c2 = Math.random() < 0.4 ? pick(colors) : r.c;
            for (let k = 0; k < n; k++) {
              const ang = (k / n) * Math.PI * 2 + rand(-0.05, 0.05);
              const sp = rand(1.4, 3.6);
              sparks.push({ x: r.x, y: r.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, r: rand(1, 2), a: 1, life: 0, max: rand(55, 95), c: k % 3 ? r.c : c2, rot: 0, vr: 0, ph: 0 });
            }
            rockets.splice(i, 1);
          }
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
          const s = sparks[i]!;
          s.life += dt;
          s.vx *= 0.97;
          s.vy = s.vy * 0.97 + 0.045 * dt;
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          const k = 1 - s.life / s.max;
          if (k <= 0) {
            sparks.splice(i, 1);
            continue;
          }
          ctx.globalAlpha = Math.max(0, k) * 0.9;
          ctx.fillStyle = s.c;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * (0.6 + k * 0.6), 0, 6.283);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        return;
      }

      while (parts.length < target()) parts.push(spawn(false));
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]!;
        p.life += dt;
        p.ph += 0.02 * dt;
        switch (effect) {
          case 'snow':
            p.x += (p.vx + Math.sin(p.ph) * 0.35) * dt;
            p.y += p.vy * dt;
            ctx.globalAlpha = p.a;
            ctx.fillStyle = p.c;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, 6.283);
            ctx.fill();
            break;
          case 'embers': {
            p.x += (p.vx + Math.sin(p.ph * 1.3) * 0.2) * dt;
            p.y += p.vy * dt;
            const k = Math.sin((p.life / p.max) * Math.PI);
            ctx.globalAlpha = p.a * Math.max(0, k) * (0.7 + 0.3 * Math.sin(p.ph * 6));
            ctx.fillStyle = p.c;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, 6.283);
            ctx.fill();
            break;
          }
          case 'stars':
            ctx.globalAlpha = p.a * (0.45 + 0.55 * Math.abs(Math.sin(p.ph * (p.vr * 60))));
            ctx.fillStyle = p.c;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, 6.283);
            ctx.fill();
            break;
          case 'hearts':
            p.x += Math.sin(p.ph) * 0.4 * dt;
            p.y += p.vy * dt;
            ctx.globalAlpha = p.a;
            ctx.fillStyle = p.c;
            heart(p.x, p.y, p.r);
            break;
          case 'petals':
            p.x += (p.vx + Math.sin(p.ph) * 0.6) * dt;
            p.y += p.vy * dt;
            p.rot += p.vr * dt;
            ctx.save();
            ctx.globalAlpha = p.a;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.c;
            ctx.beginPath();
            ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, 6.283);
            ctx.fill();
            ctx.restore();
            break;
          case 'confetti':
            p.x += (p.vx + Math.sin(p.ph) * 0.5) * dt;
            p.y += p.vy * dt;
            p.rot += p.vr * dt;
            ctx.save();
            ctx.globalAlpha = p.a;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.c;
            ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2 + Math.abs(Math.sin(p.ph * 4)) * p.r * 0.6);
            ctx.restore();
            break;
        }
        const gone = p.y > h + 24 || p.y < -30 || p.x < -30 || p.x > w + 30 || p.life > p.max;
        if (gone) parts.splice(i, 1);
      }
      if (parts.length > target() + 10) parts.length = target();

      // Now and then a shooting star
      if (effect === 'stars') {
        if (!shooting && Math.random() < 0.002 * dt) shooting = { x: rand(w * 0.2, w), y: rand(0, h * 0.4), vx: -rand(7, 10), vy: rand(2.5, 4), life: 0 };
        if (shooting) {
          shooting.life += dt;
          shooting.x += shooting.vx * dt;
          shooting.y += shooting.vy * dt;
          const g = ctx.createLinearGradient(shooting.x, shooting.y, shooting.x - shooting.vx * 8, shooting.y - shooting.vy * 8);
          g.addColorStop(0, 'rgba(255,255,255,0.9)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.globalAlpha = Math.max(0, 1 - shooting.life / 40);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(shooting.x, shooting.y);
          ctx.lineTo(shooting.x - shooting.vx * 8, shooting.y - shooting.vy * 8);
          ctx.stroke();
          if (shooting.life > 40) shooting = null;
        }
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(tick);

    const onVis = () => {
      running = document.visibilityState === 'visible';
      last = performance.now();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
      ctx.clearRect(0, 0, w, h);
    };
  }, [effect, palette, on]);

  return <canvas ref={ref} className="fx" aria-hidden />;
}
