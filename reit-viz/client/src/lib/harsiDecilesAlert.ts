// Nightly alert on the HARSI weekly × daily decile study (HARSI Optimizer ›
// MTF Deciles; docs/harsi-decile-plan.md). The page saves the run's names, a
// decile meaning (own history / fixed RSI levels), a set of weekly × daily
// cells and a firing rule; the server adapter "harsi-deciles"
// (server/alerts/adapters.ts) replays lib/harsiDeciles harsiCellSeries per name
// every night and fires where today's cell is one of the chosen cells.
//
// Kept React-free and engine-free (its one link to lib/harsiDeciles is types only), so the page loads it
// cheaply and the alert worker and the connector (server/mcp/pageScreens.ts) can use it.
import type { DecileAxes, HarsiCellSeries } from "@/lib/harsiDeciles";
import { isPriceMetric } from "@shared/metricChange";

/** Engine-free copies (this module must not import lib/harsiDeciles at runtime). */
const parseDecileAxes = (v: unknown): DecileAxes => (v === "md" || v === "mw" ? v : "wd");
const AXES_TXT: Record<DecileAxes, { label: string; rows: string; cols: string }> = {
  wd: { label: "W×D", rows: "weekly", cols: "daily" },
  md: { label: "M×D", rows: "monthly", cols: "daily" },
  mw: { label: "M×W", rows: "monthly", cols: "weekly" },
};
/** "W×D" / "M×D" / "M×W" of an alert config (absent = weekly × daily). */
export const harsiAlertAxesLabel = (cfg: { axes?: DecileAxes }): string => AXES_TXT[parseDecileAxes(cfg.axes)].label;

export const HARSI_DECILES_ALERT_KIND = "harsi-deciles";
export const HARSI_DECILES_ALERT_ROUTE = "/harsi-optimizer";

export type HarsiAlertMode = "own" | "fixed";

export interface HarsiDecilesAlertConfig {
  tickers: string[];
  mode: HarsiAlertMode;
  /** 0-based deciles: w = weekly, d = daily. */
  cells: { w: number; d: number }[];
  /** "entered" = today's cell is chosen and yesterday's was different; "in" = today's cell is chosen. */
  fireOn: "entered" | "in";
  weeklyMode?: "completed" | "live";
  /** Rows × columns timeframes the cells were found on (lib/harsiDeciles DecileAxes). Absent =
   *  weekly × daily — every alert saved before. */
  axes?: DecileAxes;
  /** Bars of history before own-history deciles count (default 252, as the study). */
  minHistory?: number;
  label?: string;
  /** Optional signal metric (docs/metric-expansion-partial-plan.md P6): the HARSI RSIs on this
   *  metric (carried onto price dates). Absent = price — every alert saved before. */
  metric?: string;
}

const metricOrNull = (m: unknown): string | null => {
  const s = typeof m === "string" ? m.trim() : "";
  return s && !isPriceMetric(s) ? s : null;
};

/** One decile's label: own → "D3" (1-based); fixed → "20–30". */
export const harsiDecileLabel = (mode: HarsiAlertMode, k: number): string =>
  mode === "fixed" ? `${k * 10}–${k * 10 + 10}` : `D${k + 1}`;

/** A cell's label, weekly × daily: "D3 × D1" / "20–30 × 0–10". */
export const harsiCellLabel = (mode: HarsiAlertMode, w: number, d: number): string =>
  `${harsiDecileLabel(mode, w)} × ${harsiDecileLabel(mode, d)}`;

const validDecile = (k: unknown): k is number => typeof k === "number" && Number.isInteger(k) && k >= 0 && k <= 9;

/** Normalised copy (upper-cased unique names, valid unique cells), or an error. */
export function normalizeHarsiDecilesAlert(cfg: Partial<HarsiDecilesAlertConfig> | null | undefined): HarsiDecilesAlertConfig | { error: string } {
  const c = cfg ?? {};
  const tickers = [...new Set((c.tickers ?? []).map((t) => String(t).trim().toUpperCase()).filter(Boolean))];
  if (!tickers.length) return { error: "No names: run the study on a scope first." };
  if (c.mode !== "own" && c.mode !== "fixed") return { error: "Alerts work on own-history or fixed-level deciles (not cross-sectional)." };
  const mode: HarsiAlertMode = c.mode;
  const seen = new Set<string>();
  const cells = (c.cells ?? []).filter((x) => x && validDecile(x.w) && validDecile(x.d) && !seen.has(`${x.w},${x.d}`) && (seen.add(`${x.w},${x.d}`), true))
    .map((x) => ({ w: x.w, d: x.d }));
  if (!cells.length) return { error: "Pick at least one cell." };
  return {
    tickers, mode, cells,
    fireOn: c.fireOn === "in" ? "in" : "entered",
    weeklyMode: c.weeklyMode === "live" && parseDecileAxes(c.axes) === "wd" ? "live" : "completed",
    ...(parseDecileAxes(c.axes) !== "wd" ? { axes: parseDecileAxes(c.axes) } : {}),
    ...(typeof c.minHistory === "number" && c.minHistory > 0 ? { minHistory: Math.round(c.minHistory) } : {}),
    ...(c.label ? { label: c.label } : {}),
    ...(metricOrNull(c.metric) ? { metric: metricOrNull(c.metric) as string } : {}),
  };
}

/** Short human name: "HARSI deciles · own · D10 × D1, D10 × D2 · entered". */
export function harsiDecilesAlertLabel(cfg: HarsiDecilesAlertConfig): string {
  if (cfg.label) return cfg.label;
  const cells = cfg.cells.map((c) => harsiCellLabel(cfg.mode, c.w, c.d));
  const cellText = cells.length <= 3 ? cells.join(", ") : `${cells.slice(0, 2).join(", ")} +${cells.length - 2} cells`;
  return `HARSI deciles · ${cfg.mode === "own" ? "own history" : "RSI levels"} · ${AXES_TXT[parseDecileAxes(cfg.axes)].label} ${cellText} · ${cfg.fireOn === "in" ? "in cell" : "entered"}${cfg.weeklyMode === "live" ? " · live week" : ""}${cfg.metric ? ` · on ${cfg.metric}` : ""}`;
}

/** The grid's cell "Alert me" (components/harsi/HarsiDecilesView), moved here as it stood: a name of the run ENTERS this
 *  cell, on the axes, weekly value and signal metric the cells were found on (own-history and fixed deciles only:
 *  vs-peers deciles depend on the whole group, so they can't be checked per name). */
export const harsiCellAlertCfg = (tickers: string[], sel: { mode: HarsiAlertMode; w: number; d: number }, weeklyMode: "completed" | "live", axes: DecileAxes, metric: string) => ({
  tickers,
  mode: sel.mode, cells: [{ w: sel.w, d: sel.d }], fireOn: "entered" as const, weeklyMode,
  ...(axes !== "wd" ? { axes } : {}), // the cells were found on these axes
  ...(metric ? { metric } : {}), // the cells were found on this metric
});

/** What AlertMeButton's getSpec() returns: the spec the adapter replays + a summary line. */
export function buildHarsiDecilesAlertSpec(cfg: Partial<HarsiDecilesAlertConfig>): { spec: HarsiDecilesAlertConfig; summary: string } | { error: string } {
  const n = normalizeHarsiDecilesAlert(cfg);
  if ("error" in n) return n;
  const cells = n.cells.map((c) => harsiCellLabel(n.mode, c.w, c.d)).join(", ");
  const ax = AXES_TXT[parseDecileAxes(n.axes)];
  const rowsWhen = n.axes ? "last completed month" : n.weeklyMode === "live" ? "live week" : "last completed week";
  const colsWhen = n.axes === "mw" ? " (last completed week)" : "";
  const summary = `Every night: compute HARSI ${ax.rows} (${rowsWhen}) × ${ax.cols}${colsWhen} RSI${n.metric ? ` on ${n.metric}` : ""} ${n.mode === "own" ? "own-history deciles" : "fixed RSI levels"} for ${n.tickers.length.toLocaleString()} name${n.tickers.length === 1 ? "" : "s"} and report each one ${n.fireOn === "in" ? "sitting in" : "newly entering"} ${ax.rows} × ${ax.cols} ${cells}.`;
  return { spec: n, summary };
}

export interface HarsiDecilesFire {
  ticker: string;
  date: string;
  w: number;
  d: number;
  cellLabel: string;
  wRsi: number | null;
  dRsi: number | null;
  /** Previous bar's cell label ("—" when undefined). */
  prevCellLabel: string;
  /** Consecutive bars (incl. today) in today's cell. */
  barsInCell: number;
  reason: string;
}

/** Pure evaluation on one name's harsiCellSeries: fires when the LAST bar's
 *  (w,d) cell for cfg.mode is in cfg.cells (and, for "entered", the previous
 *  bar's cell differs or is undefined). */
export function evaluateHarsiDecilesAlert(ticker: string, s: HarsiCellSeries, cfg: HarsiDecilesAlertConfig): HarsiDecilesFire | null {
  const dec = s[cfg.mode];
  const n = s.dates.length;
  if (n === 0) return null;
  const i = n - 1;
  const w = dec.w[i], d = dec.d[i];
  if (w == null || d == null) return null;
  if (!cfg.cells.some((c) => c.w === w && c.d === d)) return null;
  const pw = i > 0 ? dec.w[i - 1] : null, pd = i > 0 ? dec.d[i - 1] : null;
  const same = pw === w && pd === d;
  if (cfg.fireOn === "entered" && same) return null;
  let barsInCell = 1;
  for (let j = i - 1; j >= 0 && dec.w[j] === w && dec.d[j] === d; j--) barsInCell++;
  const cellLabel = harsiCellLabel(cfg.mode, w, d);
  const prevCellLabel = pw != null && pd != null ? harsiCellLabel(cfg.mode, pw, pd) : "—";
  const reason = same
    ? `in cell ${barsInCell} bars`
    : `entered from ${prevCellLabel}`;
  return { ticker, date: s.dates[i], w, d, cellLabel, wRsi: s.wRsi[i] ?? null, dRsi: s.dRsi[i] ?? null, prevCellLabel, barsInCell, reason };
}
