/**
 * Which website pages a special-day banner shows on (ADR-114). Kept apart from the Zod schemas so the website's
 * browser code can use it without carrying them.
 */

/** Paying, private and form pages: never interrupted, whatever pages are chosen. */
const BANNER_NEVER = ['/book', '/stay', '/verify', '/review', '/legal', '/events/rsvp', '/careers/apply'];
const under = (path: string, page: string) => path === page || (page !== '/' && path.startsWith(`${page}/`));
/** An empty list means every page; a page brings the pages under it ("/accommodation" and each room). */
export const bannerOnPage = (pages: readonly string[], path: string) => !BANNER_NEVER.some((x) => under(path, x)) && (!pages.length || pages.some((x) => under(path, x)));
