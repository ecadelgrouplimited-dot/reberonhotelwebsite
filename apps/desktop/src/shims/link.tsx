/**
 * next/link for the desktop: a real <a> (so right-click, focus and
 * Ctrl+click still mean what they should) whose plain click navigates in
 * place through the desktop router instead of reloading the window.
 */
import { forwardRef } from "react";
import type { AnchorHTMLAttributes, MouseEvent, ReactNode, Ref } from "react";
import { navigate } from "./navigation";

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string | { pathname: string; query?: Record<string, string> };
  children?: ReactNode;
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
  shallow?: boolean;
  passHref?: boolean;
  locale?: string | false;
};

function toHref(href: LinkProps["href"]): string {
  if (typeof href === "string") return href;
  const q = href.query ? "?" + new URLSearchParams(href.query).toString() : "";
  return href.pathname + q;
}

const Link = forwardRef(function Link(
  { href, children, prefetch, replace, scroll, shallow, passHref, locale, onClick, ...rest }: LinkProps,
  ref: Ref<HTMLAnchorElement>,
) {
  void prefetch;
  void shallow;
  void passHref;
  void locale;
  const to = toHref(href);
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (rest.target && rest.target !== "_self") return;
    if (/^(https?:|mailto:|tel:)/.test(to) && !to.startsWith(window.location.origin)) return;
    e.preventDefault();
    navigate(to, { replace, scroll });
  };
  return (
    <a ref={ref} href={to} onClick={handle} {...rest}>
      {children}
    </a>
  );
});

export default Link;
