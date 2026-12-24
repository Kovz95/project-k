// One list for viz and the alert app (docs/valuation-alerts-and-lists-plan.md, L1). A saved list is today's basket
// (baskets.json, `/api/baskets` for its readers) plus what portfolios have and baskets didn't:
//   pairs  two names, in the order given (the alert app's portfolio pairs lost the leg order);
//   alerts whether the list's Discord delivery is on (its webhook is never in viz: the alert app keeps it);
//   kind   "list", or "book" for the Long/Short Book's lists (sent to the alert app as book:all, book:long, book:short).
// A basket saved from the Baskets page doesn't carry these: the server keeps the stored ones (keepListFields).

export interface ListPair { a: string; b: string }
export interface ListAlerts { enabled: boolean }
export type ListKind = "list" | "book";

/** A saved list as stored: a basket's fields (kept as they are) and the list's own. */
export interface SavedList {
  id: string;
  name: string;
  tickers: string[];
  pairs: ListPair[];
  alerts: ListAlerts;
  kind: ListKind;
  [basketField: string]: unknown;
}

/** The fields a list has and a basket didn't. */
export const LIST_FIELDS = ["pairs", "alerts", "kind"] as const;

const clean = (t: unknown): string => (typeof t === "string" ? t.trim().toUpperCase() : "");

/** A pair as stored: both legs, different, in the order given; null when it isn't one. */
export function normalizePair(p: unknown): ListPair | null {
  const x = p as { a?: unknown; b?: unknown } | null;
  const a = clean(x?.a), b = clean(x?.b);
  return a && b && a !== b ? { a, b } : null;
}

/** A list's own fields, read from anything (a stored basket has none): pairs without repeats, alerts off unless
 *  said, kind "list" unless "book". */
export function listFieldsOf(raw: unknown): Pick<SavedList, "pairs" | "alerts" | "kind"> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const pairs: ListPair[] = [];
  for (const p of Array.isArray(r.pairs) ? r.pairs : []) {
    const q = normalizePair(p);
    if (q && !seen.has(`${q.a}|${q.b}`)) { seen.add(`${q.a}|${q.b}`); pairs.push(q); }
  }
  const alerts = r.alerts as { enabled?: unknown } | undefined;
  return { pairs, alerts: { enabled: alerts?.enabled === true }, kind: r.kind === "book" ? "book" : "list" };
}

/** A stored basket or list as a list, or null when it has no id, name or ticker list. Its basket fields are kept as
 *  they are, so `/api/baskets` answers what it always did. */
export function asList(raw: unknown): SavedList | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r.id !== "string" || !r.id || typeof r.name !== "string" || !Array.isArray(r.tickers)) return null;
  return { ...r, id: r.id, name: r.name, tickers: r.tickers.filter((t): t is string => typeof t === "string"), ...listFieldsOf(r) };
}

/** A basket saved through `/api/baskets`: its body replaces the stored basket, but the list's own fields it doesn't
 *  carry are kept from the stored one (the Baskets page doesn't know them). */
export function keepListFields(stored: Record<string, unknown> | undefined, incoming: Record<string, unknown>): Record<string, unknown> {
  if (!stored) return incoming;
  const out = { ...incoming };
  for (const f of LIST_FIELDS) if (!(f in incoming) && f in stored) out[f] = stored[f];
  return out;
}
