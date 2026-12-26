// Where a symbol's multiple sits against its own history (Price Attribution's valuation context): the pure helpers,
// moved out of components/AttributionValuation.tsx as they stood (it re-exports them and keeps its two components).
import type { AlignedData, BasisPeriod } from "@/lib/attribution";
import { fixedNoNegZero, formatMetricValue, metricDecimals } from "@/lib/dataService";
import { historyContext, printSample, MIN_PRINTS } from "@/lib/valuationContext";
import type { AttrFreq } from "./attributionDefaults";
export type { AttrFreq };

// ── Valuation context ─────────────────────────────────────────────────────────
// The decomposition says the multiple moved X%; this says where it now SITS:
// current multiple vs its own trailing-5Y average, σ, percentile and range
// (shorter if the history is shorter), plus its level at the window start.
export interface MultipleContext {
  name: string;          // "P/FFO FY2"
  now: number;
  atStart: number;
  mean: number;
  sd: number;
  z: number;             // (now − mean) / sample sd (lib/valuationContext)
  pct: number;           // 0..100 percentile rank: strictly below / (n−1)
  min: number;
  max: number;
  since: string;         // first date of the lookback
  years: number;         // lookback length actually used
}
export const CONTEXT_YEARS = 5;
export function barsPerYear(freq: AttrFreq) { return freq === "weekly" ? 52 : freq === "monthly" ? 12 : 252; }
export function multipleName(basisLabel: string, period: BasisPeriod): string {
  const fam = basisLabel.split(" × ")[0];
  return `${fam} ${period}`;
}
export function multipleContext(view: AlignedData | null, startIdx: number, freq: AttrFreq, name: string): MultipleContext | null {
  if (!view || view.multiple.length < 20) return null;
  const n = view.multiple.length;
  const look = Math.min(n, CONTEXT_YEARS * barsPerYear(freq));
  const window = view.multiple.slice(n - look).filter((v) => Number.isFinite(v) && v > 0);
  // The ACT basis is the reported TTM carried forward bar by bar: its history
  // is the PRINTS (value changes), at least 4 of them (plan P11). Estimate
  // bases move daily and keep the 20-bar gate.
  const act = / ACT$/.test(name);
  const vals = act ? printSample(window) : window;
  if (vals.length < (act ? MIN_PRINTS : 20)) return null;
  const now = view.multiple[n - 1];
  // One own-history convention app-wide (lib/valuationContext, phase X0):
  // sample σ, percentile = strictly-below / (n−1). Before X0 this strip used
  // the population σ and "≤ now / n" (both move the third decimal).
  const h = historyContext(vals, now);
  if (!h) return null;
  return {
    name, now, atStart: view.multiple[Math.max(0, Math.min(startIdx, n - 1))], mean: h.mean, sd: h.std,
    z: Number.isFinite(h.z) ? h.z : 0,
    pct: h.pct,
    min: h.min, max: h.max,
    since: view.dates[n - look], years: look / barsPerYear(freq),
  };
}
/** A multiple-context value (now / avg / at-start / min / max) in its metric's
 *  Data-tab format — same as AttributionCompare (2dp, no "x" suffix). */
export const fmtX = (c: MultipleContext, v: number) => formatMetricValue(v, c.name) || "—";
/** σ of the multiple: the metric's decimals, no unit suffix. */
export const fmtSd = (c: MultipleContext) => (Number.isFinite(c.sd) ? fixedNoNegZero(c.sd, metricDecimals(c.name)) : "—");
export const ordinal = (n: number) => { const r = Math.round(n); const s = r % 100 >= 11 && r % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][r % 10] ?? "th"; return `${r}${s}`; };
export function richCheap(z: number): { label: string; cls: string } {
  if (z >= 2) return { label: "very rich", cls: "text-rose-400" };
  if (z >= 1) return { label: "rich", cls: "text-rose-400" };
  if (z <= -2) return { label: "very cheap", cls: "text-emerald-400" };
  if (z <= -1) return { label: "cheap", cls: "text-emerald-400" };
  return { label: "near average", cls: "text-muted-foreground" };
}
export function lookbackLabel(c: MultipleContext) { return c.years >= CONTEXT_YEARS - 0.05 ? `${CONTEXT_YEARS}Y` : `since ${c.since.slice(0, 4)}`; }
