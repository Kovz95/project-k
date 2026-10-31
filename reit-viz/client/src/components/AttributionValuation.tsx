// Valuation context for Price Attribution (Single, Side by Side, Compare):
// where a symbol's multiple sits vs its own trailing history. Pure helpers +
// two small presentational components, shared by pages/Attribution.tsx and
// components/AttributionCompare.tsx.
import type { AlignedData, BasisPeriod } from "@/lib/attribution";
import { fixedNoNegZero, formatMetricValue, metricDecimals } from "@/lib/dataService";
import { historyContext, printSample, MIN_PRINTS } from "@/lib/valuationContext";

export type AttrFreq = "daily" | "weekly" | "monthly";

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

/** min–max range bar with the average (tick), ±1σ (shaded) and now (dot). */
export function MultipleRangeBar({ c, width = 150 }: { c: MultipleContext; width?: number }) {
  const span = c.max - c.min || 1;
  const x = (v: number) => Math.max(0, Math.min(width, ((v - c.min) / span) * width));
  const rc = richCheap(c.z);
  const dot = rc.cls.includes("rose") ? "#fb7185" : rc.cls.includes("emerald") ? "#34d399" : "#e5e7eb";
  return (
    <svg width={width} height={12} className="block overflow-visible" aria-label="multiple range">
      <rect x={0} y={4} width={width} height={4} rx={2} fill="hsl(var(--muted) / 0.5)" />
      <rect x={x(c.mean - c.sd)} y={3} width={Math.max(1, x(c.mean + c.sd) - x(c.mean - c.sd))} height={6} fill="rgba(56,189,248,0.25)" />
      <line x1={x(c.mean)} x2={x(c.mean)} y1={1} y2={11} stroke="#94a3b8" strokeWidth={1} />
      <circle cx={x(c.now)} cy={6} r={3.5} fill={dot} stroke="#0b0f14" strokeWidth={1} />
    </svg>
  );
}

/** Compact "where does the multiple sit" block (Single header, run columns). */
export function ValuationStrip({ c, compact = false, testId }: { c: MultipleContext; compact?: boolean; testId?: string }) {
  const rc = richCheap(c.z);
  const title = `${c.name} now ${fmtX(c, c.now)} vs ${lookbackLabel(c)} average ${fmtX(c, c.mean)} (σ ${fmtSd(c)}, range ${fmtX(c, c.min)}–${fmtX(c, c.max)}). z ${c.z >= 0 ? "+" : ""}${fixedNoNegZero(c.z, 2)}, ${ordinal(c.pct)} percentile. Window start ${fmtX(c, c.atStart)}.`;
  if (compact) {
    return (
      <div className="flex items-center gap-2 text-[10px] flex-wrap" title={title} data-testid={testId}>
        <span className="text-muted-foreground">{c.name}</span>
        <span className="font-bold text-foreground">{fmtX(c, c.now)}</span>
        <span className="text-muted-foreground">vs {lookbackLabel(c)} avg {fmtX(c, c.mean)}</span>
        <MultipleRangeBar c={c} width={90} />
        <span className={rc.cls}>{ordinal(c.pct)} pct · {rc.label}</span>
      </div>
    );
  }
  return (
    <div title={title} data-testid={testId}>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{c.name} vs {lookbackLabel(c)}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-bold">{fmtX(c, c.now)}</span>
        <span className={`text-[10px] ${rc.cls}`}>{rc.label}</span>
      </div>
      <MultipleRangeBar c={c} />
      <div className="text-[9px] text-muted-foreground">avg {fmtX(c, c.mean)} · z {c.z >= 0 ? "+" : ""}{fixedNoNegZero(c.z, 1)} · {ordinal(c.pct)} pct · window {fmtX(c, c.atStart)} → {fmtX(c, c.now)}</div>
    </div>
  );
}

