import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Glyph = (p: { className?: string }) => ReactNode;
const svg = (d: string): Glyph => function Icon({ className }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d={d} />
    </svg>
  );
};

const Instagram: Glyph = ({ className }) => (
  <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="5.2" />
    <circle cx="12" cy="12" r="4.1" />
    <circle cx="17.3" cy="6.7" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

const GLYPHS: Record<string, { label: string; icon: Glyph }> = {
  instagram: { label: 'Instagram', icon: Instagram },
  facebook: { label: 'Facebook', icon: svg('M13.5 21v-7.5H16l.4-3H13.5V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21h3Z') },
  tiktok: { label: 'TikTok', icon: svg('M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z') },
  x: { label: 'X', icon: svg('M17.7 3h3.1l-6.8 7.8L22 21h-6.3l-4.9-6.4L5.2 21H2.1l7.3-8.3L1.7 3h6.4l4.4 5.9L17.7 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11 14.5Z') },
  youtube: { label: 'YouTube', icon: svg('M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z') },
  linkedin: { label: 'LinkedIn', icon: svg('M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4V21H3V9.75Zm6.5 0h3.83v1.54h.05c.53-1 1.84-2.06 3.79-2.06 4.05 0 4.8 2.67 4.8 6.14V21h-4v-5.04c0-1.2-.02-2.75-1.68-2.75-1.68 0-1.94 1.31-1.94 2.66V21h-4V9.75Z') },
};

const ORDER = ['instagram', 'facebook', 'tiktok', 'x', 'youtube', 'linkedin'];

/** Round icon links for the social pages set in the House (Settings → Social channels). Renders nothing when none are set. */
export function SocialLinks({ social, className, label = true }: { social: Record<string, string>; className?: string; label?: boolean }) {
  const links = ORDER.filter((k) => social[k]).map((k) => ({ key: k, href: social[k]!, ...GLYPHS[k]! }));
  if (!links.length) return null;
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      {label && <span className="text-xs uppercase tracking-widest text-fg-subtle">Follow us</span>}
      <ul className="flex items-center gap-2">
        {links.map((l) => (
          <li key={l.key}>
            <a
              href={l.href}
              target="_blank"
              rel="me noopener noreferrer"
              aria-label={`Reberon Hotel on ${l.label}`}
              title={l.label}
              className="grid size-10 place-items-center rounded-full border border-line-strong text-fg-muted transition-all duration-300 hover:-translate-y-0.5 hover:border-brand hover:bg-brand hover:text-brand-fg"
            >
              <l.icon className="size-[1.15rem]" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
