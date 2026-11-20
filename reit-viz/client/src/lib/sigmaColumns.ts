// Sigma column catalog (docs/plain-english-headers-plan.md P1.5, §D9).
// ONE source for the Sigma › Live, Period and Earnings table headers, their
// column-filter labels and their hover definitions, plus the Past-moves panel's
// events table (components/eventlab/SigmaAnalogPanel.tsx). The panel's stats
// table uses the shared forward-stats catalog (lib/forwardStatsColumns.ts).
//
// Rules:
//   • `key` is the persisted sort / filter key (`sigma-live`, `sigma-period`,
//     `sigma-earnings`) — never change it.
//   • `testId` keeps the header's existing data-testid; `hintId` is the hint
//     catalog key (lib/hints/sigma.ts) whose text is the hover definition.
//   • Lookback / window counts are BARS of the chosen frequency, so their labels
//     come from barHorizon / barSpan ("90d", "90wk", "12mo"). Earnings forces
//     daily bars.
//   • CSV headers are not driven from here (CSV policy §1.5).
import type { ColumnDef } from "@/lib/columns/types";
import { filterLabelOf } from "@/lib/columns/types";
import type { Hint } from "@/lib/hints/types";
import { SIGMA_HINTS, SIGMA_TAB_HINTS } from "@/lib/hints/sigma";
import { barHorizon, barSpan, type BarFreq } from "@/lib/forwardStatsColumns";
import { ANALOG_HORIZONS } from "@/lib/sigmaAnalogs";

export interface SigmaColCtx {
  /** σ lookback in bars. */
  lookback: number;
  /** Bar frequency (Earnings: always "daily"). */
  freq: BarFreq;
  /** Period window in bars. */
  window: number;
  /** Metric run (docs/metric-expansion-plan.md M3): absent on price, so every price
   *  header is unchanged. */
  metric?: string;
  /** Change unit of a metric run: "%" (log / % mode), "bp" / "pp" / "" (level mode). */
  unit?: "%" | "bp" | "pp" | "";
}

export interface SigmaColDef extends ColumnDef<SigmaColCtx> {
  hintId: string;
  testId: string;
  align: "left" | "right";
  /** Default true. Filter-only columns ("Name", "Prev close") are not sortable. */
  sortable?: boolean;
  /** Benchmark columns (Earnings SPY / VNQ) render in amber. */
  tone?: "index";
  /** Column exists only as a filter (no header cell), e.g. the analog continuation shares. */
  filterOnly?: boolean;
}

const fromHints = (id: string): Hint => (SIGMA_TAB_HINTS[id] ?? SIGMA_HINTS[id] ?? { does: "" }) as Hint;
const def = (d: Omit<SigmaColDef, "help">): SigmaColDef => ({ ...d, help: () => fromHints(d.hintId) });

const lb = (c: SigmaColCtx) => barHorizon(c.lookback, c.freq);
const win = (c: SigmaColCtx) => barHorizon(c.window, c.freq);
/** True on a metric run measured as a level change. */
const lvl = (c: SigmaColCtx) => c.metric != null && c.unit != null && c.unit !== "%";
/** "Change %" on price / % mode, "Change (bp)" in level mode ("(units)" for a raw-unit level). */
const chg = (base: string) => (c: SigmaColCtx) => (lvl(c) ? `${base} (${c.unit || "units"})` : `${base} %`);
/** "(ann. %)" / "(ann. bp)": annualised vol in the change unit. */
const ann = (c: SigmaColCtx) => `(ann. ${lvl(c) ? c.unit || "units" : "%"})`;
/** Price label on price, the metric word on a metric run. */
const pv = (price: string, metric: string) => (c: SigmaColCtx) => (c.metric != null ? metric : price);

export const SIGMA_LIVE_COLUMNS: SigmaColDef[] = [
  def({ key: "ticker", header: "Ticker", hintId: "sigma-live-head-ticker", testId: "sigma-live-head-ticker", align: "left" }),
  def({ key: "name", header: "Name", hintId: "sigma-live-head-name", testId: "sigma-live-head-name", align: "left", sortable: false }),
  def({ key: "last", header: pv("Last", "Latest value"), hintId: "sigma-live-head-last", testId: "sigma-live-head-last", align: "right" }),
  def({ key: "previousClose", header: pv("Prev close", "Previous value"), hintId: "sigma-live-head-prev", testId: "sigma-live-head-prev", align: "right", sortable: false }),
  def({ key: "dollarChange", header: pv("Change $", "Change in value"), hintId: "sigma-live-head-dollar", testId: "sigma-live-head-dollar", align: "right" }),
  def({ key: "pctChange", header: chg("Change"), hintId: "sigma-live-head-pct", testId: "sigma-live-head-pct", align: "right" }),
  def({ key: "sigmaAnnualized", header: (c) => `Realised vol ${lb(c)} ${ann(c)}`, hintId: "sigma-live-head-hv", testId: "sigma-live-head-hv", align: "right", unit: "%" }),
  def({ key: "sigmaEwmaAnnualized", header: (c) => `Recent-weighted vol ${ann(c)}`, hintId: "sigma-live-head-ewma-hv", testId: "sigma-live-head-ewma-hv", align: "right", unit: "%" }),
  def({ key: "sigmaMove", header: "Move in σ", hintId: "sigma-live-head-sigma", testId: "sigma-live-head-sigma", align: "right", unit: "σ" }),
  def({ key: "sigmaMoveEwma", header: "Move in σ (recent vol)", hintId: "sigma-live-head-sigma-ewma", testId: "sigma-live-head-sigma-ewma", align: "right", unit: "σ" }),
  def({ key: "absSigmaMove", header: "Move size bucket", hintId: "sigma-live-head-abs", testId: "sigma-live-head-abs", align: "right" }),
  def({ key: "percentile", header: "Size rank (0–100)", hintId: "sigma-live-head-pctile", testId: "sigma-live-head-pctile", align: "right", unit: "0–100" }),
];

/** "Next day" / "Fwd 5d" … for a horizon slot on the run's bars ("Next week" / "Fwd 4wk" / "Fwd 13wk" on
 *  weekly, "Next month" / "Fwd 3mo" / "Fwd 12mo" on monthly). */
const anH = (c: SigmaColCtx, slot: number): string => {
  const h = ANALOG_HORIZONS[c.freq][slot];
  return slot === 0 ? `Next ${c.freq === "monthly" ? "month" : c.freq === "weekly" ? "week" : "day"}` : `Fwd ${barHorizon(h, c.freq)}`;
};
/** Live › "Past similar moves" block (daily, weekly or monthly bars). Section header row: SIGMA_ANALOG_SECTION. */
export const SIGMA_ANALOG_SECTION = "Past similar moves";
export const SIGMA_ANALOG_COLUMNS: SigmaColDef[] = [
  def({ key: "analogN", header: (c) => `Similar past ${c.freq === "monthly" ? "months" : c.freq === "weekly" ? "weeks" : "days"}`, hintId: "sigma-analog-n", testId: "sigma-analog-head-n", align: "right", section: SIGMA_ANALOG_SECTION }),
  def({ key: "analog1", header: (c) => chg(`${anH(c, 0)} median`)(c), hintId: "sigma-analog-1", testId: "sigma-analog-head-1", align: "right", unit: "%", section: SIGMA_ANALOG_SECTION }),
  def({ key: "analogC1", header: (c) => `${anH(c, 0)} % kept going`, hintId: "sigma-analog-1", testId: "sigma-analog-head-c1", align: "right", unit: "%", filterOnly: true }),
  def({ key: "analog5", header: (c) => chg(`${anH(c, 1)} median`)(c), hintId: "sigma-analog-5", testId: "sigma-analog-head-5", align: "right", unit: "%", section: SIGMA_ANALOG_SECTION }),
  def({ key: "analogC5", header: (c) => `${anH(c, 1)} % kept going`, hintId: "sigma-analog-5", testId: "sigma-analog-head-c5", align: "right", unit: "%", filterOnly: true }),
  def({ key: "analog20", header: (c) => chg(`${anH(c, 2)} median`)(c), hintId: "sigma-analog-20", testId: "sigma-analog-head-20", align: "right", unit: "%", section: SIGMA_ANALOG_SECTION }),
  def({ key: "analogC20", header: (c) => `${anH(c, 2)} % kept going`, hintId: "sigma-analog-20", testId: "sigma-analog-head-c20", align: "right", unit: "%", filterOnly: true }),
];

export const SIGMA_PERIOD_COLUMNS: SigmaColDef[] = [
  def({ key: "ticker", header: "Ticker", hintId: "sigma-period-head-ticker", testId: "sigma-period-head-ticker", align: "left" }),
  def({ key: "name", header: "Name", hintId: "sigma-period-head-name", testId: "sigma-period-head-name", align: "left", sortable: false }),
  def({ key: "last", header: pv("Last close", "Latest value"), hintId: "sigma-period-head-last", testId: "sigma-period-head-last", align: "right" }),
  // Was "{W}d ago": W counts BARS, so under W / M it read days when it meant weeks / months.
  def({ key: "previousClose", header: (c) => `${c.metric != null ? "Value" : "Close"} ${barSpan(c.window, c.freq)} ago`, hintId: "sigma-period-head-ago", testId: "sigma-period-head-ago", align: "right", sortable: false }),
  def({ key: "dollarChange", header: (c) => `${win(c)} change ${c.metric != null ? "in value" : "$"}`, hintId: "sigma-period-head-dollar", testId: "sigma-period-head-dollar", align: "right" }),
  def({ key: "pctChange", header: (c) => chg(`${win(c)} change`)(c), hintId: "sigma-period-head-pct", testId: "sigma-period-head-pct", align: "right", unit: "%" }),
  def({ key: "sigmaAnnualized", header: (c) => `Realised vol ${lb(c)} ${ann(c)}`, hintId: "sigma-period-head-hv", testId: "sigma-period-head-hv", align: "right", unit: "%" }),
  def({ key: "sigmaEwmaAnnualized", header: (c) => `Recent-weighted vol ${ann(c)}`, hintId: "sigma-period-head-ewma-hv", testId: "sigma-period-head-ewma-hv", align: "right", unit: "%" }),
  def({ key: "sigmaMove", header: "Move in σ", hintId: "sigma-period-head-sigma", testId: "sigma-period-head-sigma", align: "right", unit: "σ" }),
  def({ key: "sigmaMoveEwma", header: "Move in σ (recent vol)", hintId: "sigma-period-head-sigma-ewma", testId: "sigma-period-head-sigma-ewma", align: "right", unit: "σ" }),
  def({ key: "absSigmaMove", header: "Move size bucket", hintId: "sigma-period-head-abs", testId: "sigma-period-head-abs", align: "right" }),
  def({ key: "percentile", header: "Size rank (0–100)", hintId: "sigma-period-head-pctile", testId: "sigma-period-head-pctile", align: "right", unit: "0–100" }),
];

export const SIGMA_EARNINGS_COLUMNS: SigmaColDef[] = [
  def({ key: "earningsDate", header: "Earnings date", hintId: "sigma-earnings-head-date", testId: "sigma-earnings-head-date", align: "left" }),
  def({ key: "ticker", header: "Ticker", hintId: "sigma-earnings-head-ticker", testId: "sigma-earnings-head-ticker", align: "left" }),
  def({ key: "name", header: "Name", hintId: "sigma-earnings-head-name", testId: "sigma-earnings-head-name", align: "left", sortable: false }),
  def({ key: "closeOnDate", header: pv("Reaction-day close", "Reaction-day value"), hintId: "sigma-earnings-head-close", testId: "sigma-earnings-head-close", align: "right" }),
  def({ key: "priorClose", header: pv("Prior close", "Prior value"), hintId: "sigma-earnings-head-prior", testId: "sigma-earnings-head-prior", align: "right", sortable: false }),
  def({ key: "dollarChange", header: pv("Reaction $", "Reaction in value"), hintId: "sigma-earnings-head-dollar", testId: "sigma-earnings-head-dollar", align: "right" }),
  def({ key: "pctChange", header: chg("Reaction"), hintId: "sigma-earnings-head-pct", testId: "sigma-earnings-head-pct", align: "right", unit: "%" }),
  def({ key: "sigmaAnnualized", header: (c) => `Pre-print vol ${lb(c)} ${ann(c)}`, hintId: "sigma-earnings-head-hv", testId: "sigma-earnings-head-hv", align: "right", unit: "%" }),
  def({ key: "sigmaEwmaAnnualized", header: (c) => `Pre-print recent vol ${ann(c)}`, hintId: "sigma-earnings-head-ewma-hv", testId: "sigma-earnings-head-ewma-hv", align: "right", unit: "%" }),
  def({ key: "sigmaMove", header: "Reaction in σ", hintId: "sigma-earnings-head-sigma", testId: "sigma-earnings-head-sigma", align: "right", unit: "σ" }),
  def({ key: "sigmaMoveEwma", header: "Reaction in σ (recent vol)", hintId: "sigma-earnings-head-sigma-ewma", testId: "sigma-earnings-head-sigma-ewma", align: "right", unit: "σ" }),
  def({ key: "absSigmaMove", header: "Reaction size bucket", hintId: "sigma-earnings-head-abs", testId: "sigma-earnings-head-abs", align: "right" }),
  def({ key: "percentile", header: "Reaction size rank (0–100)", hintId: "sigma-earnings-head-pctile", testId: "sigma-earnings-head-pctile", align: "right", unit: "0–100" }),
];

/** Earnings benchmark columns (shown with the index groups on). */
export const SIGMA_EARNINGS_INDEX_COLUMNS: SigmaColDef[] = [
  def({ key: "spySigma", header: pv("SPY move in σ", "SPY move in σ (price)"), hintId: "sigma-earnings-head-spy", testId: "sigma-earnings-head-spy", align: "right", sortable: false, tone: "index", unit: "σ" }),
  def({ key: "vnqSigma", header: pv("VNQ move in σ", "VNQ move in σ (price)"), hintId: "sigma-earnings-head-vnq", testId: "sigma-earnings-head-vnq", align: "right", sortable: false, tone: "index", unit: "σ" }),
  def({ key: "deltaSigmaVsSpy", header: pv("Stock − SPY (σ)", "Metric σ − SPY price σ"), hintId: "sigma-earnings-head-delta-spy", testId: "sigma-earnings-head-delta-spy", align: "right", sortable: false, tone: "index", unit: "σ" }),
];

/** Filter-popover label for a key in one table's catalog (falls back to the key). */
export function sigmaFilterLabel(defs: SigmaColDef[], key: string, ctx: SigmaColCtx): string {
  const d = defs.find((x) => x.key === key);
  return d ? filterLabelOf(d, ctx) : key;
}

// ── Past-moves panel: events table (components/eventlab/SigmaAnalogPanel.tsx) ──
export const SIGMA_PANEL_EVENT_HEADS = {
  date: { label: "Date", hint: { does: "A past day whose σ-move matched today's band and direction. Struck through (ⓔ) = within ±1 trading day of an earnings date." } as Hint },
  z: { label: "Move in σ", hint: { does: "That day's move in σ: log return ÷ the name's trailing σ (same window as today)." } as Hint },
  fwd: (h: number, unit?: string, freq: BarFreq = "daily") => (unit && unit !== "%"
    ? { label: `Fwd ${barHorizon(h, freq)} (${unit})`, hint: { does: `Level change over the ${freq === "daily" ? `${h} trading day${h === 1 ? "" : "s"}` : barSpan(h, freq)} after that ${freq === "daily" ? "day" : freq === "weekly" ? "week" : "month"}'s value, in ${unit}.` } as Hint }
    : { label: `Fwd ${barHorizon(h, freq)} %`, hint: { does: `Return over the ${freq === "daily" ? `${h} trading day${h === 1 ? "" : "s"}` : barSpan(h, freq)} after that ${freq === "daily" ? "day" : freq === "weekly" ? "week" : "month"}'s close.` } as Hint }),
};
