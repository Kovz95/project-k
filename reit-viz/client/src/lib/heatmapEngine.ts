// Heatmap — column definitions, peer / history z & percentile helpers and the
// row enrichment (incl. the Conviction composite), moved out of
// pages/Heatmap.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) compute identically.
import { isMetricUnavailable } from "@/lib/metricCategories";
import {
  getMultiMetricForAllTickers,
  getOhlcData,
  formatMetricDisplay,
  metricDecimals,
  type ClassifiedBase,
} from "@/lib/dataService";
import { marketOf } from "@/lib/tickerMarket";
import { apiRequest } from "@/lib/queryClient";
import type { FilterColumn } from "@/lib/columnFilters";
import { fixedNoNegZero } from "@/lib/dataService";
import { runsUpTo, type DateRuns } from "@shared/dateRuns";
import { isFreshAt } from "@shared/derivedMetrics";

// ── Column definitions ──

export interface ColDef {
  key: string;
  /** Long name: CSV header (kept stable) and fallback hover text. */
  label: string;
  /** Short header. User-added columns are saved WHOLE (localStorage
   *  reit-viz:heatmap:extra-cols-v1, workspaces / presets, the Reported KPIs
   *  template), so `short` / `label` stay the fallback for every display field. */
  short: string;
  metric: string;
  /** If true, lower values = cheaper = green. Default true for valuation. */
  lowerIsGreen?: boolean;
  /** Plain-English header (built-ins only; docs/plain-english-headers-plan.md §C13). Falls back to `short`. */
  header?: string;
  /** Hover definition (built-ins only). Falls back to `label`. */
  help?: { does: string; read?: string };
  /** Metric-family section row title (built-ins only). User columns show under "Added columns". */
  section?: string;
}

/** Display helpers: never read header/help/section directly — saved user columns lack them. */
export const colHeader = (c: ColDef): string => c.header ?? c.short;
export const colHelp = (c: ColDef): { does: string; read?: string } => c.help ?? { does: c.label };
export const colSection = (c: ColDef): string => c.section ?? "Added columns";

const S_VAL = "Valuation", S_GROWTH = "FFO growth", S_GROWTH2 = "AFFO & EPS growth", S_RE = "Real estate", S_PRICE = "Price", S_POS = "Short interest & ratings", S_LTM = "Valuation (LTM)", S_YLD = "Yields";
const MULT_READ = "Lower = cheaper (green).";
const YLD_READ = "Higher = cheaper (green).";

export const ALL_COLUMNS: ColDef[] = [
  { key: "pffo_fy2", label: "P/FFO FY2", short: "P/FFO", metric: "P/FFO FY2", lowerIsGreen: true, header: "P/FFO FY2", help: { does: "Price ÷ consensus FY2 FFO per share.", read: MULT_READ }, section: S_VAL },
  { key: "paffo_fy2", label: "P/AFFO FY2", short: "P/AFFO", metric: "P/AFFO FY2", lowerIsGreen: true, header: "P/AFFO FY2", help: { does: "Price ÷ consensus FY2 AFFO per share.", read: MULT_READ }, section: S_VAL },
  { key: "pe_fy2", label: "P/E FY2", short: "P/E", metric: "P/E FY2", lowerIsGreen: true, header: "P/E FY2", help: { does: "Price ÷ consensus FY2 EPS.", read: MULT_READ }, section: S_VAL },
  { key: "eveb_fy2", label: "EV/EBITDA FY2", short: "EV/EB", metric: "EV/EBITDA FY2", lowerIsGreen: true, header: "EV/EBITDA FY2", help: { does: "Enterprise value ÷ consensus FY2 EBITDA.", read: MULT_READ }, section: S_VAL },
  { key: "ffo_yield", label: "FFO Yield FY2", short: "FFO Yld", metric: "FFO Yield FY2", lowerIsGreen: false, header: "FFO yield FY2 %", help: { does: "Consensus FY2 FFO per share ÷ price.", read: YLD_READ }, section: S_VAL },
  { key: "div_yield", label: "Dividend Yield", short: "Div Yld", metric: "Dividend Yield", lowerIsGreen: false, header: "Div yield %", help: { does: "Annual dividend ÷ price.", read: YLD_READ }, section: S_VAL },
  { key: "ffo_gr_fy1", label: "FY1 FFO Growth", short: "FFO Gr1", metric: "FY1 FFO Growth", lowerIsGreen: false, header: "FFO growth FY1 %", help: { does: "Consensus FFO per share growth for the current fiscal year (FY1).", read: "Higher = green." }, section: S_GROWTH },
  { key: "ffo_gr_fy2", label: "FY2 FFO Growth", short: "FFO Gr2", metric: "FY2 FFO Growth", lowerIsGreen: false, header: "FFO growth FY2 %", help: { does: "Consensus FFO per share growth for next fiscal year (FY2).", read: "Higher = green." }, section: S_GROWTH },
  { key: "off_52h", label: "% off 52wk High", short: "vs 52H", metric: "% off 52wk High", lowerIsGreen: false, header: "vs 52w high %", help: { does: "Price vs its 52-week high, in % (workbook field): 0 = at the high, more negative = further below it.", read: "Higher (closer to the high) = green." }, section: S_PRICE },
  { key: "chg_1m", label: "1M Price Chg%", short: "1M Chg", metric: "1M Price Chg%", lowerIsGreen: false, header: "1M price %", help: { does: "Price change over the last month.", read: "Higher = green." }, section: S_PRICE },
  { key: "short_int", label: "Short Interest%", short: "SI%", metric: "Short Interest%", lowerIsGreen: true, header: "Short int. % float", help: { does: "Shares sold short as a % of the float (latest exchange report).", read: "Lower = green." }, section: S_POS },
  { key: "si_d1w", label: "SI Δ Last Report", short: "SIΔRpt", metric: "SI Δ Last Report", lowerIsGreen: true, header: "SI chg, last report (pp)", help: { does: "Change in short interest % vs the prior exchange report, in percentage points.", read: "Falling short interest (negative) = green." }, section: S_POS },
  { key: "si_d1m", label: "SI Δ 1M", short: "SIΔ1M", metric: "SI Δ 1M", lowerIsGreen: true, header: "SI chg ~1M (pp)", help: { does: "Change in short interest % over the last 2 exchange reports (about a month), in percentage points.", read: "Negative = green." }, section: S_POS },
  { key: "si_d3m", label: "SI Δ 3M", short: "SIΔ3M", metric: "SI Δ 3M", lowerIsGreen: true, header: "SI chg ~3M (pp)", help: { does: "Change in short interest % over the last 6 exchange reports (about 3 months), in percentage points.", read: "Negative = green." }, section: S_POS },
  { key: "buy_pct", label: "Buy%", short: "Buy%", metric: "Bull%", lowerIsGreen: false, header: "% Buy ratings", help: { does: "Share of covering analysts rating the stock Buy.", read: "Higher = green." }, section: S_POS },
  // LTM variants
  { key: "pffo_ltm", label: "P/FFO LTM", short: "P/FFO L", metric: "P/FFO LTM", lowerIsGreen: true, header: "P/FFO LTM", help: { does: "Price ÷ trailing-12-month FFO per share.", read: MULT_READ }, section: S_LTM },
  { key: "paffo_ltm", label: "P/AFFO LTM", short: "P/AFFO L", metric: "P/AFFO LTM", lowerIsGreen: true, header: "P/AFFO LTM", help: { does: "Price ÷ trailing-12-month AFFO per share.", read: MULT_READ }, section: S_LTM },
  { key: "pe_ltm", label: "P/E LTM", short: "P/E L", metric: "P/E LTM", lowerIsGreen: true, header: "P/E LTM", help: { does: "Price ÷ trailing-12-month EPS.", read: MULT_READ }, section: S_LTM },
  { key: "eveb_ltm", label: "EV/EBITDA LTM", short: "EV/EB L", metric: "EV/EBITDA LTM", lowerIsGreen: true, header: "EV/EBITDA LTM", help: { does: "Enterprise value ÷ trailing-12-month EBITDA.", read: MULT_READ }, section: S_LTM },
  // Additional Yields
  { key: "affo_yield_fy2", label: "AFFO Yield FY2", short: "AFFO Yld", metric: "AFFO Yield FY2", lowerIsGreen: false, header: "AFFO yield FY2 %", help: { does: "Consensus FY2 AFFO per share ÷ price.", read: YLD_READ }, section: S_YLD },
  { key: "ffo_yield_ltm", label: "FFO Yield LTM", short: "FFO Y L", metric: "FFO Yield LTM", lowerIsGreen: false, header: "FFO yield LTM %", help: { does: "Trailing-12-month FFO per share ÷ price.", read: YLD_READ }, section: S_YLD },
  { key: "affo_yield_ltm", label: "AFFO Yield LTM", short: "AFFO Y L", metric: "AFFO Yield LTM", lowerIsGreen: false, header: "AFFO yield LTM %", help: { does: "Trailing-12-month AFFO per share ÷ price.", read: YLD_READ }, section: S_YLD },
  // Growth
  { key: "affo_gr_fy1", label: "FY1 AFFO Growth", short: "AFFO Gr1", metric: "FY1 AFFO Growth", lowerIsGreen: false, header: "AFFO growth FY1 %", help: { does: "Consensus AFFO per share growth for the current fiscal year.", read: "Higher = green." }, section: S_GROWTH2 },
  { key: "affo_gr_fy2", label: "FY2 AFFO Growth", short: "AFFO Gr2", metric: "FY2 AFFO Growth", lowerIsGreen: false, header: "AFFO growth FY2 %", help: { does: "Consensus AFFO per share growth for next fiscal year.", read: "Higher = green." }, section: S_GROWTH2 },
  { key: "eps_gr_fy1", label: "FY1 EPS Growth", short: "EPS Gr1", metric: "FY1 EPS Growth", lowerIsGreen: false, header: "EPS growth FY1 %", help: { does: "Consensus EPS growth for the current fiscal year.", read: "Higher = green." }, section: S_GROWTH2 },
  { key: "eps_gr_fy2", label: "FY2 EPS Growth", short: "EPS Gr2", metric: "FY2 EPS Growth", lowerIsGreen: false, header: "EPS growth FY2 %", help: { does: "Consensus EPS growth for next fiscal year.", read: "Higher = green." }, section: S_GROWTH2 },
];

export const ALL_METRICS = ALL_COLUMNS.map(c => c.metric);

// Columns that fold into the "Conviction" composite — the valuation lenses where
// cheap = attractive. Each name's conviction = mean attractiveness z across these
// (orientation-adjusted so + = cheap/long), so a high score = cheap on EVERYTHING.
export const CONVICTION_KEYS = ["pffo_fy2", "paffo_fy2", "pe_fy2", "eveb_fy2", "ffo_yield", "div_yield"];

// Metrics that are computed from deltas on the client side (SI Δ) — no trailing history available
export const COMPUTED_METRICS = new Set(["SI Δ Last Report", "SI Δ 1W", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M"]);

// Metrics we can fetch trailing history for (exclude computed delta metrics)
export const TRAILING_METRICS = [...new Set(
  ALL_COLUMNS.filter(c => !COMPUTED_METRICS.has(c.metric)).map(c => c.metric)
)];

// ── View mode: current metrics table vs pairwise ratio-dislocation matrix ──
export type ViewMode = "metrics" | "matrix";

// Past this many names the pair matrix runs on a worker and draws on a canvas.
// It isn't a limit: every name still runs.
export const MATRIX_TABLE_NAMES = 40;

// ── Two orthogonal controls ──
// Reference: what are we comparing against?
export type Reference = "peers" | "history";
// Display: what numbers to show + what drives color?
export type DisplayMode = "raw" | "zscore" | "percentile" | "none";

// ── Helper: compute z-scores within a group ──
export function zScoresForColumn(
  values: (number | null)[],
): (number | null)[] {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length < 3) return values.map(() => null);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const std = Math.sqrt(valid.reduce((a, b) => a + (b - mean) ** 2, 0) / valid.length);
  if (std < 1e-9) return values.map(() => null);
  return values.map(v => (v !== null ? (v - mean) / std : null));
}

// ── Peer percentiles within a group ──
export function peerPercentilesForColumn(
  values: (number | null)[],
): (number | null)[] {
  const validVals = values.filter((v): v is number => v !== null);
  if (validVals.length < 2) return values.map(() => null);
  return values.map(v => {
    if (v === null) return null;
    const below = validVals.filter(x => x < v).length;
    return (below / validVals.length) * 100;
  });
}

// ── Color mapping: z-score → cell background ──
export function zColor(z: number | null, lowerIsGreen: boolean): string {
  if (z === null) return "transparent";
  const adjusted = lowerIsGreen ? -z : z;
  const clamped = Math.max(-3, Math.min(3, adjusted));
  if (clamped >= 0) {
    const t = clamped / 3;
    const alpha = 0.12 + t * 0.38;
    return `rgba(34, 197, 94, ${alpha.toFixed(3)})`;
  } else {
    const t = -clamped / 3;
    const alpha = 0.12 + t * 0.38;
    return `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
  }
}

// ── Color mapping: percentile → cell background ──
export function pctColor(pct: number | null, lowerIsGreen: boolean): string {
  if (pct === null) return "transparent";
  // Map 0..100 percentile to a -3..+3 z-like scale for the same color range
  const normalized = ((pct - 50) / 50) * 3; // 0%→-3, 50%→0, 100%→+3
  return zColor(normalized, lowerIsGreen);
}

import { historicalPercentile, historicalZScore, meanReversionHalfLife } from "@/lib/ratioMatrix";
export { historicalPercentile, historicalZScore, meanReversionHalfLife };

// ── Format value ── (row values come from getMultiMetricForAllTickers,
// already in display units → shared display-unit formatter)
export function fmtVal(v: number | null | undefined, col: ColDef): string {
  return formatMetricDisplay(v, col.metric) || "—";
}

// ── Subindustry short names ──
export function shortSubindustry(s: string): string {
  return s
    .replace(" Equity REITs", "")
    .replace("Healthcare and Life Sciences", "Healthcare")
    .replace("Industrial and Warehouse", "Industrial")
    .replace("Hotel and Motel", "Hotels");
}

// ── Row type ──
export interface HeatmapRow extends ClassifiedBase {
  values: Record<string, number | null>;
  zScores: Record<string, number | null>;
  percentiles: Record<string, number | null>;
  /** composite cheap-on-everything score (mean attractiveness z over CONVICTION_KEYS) */
  conviction: number | null;
  /** strongest single-metric dislocation (max |z| across columns) — for the filter */
  maxAbsZ: number;
  /** as-of displayed value per column (= current when asOfOffset is 0) */
  effValues: Record<string, number | null>;
}

// ── Classification grouping levels ──
export const GROUP_LEVELS = [
  { value: "none", label: "No grouping" },
  { value: "economy", label: "Economy" },
  { value: "sector", label: "Sector" },
  { value: "subsector", label: "Subsector" },
  { value: "industryGroup", label: "Industry Group" },
  { value: "industry", label: "Industry" },
  { value: "subindustry", label: "Subindustry" },
] as const;

export type GroupLevel = typeof GROUP_LEVELS[number]["value"];

export function groupByLevel(rows: HeatmapRow[], level: GroupLevel): Map<string, HeatmapRow[]> | null {
  if (level === "none") return null;
  const map = new Map<string, HeatmapRow[]>();
  for (const row of rows) {
    const key = (row as any)[level] || "Other";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(row);
  }
  return map;
}

/** `runs` = the global date indices of `values` (shared/dateRuns). */
export interface TrailingSeries { values: number[]; runs: DateRuns }
export type HeatmapTrailing = Record<string, Record<string, { current: number | null } & TrailingSeries>>;

/** Latest snapshot of every heatmap metric for all tickers. */
export const fetchHeatmapSnapshot = () => getMultiMetricForAllTickers(ALL_METRICS);

/** Trailing values for every trailing-capable metric (one batch request). */
export async function fetchHeatmapTrailing(trailingDays: number, metrics: string[] = TRAILING_METRICS): Promise<HeatmapTrailing> {
  const resp = await apiRequest("POST", "/api/batch-trailing-multi", {
    metrics,
    trailingDays,
  });
  if (!resp.ok) throw new Error("Failed to fetch trailing data");
  const json = await resp.json();
  return json.data as HeatmapTrailing;
}

/** metric → ticker → trailing values and their dates */
export function buildTrailingMap(trailingMulti: HeatmapTrailing | null | undefined): Map<string, Map<string, TrailingSeries>> {
  const outer = new Map<string, Map<string, TrailingSeries>>();
  for (const [metric, tickerData] of Object.entries(trailingMulti ?? {})) outer.set(metric, new Map(Object.entries(tickerData)));
  return outer;
}

/** The trailing values up to date index `at`; empty when the last of them is already stale there. */
export function trailingUpTo(s: TrailingSeries | undefined, metric: string, at: number): number[] {
  if (!s) return [];
  const { count, last } = runsUpTo(s.runs, at);
  return count > 0 && isFreshAt(metric, last, at) ? s.values.slice(0, count) : [];
}

export function buildHeatmapRows(snapshot: any[]): HeatmapRow[] {
  return snapshot.map(t => ({
    ticker: t.ticker,
    name: t.name,
    economy: t.economy || "",
    sector: t.sector || "",
    subsector: t.subsector || "",
    industryGroup: t.industryGroup || "",
    industry: t.industry || "",
    subindustry: t.subindustry || "Other",
    values: t.values,
    zScores: {},
    percentiles: {},
    conviction: null,
    maxAbsZ: 0,
    effValues: {},
  }));
}

/** Per-column z / percentile (vs peers or own history, as of global date index
 *  `asOfIdx`; null = latest) + the Conviction composite and strongest dislocation per row.
 *  Mutates and returns a copy of the row list, as the page memo did. */
export function enrichHeatmapRows(
  rows: HeatmapRow[],
  opts: { columns: ColDef[]; reference: string; trailingMap: Map<string, Map<string, TrailingSeries>>; groupBy: string; peerScope: string; asOfIdx: number | null },
): HeatmapRow[] {
  if (rows.length === 0) return rows;
  const { columns: COLUMNS, reference, trailingMap, groupBy, peerScope, asOfIdx } = opts;

  const peerLevel = groupBy !== "none" ? groupBy : "subindustry";
  const groups = groupByLevel(rows, peerLevel as GroupLevel);

  for (const col of COLUMNS) {
    const series = trailingMap.get(col.metric);
    // As-of value + trailing window per ticker: the current snapshot, or on a
    // past date the last value at or before it, with the history ending there.
    const effVal = new Map<string, number | null>();
    const effTrail = new Map<string, number[]>();
    for (const r of rows) {
      const s = series?.get(r.ticker);
      if (asOfIdx != null) {
        const upTo = trailingUpTo(s, col.metric, asOfIdx);
        effVal.set(r.ticker, upTo.length ? upTo[upTo.length - 1] : null);
        effTrail.set(r.ticker, upTo);
      } else {
        effVal.set(r.ticker, r.values[col.metric] ?? null);
        effTrail.set(r.ticker, s?.values ?? []);
      }
      r.effValues[col.key] = effVal.get(r.ticker) ?? null;
    }

    if (reference === "history") {
      // vs History: each ticker compared to its own trailing data (up to as-of).
      for (const r of rows) {
        const v = effVal.get(r.ticker)!;
        const trailing = effTrail.get(r.ticker)!;
        if (v !== null && trailing.length >= 5) {
          r.zScores[col.key] = historicalZScore(v, trailing);
          r.percentiles[col.key] = historicalPercentile(v, trailing);
        } else {
          r.zScores[col.key] = null;
          r.percentiles[col.key] = null;
        }
      }
    } else {
      // vs Peers: within the classification group (or universe).
      const computeForGroup = (groupRows: HeatmapRow[]) => {
        const vals = groupRows.map(r => effVal.get(r.ticker) ?? null);
        const zs = zScoresForColumn(vals);
        const pcts = peerPercentilesForColumn(vals);
        groupRows.forEach((r, i) => {
          r.zScores[col.key] = zs[i];
          r.percentiles[col.key] = pcts[i];
        });
      };

      if (groups && peerScope === "group") {
        for (const [, groupRows] of groups) {
          computeForGroup(groupRows);
        }
      } else {
        // No grouping, or "vs Universe" scope — compare across the full universe.
        computeForGroup(rows);
      }
    }
  }

  // Composite conviction + strongest dislocation per row (from the z's just set).
  for (const r of rows) {
    let sum = 0, cnt = 0, maxAbs = 0;
    for (const col of COLUMNS) {
      const z = r.zScores[col.key];
      if (z === null || z === undefined) continue;
      if (Math.abs(z) > maxAbs) maxAbs = Math.abs(z);
      if (CONVICTION_KEYS.includes(col.key)) {
        sum += (col.lowerIsGreen !== false ? -z : z); // + = cheap/attractive
        cnt++;
      }
    }
    r.conviction = cnt >= 2 ? sum / cnt : null;
    r.maxAbsZ = maxAbs;
  }

  return [...rows];
}

// ── The page's "Alert me" (the nightly screen `heatmap-conviction`, server/alerts/adapters.ts), moved out of
// pages/Heatmap.tsx as it stood, so the connector's nightly screen (server/mcp/pageScreens.ts) saves the page's own. ──

/** Its name on Nightly Screens, as the page offers it. */
export const heatmapScreenName = (reference: Reference, peerScope: "group" | "universe", groupBy: GroupLevel): string =>
  `Heatmap conviction · vs ${reference === "history" ? "history" : peerScope === "universe" ? "universe" : groupBy}`;

/** The spec it saves for the names in scope (the page's baseRows, in order), and what its dialog says of it. */
export function heatmapScreenSpec(tickers: string[], reference: Reference, groupBy: GroupLevel, peerScope: "group" | "universe", trailingDays: number):
  { error: string } | { spec: { tickers: string[]; reference: Reference; groupBy: GroupLevel; peerScope: "group" | "universe"; trailingDays: number; topN: number }; summary: string } {
  if (tickers.length < 3) return { error: "Need at least 3 names in scope." };
  const topN = Math.min(10, Math.floor(tickers.length / 3));
  return {
    spec: { tickers, reference, groupBy, peerScope, trailingDays, topN },
    summary: `Every night: recompute Conviction for ${tickers.length} names (vs ${reference === "history" ? "their own history" : peerScope === "universe" ? "the universe" : `${groupBy} peers`}) and report names entering the ${topN} cheapest or ${topN} richest.`,
  };
}
