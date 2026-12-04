// From the Inbox pop-out to the viz window it came from
// (docs/inbox-popout-plan.md §4): links that leave the Inbox (Edit, trigger
// history, Open in Charts, "Open viz") open there instead of replacing the
// Inbox in the small window. The viz window handles these messages in
// onMainWindowMessage (./inbox-window.tsx).
import { sendConfigToCharts, type ChartIndicatorHandoff } from "@/lib/chartIndicatorHandoff";

export type MainWindowMessage =
  /** A section page, e.g. "/alerts/history?ticker=AAPL". */
  | { type: "stock-alerts:navigate"; href: string }
  /** Open Charts with this research view (sendConfigToCharts' payload). */
  | { type: "stock-alerts:charts"; payload: Omit<ChartIndicatorHandoff, "createdAt"> }
  /** Just bring viz forward. */
  | { type: "stock-alerts:focus" };

const MESSAGE_TYPES = new Set(["stock-alerts:navigate", "stock-alerts:charts", "stock-alerts:focus"]);

export function isMainWindowMessage(data: unknown): data is MainWindowMessage {
  return !!data && typeof data === "object" && MESSAGE_TYPES.has((data as { type?: unknown }).type as string);
}

/** The viz window to send to: the pop-out's opener, or for the Keep-on-top
 *  iframe its floating window, whose listener belongs to the viz window
 *  that opened it. */
function mainTarget(): { win: Window; opener: boolean } | null {
  try {
    if (window.opener && !window.opener.closed) return { win: window.opener as Window, opener: true };
  } catch {
    // a cross-origin opener: not ours
  }
  if (window.parent !== window) return { win: window.parent, opener: false };
  return null;
}

/** A section-relative href as a full viz URL. */
function sectionUrl(href: string): string {
  const [path, query] = href.split("?");
  return `${window.location.origin}/${query ? `?${query}` : ""}#/stock-alerts${path === "/" ? "" : path}`;
}

export function sendToMainWindow(msg: MainWindowMessage): void {
  const target = mainTarget();
  if (target) {
    target.win.postMessage(msg, window.location.origin);
    // Inside the click, so the browser lets the pop-out raise its opener.
    if (target.opener) {
      try {
        target.win.focus();
      } catch {
        // best effort
      }
    }
    return;
  }
  // The viz window it came from is gone: open a new one.
  if (msg.type === "stock-alerts:charts") sendConfigToCharts(msg.payload, { newWindow: true });
  else window.open(msg.type === "stock-alerts:navigate" ? sectionUrl(msg.href) : `${window.location.origin}/#/`, "_blank");
}
