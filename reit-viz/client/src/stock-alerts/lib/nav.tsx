// next/link and next/navigation for the ported Stock Alerts pages, on viz's
// hash router (wouter). The section is mounted with <Route path="/stock-alerts"
// nest>, so ported code keeps the alert app's own paths ("/alerts/add") and they
// resolve to "#/stock-alerts/alerts/add".
//
// A query string lives in the real URL ("/?channel=x#/stock-alerts/inbox"),
// where wouter's useSearch reads it. Wouter's own hash navigate keeps the old
// query when the new href has none, so navigation here always sets or clears
// it. (reit-viz/docs/stock-alerts-merge-plan.md §4.2)
import * as React from "react";
import { useLocation, useParams as useWouterParams, useRouter as useWouterRouter, useSearch } from "wouter";
import { isInboxPopout } from "@/lib/popout";
import { isPhoneApp, PHONE_APP_QUERY } from "@/lib/phoneApp";
import { sendToMainWindow } from "@/stock-alerts/viz/main-window";

export const SECTION_BASE = "/stock-alerts";

type UrlObject = { pathname?: string; query?: Record<string, string | number | boolean | null | undefined> };
type Href = string | UrlObject;

const isExternal = (h: string) => /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//");

function hrefString(href: Href): string {
  if (typeof href === "string") return href;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(href.query ?? {})) if (v != null) q.set(k, String(v));
  const qs = q.toString();
  return (href.pathname ?? "") + (qs ? `?${qs}` : "");
}

/** The full URL a section href points at. `current` is the section-relative path. */
function resolveUrl(base: string, href: string, current: string): URL {
  const [beforeHash] = href.split("#");
  const qi = beforeHash.indexOf("?");
  let path = qi < 0 ? beforeHash : beforeHash.slice(0, qi);
  const query = qi < 0 ? "" : beforeHash.slice(qi + 1);
  if (!path) path = current; // "?x=1" alone stays on this page
  else if (!path.startsWith("/")) path = new URL(path, `http://x${current.endsWith("/") ? current : current + "/"}`).pathname;
  const url = new URL(window.location.href);
  url.hash = base + (path === "/" ? "" : path) || "/";
  url.search = query ? `?${query}` : "";
  return url;
}

function go(url: URL, replace: boolean) {
  if (isInboxPopout) {
    // The Inbox pop-out (docs/inbox-popout-plan.md) shows only the Inbox:
    // any other page opens in the viz window it came from.
    const path = url.hash.replace(/^#/, "");
    if (path !== `${SECTION_BASE}/inbox`) {
      const q = new URLSearchParams(url.search);
      q.delete("popout");
      const qs = q.toString();
      const section = path.startsWith(SECTION_BASE) ? path.slice(SECTION_BASE.length) || "/" : "/";
      sendToMainWindow({ type: "stock-alerts:navigate", href: section + (qs ? `?${qs}` : "") });
      return;
    }
    url.searchParams.set("popout", "inbox"); // a reload stays a pop-out
  }
  // The phone app (docs/phone-app-plan.md): a reload stays the phone app, and
  // /sw.js finds this window by the flag when a notification is tapped.
  if (isPhoneApp) url.searchParams.set(PHONE_APP_QUERY.key, PHONE_APP_QUERY.value);
  const oldURL = window.location.href;
  if (url.href === oldURL) return;
  if (replace) history.replaceState(null, "", url.href);
  else history.pushState(null, "", url.href);
  // wouter's hash location listens for hashchange (pushState doesn't fire it).
  dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: url.href }));
}

/**
 * Opens a section page from anywhere in viz, outside the section's own
 * router (viz's Charts and screeners link into Add Alert this way): the same
 * navigation as a section Link, so a query string doesn't reload the page.
 * `href` is section-relative, e.g. "/alerts/add?ticker=AAPL".
 */
export function navigateToSection(href: string): void {
  go(resolveUrl(SECTION_BASE, href, "/"), false);
}

function useNavContext() {
  const base = useWouterRouter().base || SECTION_BASE;
  const [current] = useLocation();
  return { base, current };
}

type LinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: Href;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | null;
};

const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, replace = false, scroll: _scroll, prefetch: _prefetch, onClick, target, ...rest },
  ref,
) {
  const { base, current } = useNavContext();
  const h = hrefString(href);
  if (isExternal(h)) return <a ref={ref} href={h} target={target} onClick={onClick} {...rest} />;
  const url = resolveUrl(base, h, current);
  return (
    <a
      ref={ref}
      href={url.pathname + url.search + url.hash}
      target={target}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (target && target !== "_self") return;
        e.preventDefault();
        go(url, replace);
      }}
      {...rest}
    />
  );
});
export default Link;

export function useRouter() {
  const { base, current } = useNavContext();
  return React.useMemo(
    () => ({
      push: (href: Href, _opts?: { scroll?: boolean }) => go(resolveUrl(base, hrefString(href), current), false),
      replace: (href: Href, _opts?: { scroll?: boolean }) => go(resolveUrl(base, hrefString(href), current), true),
      back: () => history.back(),
      forward: () => history.forward(),
      // Next re-runs server components here; the section's data is all
      // TanStack Query, so there is nothing to refresh.
      refresh: () => {},
      prefetch: (_href: string) => {},
    }),
    [base, current],
  );
}

/** The section-relative path ("/alerts"), as Next's usePathname gave it. */
export function usePathname(): string {
  return useLocation()[0];
}

/**
 * `window.location.pathname` for code outside React's render (the ported pages
 * call this instead): the section-relative path from the hash ("/inbox" for
 * "#/stock-alerts/inbox"), or "" on a viz page outside the section. In viz the
 * real pathname is always "/".
 */
export function sectionPathname(): string {
  const hash = window.location.hash.replace(/^#/, "").split("?")[0];
  if (hash !== SECTION_BASE && !hash.startsWith(`${SECTION_BASE}/`)) return "";
  return hash.slice(SECTION_BASE.length) || "/";
}

export function useSearchParams(): URLSearchParams {
  const search = useSearch();
  return React.useMemo(() => new URLSearchParams(search), [search]);
}

export function useParams<T extends Record<string, string> = Record<string, string>>(): T {
  return useWouterParams() as unknown as T;
}

/** Next's redirect() for client code: replaces the current entry. */
export function redirect(href: string): never {
  go(resolveUrl(SECTION_BASE, href, "/"), true);
  throw new Error(`redirect to ${href}`);
}
