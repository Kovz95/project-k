// Distribution renderers + their stats, moved out of the retired
// pages/Distributions.tsx (phase X2 of docs/valuation-pairs-consolidation-plan.md):
//   • computeDistStats / computeReturns — one name's distribution (level or
//     daily log-returns) with a 1–99 %-clipped histogram, on the shared
//     own-history convention (lib/valuationContext);
//   • SmallMultiplesView / OverlayView / BoxView — the shape views over a set of
//     names; PeerView + buildPeerData — the cross-section "peers now" view;
//     LongsShorts — the orientation-aware shortlist; RegimeStrip — breadth;
//   • ReturnDistCard — a pair ratio's return-distribution card (histogram +
//     tail stats), used by Pairs › Compare's "Return Distribution" tile.
// Re-Rate + Residence hosts the views over the series it already loads.
import { useMemo, useState } from "react";
import { formatMetricDisplay } from "@/lib/dataService";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { Hinted } from "@/components/Hinted";
import { getRerateMetric } from "@/lib/valuationRerate";
import { quantile, distStats, percentileRank, zScore, computeTailStats, type TailStats, ownHistorySample } from "@/lib/valuationContext";

export interface DistResult {
  ticker: string;
  n: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  p25: number;
  p75: number;
  stdev: number;
  current: number;
  /** 0..1 */
  percentile: number;
  z: number;
  values: number[];
  hist: number[];
  binEdges: number[];
  /** present only in Returns basis: skew / excess-kurt / VaR / CVaR / ann σ */
  tail?: TailStats;
  /** true when `current`/values are log-returns shown as % (Returns basis) */
  isReturn?: boolean;
}

// `binRange` clips only the HISTOGRAM domain (all stats still use every value).
// Fat-tailed series otherwise pile ~everything into 2 of `bins` bars; Overlay and
// Box views already clip to the 1–99% quantiles for the same reason.
export function computeDistStats(
  ticker: string,
  values: number[],
  current: number,
  bins: number,
  binRange?: [number, number],
): DistResult {
  const n = values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[n - 1];
  const stats = distStats(values);
  const mean = stats ? stats.mean : values.reduce((s, v) => s + v, 0) / n;
  const stdev = stats ? stats.std : 0;
  const med = quantile(sorted, 0.5);
  const p25 = quantile(sorted, 0.25);
  const p75 = quantile(sorted, 0.75);
  const percentile = percentileRank(current, values) / 100;
  const z = zScore(current, mean, stdev);
  const hist = new Array(bins).fill(0);
  const binEdges = new Array(bins + 1);
  const loEdge = binRange ? binRange[0] : min;
  const hiEdge = binRange ? binRange[1] : max;
  if (hiEdge === loEdge) {
    for (let i = 0; i <= bins; i++) binEdges[i] = loEdge + (i - bins / 2) * 1e-9;
    hist[Math.floor(bins / 2)] = n;
  } else {
    const step = (hiEdge - loEdge) / bins;
    for (let i = 0; i <= bins; i++) binEdges[i] = loEdge + i * step;
    for (const v of values) {
      let b = Math.floor((v - loEdge) / step);
      if (binRange && (b < 0 || b >= bins)) continue; // clipped tail: excluded from the plot only
      if (b >= bins) b = bins - 1;
      if (b < 0) b = 0;
      hist[b]++;
    }
  }
  return { ticker, n, min, max, mean, median: med, p25, p75, stdev, current, percentile, z, values, hist, binEdges };
}

/** Distribution of a series' log-returns (daily, or every `stride` trading days: 5 ≈ weekly,
 *  21 ≈ monthly) with the 1–99 % histogram clip + tail stats annualised on `perYear`. */
export function computeReturnDist(label: string, values: number[], bins: number, stride = 1, perYear = 252): DistResult | null {
  const rets = computeReturns(values, stride);
  if (rets.length < 5) return null;
  const sr = [...rets].sort((a, b) => a - b);
  const d = computeDistStats(label, rets, rets[rets.length - 1], bins, [quantile(sr, 0.01), quantile(sr, 0.99)]);
  d.tail = computeTailStats(rets, perYear);
  d.isReturn = true;
  return d;
}

/** Distribution of a series' level with the 1–99 % histogram clip. */
export function computeLevelDist(label: string, values: number[], current: number, bins: number): DistResult | null {
  // A print series is distributed over its prints (≥ 4), not its bars (plan P11).
  const own = ownHistorySample(label, values, 5);
  if (!own.enough || !Number.isFinite(current)) return null;
  values = own.sample;
  const sv = [...values].sort((a, b) => a - b);
  return computeDistStats(label, values, current, bins, [quantile(sv, 0.01), quantile(sv, 0.99)]);
}

// Period-over-period LOG returns of a series. Only defined on a strictly positive
// scale (prices, multiples, yields) — for anything that can cross zero we return []
// so the caller marks it n/a in Returns basis.
export function computeReturns(vals: number[], stride = 1): number[] {
  if (!vals.every((v) => v > 0)) return [];
  // Weekly / monthly: every `stride`-th value counted back from the latest (the series carries
  // no dates; 5 / 21 trading days ≈ a week / month), oldest first.
  if (stride > 1) {
    const s: number[] = [];
    for (let i = vals.length - 1; i >= 0; i -= stride) s.push(vals[i]);
    vals = s.reverse();
  }
  const out: number[] = [];
  for (let i = 1; i < vals.length; i++) {
    const a = vals[i - 1], b = vals[i];
    if (a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) out.push(Math.log(b / a));
  }
  return out;
}

// ── formatting ───────────────────────────────────────────────────────────────
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function tickerColor(ticker: string, alpha = 1): string {
  return `hsla(${hashStr(ticker) % 360}, 70%, 60%, ${alpha})`;
}
/** z colour, direction-aware (same rule as Re-rate + Residence): green = cheap
 *  side beyond 1σ, red = rich side. For a multiple (lowIsCheap) that is z below
 *  −1 / above +1; for a yield or cap rate (high = cheap) it flips. */
export function zClass(z: number, lowIsCheap = true): string {
  const rich = lowIsCheap ? z : -z;
  return rich < -1 ? "text-emerald-400" : rich > 1 ? "text-red-400" : "text-foreground/80";
}
/** Orientation of a metric key; "" (a pair ratio) is a multiple-like ratio. */
export function distLowIsCheap(metric: string): boolean {
  return metric ? getRerateMetric(metric).lowIsCheap : true;
}
/** Log returns display as signed percent. */
export function fmtRetPct(v: number): string {
  return Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : "—";
}
function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toFixed(0);
  if (abs >= 100) return v.toFixed(1);
  if (abs >= 1) return v.toFixed(2);
  return v.toFixed(3);
}
/** 0..1 → "37%" */
export function fmtPct(v: number): string {
  return Number.isFinite(v) ? `${(v * 100).toFixed(0)}%` : "—";
}
// Level values use the shared metric formatter (metric = "" for a pair ratio,
// which isn't in metric units); returns-basis values aren't either → fmtNum.
function fmtVal(v: number, metric: string, isReturn = false): string {
  if (isReturn || !metric) return fmtNum(v);
  return formatMetricDisplay(v, metric) || "—";
}

// ── one name's card ──────────────────────────────────────────────────────────
function Histogram({ r, h = 92 }: { r: DistResult; h?: number }) {
  const maxCount = Math.max(1, ...r.hist);
  const svgW = 212;
  const barW = svgW / r.hist.length;
  // Marker against the (clipped) bin domain so it stays in view when tails are cut.
  const loEdge = r.binEdges[0];
  const hiEdge = r.binEdges[r.binEdges.length - 1];
  const range = hiEdge - loEdge || 1;
  const currentX = 4 + Math.min(1, Math.max(0, (r.current - loEdge) / range)) * svgW;
  return (
    <svg width="100%" height={h + 8} viewBox={`0 0 220 ${h + 8}`} preserveAspectRatio="none" className="block">
      {r.hist.map((count, i) => {
        const barH = (count / maxCount) * h;
        return <rect key={i} x={4 + i * barW} y={4 + (h - barH)} width={Math.max(0.5, barW - 0.5)} height={barH} fill="rgba(14,165,233,0.45)" />;
      })}
      <line x1={currentX} x2={currentX} y1={4} y2={4 + h} stroke="rgb(251 191 36)" strokeWidth={1.5} />
    </svg>
  );
}

// Plain-English stat labels (docs/plain-english-headers-plan.md §C12; wording from
// lib/vrrColumns.ts). One hover definition per stat line, not per stat, so a wall of
// small multiples doesn't mount hundreds of tooltips.
const STATS_HINT_LEVEL = {
  does: "Obs. = number of observations in the own-history sample. Avg = mean. Std dev = standard deviation of the level. z-score = how many std devs the current value is from the average. Percentile = where the current value ranks in its own history (0–100%).",
  read: "Percentile is the raw rank of the value, not richness: 100% = the highest it has been, which for a yield is the cheapest. z-score colour follows the metric's direction: green = more than 1 std dev on the cheap side (below −1 for a multiple, above +1 for a yield or cap rate), red = more than 1 std dev on the rich side.",
};
const STATS_HINT_RETURN = {
  does: "Obs. = number of daily log returns. Avg = mean daily return. Annual volatility = daily std dev × √252. z-score = how many std devs the latest daily return is from the average. Percentile = where the latest daily return ranks among them (0–100%).",
};
const TAIL_HINT = {
  does: "Skew = asymmetry of daily changes (below 0 = big down days are more common than big up days). Fat tails = excess kurtosis (0 = like a normal distribution; higher = more extreme days). Bad day (1 in 20) = 5% Value-at-Risk, the daily change that is worse on only 5% of days. Avg of worst 5% = expected shortfall, the average daily change on those days.",
};

function TailLine({ tail }: { tail: TailStats }) {
  return (
    <Hinted id="dist-stat-tails" hint={TAIL_HINT}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 font-mono text-[10px] text-foreground dark:text-foreground/55">
        <span>Skew {Number.isFinite(tail.skew) ? tail.skew.toFixed(2) : "—"}</span>
        <span>Fat tails {Number.isFinite(tail.exKurt) ? tail.exKurt.toFixed(2) : "—"}</span>
        <span className="text-red-400 dark:text-red-400/85">Bad day (1 in 20) {fmtRetPct(tail.var5)}</span>
        <span className="text-red-400 dark:text-red-400/85">Avg of worst 5% {fmtRetPct(tail.cvar5)}</span>
      </div>
    </Hinted>
  );
}

export function SmallCard({ r, metric, onOpen, lowIsCheap }: { r: DistResult; metric: string; onOpen?: (t: string) => void; lowIsCheap?: boolean }) {
  // Parsed fundamentals: "2Q26" chip after the current value.
  const fundPeriods = useFundamentalPeriods();
  const isRet = r.isReturn;
  const lic = lowIsCheap ?? distLowIsCheap(metric);
  const fmtC = isRet ? fmtRetPct : (v: number) => fmtVal(v, metric);
  const tail = r.tail;
  return (
    <div
      onClick={() => onOpen?.(r.ticker)}
      title={onOpen ? `Open ${r.ticker} in Charts` : undefined}
      className={`border border-border/40 bg-card/30 rounded p-1.5 hover:border-border/70 transition-colors ${onOpen ? "cursor-pointer" : ""}`}
      data-testid={`dist-card-${r.ticker}`}
    >
      <div className="flex items-baseline justify-between mb-1">
        <div className="flex items-baseline gap-1.5">
          <span className="font-mono font-bold text-xs text-foreground">{r.ticker}</span>
          <span className="font-mono text-[10px] text-foreground dark:text-foreground/55">{r.n} obs.</span>
        </div>
        <span className={`font-mono text-xs ${zClass(r.z, lic)}`}>
          {fmtC(r.current)}
          {metric && <PeriodChip period={periodLabelFor(fundPeriods, metric, null, null, r.ticker)} className="ml-1" testId={`dist-period-${r.ticker}`} />}
        </span>
      </div>
      <Histogram r={r} />
      <Hinted id="dist-stat-line" hint={isRet ? STATS_HINT_RETURN : STATS_HINT_LEVEL}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 font-mono text-[10px] text-foreground dark:text-foreground/55">
          <span>Avg {fmtC(r.mean)}</span>
          <span>{isRet && tail ? "Annual volatility" : "Std dev"} {isRet && tail ? fmtRetPct(tail.annVol) : fmtVal(r.stdev, metric, isRet)}</span>
          <span className={zClass(r.z, lic)}>z-score {r.z.toFixed(2)}</span>
          <span>Percentile {fmtPct(r.percentile)}</span>
        </div>
      </Hinted>
      {isRet && tail && <TailLine tail={tail} />}
    </div>
  );
}

/** A pair ratio's daily log-return distribution card (the retired Distributions
 *  page's Pair Ratio card) — histogram + Avg / Annual volatility / z-score / Percentile + tail stats. */
export function ReturnDistCard({ label, dist, asOf, source, crossCal, onOpen, testId, bare = false, bars = "daily" }: {
  label: string; dist: DistResult; asOf?: string; source?: string; crossCal?: boolean;
  /** Return bar size, for the labels. */ bars?: "daily" | "weekly" | "monthly";
  onOpen?: () => void; testId?: string; /** no border / padding (hosted in a tile) */ bare?: boolean;
}) {
  const r = dist;
  const tail = r.tail;
  return (
    <div
      data-testid={testId}
      title={`${label} · ${r.n} ${bars} log returns${asOf ? ` · as of ${asOf}` : ""}${source ? ` · ${source} prices` : ""}${crossCal ? " · CROSS-CALENDAR pair (mixed markets) — the daily ratio is non-synchronous, so these tail stats are unreliable (weekly returns line it up)" : ""}`}
      className={bare ? "p-1.5" : `bg-card/30 rounded p-1.5 transition-colors border ${onOpen ? "cursor-pointer " : ""}${crossCal ? "border-amber-500/40 hover:border-amber-500/70" : "border-border/40 hover:border-border/70"}`}
      onClick={onOpen}
    >
      <div className="flex items-baseline justify-between mb-1">
        <div className="flex items-baseline gap-1.5">
          <span className="font-mono font-bold text-xs text-foreground">{label}</span>
          {crossCal && (
            <Hinted id="dist-stat-mixed-cal" hint={{ does: "Cross-calendar pair: the two legs trade on different market calendars, so the ratio is non-synchronous.", read: "The tail stats are unreliable." }} span>
              <span className="font-mono text-[9px] text-amber-400 dark:text-amber-400/90 border border-amber-500/40 rounded px-1">Mixed calendars</span>
            </Hinted>
          )}
          <span className="font-mono text-[10px] text-foreground dark:text-foreground/55">{r.n} obs.</span>
        </div>
        <span className={`font-mono text-xs ${zClass(r.z)}`}>{fmtRetPct(r.current)}</span>
      </div>
      <Histogram r={r} />
      <Hinted id="dist-stat-line" hint={STATS_HINT_RETURN}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 font-mono text-[10px] text-foreground dark:text-foreground/55">
          <span>Avg {fmtRetPct(r.mean)}</span>
          {tail && <span>Annual volatility {fmtRetPct(tail.annVol)}</span>}
          <span className={zClass(r.z)}>z-score {r.z.toFixed(2)}</span>
          <span>Percentile {fmtPct(r.percentile)}</span>
        </div>
      </Hinted>
      {tail && <TailLine tail={tail} />}
    </div>
  );
}

// ── views ────────────────────────────────────────────────────────────────────
export function SmallMultiplesView({ results, metric, onOpen, lowIsCheap }: { results: DistResult[]; metric: string; onOpen?: (t: string) => void; lowIsCheap?: boolean }) {
  return (
    <div className="grid gap-2 p-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }} data-testid="dist-small-multiples">
      {results.map((r) => <SmallCard key={r.ticker} r={r} metric={metric} onOpen={onOpen} lowIsCheap={lowIsCheap} />)}
    </div>
  );
}

// Ranked long/short shortlist, orientation-aware. `richZ` high = rich = short
// candidate; low = cheap = long candidate. Hovering a name highlights it in the plot.
export interface ScoredName { ticker: string; value: number; z: number; pct: number; richZ: number; grouped?: boolean }
export function scoreOwnHistory(results: DistResult[], lowIsCheap: boolean): ScoredName[] {
  return results.map((r) => ({ ticker: r.ticker, value: r.current, z: r.z, pct: r.percentile, richZ: lowIsCheap ? r.z : -r.z }));
}

export function LongsShorts({
  scored, lowIsCheap, isReturn, hoverTicker, setHoverTicker, onOpen, n = 15,
}: {
  scored: ScoredName[]; lowIsCheap: boolean; isReturn: boolean;
  hoverTicker: string | null; setHoverTicker: (t: string | null) => void; onOpen?: (t: string) => void; n?: number;
}) {
  const asc = useMemo(() => [...scored].sort((a, b) => a.richZ - b.richZ), [scored]);
  const longs = asc.slice(0, n);                    // lowest richZ = cheapest
  const shorts = asc.slice(-n).reverse();           // highest richZ = richest
  const col = (title: string, rows: ScoredName[], tone: string, testId: string) => (
    <div className="flex-1 min-w-0" data-testid={testId}>
      <div className={`px-1 py-0.5 uppercase tracking-wide text-[10px] ${tone}`}>{title}</div>
      {rows.map((r) => (
        <div
          key={r.ticker}
          onMouseEnter={() => setHoverTicker(r.ticker)}
          onMouseLeave={() => setHoverTicker(null)}
          onClick={() => onOpen?.(r.ticker)}
          title={onOpen ? `Open ${r.ticker} in Charts` : undefined}
          className={`flex items-center gap-1.5 px-1 py-0.5 rounded ${onOpen ? "cursor-pointer" : "cursor-default"} ${hoverTicker === r.ticker ? "bg-accent/40" : "hover:bg-accent/20"}`}
        >
          <span className="w-1.5 h-1.5 rounded-sm flex-shrink-0" style={{ backgroundColor: tickerColor(r.ticker, 1) }} />
          <span className="text-foreground/85 truncate">{r.ticker}{r.grouped ? <span className="text-foreground dark:text-foreground/55 text-[9px]">·grp</span> : null}</span>
          <span className={`ml-auto tabular-nums ${zClass(r.z, lowIsCheap)}`}>{(r.z >= 0 ? "+" : "") + r.z.toFixed(2)}</span>
          <span className="text-foreground dark:text-foreground/55 tabular-nums w-8 text-right">{fmtPct(r.pct)}</span>
        </div>
      ))}
    </div>
  );
  const longLabel = isReturn ? "Weakest by z" : "Cheap · long";
  const shortLabel = isReturn ? "Strongest by z" : "Rich · short";
  return (
    <div className="flex gap-1 text-[11px] font-mono">
      {col(longLabel, longs, "text-emerald-400 dark:text-emerald-400/80", "dist-shortlist-long")}
      {col(shortLabel, shorts, "text-red-400 dark:text-red-400/85", "dist-shortlist-short")}
    </div>
  );
}

export function OverlayView({ results, hoverTicker, setHoverTicker, metric, lowIsCheap, isReturn, onOpen }: {
  results: DistResult[];
  hoverTicker: string | null;
  setHoverTicker: (t: string | null) => void;
  metric: string;
  lowIsCheap: boolean;
  isReturn: boolean;
  onOpen?: (t: string) => void;
}) {
  const scored = useMemo(() => scoreOwnHistory(results, lowIsCheap), [results, lowIsCheap]);
  const byAbsZ = useMemo(() => [...results].sort((a, b) => Math.abs(b.z) - Math.abs(a.z)), [results]);
  const top30 = useMemo(() => new Set(byAbsZ.slice(0, 30).map((r) => r.ticker)), [byAbsZ]);

  const allValues = useMemo(() => {
    const vals: number[] = [];
    for (const r of results) vals.push(r.min, r.p25, r.median, r.p75, r.max, r.current);
    vals.sort((a, b) => a - b);
    return vals;
  }, [results]);

  const xMin = quantile(allValues, 0.01);
  const xMax = quantile(allValues, 0.99);
  const xRange = xMax - xMin || 1;
  const padding = xRange * 0.02;
  const xMinP = xMin - padding;
  const xMaxP = xMax + padding;

  const SVG_W = 1200, SVG_H = 520;
  const leftPad = 50, rightPad = 200, topPad = 16, botPad = 36;
  const plotW = SVG_W - leftPad - rightPad;
  const plotH = SVG_H - topPad - botPad;
  const xRangeP = xMaxP - xMinP || 1;

  const toX = (v: number) => {
    const clamped = Math.max(xMinP, Math.min(xMaxP, v));
    return leftPad + ((clamped - xMinP) / xRangeP) * plotW;
  };

  const curves = useMemo(() => {
    let yMax = 0;
    const computed = results.map((r) => {
      const step = (r.max - r.min) / r.hist.length;
      const pts = r.hist.map((count, i) => {
        const cx = r.binEdges[i] + step / 2;
        const density = r.n > 0 && step > 0 ? count / (r.n * step) : 0;
        if (density > yMax) yMax = density;
        return { x: toX(cx), y: density };
      });
      return { ticker: r.ticker, current: r.current, pts };
    });
    return { curves: computed, yMax: yMax || 1 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, xMinP, xMaxP]);

  const toY = (density: number) => topPad + plotH - (density / curves.yMax) * plotH;

  const xTicks: number[] = [];
  for (let i = 0; i <= 5; i++) xTicks.push(xMinP + (i / 5) * xRangeP);

  return (
    <div className="flex h-full" data-testid="dist-overlay">
      <div className="flex-1 overflow-auto">
        <svg width="100%" viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="block">
          <line x1={leftPad} x2={leftPad + plotW} y1={topPad + plotH} y2={topPad + plotH} stroke="rgb(var(--ink) / 0.15)" />
          <line x1={leftPad} x2={leftPad} y1={topPad} y2={topPad + plotH} stroke="rgb(var(--ink) / 0.15)" />
          {xTicks.map((v, i) => (
            <g key={i}>
              <line x1={toX(v)} x2={toX(v)} y1={topPad + plotH} y2={topPad + plotH + 4} stroke="rgb(var(--ink) / 0.3)" />
              <text x={toX(v)} y={topPad + plotH + 16} fontSize={10} textAnchor="middle" fill="rgb(var(--ink) / 0.5)" fontFamily="ui-monospace, monospace">
                {fmtVal(v, metric, isReturn)}
              </text>
            </g>
          ))}
          <text x={leftPad + plotW / 2} y={SVG_H - 6} fontSize={10} textAnchor="middle" className="fill-ink/45 dark:fill-ink/55" fontFamily="ui-monospace, monospace">{metric}</text>
          <text x={12} y={topPad + plotH / 2} fontSize={10} textAnchor="middle" className="fill-ink/45 dark:fill-ink/55" fontFamily="ui-monospace, monospace" transform={`rotate(-90 12 ${topPad + plotH / 2})`}>density</text>
          {curves.curves.map((curve) => {
            const isTop = top30.has(curve.ticker);
            const isHover = hoverTicker === curve.ticker;
            const isDimmed = hoverTicker !== null && !isHover;
            const color = isTop ? tickerColor(curve.ticker, 1) : "rgba(150,150,150,0.4)";
            const opacity = isDimmed ? 0.08 : isTop ? 0.65 : 0.18;
            const strokeColor = isTop ? tickerColor(curve.ticker, opacity) : `rgba(150,150,150,${opacity})`;
            const sw = isHover ? 2.5 : 1;
            const d = curve.pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${toY(pt.y).toFixed(1)}`).join(" ");
            return (
              <g key={curve.ticker}>
                <path d={d} fill="none" stroke={strokeColor} strokeWidth={sw} />
                <line
                  x1={toX(curve.current)} x2={toX(curve.current)}
                  y1={topPad + plotH} y2={topPad + plotH + 6}
                  stroke={isTop ? color : "rgba(150,150,150,0.4)"}
                  strokeWidth={isHover ? 2 : 1}
                  opacity={isDimmed ? 0.2 : 1}
                />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="w-[280px] border-l border-border/40 bg-card/20 overflow-y-auto p-1">
        <div className="px-1 py-0.5 text-foreground dark:text-foreground/55 uppercase tracking-wide text-[10px]">
          Shortlist (vs own history)
        </div>
        <LongsShorts scored={scored} lowIsCheap={lowIsCheap} isReturn={isReturn} hoverTicker={hoverTicker} setHoverTicker={setHoverTicker} onOpen={onOpen} n={18} />
      </div>
    </div>
  );
}

export function BoxView({ results, metric, lowIsCheap }: { results: DistResult[]; metric: string; lowIsCheap?: boolean }) {
  const [tooltip, setTooltip] = useState<{ r: DistResult; x: number; y: number } | null>(null);
  const lic = lowIsCheap ?? distLowIsCheap(metric);
  const isRet = results[0]?.isReturn ?? false;
  const fv = (v: number) => fmtVal(v, metric, isRet);
  const allValues = useMemo(() => {
    const vals: number[] = [];
    for (const r of results) vals.push(r.min, r.p25, r.median, r.p75, r.max, r.current);
    vals.sort((a, b) => a - b);
    return vals;
  }, [results]);
  const xMin = quantile(allValues, 0.01);
  const xMax = quantile(allValues, 0.99);
  const xRange = xMax - xMin || 1;
  const padding = xRange * 0.02;
  const xMinP = xMin - padding;
  const xMaxP = xMax + padding;
  const xRangeP = xMaxP - xMinP || 1;

  const LBL = 60, LBL_PAD = 12, RIGHT_PAD = 60, SVG_W = 1000, ROW_H = 18, TOP = 36;
  const plotW = SVG_W - LBL - LBL_PAD - RIGHT_PAD;
  const toX = (v: number) => {
    const clamped = Math.max(xMinP, Math.min(xMaxP, v));
    return LBL + LBL_PAD + ((clamped - xMinP) / xRangeP) * plotW;
  };

  const ticks: number[] = [];
  for (let i = 0; i <= 5; i++) ticks.push(xMinP + (i / 5) * xRangeP);
  const svgH = TOP + 12 + results.length * ROW_H;

  return (
    <div className="relative" data-testid="dist-box">
      <svg width="100%" viewBox={`0 0 ${SVG_W} ${svgH}`} className="block">
        <line x1={LBL + LBL_PAD} x2={LBL + LBL_PAD + plotW} y1={20} y2={20} stroke="rgb(var(--ink) / 0.15)" />
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={toX(v)} x2={toX(v)} y1={16} y2={20} stroke="rgb(var(--ink) / 0.3)" />
            <text x={toX(v)} y={12} fontSize={10} textAnchor="middle" fill="rgb(var(--ink) / 0.5)" fontFamily="ui-monospace, monospace">{fv(v)}</text>
          </g>
        ))}
        <text x={SVG_W - RIGHT_PAD + 4} y={12} fontSize={9} className="fill-ink/40 dark:fill-ink/55" fontFamily="ui-monospace, monospace">{metric}</text>
        {results.map((r, i) => {
          const rowY = TOP + i * ROW_H;
          const midY = rowY + ROW_H / 2;
          const x1 = toX(r.p25), x2 = toX(r.p75), medX = toX(r.median);
          const minX = toX(r.min), maxX = toX(r.max), curX = toX(r.current);
          const color = tickerColor(r.ticker, 1);
          const dotColor = Math.abs(r.z) > 1 ? (r.z > 0 ? "rgb(248 113 113)" : "rgb(52 211 153)") : "rgb(251 191 36)";
          return (
            <g
              key={r.ticker}
              onMouseEnter={(e) => {
                const svgEl = (e.currentTarget as SVGElement).ownerSVGElement!;
                const rect = svgEl.getBoundingClientRect();
                setTooltip({ r, x: e.clientX - rect.left, y: e.clientY - rect.top });
              }}
              onMouseMove={(e) => {
                const svgEl = (e.currentTarget as SVGElement).ownerSVGElement!;
                const rect = svgEl.getBoundingClientRect();
                setTooltip({ r, x: e.clientX - rect.left, y: e.clientY - rect.top });
              }}
              onMouseLeave={() => setTooltip(null)}
              style={{ cursor: "pointer" }}
            >
              <rect x={0} y={rowY} width={SVG_W} height={ROW_H} fill="transparent" />
              <text x={LBL + 4} y={midY + 3} fontSize={11} textAnchor="end" fill="rgb(var(--ink) / 0.85)" fontFamily="ui-monospace, monospace">{r.ticker}</text>
              <line x1={minX} x2={maxX} y1={midY} y2={midY} stroke="rgb(var(--ink) / 0.35)" />
              <line x1={minX} x2={minX} y1={midY - 4} y2={midY + 4} stroke="rgb(var(--ink) / 0.35)" />
              <line x1={maxX} x2={maxX} y1={midY - 4} y2={midY + 4} stroke="rgb(var(--ink) / 0.35)" />
              <rect x={x1} y={rowY + 3} width={Math.max(1, x2 - x1)} height={ROW_H - 6} fill={tickerColor(r.ticker, 0.25)} stroke={color} strokeWidth={1} />
              <line x1={medX} x2={medX} y1={rowY + 3} y2={rowY + ROW_H - 3} stroke="white" strokeWidth={1.5} />
              <circle cx={curX} cy={midY} r={3.5} fill={dotColor} stroke="rgba(0,0,0,0.6)" strokeWidth={0.5} />
            </g>
          );
        })}
      </svg>
      {tooltip && (
        <div
          className="absolute pointer-events-none bg-popover border border-border/60 rounded shadow-lg px-2 py-1.5 text-[11px] font-mono z-10"
          style={{ left: Math.min(tooltip.x + 12, 800), top: tooltip.y + 12 }}
        >
          <div className="font-bold text-foreground mb-0.5">{tooltip.r.ticker}</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0 text-foreground/70">
            <span>Obs.</span><span className="text-right text-foreground">{tooltip.r.n}</span>
            <span>current</span><span className={`text-right ${zClass(tooltip.r.z, lic)}`}>{fv(tooltip.r.current)}</span>
            <span>median</span><span className="text-right text-foreground">{fv(tooltip.r.median)}</span>
            <span>25th–75th pctile</span><span className="text-right text-foreground">{fv(tooltip.r.p25)} – {fv(tooltip.r.p75)}</span>
            <span>min/max</span><span className="text-right text-foreground">{fv(tooltip.r.min)} – {fv(tooltip.r.max)}</span>
            <span>Avg / std dev</span><span className="text-right text-foreground">{fv(tooltip.r.mean)} / {fv(tooltip.r.stdev)}</span>
            <span>z-score</span><span className={`text-right ${zClass(tooltip.r.z, lic)}`}>{tooltip.r.z.toFixed(2)}</span>
            <span>Percentile</span><span className="text-right text-foreground">{fmtPct(tooltip.r.percentile)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── peers now (cross-section) ────────────────────────────────────────────────
export interface PeerData { cross: DistResult; scored: ScoredName[]; lowIsCheap: boolean; isReturn: boolean }

/** The distribution of every name's CURRENT value across the scope today, with
 *  each name's z / percentile vs that cross-section (optionally vs its own
 *  sub-industry when the group has ≥ 4 members). Shared convention: sample σ,
 *  strictly-below / (n−1). */
export function buildPeerData(
  items: { ticker: string; value: number }[],
  subindOf: (ticker: string) => string | undefined,
  peerGroup: "all" | "subind",
  lowIsCheap: boolean,
  bins: number,
  metricLabel: string,
  isReturn = false,
): PeerData | null {
  const pts = items.filter((i) => Number.isFinite(i.value));
  if (pts.length < 3) return null;
  const vals = pts.map((i) => i.value);
  const sorted = [...vals].sort((a, b) => a - b);
  const uni = distStats(vals)!;
  // The plotted histogram is always the whole-scope cross-section.
  const cross = computeDistStats(metricLabel, vals, uni.mean, bins, [quantile(sorted, 0.01), quantile(sorted, 0.99)]);
  const groups = new Map<string, number[]>();
  if (peerGroup === "subind") {
    for (const i of pts) {
      const g = subindOf(i.ticker) || "—";
      (groups.get(g) ?? (groups.set(g, []), groups.get(g)!)).push(i.value);
    }
  }
  const scored = pts.map((i) => {
    const g = subindOf(i.ticker) || "—";
    const gv = peerGroup === "subind" ? groups.get(g) : undefined;
    const useGroup = !!gv && gv.length >= 4;
    const ref = useGroup ? gv! : vals;
    const s = useGroup ? distStats(ref)! : uni;
    const z = zScore(i.value, s.mean, s.std);
    return { ticker: i.ticker, value: i.value, z, pct: percentileRank(i.value, ref) / 100, richZ: lowIsCheap ? z : -z, grouped: useGroup };
  });
  return { cross, scored, lowIsCheap, isReturn };
}

// Cross-sectional peer view: one histogram of every name's current value today,
// each name marked as a tick coloured by cheap(green)/rich(red), + longs/shorts.
export function PeerView({ peer, metric, hoverTicker, setHoverTicker, onOpen }: {
  peer: PeerData; metric: string; hoverTicker: string | null; setHoverTicker: (t: string | null) => void; onOpen?: (t: string) => void;
}) {
  const r = peer.cross;
  const lo = r.binEdges[0], hi = r.binEdges[r.binEdges.length - 1];
  const range = hi - lo || 1;
  const SVG_W = 1000, SVG_H = 340, L = 44, R = 16, T = 16, B = 34;
  const plotW = SVG_W - L - R, plotH = SVG_H - T - B;
  const toX = (v: number) => L + Math.min(1, Math.max(0, (v - lo) / range)) * plotW;
  const maxCount = Math.max(1, ...r.hist);
  const barW = plotW / r.hist.length;
  const ticks: number[] = [];
  for (let i = 0; i <= 5; i++) ticks.push(lo + (i / 5) * range);
  const fmtC = (v: number) => (peer.isReturn ? fmtRetPct(v) : fmtVal(v, metric));
  // Parsed fundamental: one company's series — name the print's period on hover.
  const peerPeriod = periodLabelFor(useFundamentalPeriods(), metric);
  return (
    <div className="flex h-full" data-testid="dist-peers">
      <div className="flex-1 overflow-auto p-2">
        <div className="text-[11px] font-mono text-foreground dark:text-foreground/55 mb-1">
          Cross-section of <span className="text-foreground/80">{metric}</span> across {r.n} names
          {peer.isReturn ? " · latest daily log-return" : " · current value"} · Avg {fmtC(r.mean)} · Median {fmtC(r.median)}
        </div>
        <svg width="100%" viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="block">
          <line x1={L} x2={L + plotW} y1={T + plotH} y2={T + plotH} stroke="rgb(var(--ink) / 0.15)" />
          {r.hist.map((count, i) => {
            const barH = (count / maxCount) * plotH;
            return <rect key={i} x={L + i * barW} y={T + plotH - barH} width={Math.max(0.5, barW - 0.5)} height={barH} fill="rgba(120,130,150,0.25)" />;
          })}
          {peer.scored.map((s) => {
            const isHover = hoverTicker === s.ticker;
            const dim = hoverTicker !== null && !isHover;
            const col = s.richZ > 0.5 ? "rgb(248,113,113)" : s.richZ < -0.5 ? "rgb(52,211,153)" : "rgba(160,170,190,0.7)";
            return (
              <g key={s.ticker} onMouseEnter={() => setHoverTicker(s.ticker)} onMouseLeave={() => setHoverTicker(null)} onClick={() => onOpen?.(s.ticker)} style={{ cursor: onOpen ? "pointer" : "default" }}>
                <line x1={toX(s.value)} x2={toX(s.value)} y1={T + plotH} y2={T + plotH - (isHover ? plotH : 14)} stroke={col} strokeWidth={isHover ? 2 : 1} opacity={dim ? 0.15 : isHover ? 1 : 0.8} />
                {isHover && <text x={toX(s.value)} y={T + 10} fontSize={11} textAnchor="middle" fill={col} fontFamily="ui-monospace, monospace">{s.ticker} · {fmtC(s.value)}{peerPeriod ? ` (${peerPeriod.label})` : ""} · z {s.z.toFixed(2)} · {fmtPct(s.pct)}</text>}
              </g>
            );
          })}
          {ticks.map((v, i) => (
            <text key={i} x={toX(v)} y={T + plotH + 16} fontSize={10} textAnchor="middle" fill="rgb(var(--ink) / 0.5)" fontFamily="ui-monospace, monospace">{fmtC(v)}</text>
          ))}
          <text x={L + plotW / 2} y={SVG_H - 4} fontSize={10} textAnchor="middle" className="fill-ink/45 dark:fill-ink/55" fontFamily="ui-monospace, monospace">{metric}{peer.isReturn ? " (log-return)" : ""}</text>
        </svg>
      </div>
      <div className="w-[280px] border-l border-border/40 bg-card/20 overflow-y-auto p-1">
        <div className="px-1 py-0.5 text-foreground dark:text-foreground/55 uppercase tracking-wide text-[10px]">Cross-section shortlist</div>
        <LongsShorts scored={peer.scored} lowIsCheap={peer.lowIsCheap} isReturn={peer.isReturn} hoverTicker={hoverTicker} setHoverTicker={setHoverTicker} onOpen={onOpen} n={18} />
      </div>
    </div>
  );
}

// One-glance breadth of the current scope: how many names are stretched rich
// (short-heavy) vs cheap (long-heavy), oriented by the metric.
export function RegimeStrip({ scored, label }: { scored: ScoredName[]; label: string }) {
  if (scored.length === 0) return null;
  const n = scored.length;
  const rich = scored.filter((s) => s.richZ > 1).length;
  const cheap = scored.filter((s) => s.richZ < -1).length;
  const neutral = n - rich - cheap;
  const sortedRichZ = [...scored].map((s) => s.richZ).sort((a, b) => a - b);
  const medRichZ = sortedRichZ[Math.floor(n / 2)] ?? 0;
  const w = (x: number) => `${(x / n) * 100}%`;
  const pc = (x: number) => `${Math.round((x / n) * 100)}%`;
  return (
    <div className="flex items-center gap-3 px-3 py-1.5 text-[11px] font-mono border-b border-border/30 bg-card/20" data-testid="dist-breadth">
      <span className="text-foreground dark:text-foreground/55 uppercase tracking-wide text-[10px]">{label}</span>
      <span className="text-emerald-400 dark:text-emerald-400/90">cheap/long {cheap} <span className="text-foreground dark:text-foreground/55">({pc(cheap)})</span></span>
      <span className="text-foreground dark:text-foreground/55">neutral {neutral}</span>
      <span className="text-red-400 dark:text-red-400/90">rich/short {rich} <span className="text-foreground dark:text-foreground/55">({pc(rich)})</span></span>
      <div className="flex h-2.5 w-[260px] rounded-sm overflow-hidden border border-border/40">
        <div style={{ width: w(cheap) }} className="bg-emerald-500/60" />
        <div style={{ width: w(neutral) }} className="bg-muted/40" />
        <div style={{ width: w(rich) }} className="bg-red-500/60" />
      </div>
      <span className="text-foreground dark:text-foreground/55">median z {medRichZ >= 0 ? "+" : ""}{medRichZ.toFixed(2)}</span>
    </div>
  );
}
