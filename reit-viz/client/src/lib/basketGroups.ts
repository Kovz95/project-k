// Group a basket's members by classification levels (docs/universe-group-by-plan.md
// §13): Universe › Baskets. Pure: the tree is universeGroups' own, members are
// read through a symbol → row lookup (memberRowLookup).
import { allGroupKeys, buildClassGroups, pathKeysOf, type GroupNode } from "@/lib/universeGroups";

type RowLookup = Map<string, Record<string, unknown>>;

/** One fold state per basket: the same group in two baskets folds on its own. */
export const basketGroupKey = (basketId: string, key: string): string => `${basketId}|${key}`;

const up = (t: string) => String(t).trim().toUpperCase();

/** A member's value at a level, or blank when neither universe has the name. */
export const memberValueGetter = (rows: RowLookup) => (ticker: string, level: string) => {
  const v = rows.get(up(ticker))?.[level];
  return typeof v === "string" ? v : v == null ? null : String(v);
};

/** Each member's share of the basket's weight when the weighting fixes it (equal,
 *  custom; custom as normalized, the same way the card's preview does). Null for
 *  the schemes that move with the data (market cap, inverse vol, price). */
export function fixedBasketWeights(b: { tickers: string[]; weighting: string; customWeights?: Record<string, number> }): Map<string, number> | null {
  const n = b.tickers.length;
  if (n === 0) return null;
  if (b.weighting === "equal") return new Map(b.tickers.map((t) => [t, 1 / n]));
  if (b.weighting !== "custom") return null;
  const raw = b.tickers.map((t) => {
    const w = b.customWeights?.[t];
    return typeof w === "number" && Number.isFinite(w) && w >= 0 ? w : 1 / n;
  });
  const total = raw.reduce((a, w) => a + w, 0);
  if (!(total > 0)) return null;
  return new Map(b.tickers.map((t, i) => [t, raw[i] / total]));
}

/** The member tree: groups A→Z, members in basket order; with weights, each
 *  header's `sums.weight.total` is its share of the basket. */
export function basketMemberTree(
  tickers: string[],
  levels: string[],
  rows: RowLookup,
  weights?: Map<string, number> | null,
): GroupNode<string>[] {
  return buildClassGroups(tickers, levels, {
    get: memberValueGetter(rows),
    sums: weights ? { weight: (t) => weights.get(t) ?? null } : undefined,
  });
}

/** Every header key of every basket, scoped per basket (for Collapse all). */
export function basketGroupKeys(baskets: Array<{ id: string; tickers: string[] }>, levels: string[], rows: RowLookup): string[] {
  if (levels.length === 0) return [];
  const out: string[] = [];
  for (const b of baskets) for (const k of allGroupKeys(basketMemberTree(b.tickers, levels, rows))) out.push(basketGroupKey(b.id, k));
  return out;
}

/** The scoped keys of the headers a member sits under, to open them after an add. */
export function memberPathKeys(basketId: string, ticker: string, levels: string[], rows: RowLookup): string[] {
  return pathKeysOf(ticker, levels, memberValueGetter(rows)).map((k) => basketGroupKey(basketId, k));
}
