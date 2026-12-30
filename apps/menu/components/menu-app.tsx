'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Baby, CalendarDays, Check, ChefHat, Copy, CupSoda, Flame, HandPlatter, Leaf, MapPin, Megaphone, MessageCircle, Minus, Phone, Plus, Search,
  ShoppingBag, Sparkles, Star, Trash2, Wheat, Wifi, X, ChevronUp, type LucideIcon,
} from 'lucide-react';
import {
  GUEST_MENU_TAG_LABELS,
  t,
  kampalaYmd,
  type GuestMenuDTO,
  type GuestMenuItemDTO,
  type GuestMenuPublicDTO,
  type GuestMenuSectionDTO,
  type GuestMenuTag,
  type GuestMenuTheme,
} from '@reberon/contracts';
import { Effects } from './effects';
import { MenuIcon } from './icons';
import { Monogram } from './monogram';
import { priceKey, ugx } from '@/lib/format';

const TAG_ICONS: Record<GuestMenuTag, LucideIcon> = {
  SIGNATURE: ChefHat,
  POPULAR: Star,
  NEW: Sparkles,
  VEGETARIAN: Leaf,
  VEGAN: Leaf,
  SPICY: Flame,
  KIDS: Baby,
  GLUTEN_FREE: Wheat,
  ALCOHOL_FREE: CupSoda,
};
const FILTER_ORDER: GuestMenuTag[] = ['SIGNATURE', 'POPULAR', 'VEGETARIAN', 'VEGAN', 'ALCOHOL_FREE', 'KIDS', 'SPICY', 'NEW', 'GLUTEN_FREE'];
const PICKS_KEY = 'rb-menu-picks';

type Picks = Record<string, number>;
type Found = { item: GuestMenuItemDTO; section: GuestMenuSectionDTO; menu: GuestMenuDTO };

export interface MenuAppProps {
  data: GuestMenuPublicDTO;
  theme: GuestMenuTheme;
  greeting: string | null;
  subline: string | null;
  initialMenu: string | null;
  at: string | null;
  fromQr: boolean;
  /** A special day taking reservations now (ADR-113) */
  reserve: { slug: string; name: string; line: string | null } | null;
}

export function MenuApp({ data, theme, greeting, subline, initialMenu, at, fromQr, reserve }: MenuAppProps) {
  const { settings, menus } = data;
  const [menuSlug, setMenuSlug] = useState(() => menus.find((m) => m.slug === initialMenu)?.slug ?? menus[0]?.slug ?? '');
  const menu = menus.find((m) => m.slug === menuSlug) ?? menus[0];
  const [filters, setFilters] = useState<GuestMenuTag[]>([]);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Found | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [picksOpen, setPicksOpen] = useState(false);
  const [waiter, setWaiter] = useState(false);
  const [picks, setPicks] = useState<Picks>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [showTop, setShowTop] = useState(false);
  const chipsRef = useRef<HTMLDivElement>(null);
  const picksOn = settings.picksEnabled;

  // Everything by id, for picks and search
  const index = useMemo(() => {
    const map = new Map<string, Found>();
    for (const m of menus) for (const s of m.sections) for (const i of s.items) map.set(i.id, { item: i, section: s, menu: m });
    return map;
  }, [menus]);

  /* ── picks live on this phone only ── */
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PICKS_KEY) ?? '{}') as Picks;
      // Drop picks of items no longer on the menu
      setPicks(Object.fromEntries(Object.entries(raw).filter(([k, q]) => index.has(k.split(':')[0]!) && q > 0)));
    } catch {
      /* a fresh start */
    }
  }, [index]);
  const savePicks = useCallback((next: Picks) => {
    setPicks(next);
    try {
      localStorage.setItem(PICKS_KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  }, []);
  const addPick = (itemId: string, idx: number, d = 1) => {
    const k = priceKey(itemId, idx);
    const q = Math.max(0, (picks[k] ?? 0) + d);
    const next = { ...picks };
    if (q) next[k] = q;
    else delete next[k];
    savePicks(next);
    if (d > 0 && 'vibrate' in navigator) navigator.vibrate?.(12);
  };
  const pickRows = Object.entries(picks)
    .map(([k, qty]) => {
      const [id, idx] = k.split(':');
      const f = index.get(id!);
      const n = Number(idx);
      const price = f?.item.prices[n] ?? null;
      return f ? { key: k, f, idx: n, qty, price } : null;
    })
    .filter((r): r is NonNullable<typeof r> => !!r);
  const pickCount = pickRows.reduce((n, r) => n + r.qty, 0);
  const pickTotal = pickRows.reduce((t, r) => t + (r.price ? BigInt(r.price) * BigInt(r.qty) : 0n), 0n);

  /* ── a count for the plain address (QR scans are counted on the way in) ── */
  useEffect(() => {
    if (fromQr) return;
    try {
      if (sessionStorage.getItem('rb-menu-visit')) return;
      sessionStorage.setItem('rb-menu-visit', '1');
    } catch {
      /* fine */
    }
    void fetch('/api/visit', { method: 'POST' }).catch(() => {});
  }, [fromQr]);

  /* ── filters that mean something in this menu ── */
  const tagsHere = useMemo(() => {
    const set = new Set<GuestMenuTag>();
    menu?.sections.forEach((s) => s.items.forEach((i) => i.tags.forEach((t) => set.add(t))));
    return FILTER_ORDER.filter((t) => set.has(t));
  }, [menu]);
  useEffect(() => setFilters((f) => f.filter((t) => tagsHere.includes(t))), [tagsHere]);

  const sections = useMemo(() => {
    if (!menu) return [];
    return menu.sections
      .map((s) => ({ ...s, items: filters.length ? s.items.filter((i) => filters.every((t) => i.tags.includes(t))) : s.items }))
      .filter((s) => s.items.length > 0 || (!filters.length && !!s.note));
  }, [menu, filters]);

  /* ── which section is on screen: the chips follow ── */
  useEffect(() => {
    const els = sections.map((s) => document.getElementById(`s-${s.id}`)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActiveSection(vis[0].target.id.slice(2));
      },
      { rootMargin: '-30% 0px -62% 0px' },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [sections]);
  useEffect(() => {
    const box = chipsRef.current;
    const chip = box?.querySelector<HTMLElement>(`[data-chip="${activeSection}"]`);
    if (box && chip) box.scrollTo({ left: chip.offsetLeft - box.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' });
  }, [activeSection]);

  /* ── sections rise in as they arrive ── */
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>('.sec:not(.in)');
    if (!('IntersectionObserver' in window)) {
      els.forEach((e) => e.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }),
      { rootMargin: '0px 0px -8% 0px' },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [sections]);

  useEffect(() => {
    const on = () => setShowTop(window.scrollY > 900);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const goTo = (id: string, block: 'section' | 'item' = 'section') => {
    const el = document.getElementById(block === 'section' ? `s-${id}` : `i-${id}`);
    if (!el) return;
    // Below the sticky header and chips, whatever their height today (fairy lights, filters)
    const bars = document.querySelector('.chips-wrap')?.getBoundingClientRect().height ?? 100;
    const head = document.querySelector('.top')?.getBoundingClientRect().height ?? 60;
    const top = el.getBoundingClientRect().top + window.scrollY - head - bars - (block === 'section' ? 4 : 40);
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const switchMenu = (slug: string) => {
    if (slug === menuSlug) return;
    setMenuSlug(slug);
    setActiveSection(null);
    const url = new URL(window.location.href);
    url.searchParams.set('m', slug);
    window.history.replaceState(null, '', url);
    const anchor = document.getElementById('menu-top');
    if (anchor && window.scrollY > anchor.offsetTop) window.scrollTo({ top: anchor.offsetTop - 8, behavior: 'smooth' });
  };

  const openFound = (f: Found) => {
    setSearchOpen(false);
    setFilters([]);
    if (f.menu.slug !== menuSlug) switchMenu(f.menu.slug);
    // After the menu renders
    setTimeout(() => {
      goTo(f.item.id, 'item');
      setFlash(f.item.id);
      setTimeout(() => setFlash(null), 1800);
    }, 80);
  };

  // Stop the page scrolling under a sheet
  const anySheet = !!sheet || searchOpen || picksOpen || waiter;
  useEffect(() => {
    document.documentElement.classList.toggle('lock', anySheet);
  }, [anySheet]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (waiter) setWaiter(false);
      else if (sheet) setSheet(null);
      else if (picksOpen) setPicksOpen(false);
      else if (searchOpen) setSearchOpen(false);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [waiter, sheet, picksOpen, searchOpen]);

  if (!menu) return <Empty />;

  return (
    <div className={`shell theme-${theme.key} ${theme.dark ? 'is-dark' : 'is-light'}`}>
      <Effects effect={theme.effect} colors={theme.sparks} on={settings.effects} />
      <Splash theme={theme} greeting={greeting} />
      {theme.key === 'christmas' && <FairyLights />}

      <aside className="band" aria-hidden>
        <span className="band-word">{menu.name} menu</span>
      </aside>

      <header className="top">
        <div className="top-in">
          <a href="/" className="brand" aria-label="Reberon Hotel menu">
            <Monogram className="mono" />
            <span className="brand-text">
              <span className="brand-name">Reberon Hotel</span>
              <span className="brand-tag">Stay in comfort, leave with memories</span>
            </span>
          </a>
          <div className="top-actions">
            {at && (
              <span className="at-chip" title="Where you are">
                <MapPin className="ic-s" aria-hidden />
                {at}
              </span>
            )}
            <button className="icon-btn" onClick={() => setSearchOpen(true)} aria-label="Search the menu">
              <Search className="ic" />
            </button>
            {picksOn && (
              <button className="icon-btn bag" onClick={() => setPicksOpen(true)} aria-label={`My picks (${pickCount})`}>
                <ShoppingBag className="ic" />
                {pickCount > 0 && <span className="bag-n">{pickCount}</span>}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="page">
        <section className="hero">
          <div className="hero-word" aria-hidden>
            <span>{menu.name}</span>
            <span className="hero-word-sub">Menu</span>
          </div>
          {greeting && (
            <div className="greeting">
              <p className="greeting-text">{greeting}</p>
              {subline && <p className="greeting-sub">{subline}</p>}
              <Occasion theme={theme} />
            </div>
          )}
          <h1 className="welcome">{settings.welcomeTitle}</h1>
          {settings.welcomeMessage && <p className="welcome-msg">{settings.welcomeMessage}</p>}
          {at && (
            <p className="welcome-at">
              <MapPin className="ic-s" aria-hidden /> You’re at <strong>{at}</strong>
            </p>
          )}
          {settings.announcement && (
            <p className="announce">
              <Megaphone className="ic-s" aria-hidden />
              <span>{settings.announcement}</span>
            </p>
          )}
          {reserve && (
            <a href={`/reserve/${reserve.slug}`} className="reserve-card">
              <CalendarDays className="ic" aria-hidden />
              <span>
                <strong>{reserve.name}</strong>
                {reserve.line && <span>{reserve.line}</span>}
              </span>
              <b>Reserve</b>
            </a>
          )}
        </section>

        <div id="menu-top" />
        <nav className="switch" aria-label="Menus">
          {menus.map((m) => (
            <button key={m.id} className={`switch-btn ${m.slug === menu.slug ? 'on' : ''}`} onClick={() => switchMenu(m.slug)} aria-pressed={m.slug === menu.slug}>
              <MenuIcon name={m.icon} className="ic" />
              <span>{m.name}</span>
            </button>
          ))}
        </nav>
        {menu.tagline && <p className="tagline">{menu.tagline}</p>}

        <div className="chips-wrap">
          <div className="chips" ref={chipsRef} role="tablist" aria-label="Sections">
            {sections.map((s) => (
              <button key={s.id} data-chip={s.id} role="tab" aria-selected={activeSection === s.id} className={`chip ${activeSection === s.id ? 'on' : ''}`} onClick={() => goTo(s.id)}>
                {s.title}
              </button>
            ))}
          </div>
          {tagsHere.length > 0 && (
            <div className="filters" aria-label="Show only">
              {tagsHere.map((t) => {
                const Icon = TAG_ICONS[t];
                const on = filters.includes(t);
                return (
                  <button key={t} className={`filter ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setFilters(on ? filters.filter((x) => x !== t) : [...filters, t])}>
                    <Icon className="ic-xs" aria-hidden />
                    {GUEST_MENU_TAG_LABELS[t]}
                  </button>
                );
              })}
              {filters.length > 0 && (
                <button className="filter clear" onClick={() => setFilters([])}>
                  <X className="ic-xs" aria-hidden /> Clear
                </button>
              )}
            </div>
          )}
        </div>

        <div className="sections" key={menu.slug}>
          {sections.length === 0 && <p className="none">Nothing matches those choices. <button onClick={() => setFilters([])}>Show everything</button></p>}
          {sections.map((s, si) => (
            <section key={s.id} id={`s-${s.id}`} className="sec" style={{ ['--d' as string]: `${Math.min(si, 3) * 60}ms` }}>
              <header className="sec-head">
                <span className="sec-icon">
                  <MenuIcon name={s.icon} className="ic" />
                </span>
                <div>
                  <h2 className="sec-title">{s.title}</h2>
                  {s.subtitle && <p className="sec-sub">{s.subtitle}</p>}
                </div>
              </header>
              {s.image && (
                <div className="sec-image">
                  <img src={s.image.url} alt={t(s.image.alt) || s.title} loading="lazy" decoding="async" style={{ objectPosition: `${s.image.focalX * 100}% ${s.image.focalY * 100}%` }} />
                </div>
              )}
              {s.note && <p className="sec-note">{s.note}</p>}
              {s.priceLabels.length > 0 && s.items.length > 0 && (
                <div className="cols-head" style={{ ['--cols' as string]: s.priceLabels.length }}>
                  <span />
                  {s.priceLabels.map((l) => (
                    <span key={l}>{l}</span>
                  ))}
                </div>
              )}
              <ul className="items">
                {s.items.map((i, ii) => (
                  <li key={i.id} style={{ ['--i' as string]: Math.min(ii, 10) }}>
                    <ItemRow item={i} section={s} flash={flash === i.id} picked={i.prices.some((_, n) => picks[priceKey(i.id, n)])} onOpen={() => setSheet({ item: i, section: s, menu })} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <footer className="foot">
          <p className="foot-banner">
            <span>{settings.footerLine}</span>
          </p>
          {settings.wifiName && <WifiCard name={settings.wifiName} password={settings.wifiPassword} />}
          {(settings.phone || settings.whatsapp) && (
            <div className="contact">
              {settings.phone && (
                <a href={`tel:${settings.phone.replace(/\s+/g, '')}`} className="contact-btn">
                  <Phone className="ic-s" aria-hidden /> Call us
                </a>
              )}
              {settings.whatsapp && (
                <a href={`https://wa.me/${settings.whatsapp.replace(/[^\d]/g, '')}`} className="contact-btn" target="_blank" rel="noreferrer">
                  <MessageCircle className="ic-s" aria-hidden /> WhatsApp
                </a>
              )}
            </div>
          )}
          {settings.priceNote && <p className="foot-note">{settings.priceNote}</p>}
          {settings.allergyNote && <p className="foot-note">{settings.allergyNote}</p>}
          <Monogram className="foot-mono" />
          <p className="foot-small">Reberon Hotel · Kapchorwa · menu updated {new Date(data.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Kampala' })}</p>
        </footer>
      </main>

      {showTop && !anySheet && (
        <button className="to-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Back to the top">
          <ChevronUp className="ic" />
        </button>
      )}

      {picksOn && pickCount > 0 && !anySheet && (
        <button className="picks-bar" onClick={() => setPicksOpen(true)}>
          <span className="picks-bar-n">{pickCount}</span>
          <span className="picks-bar-label">My picks</span>
          <span className="picks-bar-total">UGX {ugx(pickTotal)}</span>
        </button>
      )}

      {sheet && <ItemSheet found={sheet} picks={picks} picksOn={picksOn} onAdd={addPick} onClose={() => setSheet(null)} />}
      {searchOpen && <SearchOverlay index={index} onPick={openFound} onClose={() => setSearchOpen(false)} />}
      {picksOpen && (
        <PicksSheet
          rows={pickRows}
          total={pickTotal}
          onStep={(r, d) => addPick(r.f.item.id, r.idx, d)}
          onClear={() => savePicks({})}
          onWaiter={() => setWaiter(true)}
          onClose={() => setPicksOpen(false)}
        />
      )}
      {waiter && <WaiterView rows={pickRows} total={pickTotal} at={at} onClose={() => setWaiter(false)} />}
    </div>
  );
}

/* ───────────── Pieces ───────────── */

function ItemRow({ item, section, flash, picked, onOpen }: { item: GuestMenuItemDTO; section: GuestMenuSectionDTO; flash: boolean; picked: boolean; onOpen: () => void }) {
  const multi = section.priceLabels.length > 1;
  const noPrice = item.prices.every((p) => p === null);
  return (
    <button id={`i-${item.id}`} className={`item ${item.isAvailable ? '' : 'out'} ${flash ? 'flash' : ''} ${picked ? 'picked' : ''}`} onClick={onOpen}>
      {item.image && <img className="thumb" src={item.image.url.replace('/1920.webp', '/320.webp')} alt="" loading="lazy" decoding="async" />}
      <span className="item-main">
        <span className="item-name">
          {item.name}
          {item.size && <span className="item-size">{item.size}</span>}
          {item.tags.slice(0, 3).map((t) => {
            const Icon = TAG_ICONS[t];
            return <Icon key={t} className={`tag-ic tag-${t.toLowerCase()}`} aria-label={GUEST_MENU_TAG_LABELS[t]} />;
          })}
        </span>
        {item.description && <span className="item-desc">{item.description}</span>}
        {!item.isAvailable && <span className="out-pill">Sold out today</span>}
      </span>
      {multi ? (
        <span className="item-prices" style={{ ['--cols' as string]: section.priceLabels.length }}>
          {item.prices.map((p, n) => (
            <span key={n} className={p ? 'p' : 'p none'}>
              {p ? ugx(p) : '—'}
            </span>
          ))}
        </span>
      ) : (
        <span className="item-price">{noPrice ? <span className="ask">Ask</span> : <>{ugx(item.prices[0]!)}</>}</span>
      )}
    </button>
  );
}

function ItemSheet({ found, picks, picksOn, onAdd, onClose }: { found: Found; picks: Picks; picksOn: boolean; onAdd: (id: string, idx: number, d?: number) => void; onClose: () => void }) {
  const { item, section } = found;
  const labels = section.priceLabels.length ? section.priceLabels : [null];
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal aria-label={item.name} onClick={(e) => e.stopPropagation()}>
        <span className="grab" aria-hidden />
        <button className="sheet-x" onClick={onClose} aria-label="Close">
          <X className="ic" />
        </button>
        {item.image ? (
          <div className="sheet-img">
            <img src={item.image.url.replace('/1920.webp', '/960.webp')} alt={t(item.image.alt) || item.name} style={{ objectPosition: `${item.image.focalX * 100}% ${item.image.focalY * 100}%` }} />
          </div>
        ) : (
          <div className="sheet-art" aria-hidden>
            <MenuIcon name={section.icon} className="sheet-art-ic" />
          </div>
        )}
        <p className="sheet-kicker">
          {found.menu.name} · {section.title}
        </p>
        <h3 className="sheet-title">
          {item.name}
          {item.size && <span className="item-size">{item.size}</span>}
        </h3>
        {item.tags.length > 0 && (
          <div className="sheet-tags">
            {item.tags.map((t) => {
              const Icon = TAG_ICONS[t];
              return (
                <span key={t} className="sheet-tag">
                  <Icon className="ic-xs" aria-hidden /> {GUEST_MENU_TAG_LABELS[t]}
                </span>
              );
            })}
          </div>
        )}
        {item.description && <p className="sheet-desc">{item.description}</p>}
        {!item.isAvailable && <p className="out-pill big">Sold out today — ask your server for something similar</p>}
        <div className="options">
          {labels.map((label, n) => {
            const p = item.prices[n];
            if (!p) return null;
            const q = picks[priceKey(item.id, n)] ?? 0;
            return (
              <div key={n} className="option">
                <span className="option-label">{label ?? 'Price'}</span>
                <span className="option-price">UGX {ugx(p)}</span>
                {picksOn && item.isAvailable && (
                  q > 0 ? (
                    <span className="stepper">
                      <button onClick={() => onAdd(item.id, n, -1)} aria-label="One less">
                        <Minus className="ic-s" />
                      </button>
                      <span>{q}</span>
                      <button onClick={() => onAdd(item.id, n, 1)} aria-label="One more">
                        <Plus className="ic-s" />
                      </button>
                    </span>
                  ) : (
                    <button className="add" onClick={() => onAdd(item.id, n, 1)}>
                      <Plus className="ic-s" /> Add to my picks
                    </button>
                  )
                )}
              </div>
            );
          })}
          {item.prices.every((p) => !p) && <p className="sheet-desc">Ask your server for today’s price.</p>}
        </div>
        {picksOn && <p className="sheet-hint">My picks is a list for you — show it to your server to order.</p>}
      </div>
    </div>
  );
}

function SearchOverlay({ index, onPick, onClose }: { index: Map<string, Found>; onPick: (f: Found) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const all = useMemo(() => [...index.values()], [index]);
  const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const hits = terms.length
    ? all
        .filter(({ item, section, menu }) => {
          const hay = norm(`${item.name} ${item.size ?? ''} ${item.description ?? ''} ${section.title} ${menu.name} ${item.tags.map((t) => GUEST_MENU_TAG_LABELS[t]).join(' ')}`);
          return terms.every((t) => hay.includes(t));
        })
        .slice(0, 60)
    : [];
  const ideas = ['Coffee', 'Pizza', 'Mojito', 'Goat', 'Juice', 'Wine', 'Kids', 'Vegetarian'];
  return (
    <div className="search" role="dialog" aria-modal aria-label="Search the menu">
      <div className="search-bar">
        <Search className="ic" aria-hidden />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search dishes and drinks…" enterKeyHint="search" />
        <button className="search-x" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="search-body">
        {!terms.length && (
          <div className="ideas">
            <p>Try</p>
            {ideas.map((i) => (
              <button key={i} className="chip" onClick={() => setQ(i)}>
                {i}
              </button>
            ))}
          </div>
        )}
        {terms.length > 0 && hits.length === 0 && <p className="none">Nothing called “{q}” — try another word.</p>}
        <ul>
          {hits.map((f) => {
            const first = f.item.prices.findIndex((p) => p);
            return (
              <li key={f.item.id}>
                <button className="hit" onClick={() => onPick(f)}>
                  <span className="hit-ic">
                    <MenuIcon name={f.section.icon} className="ic-s" />
                  </span>
                  <span className="hit-main">
                    <span className="hit-name">
                      {f.item.name}
                      {f.item.size && <span className="item-size">{f.item.size}</span>}
                    </span>
                    <span className="hit-where">
                      {f.menu.name} · {f.section.title}
                    </span>
                  </span>
                  {first >= 0 && <span className="hit-price">{ugx(f.item.prices[first]!)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

type PickRow = { key: string; f: Found; idx: number; qty: number; price: string | null };

function PicksSheet({ rows, total, onStep, onClear, onWaiter, onClose }: { rows: PickRow[]; total: bigint; onStep: (r: PickRow, d: number) => void; onClear: () => void; onWaiter: () => void; onClose: () => void }) {
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal aria-label="My picks" onClick={(e) => e.stopPropagation()}>
        <span className="grab" aria-hidden />
        <button className="sheet-x" onClick={onClose} aria-label="Close">
          <X className="ic" />
        </button>
        <p className="sheet-kicker">Your list</p>
        <h3 className="sheet-title">My picks</h3>
        {rows.length === 0 ? (
          <p className="sheet-desc">Tap anything on the menu and “Add to my picks” to make a list you can show your server.</p>
        ) : (
          <>
            <ul className="pick-list">
              {rows.map((r) => (
                <li key={r.key} className="pick">
                  <span className="pick-main">
                    <span className="pick-name">
                      {r.f.item.name}
                      {r.f.item.size && <span className="item-size">{r.f.item.size}</span>}
                    </span>
                    <span className="pick-sub">
                      {r.f.section.priceLabels[r.idx] ? `${r.f.section.priceLabels[r.idx]} · ` : ''}
                      {r.price ? `UGX ${ugx(r.price)}` : 'Ask'}
                    </span>
                  </span>
                  <span className="stepper">
                    <button onClick={() => onStep(r, -1)} aria-label="One less">
                      {r.qty === 1 ? <Trash2 className="ic-s" /> : <Minus className="ic-s" />}
                    </button>
                    <span>{r.qty}</span>
                    <button onClick={() => onStep(r, 1)} aria-label="One more">
                      <Plus className="ic-s" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="pick-total">
              <span>Estimated total</span>
              <strong>UGX {ugx(total)}</strong>
            </div>
            <button className="cta" onClick={onWaiter}>
              <HandPlatter className="ic" /> Show to my server
            </button>
            <button className="ghost" onClick={onClear}>
              Clear my list
            </button>
            <p className="sheet-hint">This list stays on your phone. It is not an order until your server takes it.</p>
          </>
        )}
      </div>
    </div>
  );
}

function WaiterView({ rows, total, at, onClose }: { rows: PickRow[]; total: bigint; at: string | null; onClose: () => void }) {
  return (
    <div className="waiter" role="dialog" aria-modal aria-label="Order list for your server">
      <button className="sheet-x" onClick={onClose} aria-label="Close">
        <X className="ic" />
      </button>
      <Monogram className="waiter-mono" />
      <p className="waiter-kicker">Hello! I’d like to order{at ? ` · ${at}` : ''}</p>
      <ul className="waiter-list">
        {rows.map((r) => (
          <li key={r.key}>
            <span className="waiter-q">{r.qty}×</span>
            <span className="waiter-name">
              {r.f.item.name}
              {r.f.item.size ? ` ${r.f.item.size}` : ''}
              {r.f.section.priceLabels[r.idx] ? <em> · {r.f.section.priceLabels[r.idx]}</em> : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="waiter-total">About UGX {ugx(total)}</p>
    </div>
  );
}

function WifiCard({ name, password }: { name: string; password: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="wifi">
      <Wifi className="ic" aria-hidden />
      <div className="wifi-main">
        <span className="wifi-k">Free Wi-Fi</span>
        <span className="wifi-v">{name}</span>
        {password && <span className="wifi-p">Password: {password}</span>}
      </div>
      {password && (
        <button
          className="wifi-copy"
          onClick={() => {
            void navigator.clipboard?.writeText(password).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? <Check className="ic-s" /> : <Copy className="ic-s" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}

/** The welcome curtain: once a visit, a second and a half, tap to skip. */
function Splash({ theme, greeting }: { theme: GuestMenuTheme; greeting: string | null }) {
  const [state, setState] = useState<'show' | 'leave' | 'gone'>('show');
  useEffect(() => {
    let seen = false;
    try {
      seen = !!sessionStorage.getItem('rb-menu-splash');
      sessionStorage.setItem('rb-menu-splash', '1');
    } catch {
      /* fine */
    }
    if (seen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setState('gone');
      return;
    }
    const a = setTimeout(() => setState('leave'), 1500);
    const b = setTimeout(() => setState('gone'), 2200);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  if (state === 'gone') return null;
  return (
    <div className={`splash ${state === 'leave' ? 'leave' : ''}`} onClick={() => setState('gone')} aria-hidden>
      <div className="splash-in">
        <Monogram className="splash-mono" />
        <p className="splash-name">Reberon Hotel</p>
        <p className="splash-tag">{greeting ?? 'Stay in comfort, leave with memories'}</p>
      </div>
      <span className="splash-glow" style={{ background: `radial-gradient(circle, ${theme.colors.accent}55, transparent 60%)` }} />
    </div>
  );
}

function FairyLights() {
  return (
    <div className="lights" aria-hidden>
      {Array.from({ length: 22 }, (_, i) => (
        <span key={i} style={{ ['--n' as string]: i }} />
      ))}
    </div>
  );
}

/** A little countdown on the right days: to Christmas, to midnight on New Year's Eve. */
function Occasion({ theme }: { theme: GuestMenuTheme }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return null;
  const { y, m, d } = kampalaYmd(new Date(now));
  if (theme.key === 'christmas' && m === 12 && d < 25) {
    const days = 25 - d;
    return <p className="occasion">{days === 1 ? 'Christmas is tomorrow!' : `${days} days to Christmas`}</p>;
  }
  if (theme.key === 'newyear' && m === 12 && d === 31) {
    const midnight = Date.UTC(y + 1, 0, 1) - 3 * 3600_000; // Kampala is UTC+3
    const left = Math.max(0, midnight - now);
    const hh = String(Math.floor(left / 3600_000)).padStart(2, '0');
    const mm = String(Math.floor((left % 3600_000) / 60_000)).padStart(2, '0');
    const ss = String(Math.floor((left % 60_000) / 1000)).padStart(2, '0');
    return (
      <p className="occasion countdown">
        Countdown to {y + 1} · <span className="tabular">{hh}:{mm}:{ss}</span>
      </p>
    );
  }
  return null;
}

function Empty() {
  return (
    <div className="shell theme-classic is-dark">
      <main className="page empty">
        <Monogram className="splash-mono" />
        <h1 className="welcome">Our menu is being refreshed</h1>
        <p className="welcome-msg">Please ask your server for a printed menu. Thank you!</p>
      </main>
    </div>
  );
}
