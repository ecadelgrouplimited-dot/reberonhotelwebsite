export interface EmailSections {
  /** "Your requests" — echoed back so the guest sees they were heard */
  requests?: { items: string[]; eta?: string | null; emptyText?: string };
  /** "Questions or requests?" — one-tap buttons, map first (Google Maps works from wherever the guest is) */
  reach?: { mapLink?: string | null; whatsapp?: string | null; call?: string | null; callLabel?: string | null; email?: string | null; emailLabel?: string | null; hours?: string | null };
}

export interface EmailBrand {
  name: string;
  tagline?: string | null;
  address?: string | null;
  mapLink?: string | null;
  site?: string | null;
  /** Absolute https URLs of the logo (light-on-navy PNG) and the faint watermark; mail clients need real URLs. */
  logoUrl?: string | null;
  watermarkUrl?: string | null;
}

export interface EmailContent {
  to: string;
  subject: string;
  heading: string;
  paragraphs: string[];
  facts?: [string, string][];
  action?: { label: string; url: string };
  footnote?: string;
  replyTo?: string;
  sections?: EmailSections;
  brand?: EmailBrand;
  /** Small text attachments (e.g. a calendar .ics). Kept as strings so queued jobs stay plain JSON. */
  attachments?: { filename: string; content: string; contentType: string }[];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const NAVY = '#1A1E43';
const COPPER = '#D76E1B';
const INK = '#262B38';
const MUTED = '#7A8094';
const CARD = '#F7F4EE';
const LINE = '#E7E2D6';

const h2 = (t: string) => `<h2 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:19px;color:#121526;margin:30px 0 12px">${esc(t)}</h2>`;
const p = (t: string, style = '') => `<p style="font-size:15px;line-height:1.65;color:${INK};margin:0 0 12px;${style}">${esc(t)}</p>`;
/** Pill buttons that wrap onto new lines on a phone instead of squeezing a table row. */
const button = (label: string, url: string, bg = COPPER, fg = '#FFFFFF', border = bg) =>
  `<a href="${esc(url)}" style="display:inline-block;margin:0 6px 8px 0;padding:12px 20px;border-radius:999px;background:${bg};border:1px solid ${border};color:${fg};font-weight:600;text-decoration:none;font-size:14px;white-space:nowrap">${esc(label)}</a>`;
const buttons = (html: string) => `<div style="margin:6px 0 0;line-height:1">${html}</div>`;

function sectionsHtml(s: EmailSections | undefined) {
  if (!s) return '';
  let out = '';
  if (s.requests?.items.length) {
    const r = s.requests;
    out += h2('Your requests');
    out += `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CARD};border-radius:14px"><tr><td style="padding:16px 18px">`;
    out += r.items.map((i) => `<div style="font-size:15px;line-height:1.6;color:${INK};padding:3px 0"><span style="color:${COPPER};font-weight:700">✓</span>&nbsp; ${esc(i)}</div>`).join('');
    if (r.eta) out += `<div style="font-size:14px;line-height:1.6;color:${INK};padding-top:8px;border-top:1px solid ${LINE};margin-top:8px">Arriving around <b>${esc(r.eta)}</b></div>`;
    out += `</td></tr></table>`;
  }
  if (s.reach) {
    const r = s.reach;
    const btns = [
      r.mapLink ? button('Open in Google Maps', r.mapLink, NAVY) : '',
      r.whatsapp ? button('WhatsApp us', r.whatsapp, '#1FAF5A') : '',
      r.call ? button(r.callLabel ? `Call ${r.callLabel}` : 'Call us', r.call, NAVY) : '',
      r.email ? button(r.emailLabel ?? 'Email us', r.email, '#FFFFFF', NAVY, '#CFCBC0') : '',
    ].join('');
    if (btns) {
      out += h2('Questions or requests?');
      out += p('Reply to this email or reach us any time — pick-up, early check-in, a celebration, directions, or anything else. A person reads every message.', `color:${MUTED};font-size:14px`);
      out += buttons(btns);
      if (r.hours) out += p(r.hours, `color:${MUTED};font-size:13px;margin-top:4px`);
    }
  }
  return out;
}

function sectionsText(s: EmailSections | undefined) {
  if (!s) return [];
  const out: string[] = [];
  if (s.requests?.items.length) {
    out.push('', 'YOUR REQUESTS');
    out.push(...s.requests.items.map((i) => `✓ ${i}`));
    if (s.requests.eta) out.push(`Arriving around ${s.requests.eta}`);
  }
  if (s.reach) {
    const r = s.reach;
    const lines = [r.mapLink && `Map & directions: ${r.mapLink}`, r.whatsapp && `WhatsApp: ${r.whatsapp}`, r.call && `Call: ${r.callLabel ?? r.call.replace(/^tel:/, '')}`, r.email && `Email: ${r.emailLabel ?? r.email.replace(/^mailto:/, '')}`, r.hours].filter(Boolean) as string[];
    if (lines.length) out.push('', 'QUESTIONS OR REQUESTS? Reply to this email or reach us any time.', ...lines);
  }
  return out;
}

/** Table-based HTML that looks like a hotel in every mail client, plus a plain-text twin. */
export function renderEmail(c: EmailContent, hotelName = c.brand?.name ?? 'Reberon Hotel') {
  const b = c.brand;
  const facts = c.facts?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;background:${CARD};border-radius:14px"><tr><td style="padding:6px 18px">${c.facts
        .map(
          ([k, v], i) =>
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:10px 0;${i ? `border-top:1px solid ${LINE};` : ''}color:#8A867B;font-size:13px;width:40%;vertical-align:top">${esc(k)}</td><td style="padding:10px 0;${i ? `border-top:1px solid ${LINE};` : ''}color:#121513;font-size:15px;font-weight:${/total|balance|booking/i.test(k) ? 600 : 400}">${esc(v)}</td></tr></table>`,
        )
        .join('')}</td></tr></table>`
    : '';
  const action = c.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="background:${COPPER};border-radius:999px"><a href="${esc(c.action.url)}" style="display:inline-block;padding:14px 26px;color:#FFFFFF;font-weight:600;text-decoration:none;font-size:15px">${esc(c.action.label)}</a></td></tr></table>`
    : '';
  const footer = [esc(hotelName), b?.address ? esc(b.address) : 'Kapchorwa, Uganda', b?.mapLink ? `<a href="${esc(b.mapLink)}" style="color:${MUTED}">Map</a>` : '', b?.site ? `<a href="${esc(b.site)}" style="color:${MUTED}">${esc(b.site.replace(/^https?:\/\//, ''))}</a>` : 'reberonhotel.com']
    .filter(Boolean)
    .join(' · ');
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#F4F5F8;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F5F8;padding:32px 12px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#FFFFFF;border-radius:18px;overflow:hidden">
      <tr><td style="background:${NAVY};padding:26px 32px;color:#FFFFFF;border-bottom:3px solid ${COPPER}">
        ${b?.logoUrl ? `<img src="${esc(b.logoUrl)}" width="230" alt="${esc(hotelName)}" style="display:block;border:0;outline:none;width:230px;max-width:100%;height:auto">` : `<div style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:.5px">${esc(hotelName)}</div><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${COPPER};margin-top:6px">${esc(b?.tagline || 'Kapchorwa · Mount Elgon')}</div>`}
      </td></tr>
      <tr><td style="padding:32px;background-color:#FFFFFF${b?.watermarkUrl ? `;background-image:url('${esc(b.watermarkUrl)}');background-repeat:no-repeat;background-position:right 16px bottom 16px;background-size:260px auto` : ''}">
        <h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;line-height:1.25;color:#121526;margin:0 0 18px">${esc(c.heading)}</h1>
        ${c.paragraphs.map((x) => p(x)).join('')}
        ${facts}${action}
        ${sectionsHtml(c.sections)}
        ${c.footnote ? `<p style="font-size:13px;line-height:1.6;color:${MUTED};margin:24px 0 0">${esc(c.footnote)}</p>` : ''}
      </td></tr>
      <tr><td style="padding:20px 32px;background:#F6F1E7;color:${MUTED};font-size:12px;line-height:1.6;border-top:1px solid ${LINE}">
        <div style="font-family:Georgia,'Times New Roman',serif;font-size:14px;color:${NAVY};margin-bottom:4px">${esc(hotelName)}${b?.tagline ? ` — <i>${esc(b.tagline)}</i>` : ''}</div>${footer}
        <div style="margin-top:8px;font-size:11px;color:#A29E92">This is an official message from ${esc(hotelName)}. Please keep it for your records.</div>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
  const text = [
    c.heading,
    '',
    ...c.paragraphs,
    ...(c.facts?.length ? ['', ...c.facts.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(c.action ? ['', `${c.action.label}: ${c.action.url}`] : []),
    ...sectionsText(c.sections),
    ...(c.footnote ? ['', c.footnote] : []),
    '',
    `— ${hotelName}${b?.address ? `, ${b.address}` : ', Kapchorwa'}`,
    ...(b?.mapLink ? [b.mapLink] : []),
  ].join('\n');
  return { html, text };
}
