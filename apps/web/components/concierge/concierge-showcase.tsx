'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Sparkles,
  UserCheck,
  FileText,
  Activity,
  BedDouble,
  ShieldCheck,
  Compass,
  Car,
  Utensils,
  BellRing,
  Printer,
  Search,
  Zap,
  MessageCircle,
  ArrowUpRight,
  CheckCircle2,
  Mic,
  QrCode,
  Mountain,
  ChevronRight,
} from 'lucide-react';
import { Contour } from '@/components/ui/contour';
import { cn } from '@/lib/cn';
import { SipiConciergeOrb } from './sipi-concierge-orb';

function triggerConcierge(opts: {
  open?: boolean;
  fullScreen?: boolean;
  tab?: 'chat' | 'actions' | 'dossier';
  prompt?: string;
}) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('reberon:concierge', { detail: { open: true, ...opts } }));
  }
}

const CAPABILITY_MODULES = [
  {
    id: 'identity-activity',
    badge: '01 · Identity & Live Activity',
    title: 'Personal Guest Identity & Recent Activity Ledger',
    description:
      'Share your booking code and the phone or email on it, and it shows that stay: the booking, your requests, receipts and restaurant orders.',
    icon: Activity,
    accent: 'text-amber-500',
    features: [
      'Opens your booking with its code and the phone or email on it',
      'Chronological feed of your most recent actions & stays at Reberon Hotel',
      'Automatic pre-filling of your identity across holds, transfers, and requests',
    ],
    actions: [
      { label: 'Check My Recent Activity', prompt: 'Check my most recent actions, bookings, and activities with Reberon Hotel.' },
      { label: 'Open Activity Dossier Tab', tab: 'dossier' as const },
    ],
  },
  {
    id: 'receipts-invoices',
    badge: '02 · Financial Documents',
    title: 'Instant Receipts, Tax Invoices & Quotations',
    description:
      'Retrieve every official numbered document issued by Reberon Hotel — payment receipts (RCT), check-out tax invoices (INV), refund notes (RFD), and event quotations (QUO). Preview and print them directly inside Sipi Concierge in A4 or 80mm thermal format.',
    icon: FileText,
    accent: 'text-emerald-500',
    features: [
      'In-widget A4 & 80mm thermal receipt viewer and one-click printer',
      'Cryptographic HMAC check-code verification against forgery',
      'Check any document by its number and the check code printed on it',
    ],
    actions: [
      { label: 'Fetch My Receipts & Invoices', prompt: 'Fetch all my official receipts, tax invoices, and quotations.' },
      { label: 'Verify a Document', tab: 'actions' as const },
    ],
  },
  {
    id: 'bookings-holds',
    badge: '03 · Live PMS Inventory',
    title: 'Rooms, Prices & Booking',
    description:
      'See which rooms are free for your dates, get the exact total in UGX or USD, and book. Bookings made here are confirmed at once and paid on arrival.',
    icon: BedDouble,
    accent: 'text-amber-500',
    features: [
      'Live availability and prices for every room, for your dates',
      'A confirmed booking with its RB-XXXXX code, paid on arrival',
      'A link to your stay page, and a calendar entry',
    ],
    actions: [
      { label: 'Check Weekend Suite Rates', prompt: 'Show available suites and rates for this upcoming weekend.' },
      { label: 'Book a Room', tab: 'actions' as const },
    ],
  },
  {
    id: 'in-stay-requests',
    badge: '04 · Front Desk & POS',
    title: 'In-Stay Service Requests & Highland POS Dining',
    description:
      'Already booked or in-house? Submit live guest requests straight into the Front Desk queue — late check-out, an extra bed, another night or a guide.',
    icon: BellRing,
    accent: 'text-amber-500',
    features: [
      'Direct GuestRequest logging (Late Check-Out, Trail Guide, Extra Bed, Extend Stay)',
      'The hotel’s menu, with today’s prices',
      'High-Altitude Athletic Gym, Steam & Sauna membership and pass inquiries',
    ],
    actions: [
      { label: 'Request Late Check-Out', prompt: 'I would like to request a late check-out for my reservation.' },
      { label: 'See the restaurant menu', prompt: 'What is on the restaurant menu, and when is it open?' },
    ],
  },
  {
    id: 'trails-weather',
    badge: '05 · 1,900 m Ridge Intelligence',
    title: 'Sipi Falls Hikes, Altitude Weather & Packing',
    description:
      'Read about Sipi Falls, Mount Elgon and Kapchorwa coffee, and check the forecast at the hotel before you pack.',
    icon: Compass,
    accent: 'text-emerald-500',
    features: [
      'Guided triple-waterfall hikes at Sipi Falls & Mount Elgon caldera treks',
      'Single-origin Kapchorwa Arabica farm-to-cup roasting experiences',
      'The forecast for the next four days, and what to pack',
    ],
    actions: [
      { label: 'Sipi Falls Trail Guide', prompt: 'Show the Sipi Falls waterfall hike and Mount Elgon trekking options.' },
      { label: 'Altitude Weather & Packing', prompt: 'What is the altitude weather at 1,900m and what should I pack?' },
    ],
  },
  {
    id: 'transfers-handover',
    badge: '06 · Logistics & Human Host',
    title: 'Transfers & the Front Desk',
    description:
      'Ask for a pick-up from Entebbe, Kampala or Mbale and the front desk confirms the price, or carry on the conversation with them on WhatsApp.',
    icon: Car,
    accent: 'text-amber-500',
    features: [
      'Transfer requests sent to the front desk, who confirm the price',
      'Directions to the hotel (Kampala → Jinja → Mbale → Kapchorwa)',
      'One tap to the front desk on WhatsApp',
    ],
    actions: [
      { label: 'Ask for a Transfer', prompt: 'I need a transfer from Entebbe Airport. How does it work and what does it cost?' },
      { label: 'Talk to the Front Desk', prompt: 'I would like to talk to the front desk on WhatsApp.' },
    ],
  },
];

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Identify Yourself Once',
    subtitle: 'Personal Session & Record Sync',
    description:
      'When you open Sipi Concierge without an active session, it asks for your name (and optional phone or booking code). To open a booking it needs the booking code together with the phone or email used when booking.',
    ctaLabel: 'Set My Identity Now',
    onClick: () => triggerConcierge({ open: true, tab: 'chat' }),
  },
  {
    step: '02',
    title: 'Choose Action Tabs or Smart Chips',
    subtitle: 'Compact, Zero "Blur-Blur" Design',
    description:
      'Skip typing: dial *247# for Sipi’s menu — numbered choices from a room to a confirmed booking, like USSD on any phone. Or chat, or open your Activity & Docs.',
    ctaLabel: 'Open the menu *247#',
    onClick: () => triggerConcierge({ open: true, tab: 'actions' }),
  },
  {
    step: '03',
    title: 'Execute Real PMS Operations',
    subtitle: 'Bookings, Lookups & Desk Requests',
    description:
      'Book a room, check your balance, request a late check-out, or ask for a transfer. Every action writes directly to the Reberon Hotel system and alerts the Front Desk.',
    ctaLabel: 'Check Rooms & Prices',
    onClick: () => triggerConcierge({ open: true, prompt: 'Show available suites and rates for this upcoming weekend.' }),
  },
  {
    step: '04',
    title: 'View, Print & Verify Official Docs',
    subtitle: 'A4 & 80mm Thermal Receipts & Invoices',
    description:
      'Open any official receipt (RCT), tax invoice (INV), or event quotation (QUO) inside the built-in viewer. Switch between A4 and 80mm thermal formats, print immediately, or verify authenticity codes.',
    ctaLabel: 'Fetch My Receipts & Invoices',
    onClick: () => triggerConcierge({ open: true, prompt: 'Fetch all my official receipts, tax invoices, and quotations.' }),
  },
];

const PROMPT_PLAYBOOK = [
  {
    category: 'My Account, Receipts & Activity',
    items: [
      { label: 'Check my recent activity with Reberon Hotel', prompt: 'Check my most recent actions, bookings, and activities with Reberon Hotel.' },
      { label: 'Fetch all my receipts & tax invoices', prompt: 'Fetch all my official receipts, tax invoices, and quotations.' },
      { label: 'Look up my current booking & balance', prompt: 'Look up my current reservation status and balance.' },
      { label: 'Verify receipt authenticity', prompt: 'How do I verify an official Reberon Hotel receipt or quotation?' },
    ],
  },
  {
    category: 'Rooms, Prices & Booking',
    items: [
      { label: 'Compare all suites & nightly rates', prompt: 'Show available suites and rates for this upcoming weekend in a table.' },
      { label: 'A 2-night quote for this weekend', prompt: 'What would 2 nights this weekend cost, for two adults?' },
      { label: 'Book a room', prompt: 'I would like to book a room.' },
      { label: 'Which room suits a family?', prompt: 'Which room suits a family of four, and what does it have?' },
    ],
  },
  {
    category: 'In-Stay Requests, Dining & Trails',
    items: [
      { label: 'Request late check-out for my stay', prompt: 'Submit a late check-out request for my reservation.' },
      { label: 'See the restaurant menu', prompt: 'What is on the restaurant menu, and when is it open?' },
      { label: 'Plan a guided Sipi Falls 3-waterfall hike', prompt: 'Show the Sipi Falls waterfall hike and Mount Elgon trekking options.' },
      { label: 'Ask about a transfer from Entebbe', prompt: 'I need a transfer from Entebbe Airport. How does it work and what does it cost?' },
    ],
  },
];

export function ConciergeShowcase() {
  const [selectedCategory, setSelectedCategory] = useState(0);

  return (
    <div className="overflow-hidden">
      {/* ── HERO SECTION ── */}
      <section className="tone-dark relative overflow-hidden pt-32 pb-20 md:pt-40 md:pb-28 border-b border-line">
        <Contour className="absolute inset-0 h-full w-full opacity-35 pointer-events-none" lines={12} seed={7} />
        <div className="absolute inset-0 bg-radial from-amber-500/12 via-transparent to-transparent pointer-events-none" />

        <div className="container-x relative z-10">
          <div className="grid gap-12 lg:grid-cols-[1.25fr_0.95fr] lg:items-center">
            <div className="space-y-6">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Sipi Concierge · Autonomous Highland Host · 1,900 m ASL</span>
              </div>

              <h1 className="font-display text-step-5 sm:text-step-6 tracking-tight text-fg leading-[1.04]">
                Action-first intelligence connected to the entire sanctuary.
              </h1>

              <p className="max-w-2xl text-base sm:text-lg text-fg-muted leading-relaxed">
                Meet <strong className="text-fg font-semibold">Sipi Concierge</strong> — Reberon Hotel’s real-time digital host. It checks which rooms are free, books them, and shows your stay, receipts and invoices once you share your booking code and phone.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => triggerConcierge({ open: true, fullScreen: true, tab: 'chat' })}
                  className="btn btn-lg cursor-pointer shadow-xl"
                >
                  <Sparkles className="size-4" />
                  <span className="btn-label">Launch Sipi Concierge (Full Screen)</span>
                </button>

                <button
                  type="button"
                  onClick={() => triggerConcierge({ open: true, tab: 'dossier' })}
                  className="btn btn-secondary btn-lg cursor-pointer"
                >
                  <FileText className="size-4" />
                  <span className="btn-label">My Activity, Receipts & Invoices</span>
                </button>
              </div>

              {/* Telemetry Highlights */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-line">
                <div className="rounded-xl border border-line bg-surface p-3">
                  <div className="font-mono text-xs text-amber-700 dark:text-amber-400 font-semibold">IDENTITY-FIRST</div>
                  <div className="text-xs text-fg-muted mt-0.5">Personal session & CRM sync</div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <div className="font-mono text-xs text-emerald-700 dark:text-emerald-400 font-semibold">LIVE DOCS</div>
                  <div className="text-xs text-fg-muted mt-0.5">Receipts, Invoices & Quotes</div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <div className="font-mono text-xs text-amber-700 dark:text-amber-400 font-semibold">BOOK A ROOM</div>
                  <div className="text-xs text-fg-muted mt-0.5">Confirmed, paid on arrival</div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3">
                  <div className="font-mono text-xs text-fg font-semibold">VOICE & AUDIO</div>
                  <div className="text-xs text-fg-muted mt-0.5">Hands-free speech & readout</div>
                </div>
              </div>
            </div>

            {/* Interactive Live Console Preview Card */}
            <div className="rounded-2xl border border-line-strong bg-surface/95 p-5 sm:p-6 shadow-2xl backdrop-blur-xl space-y-5">
              <div className="flex items-center justify-between border-b border-line pb-4">
                <div className="flex items-center gap-3">
                  <SipiConciergeOrb size="md" active />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-serif text-base font-semibold text-fg">Instant Command Console</h2>
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                        ONLINE
                      </span>
                    </div>
                    <p className="text-xs text-fg-muted">Click any action below to execute it live in Sipi Concierge</p>
                  </div>
                </div>
              </div>

              <div className="grid gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    triggerConcierge({
                      open: true,
                      prompt: 'Check my most recent actions, bookings, and activities with Reberon Hotel.',
                    })
                  }
                  className="group flex items-center justify-between rounded-xl border border-line bg-surface-2/70 hover:border-amber-500/50 hover:bg-surface-2 p-3.5 text-left transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                      <Activity className="size-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-fg">Check My Recent Activity & Stays</div>
                      <div className="text-[11px] text-fg-muted">Bookings, POS dining orders, gym visits & requests</div>
                    </div>
                  </div>
                  <ArrowUpRight className="size-4 text-fg-muted group-hover:text-amber-400 transition-colors" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    triggerConcierge({
                      open: true,
                      prompt: 'Fetch all my official receipts, tax invoices, and quotations.',
                    })
                  }
                  className="group flex items-center justify-between rounded-xl border border-line bg-surface-2/70 hover:border-emerald-500/50 hover:bg-surface-2 p-3.5 text-left transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                      <Printer className="size-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-fg">Fetch & Print My Receipts / Invoices</div>
                      <div className="text-[11px] text-fg-muted">View A4 or 80mm thermal receipts (RCT, INV, QUO)</div>
                    </div>
                  </div>
                  <ArrowUpRight className="size-4 text-fg-muted group-hover:text-emerald-400 transition-colors" />
                </button>

                <button
                  type="button"
                  onClick={() => triggerConcierge({ open: true, tab: 'actions' })}
                  className="group flex items-center justify-between rounded-xl border border-line bg-surface-2/70 hover:border-amber-500/50 hover:bg-surface-2 p-3.5 text-left transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                      <Zap className="size-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-fg">Open Sipi’s menu *247#</div>
                      <div className="text-[11px] text-fg-muted">Book a room, request a late check-out, verify a document</div>
                    </div>
                  </div>
                  <ArrowUpRight className="size-4 text-fg-muted group-hover:text-amber-400 transition-colors" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    triggerConcierge({
                      open: true,
                      prompt: 'Show available suites and rates for this upcoming weekend.',
                    })
                  }
                  className="group flex items-center justify-between rounded-xl border border-line bg-surface-2/70 hover:border-amber-500/50 hover:bg-surface-2 p-3.5 text-left transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                      <BedDouble className="size-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-fg">Rooms Free for Your Dates</div>
                      <div className="text-[11px] text-fg-muted">Every room, live prices for your dates</div>
                    </div>
                  </div>
                  <ArrowUpRight className="size-4 text-fg-muted group-hover:text-sky-400 transition-colors" />
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-line text-[11px] text-fg-muted">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-emerald-400" />
                  <span>Direct PMS & Document Vault Integration</span>
                </span>
                <Link href="/verify" className="text-amber-700 dark:text-amber-400 hover:underline">
                  Verify Portal →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── SECTION 2: HOW TO USE SIPI CONCIERGE (4-STEP WORKFLOW) ── */}
      <section className="section-y border-b border-line bg-surface/40">
        <div className="container-x">
          <div className="max-w-2xl space-y-3">
            <p className="eyebrow">How It Works</p>
            <h2 className="text-step-4">Designed for speed, identity, and real actions.</h2>
            <p className="text-fg-muted">
              Unlike traditional chatbots that reply with long paragraphs of generic text, Sipi Concierge operates as your personal command interface to Reberon Hotel.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS_STEPS.map((s) => (
              <div
                key={s.step}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-xs hover:border-amber-500/40 transition-colors"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-2xl font-bold text-amber-600 dark:text-amber-400">{s.step}</span>
                    <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted border border-line">
                      {s.subtitle}
                    </span>
                  </div>
                  <h3 className="text-lg font-semibold text-fg">{s.title}</h3>
                  <p className="text-sm text-fg-muted leading-relaxed">{s.description}</p>
                </div>

                <button
                  type="button"
                  onClick={s.onClick}
                  className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  <span>{s.ctaLabel}</span>
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── SECTION 3: FULL SYSTEM CAPABILITIES MATRIX ── */}
      <section className="section-y border-b border-line">
        <div className="container-x">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="eyebrow">System Capabilities</p>
              <h2 className="text-step-4">Every department of Reberon Hotel at your fingertips.</h2>
              <p className="text-fg-muted">
                Sipi Concierge is wired directly into our reservations engine, document sequence ledger, restaurant POS, athletic club, and front desk inbox.
              </p>
            </div>
            <button
              type="button"
              onClick={() => triggerConcierge({ open: true, fullScreen: true })}
              className="btn self-start md:self-auto cursor-pointer"
            >
              <Sparkles className="size-4" />
              <span className="btn-label">Open Fullscreen Concierge</span>
            </button>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {CAPABILITY_MODULES.map((mod) => {
              const Icon = mod.icon;
              return (
                <div
                  key={mod.id}
                  className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-xs hover:border-line-strong transition-all"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                        {mod.badge}
                      </span>
                      <div className="flex size-10 items-center justify-center rounded-xl bg-surface-2 border border-line">
                        <Icon className={cn('size-5', mod.accent)} />
                      </div>
                    </div>

                    <h3 className="text-xl font-semibold text-fg">{mod.title}</h3>
                    <p className="text-sm text-fg-muted leading-relaxed">{mod.description}</p>

                    <ul className="space-y-2 pt-2 border-t border-line/60 text-xs text-fg-muted">
                      {mod.features.map((feat, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="size-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 pt-4 border-t border-line flex flex-wrap gap-2">
                    {mod.actions.map((act, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() =>
                          triggerConcierge({
                            open: true,
                            tab: act.tab,
                            prompt: act.prompt,
                          })
                        }
                        className={cn(
                          'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1',
                          i === 0
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'border border-line bg-surface-2 text-fg hover:border-amber-500/40',
                        )}
                      >
                        <span>{act.label}</span>
                        <ChevronRight className="size-3" />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── SECTION 4: INTERACTIVE PROMPT PLAYBOOK ── */}
      <section className="section-y tone-warm">
        <div className="container-x">
          <div className="max-w-2xl space-y-3">
            <p className="eyebrow">Interactive Playbook</p>
            <h2 className="text-step-4">Try live commands right now.</h2>
            <p className="text-fg-muted">
              Select any category below and click a command to watch Sipi Concierge execute it against the live Reberon Hotel system.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap gap-2">
            {PROMPT_PLAYBOOK.map((cat, idx) => (
              <button
                key={cat.category}
                type="button"
                onClick={() => setSelectedCategory(idx)}
                className={cn(
                  'rounded-full px-4 py-2 text-xs font-semibold transition-colors cursor-pointer border',
                  selectedCategory === idx
                    ? 'bg-fg text-bg border-fg'
                    : 'bg-surface text-fg-muted border-line hover:text-fg',
                )}
              >
                {cat.category}
              </button>
            ))}
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {PROMPT_PLAYBOOK[selectedCategory]?.items.map((item, i) => (
              <button
                key={i}
                type="button"
                onClick={() => triggerConcierge({ open: true, prompt: item.prompt })}
                className="group flex items-center justify-between rounded-2xl border border-line bg-surface p-5 text-left hover:border-amber-500/50 hover:shadow-md transition-all cursor-pointer"
              >
                <div className="space-y-1 pr-4">
                  <div className="text-sm font-semibold text-fg group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                    {item.label}
                  </div>
                  <div className="font-mono text-xs text-fg-muted">"{item.prompt}"</div>
                </div>
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 group-hover:bg-amber-600 group-hover:text-white transition-colors">
                  <ArrowUpRight className="size-4" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
