// Macro Regime's quadrants and its per-name table (pages/MacroRegime.tsx), moved as they stood so the connector's run
// (server/alerts/pageRuns.ts, research-macro-regime) reads what the page shows: the growth × inflation regime of each
// month from FRED's GDP (with the Atlanta Fed's GDPNow after the last print) and CPI, its 8 tiers (Mild / Strong),
// smoothed by the confirmation months, the episodes, the moves that would change it, the market's latest readings, and
// each name's return (or a metric's change) in each regime with their averages.
import { fetchMacroSeriesBatch } from "@/lib/macroStatic";
import { fetchMetricSeries } from "@/lib/queryClient";
import { getMetricSeriesForTickers, getMetricSeries } from "@/lib/dataService";
import type { Hint } from "@/lib/hints/types";
import { loadBars } from "@/lib/yahooBars";
import { mapPool } from "@/lib/pairLegSeries";
import type { MetricView } from "@/lib/metricView";
import { densityGate } from "@shared/metricDensity";
import { computeTickerRegimeStats, type CoarseRegime, type TickerRegimeStat } from "@/lib/macroRegimeStats";
import { REGIME_KEYS } from "@/lib/macroRegimeDefaults";

// ── Regime Constants ──────────────────────────────────────────────────────────

export const GRANULAR_REGIMES = [
  "STRONG_GOLDILOCKS",
  "MILD_GOLDILOCKS",
  "STRONG_REFLATION",
  "MILD_REFLATION",
  "STRONG_STAGFLATION",
  "MILD_STAGFLATION",
  "STRONG_DEFLATION",
  "MILD_DEFLATION",
] as const;

export type GranularRegime = (typeof GRANULAR_REGIMES)[number];

export function toCoarseRegime(regime: GranularRegime): CoarseRegime {
  if (regime.endsWith("GOLDILOCKS")) return "GOLDILOCKS";
  if (regime.endsWith("REFLATION")) return "REFLATION";
  if (regime.endsWith("STAGFLATION")) return "STAGFLATION";
  return "DEFLATION";
}

export function toIntensity(regime: GranularRegime): "STRONG" | "MILD" {
  return regime.startsWith("STRONG") ? "STRONG" : "MILD";
}

export const COARSE_META: Record<
  CoarseRegime,
  { label: string; color: string; bg: string; description: string }
> = {
  GOLDILOCKS: {
    label: "Goldilocks",
    color: "#10b981",
    bg: "rgba(16, 185, 129, 0.15)",
    description:
      "Growth rising, inflation falling — classically risk-on; long-duration assets, growth equities tend to outperform.",
  },
  REFLATION: {
    label: "Reflation",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.15)",
    description:
      "Growth rising, inflation rising — pro-cyclicals, commodities, value, and short-duration assets typically lead.",
  },
  STAGFLATION: {
    label: "Stagflation",
    color: "#ef4444",
    bg: "rgba(239, 68, 68, 0.15)",
    description:
      "Growth falling, inflation rising — the toughest regime; commodities, gold, and defensives tend to hold up best.",
  },
  DEFLATION: {
    label: "Deflation",
    color: "#3b82f6",
    bg: "rgba(59, 130, 246, 0.15)",
    description:
      "Growth falling, inflation falling — defensive equities, long-duration Treasuries, and high-quality bonds typically lead.",
  },
};

export const GRANULAR_META: Record<
  GranularRegime,
  { label: string; short: string; color: string; bg: string }
> = {
  STRONG_GOLDILOCKS: { label: "Strong Goldilocks", short: "Strong", color: "#059669", bg: "rgba(16, 185, 129, 0.28)" },
  MILD_GOLDILOCKS: { label: "Mild Goldilocks", short: "Mild", color: "#34d399", bg: "rgba(16, 185, 129, 0.10)" },
  STRONG_REFLATION: { label: "Strong Reflation", short: "Strong", color: "#d97706", bg: "rgba(245, 158, 11, 0.28)" },
  MILD_REFLATION: { label: "Mild Reflation", short: "Mild", color: "#fbbf24", bg: "rgba(245, 158, 11, 0.10)" },
  STRONG_STAGFLATION: { label: "Strong Stagflation", short: "Strong", color: "#dc2626", bg: "rgba(239, 68, 68, 0.28)" },
  MILD_STAGFLATION: { label: "Mild Stagflation", short: "Mild", color: "#f87171", bg: "rgba(239, 68, 68, 0.10)" },
  STRONG_DEFLATION: { label: "Strong Deflation", short: "Strong", color: "#2563eb", bg: "rgba(59, 130, 246, 0.28)" },
  MILD_DEFLATION: { label: "Mild Deflation", short: "Mild", color: "#60a5fa", bg: "rgba(59, 130, 246, 0.10)" },
};

export const COARSE_ORDER: CoarseRegime[] = [...REGIME_KEYS];

// ── Types ─────────────────────────────────────────────────────────────────────

export interface RegimeClassification {
  month: string;
  rawRegime: CoarseRegime;
  smoothedRegime: CoarseRegime;
  rawGranular: GranularRegime;
  smoothedGranular: GranularRegime;
  intensity: number;
  growthYoY: number;
  growthDelta: number;
  inflationYoY: number;
  inflationDelta: number;
  fedFunds?: number;
  ust10y?: number;
  hyOAS?: number;
  igOAS?: number;
}

export interface RegimeEpisode {
  start: string;
  end: string;
  regime: CoarseRegime | GranularRegime;
}

export interface NowcastInfo {
  date: string;
  valueSAAR: number;
  valueLevelB: number;
}

export interface RegimeResult {
  classifications: RegimeClassification[];
  episodes: RegimeEpisode[];
  granularEpisodes: RegimeEpisode[];
  intensityCutoff: number;
  lastOfficialGDPDate?: string;
  nowcast?: NowcastInfo;
}

export interface AggregateRegimeStat {
  avgAnnReturn: number;
  avgHitRate: number;
  avgSharpe: number;
  nTickers: number;
}

export interface RegimeTransition {
  to: CoarseRegime;
  growthMove: number;
  inflationMove: number;
  minMove: number;
  driver: "growth" | "inflation";
}

// ── Data Functions ────────────────────────────────────────────────────────────

export function forwardFillMonthlyMap(series: Array<{ time: string; value: number }>): Map<string, number> {
  const result = new Map<string, number>();
  if (!series.length) return result;
  const sorted = [...series].sort((a, b) => a.time.localeCompare(b.time));
  const byMonth = new Map<string, number>();
  for (const pt of sorted) byMonth.set(pt.time.slice(0, 7), pt.value);
  const [startY, startM] = sorted[0].time.slice(0, 7).split("-").map(Number);
  const [endY, endM] = sorted[sorted.length - 1].time.slice(0, 7).split("-").map(Number);
  let y = startY, m = startM;
  let last: number | null = null;
  while (y < endY || (y === endY && m <= endM)) {
    const key = `${y.toString().padStart(4, "0")}-${m.toString().padStart(2, "0")}`;
    if (byMonth.has(key)) last = byMonth.get(key)!;
    if (last !== null) result.set(`${key}-01`, last);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return result;
}

export function interpolateMonthlyMap(series: Array<{ time: string; value: number }>): Map<string, number> {
  const result = new Map<string, number>();
  if (!series.length) return result;
  const sorted = [...series].sort((a, b) => a.time.localeCompare(b.time));
  const byMonth = new Map<string, number>();
  for (const pt of sorted) byMonth.set(pt.time.slice(0, 7), pt.value);
  const keys = [...byMonth.keys()].sort();
  const toIdx = (k: string) => { const [y, m2] = k.split("-").map(Number); return y * 12 + (m2 - 1); };
  const idxs = keys.map(toIdx);
  const first = keys[0], last2 = keys[keys.length - 1];
  let [py, pm] = first.split("-").map(Number);
  const [ey, em] = last2.split("-").map(Number);
  let gi = 0;
  while (py < ey || (py === ey && pm <= em)) {
    const key = `${py.toString().padStart(4, "0")}-${pm.toString().padStart(2, "0")}`;
    const si = toIdx(key);
    while (gi + 1 < idxs.length && idxs[gi + 1] <= si) gi++;
    let val: number;
    if (si === idxs[gi]) val = byMonth.get(keys[gi])!;
    else if (gi + 1 < idxs.length) {
      const i0 = idxs[gi], i1 = idxs[gi + 1];
      const v0 = byMonth.get(keys[gi])!, v1 = byMonth.get(keys[gi + 1])!;
      val = v0 + (v1 - v0) * (si - i0) / (i1 - i0);
    } else val = byMonth.get(keys[gi])!;
    result.set(`${key}-01`, val);
    pm++;
    if (pm > 12) { pm = 1; py++; }
  }
  return result;
}

export function computeYoYMap(m: Map<string, number>): Map<string, number> {
  const result = new Map<string, number>();
  for (const [k, v] of m.entries()) {
    const [yr, mo] = k.split("-");
    const prevKey = `${parseInt(yr) - 1}-${mo}-01`;
    const prev = m.get(prevKey);
    if (prev !== undefined && prev !== 0) result.set(k, (v - prev) / prev * 100);
  }
  return result;
}

export function computeNMonthDelta(m: Map<string, number>, n: number): Map<string, number> {
  const keys = [...m.keys()].sort();
  const result = new Map<string, number>();
  for (let i = n; i < keys.length; i++) {
    result.set(keys[i], m.get(keys[i])! - m.get(keys[i - n])!);
  }
  return result;
}

export function classifyRegime(growthDelta: number, inflationDelta: number): CoarseRegime {
  const gRising = growthDelta > 0, iRising = inflationDelta > 0;
  if (gRising && iRising) return "REFLATION";
  if (gRising && !iRising) return "GOLDILOCKS";
  if (!gRising && iRising) return "STAGFLATION";
  return "DEFLATION";
}

export function smoothRegimeArray<T>(arr: T[], minConfirmMonths: number): T[] {
  if (arr.length === 0) return [];
  if (minConfirmMonths <= 1) return [...arr];
  const out = new Array<T>(arr.length);
  let current = arr[0], pending: T | null = null, pendingCount = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v === current) { pending = null; pendingCount = 0; }
    else if (v === pending) {
      pendingCount++;
      if (pendingCount >= minConfirmMonths) { current = pending!; pending = null; pendingCount = 0; }
    } else { pending = v; pendingCount = 1; }
    out[i] = current;
  }
  return out;
}

export function computeIntensityCutoff(values: number[]): number {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return 0;
  const sorted = [...finite].sort((a, b) => a - b);
  const idx = Math.floor(sorted.length * 0.6);
  return sorted[Math.min(idx, sorted.length - 1)];
}

export function buildGranularRegime(base: CoarseRegime, intensity: number, cutoff: number): GranularRegime {
  return `${intensity >= cutoff ? "STRONG" : "MILD"}_${base}` as GranularRegime;
}

export function computeRegimes(
  data: {
    gdp: Array<{ time: string; value: number }>;
    cpi: Array<{ time: string; value: number }>;
    fedFunds?: Array<{ time: string; value: number }>;
    ust10y?: Array<{ time: string; value: number }>;
    hyOAS?: Array<{ time: string; value: number }>;
    igOAS?: Array<{ time: string; value: number }>;
    gdpNow?: Array<{ time: string; value: number }>;
  },
  confirmMonths = 3
): RegimeResult {
  const gdpSorted = [...data.gdp].filter(d => Number.isFinite(d.value)).sort((a, b) => a.time.localeCompare(b.time));
  const lastGdp = gdpSorted[gdpSorted.length - 1];
  const lastOfficialGDPDate = lastGdp?.time;

  let nowcast: NowcastInfo | undefined;
  let augmentedGdp = data.gdp;
  if (data.gdpNow && data.gdpNow.length > 0 && lastGdp) {
    const nowSorted = [...data.gdpNow].filter(d => Number.isFinite(d.value)).sort((a, b) => a.time.localeCompare(b.time));
    const latestNow = nowSorted[nowSorted.length - 1];
    if (latestNow && latestNow.time > lastGdp.time) {
      const levelB = lastGdp.value * Math.pow(1 + latestNow.value / 100, 0.25);
      nowcast = { date: latestNow.time, valueSAAR: latestNow.value, valueLevelB: levelB };
      augmentedGdp = [...data.gdp, { time: latestNow.time, value: levelB }];
    }
  }

  const gdpMap = interpolateMonthlyMap(augmentedGdp);
  const cpiMap = forwardFillMonthlyMap(data.cpi);
  const gdpYoY = computeYoYMap(gdpMap);
  const cpiYoY = computeYoYMap(cpiMap);
  const gdpDelta = computeNMonthDelta(gdpYoY, 6);
  const cpiDelta = computeNMonthDelta(cpiYoY, 6);
  const fedFundsMap = data.fedFunds ? forwardFillMonthlyMap(data.fedFunds) : new Map<string, number>();
  const ust10yMap = data.ust10y ? forwardFillMonthlyMap(data.ust10y) : new Map<string, number>();
  const hyOASMap = data.hyOAS ? forwardFillMonthlyMap(data.hyOAS) : new Map<string, number>();
  const igOASMap = data.igOAS ? forwardFillMonthlyMap(data.igOAS) : new Map<string, number>();

  const commonDates = [...gdpDelta.keys()].filter(d => cpiDelta.has(d)).sort();
  const rawData = commonDates.map(date => {
    const gd = gdpDelta.get(date)!;
    const id = cpiDelta.get(date)!;
    return {
      date,
      gd,
      id,
      base: classifyRegime(gd, id),
      intensity: Math.max(Math.abs(gd), Math.abs(id)),
    };
  });

  const cutoff = computeIntensityCutoff(rawData.map(d => d.intensity));
  const rawCoarse = rawData.map(d => d.base);
  const rawGranular = rawData.map(d => buildGranularRegime(d.base, d.intensity, cutoff));
  const smoothedGranularArr = smoothRegimeArray(rawGranular, Math.max(1, confirmMonths));
  const smoothedCoarseArr = smoothedGranularArr.map(toCoarseRegime);

  const classifications: RegimeClassification[] = rawData.map((d, i) => ({
    month: d.date,
    rawRegime: rawCoarse[i],
    smoothedRegime: smoothedCoarseArr[i],
    rawGranular: rawGranular[i],
    smoothedGranular: smoothedGranularArr[i],
    intensity: d.intensity,
    growthYoY: gdpYoY.get(d.date) ?? NaN,
    growthDelta: d.gd,
    inflationYoY: cpiYoY.get(d.date) ?? NaN,
    inflationDelta: d.id,
    fedFunds: fedFundsMap.get(d.date),
    ust10y: ust10yMap.get(d.date),
    hyOAS: hyOASMap.get(d.date),
    igOAS: igOASMap.get(d.date),
  }));

  // Build coarse episodes
  const episodes: RegimeEpisode[] = [];
  if (classifications.length > 0) {
    let epStart = classifications[0].month, epRegime = classifications[0].smoothedRegime;
    for (let i = 1; i < classifications.length; i++) {
      if (classifications[i].smoothedRegime !== epRegime) {
        episodes.push({ start: epStart, end: classifications[i - 1].month, regime: epRegime });
        epStart = classifications[i].month; epRegime = classifications[i].smoothedRegime;
      }
    }
    episodes.push({ start: epStart, end: classifications[classifications.length - 1].month, regime: epRegime });
  }

  // Build granular episodes
  const granularEpisodes: RegimeEpisode[] = [];
  if (classifications.length > 0) {
    let epStart = classifications[0].month, epRegime = classifications[0].smoothedGranular;
    for (let i = 1; i < classifications.length; i++) {
      if (classifications[i].smoothedGranular !== epRegime) {
        granularEpisodes.push({ start: epStart, end: classifications[i - 1].month, regime: epRegime });
        epStart = classifications[i].month; epRegime = classifications[i].smoothedGranular;
      }
    }
    granularEpisodes.push({ start: epStart, end: classifications[classifications.length - 1].month, regime: epRegime });
  }

  return { classifications, episodes, granularEpisodes, intensityCutoff: cutoff, lastOfficialGDPDate, nowcast };
}

/** Each workbook name's series for the quadrant stats: one batch request, per-name
 *  fallback for misses. `metric` (docs/metric-expansion-plan.md §3.8) defaults to price; a
 *  metric's fallback reads getMetricSeries so every series is in the same client units
 *  (decimal-percent metrics ×100) the change spec prices. */
export async function loadRegimeTickerSeries(
  tickers: readonly string[],
  metric = "close",
): Promise<{ batch: Record<string, Record<string, { time: string; value: number }[]>>; one: (ticker: string) => Promise<Array<{ time: string; value: number }>> }> {
  let batch: Record<string, Record<string, { time: string; value: number }[]>> = {};
  try { if (tickers.length) batch = await getMetricSeriesForTickers([...tickers], [metric]); } catch { /* per-name fallback */ }
  return { batch, one: async (t) => batch[t]?.[metric] ?? (metric === "close" ? await fetchMetricSeries(t, metric) : await getMetricSeries(t, metric)) };
}

// computeTickerRegimeStats lives in lib/macroRegimeStats.ts (price + metric change rules).

export function aggregateByRegime(stats: TickerRegimeStat[]): Record<CoarseRegime, AggregateRegimeStat> {
  const byRegime: Record<string, TickerRegimeStat[]> = { GOLDILOCKS: [], REFLATION: [], STAGFLATION: [], DEFLATION: [] };
  for (const s of stats) byRegime[s.regime].push(s);
  const result: Record<string, AggregateRegimeStat> = {};
  for (const [regime, arr] of Object.entries(byRegime)) {
    if (!arr.length) { result[regime] = { avgAnnReturn: NaN, avgHitRate: NaN, avgSharpe: NaN, nTickers: 0 }; continue; }
    result[regime] = {
      avgAnnReturn: arr.reduce((s, v) => s + v.annualizedReturn, 0) / arr.length,
      avgHitRate: arr.reduce((s, v) => s + v.hitRate, 0) / arr.length,
      avgSharpe: arr.reduce((s, v) => s + v.sharpe, 0) / arr.length,
      nTickers: arr.length,
    };
  }
  return result as Record<CoarseRegime, AggregateRegimeStat>;
}

export function computeTransitions(
  growthDelta: number,
  inflationDelta: number,
  currentFamily?: CoarseRegime
): RegimeTransition[] {
  const current = currentFamily ?? classifyRegime(growthDelta, inflationDelta);
  const quadrantMeta: Record<CoarseRegime, { g: 1 | -1; i: 1 | -1 }> = {
    GOLDILOCKS: { g: 1, i: -1 },
    REFLATION: { g: 1, i: 1 },
    STAGFLATION: { g: -1, i: 1 },
    DEFLATION: { g: -1, i: -1 },
  };
  const transitions: RegimeTransition[] = [];
  for (const to of COARSE_ORDER) {
    if (to === current) continue;
    const meta = quadrantMeta[to];
    let gMove = 0;
    if (meta.g === 1 && growthDelta <= 0) gMove = -growthDelta;
    else if (meta.g === -1 && growthDelta >= 0) gMove = -growthDelta;
    let iMove = 0;
    if (meta.i === 1 && inflationDelta <= 0) iMove = -inflationDelta;
    else if (meta.i === -1 && inflationDelta >= 0) iMove = -inflationDelta;
    const gAbs = Math.abs(gMove), iAbs = Math.abs(iMove);
    const driver: "growth" | "inflation" = (gMove === 0 && iMove !== 0) ? "inflation"
      : (iMove === 0 && gMove !== 0) ? "growth"
      : (gAbs <= iAbs) ? "growth" : "inflation";
    const minMove = driver === "growth" ? gAbs : iAbs;
    transitions.push({ to, growthMove: gMove, inflationMove: iMove, minMove, driver });
  }
  return transitions.sort((a, b) => a.minMove - b.minMove);
}

export type PerTickerRow = { ticker: string; byR: Record<string, TickerRegimeStat | undefined> };

// Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §G7).
// Shared by the per-ticker table, its filters and the aggregate cards.
export const REGIME_STAT_LABEL = { annReturn: "Ann. return in regime %", hitRate: "% up months", sharpe: "Sharpe" } as const;
export type RegimeStatKey = keyof typeof REGIME_STAT_LABEL;
export const REGIME_STAT_HINT: Record<RegimeStatKey, Hint> = {
  annReturn: {
    does: "Geometric annualised return using only the months the economy spent in this regime (smoothed classification), chained together.",
    read: "Months in other regimes are skipped, so this is what holding the name only during this regime would have earned.",
  },
  hitRate: { does: "Share of this regime's months in which the name's monthly return was ≥ 0." },
  sharpe: {
    does: "(Ann. return in regime − 2%) ÷ annualised monthly volatility, regime months only.",
    read: "2% is a fixed risk-free rate; volatility is the monthly standard deviation × √12.",
  },
};

/** Headers + hover text for a run (docs/metric-expansion-plan.md §3.8): price is exactly the
 *  constants above; a metric in % mode reads "Ann. change in regime %"; level mode reads
 *  "Avg monthly change (bp)" and has no Sharpe. Keys (sort / filter) never change. */
export interface RegimeStatText { label: Record<RegimeStatKey, string>; hint: Record<RegimeStatKey, Hint>; sharpe: boolean }
export function regimeStatText(mv: MetricView): RegimeStatText {
  if (mv.isPrice) return { label: { ...REGIME_STAT_LABEL }, hint: REGIME_STAT_HINT, sharpe: true };
  const hitRate: Hint = { does: `Share of this regime's months in which ${mv.metric} rose (month-end vs the month-end before; a flat month does not count as up).` };
  if (mv.mode === "level") {
    const u = mv.unit || "units";
    return {
      label: { annReturn: `Avg monthly change (${u})`, hitRate: REGIME_STAT_LABEL.hitRate, sharpe: REGIME_STAT_LABEL.sharpe },
      hint: {
        annReturn: { does: `Average month-end to month-end level change in ${mv.metric}, in ${u}, over the months the economy spent in this regime (smoothed classification).`, read: `Positive = ${mv.metric} tended to rise in this regime (${mv.words.up.toLowerCase()}).` },
        hitRate,
        sharpe: { does: "Not shown for a level change: a return-over-volatility ratio needs returns." },
      },
      sharpe: false,
    };
  }
  return {
    label: { annReturn: "Ann. change in regime %", hitRate: REGIME_STAT_LABEL.hitRate, sharpe: REGIME_STAT_LABEL.sharpe },
    hint: {
      annReturn: { does: `Geometric annualised % change in ${mv.metric} using only the months the economy spent in this regime, chained together.`, read: `Positive = ${mv.metric} tended to rise in this regime (${mv.words.up.toLowerCase()}).` },
      hitRate,
      sharpe: { does: `(Ann. change in regime − 2%) ÷ annualised monthly volatility of ${mv.metric}'s % change, regime months only.`, read: "Kept for comparison with price runs; it is not a tradable Sharpe ratio for a metric." },
    },
    sharpe: true,
  };
}

export type LatestPt = { value: number; date: string } | null;
export interface LatestMacro { ust10y: LatestPt; fedFunds: LatestPt; hyOAS: LatestPt; igOAS: LatestPt; cpiYoY: LatestPt }

/** The page's macro load: GDP, CPI, Fed funds, the 10-year, HY and IG spreads and GDPNow, the regimes on
 *  `confirmMonths`, and the latest readings the page's cards show. */
export async function loadMacroRegime(confirmMonths: number): Promise<{ result: RegimeResult; latestMacro: LatestMacro }> {
  const data = await fetchMacroSeriesBatch(["GDPC1", "CPIAUCSL", "FEDFUNDS", "DGS10", "BAMLH0A0HYM2", "BAMLC0A0CM", "GDPNOW"]);
  const result = computeRegimes({
    gdp: data.GDPC1?.data ?? [],
    cpi: data.CPIAUCSL?.data ?? [],
    fedFunds: data.FEDFUNDS?.data ?? [],
    ust10y: data.DGS10?.data ?? [],
    hyOAS: data.BAMLH0A0HYM2?.data ?? [],
    igOAS: data.BAMLC0A0CM?.data ?? [],
    gdpNow: data.GDPNOW?.data ?? [],
  }, confirmMonths);
  const lastPt = (pts?: { time: string; value: number }[]): LatestPt => {
    for (let i = (pts?.length ?? 0) - 1; i >= 0; i--) {
      const pt = pts![i];
      if (Number.isFinite(pt.value)) return { value: pt.value, date: pt.time.slice(0, 10) };
    }
    return null;
  };
  const cpiYoYAll = computeYoYMap(new Map((data.CPIAUCSL?.data ?? []).map((pt) => [`${pt.time.slice(0, 7)}-01`, pt.value] as [string, number])));
  const cpiKey = [...cpiYoYAll.keys()].sort().pop();
  return { result, latestMacro: {
    ust10y: lastPt(data.DGS10?.data),
    fedFunds: lastPt(data.FEDFUNDS?.data),
    hyOAS: lastPt(data.BAMLH0A0HYM2?.data),
    igOAS: lastPt(data.BAMLC0A0CM?.data),
    cpiYoY: cpiKey ? { value: cpiYoYAll.get(cpiKey)!, date: cpiKey } : null,
  } };
}

export interface RegimeGroupLoad { loaded: number; missing: string[]; loading: boolean; stopped?: boolean }
export interface RegimeMetricSkips { missing: string[]; sparse: Array<{ ticker: string; reason: string }> }

/** The page's per-name load: each workbook name's series (one batch, then one name at a time), its stats in each
 *  regime, and for a price run the names off the workbook from their closes. Null when cancelled. */
export async function loadRegimeStats(
  a: { tickers: string[]; yahooTickers: string[]; classifications: RegimeClassification[]; mv: MetricView },
  o: { isCancelled: () => boolean; isStopped: () => boolean; onGroupLoad: (v: RegimeGroupLoad | null) => void; onMetricSkips: (v: RegimeMetricSkips | null) => void },
): Promise<TickerRegimeStat[] | null> {
  const { tickers, yahooTickers, classifications, mv } = a;
  // One batch request for every name's closes (was a full /api/ticker
  // download per name: ~75 requests, 3–5 s each, for one column).
  const closes = await loadRegimeTickerSeries(tickers, mv.metric);
  if (o.isCancelled()) return null;
  // Metric run: monthly changes in CLIENT units (metricView().spec, bp scale 100 for a
  // decimal-percent yield). Price passes no rule — the original code path.
  const change = mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale };
  const missing: string[] = [];
  const sparse: Array<{ ticker: string; reason: string }> = [];
  // Misses load in parallel; rows keep the ticker order either way.
  const perName: TickerRegimeStat[][] = new Array(tickers.length);
  await mapPool(tickers.map((_, i) => i), 8, async (i) => {
    if (o.isCancelled()) return;
    try {
      const series = await closes.one(tickers[i]);
      if (change) {
        if (series.length < 2) { missing.push(tickers[i]); return; }
        // Monthly changes need a series that updates at least monthly (quarterly is blocked).
        const g = densityGate("monthly-view", series);
        if (g.verdict === "block") { sparse.push({ ticker: tickers[i], reason: g.reason }); return; }
      }
      perName[i] = computeTickerRegimeStats(tickers[i], series, classifications, 6, change);
    } catch { /* skip the name */ }
  });
  if (o.isCancelled()) return null;
  const results: TickerRegimeStat[] = perName.flatMap((r) => r ?? []);
  // Names outside the workbook have price only: a metric run leaves them out (never priced).
  if (change) {
    missing.push(...yahooTickers);
    o.onGroupLoad(null);
    o.onMetricSkips(missing.length || sparse.length ? { missing, sparse } : null);
    return results;
  }
  o.onMetricSkips(null);
  if (yahooTickers.length) {
    let loaded = 0;
    o.onGroupLoad({ loaded: 0, missing: [], loading: true });
    const report = await loadBars(yahooTickers, {
      fields: ["adjCloses"],
      isCancelled: () => o.isCancelled() || o.isStopped(),
      onChunk: (chunk) => {
        for (const [sym, b] of Object.entries(chunk)) {
          const vals = b.adjCloses ?? [];
          results.push(...computeTickerRegimeStats(sym, b.dates.map((d, k) => ({ time: d, value: vals[k] })), classifications));
          loaded++;
        }
        if (!o.isCancelled()) o.onGroupLoad({ loaded, missing: [], loading: true });
      },
    });
    if (o.isCancelled()) return null;
    o.onGroupLoad({ loaded, missing: report.missing, loading: false, stopped: o.isStopped() });
  } else {
    o.onGroupLoad(null);
  }
  return results;
}

/** The moves that would take the newest month to each other regime, smallest first. */
export function transitionsOf(lastClassification: RegimeClassification | undefined): RegimeTransition[] {
  if (!lastClassification) return [];
  return computeTransitions(lastClassification.growthDelta, lastClassification.inflationDelta, toCoarseRegime(lastClassification.smoothedGranular));
}

/** One row per name with its stat in each regime. */
export function regimeRowsOf(tickerStats: TickerRegimeStat[]): PerTickerRow[] {
  const byTicker = new Map<string, Record<string, TickerRegimeStat>>();
  for (const s of tickerStats) {
    if (!byTicker.has(s.ticker)) byTicker.set(s.ticker, {});
    byTicker.get(s.ticker)![s.regime] = s;
  }
  return [...byTicker.entries()].map(([ticker, byR]) => ({ ticker, byR }));
}

/** The table's sort: by name, or by a regime's stat (`GOLDILOCKS:annReturn`), blanks last. */
export function sortRegimeRows(tickerFilteredRows: PerTickerRow[], sortColumn: string, sortDir: "asc" | "desc"): PerTickerRow[] {
  const rows = [...tickerFilteredRows];
  const dir = sortDir === "asc" ? 1 : -1;
  if (sortColumn === "ticker") rows.sort((a, b) => a.ticker.localeCompare(b.ticker) * dir);
  else {
    const [regime, metric] = sortColumn.split(":");
    const getValue = (r: Record<string, TickerRegimeStat | undefined>) => {
      const s = r[regime]; if (!s) return NaN;
      return metric === "annReturn" ? s.annualizedReturn : metric === "hitRate" ? s.hitRate : s.sharpe;
    };
    rows.sort((a, b) => {
      const va = getValue(a.byR), vb = getValue(b.byR);
      const naA = !Number.isFinite(va), naB = !Number.isFinite(vb);
      if (naA && naB) return a.ticker.localeCompare(b.ticker);
      if (naA) return 1; if (naB) return -1;
      return (va - vb) * dir;
    });
  }
  return rows;
}
