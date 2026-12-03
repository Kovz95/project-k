// Ported from stockalert/apps/ui/web/lib/alert-sort.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * Column sorting for the alert tables on /alerts and /alerts/delete.
 *
 * The server sorts the whole result set before paging (ListAlerts sort_by /
 * sort_desc, SearchAlertsPaginated in database/sql/queries/alert_queries.sql).
 * compareAlerts applies the same rules in the browser for the browser-filter
 * path (needsClientFiltering), where every match is streamed and paged here.
 *
 * Keep ALERT_SORT_KEYS equal to alertSortKeys in
 * apps/grpc/alert_service/sort.go: a Go test reads this file and checks.
 */
import type { AlertData } from "@/stock-alerts/actions/alert-actions";

export const ALERT_SORT_KEYS = [
  "name",
  "ticker",
  "timeframe",
  "exchange",
  "last_triggered",
  "updated_at",
] as const;

export type AlertSortKey = (typeof ALERT_SORT_KEYS)[number];

/** `by: ""` is the default order: updated, newest first. */
export type AlertSort = { by: AlertSortKey | ""; desc: boolean };

export const DEFAULT_ALERT_SORT: AlertSort = { by: "", desc: false };

/** What the default order looks like as a column sort (the Alerts page shows it). */
export const UPDATED_NEWEST_FIRST: AlertSort = { by: "updated_at", desc: true };

const DATE_KEYS: ReadonlySet<AlertSortKey> = new Set(["last_triggered", "updated_at"]);

/**
 * The sort after clicking a header. `shown` is the sort the table displays
 * (for the default order, the column it stands for, if any). Clicking the
 * shown column reverses it; any other column starts newest first for dates
 * and A→Z for text.
 */
export function nextAlertSort(shown: AlertSort | null, key: AlertSortKey): AlertSort {
  if (shown?.by === key) return { by: key, desc: !shown.desc };
  return { by: key, desc: DATE_KEYS.has(key) };
}

/** The ticker cell's text: a ratio alert shows its pair, as the server sorts it. */
export function alertTickerLabel(
  alert: Pick<AlertData, "isRatio" | "ticker" | "ticker1" | "ticker2">
): string {
  return alert.isRatio ? `${alert.ticker1 ?? ""}/${alert.ticker2 ?? ""}` : alert.ticker;
}

// lower(NULLIF(x, '')) COLLATE "C": blank → null; otherwise lower-cased text
// compared by code point, which is the order of its UTF-8 bytes.
function textKey(s: string | null | undefined): string | null {
  return s ? s.toLowerCase() : null;
}

function compareCodePoints(a: string, b: string): number {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const ca = ia.next();
    const cb = ib.next();
    if (ca.done || cb.done) return ca.done === cb.done ? 0 : ca.done ? -1 : 1;
    const d = ca.value.codePointAt(0)! - cb.value.codePointAt(0)!;
    if (d !== 0) return d;
  }
}

function dateKey(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/** Nulls last whatever the direction, as `NULLS LAST` on both SQL entries. */
function compareNullsLast<T>(
  a: T | null,
  b: T | null,
  desc: boolean,
  cmp: (x: T, y: T) => number
): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const d = cmp(a, b);
  return desc ? -d : d;
}

type Sortable = Pick<
  AlertData,
  | "alertId"
  | "name"
  | "isRatio"
  | "ticker"
  | "ticker1"
  | "ticker2"
  | "timeframe"
  | "exchange"
  | "lastTriggered"
  | "updatedAt"
>;

function columnKey(a: Sortable, by: AlertSortKey): string | number | null {
  switch (by) {
    case "name":
      return textKey(a.name);
    case "ticker":
      return textKey(alertTickerLabel(a));
    case "timeframe":
      return textKey(a.timeframe);
    case "exchange":
      return textKey(a.exchange);
    case "last_triggered":
      return dateKey(a.lastTriggered);
    case "updated_at":
      return dateKey(a.updatedAt);
  }
}

const byNumber = (x: number, y: number) => x - y;

/**
 * Sort comparator with the server's rules: the chosen column (case-insensitive
 * text, blanks and never-triggered last in both directions), then updated
 * newest first, then name, then alert id, so equal rows keep one order.
 *
 * Browser dates have millisecond precision and the database keeps
 * microseconds, so rows tied here may be ordered differently on the server.
 * Each path is still stable on its own.
 */
export function compareAlerts(a: Sortable, b: Sortable, sort: AlertSort): number {
  if (sort.by) {
    const ka = columnKey(a, sort.by);
    const kb = columnKey(b, sort.by);
    const d = DATE_KEYS.has(sort.by)
      ? compareNullsLast(ka as number | null, kb as number | null, sort.desc, byNumber)
      : compareNullsLast(ka as string | null, kb as string | null, sort.desc, compareCodePoints);
    if (d !== 0) return d;
  }
  const u = compareNullsLast(dateKey(a.updatedAt), dateKey(b.updatedAt), true, byNumber);
  if (u !== 0) return u;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.alertId < b.alertId ? -1 : a.alertId > b.alertId ? 1 : 0;
}

/**
 * The browser-filter path's rows in display order. The default order is the
 * stream's own (the server's default), so it's left as is.
 */
export function sortAlerts<T extends Sortable>(alerts: T[], sort: AlertSort): T[] {
  if (!sort.by) return alerts;
  return [...alerts].sort((a, b) => compareAlerts(a, b, sort));
}
