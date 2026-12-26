// The Signal Performance pages' own rules for what they show, moved as they stood out of the components that drew
// them (StocksPanel's By stock table, SignalDetail's Name breakdown, the Dashboard's signal table), so the
// connector's `signal_performance` (server/mcp/siteTools.ts) shows the same. Pure: types only from the actions.
import type { BreakdownRow, DashboardSignals, HorizonStats, StockRow } from "./signal-actions";

/** A name needs this many fires before it is ranked: one lucky trade tops any list. */
export const MIN_STOCK_FIRES = 5;

/** By stock's columns, by the key its sort takes. */
export const STOCK_SORTS: Record<string, (r: StockRow) => string | number | null> = {
  symbol: (r) => r.symbol,
  type: (r) => r.type,
  fired: (r) => r.fired,
  edge: (r) => r.stats.edge,
  ret: (r) => r.stats.ret,
  beat: (r) => r.stats.beat,
};

/** Which way a column sorts when first picked: down, but the name and the property type. */
export const stockSortDesc = (by: string): boolean => by !== "symbol" && by !== "type";

/** By stock's rows as the table lists them: the thin ones out unless `all`, those matching `find`, sorted. */
export function stockRowsView(data: readonly StockRow[], sort: { by: string; desc: boolean }, find: string, all: boolean): StockRow[] {
  const by = STOCK_SORTS[sort.by] ?? STOCK_SORTS.edge, text = find.trim().toLowerCase();
  return data
    .filter((r) => (all || r.stats.nEdge >= MIN_STOCK_FIRES) && (!text || `${r.symbol} ${r.name} ${r.type}`.toLowerCase().includes(text)))
    .sort((a, b) => {
      const x = by(a), y = by(b);
      if (x == null || y == null) return x == null && y == null ? a.symbol.localeCompare(b.symbol) : x == null ? 1 : -1;
      const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return (sort.desc ? -c : c) || a.symbol.localeCompare(b.symbol);
    });
}

/** How many names By stock leaves out for having too few fires. */
export const thinStocks = (data: readonly StockRow[]): number => data.filter((r) => r.stats.nEdge < MIN_STOCK_FIRES).length;

/** A signal's Name breakdown counts a name from this many fires (the Property type one too). */
export const NAME_BREAKDOWN_MIN = 5;

/** A breakdown's rows with enough fires to show: compared fires, else fires with a price. */
export const breakdownEnough = (rows: readonly BreakdownRow[], min: number): BreakdownRow[] => rows.filter((r) => (r.stats.nEdge || r.stats.n) >= min);

/** What a record's cell shows: the edge (or with `plain`, the plain return) over the fires it rests on, else nothing. */
export const cellValue = (h: HorizonStats, plain = false): number | null => {
  const n = plain ? h.n : h.nEdge, v = plain ? h.ret : h.edge;
  return !n || v == null ? null : v;
};

/** The Dashboard's signal table shows the edge after these many trading days. */
export const DASHBOARD_EDGE_DAYS = [5, 20] as const;

/** A dashboard row's record at a horizon. */
export const statAt = (row: DashboardSignals["rows"][number], days: number): HorizonStats => row.stats.find((h) => h.days === days)!;
