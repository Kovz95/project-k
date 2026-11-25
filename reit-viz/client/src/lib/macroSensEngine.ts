// Macro Sensitivity — run inputs (factor + market control + regression config)
// and the per-ticker row, moved out of pages/MacroSensitivity.tsx handleRun so
// the page and its nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { fetchMacroSeries, type MacroSeriesMeta } from "@/lib/macroStatic";
import { getMetricSeries } from "@/lib/dataService";
import { metricView } from "@/lib/metricView";
import { isPriceMetric, type ChangeMode } from "@shared/metricChange";
import { classifyDensity, FREQ_LABEL } from "@shared/metricDensity";
import {
  computeMacroSensitivity,
  samplePeriods,
  type FactorKind,
  type PeriodSeries,
  type SensConfig,
  type SensFreq,
  type SensRow,
} from "@/lib/macroSensitivity";

const MIN_OBS: Record<SensFreq, number> = { daily: 120, weekly: 52, monthly: 24, quarterly: 12 };
const PER_YEAR: Record<SensFreq, number> = { daily: 252, weekly: 52, monthly: 12, quarterly: 4 };
const MIN_OBS_FLOOR = 8;

export const LOOKBACKS: Array<{ key: string; label: string; years: number | null }> = [
  { key: "1y", label: "1Y", years: 1 },
  { key: "3y", label: "3Y", years: 3 },
  { key: "5y", label: "5Y", years: 5 },
  { key: "10y", label: "10Y", years: 10 },
  { key: "all", label: "All", years: null },
];

/** Minimum regression periods: the per-frequency default, relaxed for short
 *  lookbacks (≈70% of the periods the lookback can hold) so 1Y weekly/monthly
 *  runs don't skip every name. null = the lookback can't hold enough periods. */
export function minObsFor(freq: SensFreq, lookbackKey: string): number | null {
  const years = LOOKBACKS.find((l) => l.key === lookbackKey)?.years ?? null;
  if (years == null) return MIN_OBS[freq];
  const expected = years * PER_YEAR[freq];
  if (expected < MIN_OBS_FLOOR + 2) return null;
  return Math.max(MIN_OBS_FLOOR, Math.min(MIN_OBS[freq], Math.floor(expected * 0.7)));
}

/** Factor transform for a catalog series: rate-like units difference (in bp), the rest log-change. */
export function factorTransform(unit: string | undefined): { kind: FactorKind; toBp: number } {
  if (unit === "%") return { kind: "diff", toBp: 100 };
  if (unit === "bps") return { kind: "diff", toBp: 1 };
  return { kind: "pct", toBp: 1 };
}

export function lookbackStart(key: string): string {
  const lb = LOOKBACKS.find((l) => l.key === key);
  if (!lb || lb.years == null) return "";
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - lb.years);
  return d.toISOString().slice(0, 10);
}

/** The page settings a run reads (effective frequency/windows already resolved). */
export interface MacroSensSettings {
  factorSource: "macro" | "ticker";
  macroId: string;
  factorTicker: string;
  factorMeta?: MacroSeriesMeta | null;
  effFreq: SensFreq;
  marketSym: string | null;
  lag: number;
  lookback: string;
  effRoll: number;
  effRegime: number;
  /** Y metric (docs/metric-expansion-plan.md §3.7): absent / "close" = the stock's price. */
  yMetric?: string;
  /** Y change mode; undefined = the metric's default (% for multiples, bp level for yields). */
  yChange?: ChangeMode;
}

export interface MacroSensRunMeta {
  factorLabel: string;
  factorKind: FactorKind;
  freq: SensFreq;
  market: string | null;
  lag: number;
  lookback: string;
  rollWindow: number;
  regimeWindow: number;
  factorSpec: string;
  /** Y metric run: the metric, its change mode and unit ("%" / "bp" / "pp" / ""). Absent = price. */
  yMetric?: string;
  yMode?: ChangeMode;
  yUnit?: string;
  /** Own-unit level run quoted per +100bp (absent on rows saved before that, which are per bp). */
  yPer100?: boolean;
}

/** Beta unit label for a run: price "% per +100bp" / "% per +1%"; a metric Y names both units
 *  ("bp of Dividend Yield per bp", "% of P/FFO FY2 per +100bp", "units of P/FFO FY2 per +100bp"). */
export function betaUnitLabel(meta: Pick<MacroSensRunMeta, "factorKind" | "yMetric" | "yMode" | "yUnit" | "yPer100">): string {
  if (!meta.yMetric) return meta.factorKind === "diff" ? "% per +100bp" : "% per +1%";
  if (meta.yMode === "level") {
    const u = meta.yUnit || "units";
    return `${u} of ${meta.yMetric} per ${meta.factorKind !== "diff" ? "+1%" : meta.yPer100 ? "+100bp" : "bp"}`;
  }
  return meta.factorKind === "diff" ? `% of ${meta.yMetric} per +100bp` : `% of ${meta.yMetric} per +1%`;
}

/**
 * Can a Y metric series be sampled at `freq`? Sparse series only run at a sampling at least as
 * coarse as their own updates: quarterly series → quarterly sampling only; monthly series →
 * monthly or quarterly; daily / semi-monthly series → any. null = OK, else the reason.
 */
export function sensDensityReason(series: ReadonlyArray<{ time: string; value: number }>, freq: SensFreq, metric = "this metric"): string | null {
  const info = classifyDensity(series);
  if (info.nonZeroChanges < 2) return `${metric} barely changes, so there is nothing to regress`;
  if (info.freq === "quarterly" && freq !== "quarterly") return `${metric} updates quarterly or less often: use Quarterly sampling`;
  if (info.freq === "monthly" && (freq === "daily" || freq === "weekly")) return `${metric} updates monthly: use Monthly or Quarterly sampling`;
  return null;
}
export { FREQ_LABEL as SENS_FREQ_LABEL };

export interface MacroSensInputs { factor: PeriodSeries; market: PeriodSeries | null; cfg: SensConfig; meta: MacroSensRunMeta }

/** Validate + load the factor and market control once per run. `error` is the page's message. */
export async function loadMacroSensInputs(st: MacroSensSettings): Promise<MacroSensInputs | { error: string }> {
  const { factorSource, macroId, factorTicker, factorMeta, effFreq, marketSym, lag, lookback, effRoll, effRegime } = st;
  const yIsMetric = !isPriceMetric(st.yMetric);
  // Client units (getMetricSeries: decimal-percent metrics ×100), so the CLIENT spec's scale.
  const yView = yIsMetric ? metricView(st.yMetric, st.yChange) : null;
  const yPer100 = yView?.mode === "level" && !yView.unit;
  const minObs = minObsFor(effFreq, lookback);
  if (minObs == null) {
    return { error: `A ${LOOKBACKS.find((l) => l.key === lookback)?.label} lookback holds too few ${effFreq} periods for a regression. Choose a longer lookback.` };
  }
  if (factorSource === "ticker" && marketSym && factorTicker.trim().toUpperCase() === marketSym) {
    return { error: `The factor (${marketSym}) is also the market control, so the controlled β is undefined. Pick a different control or None.` };
  }

  // Factor series (loaded once)
  let factorDates: string[] = [];
  let factorValues: number[] = [];
  let factorLabel = "";
  let kind: FactorKind = "pct";
  let toBp = 1;
  let factorSpec = "";
  let loadError: string | null = null;
  try {
    if (factorSource === "macro") {
      const res = await fetchMacroSeries([macroId]);
      const entry = res[macroId];
      const pts = (entry?.data ?? []).filter((d) => d && d.time && Number.isFinite(d.value));
      factorDates = pts.map((d) => String(d.time).slice(0, 10));
      factorValues = pts.map((d) => d.value);
      const meta = entry?.meta ?? factorMeta;
      factorLabel = `${meta?.label ?? macroId} (${macroId})`;
      ({ kind, toBp } = factorTransform(meta?.unit));
      factorSpec = `MACRO:${macroId}`;
    } else {
      const sym = factorTicker.trim().toUpperCase();
      const o = await fetchTickerOHLCV(sym);
      factorDates = o.dates;
      factorValues = o.adjCloses;
      factorLabel = sym;
      kind = "pct";
      factorSpec = `${sym}:close`;
    }
  } catch (e: any) {
    factorDates = [];
    loadError = `Factor load failed: ${e?.message ?? e}`;
  }
  if (factorDates.length < 30) return { error: loadError ?? "Factor series has no usable data." };
  const factor = samplePeriods(factorDates, factorValues, effFreq);

  let market: PeriodSeries | null = null;
  if (marketSym) {
    try {
      const o = await fetchTickerOHLCV(marketSym);
      if (o.dates.length > 30) market = samplePeriods(o.dates, o.adjCloses, effFreq);
    } catch { /* handled below */ }
    if (!market) return { error: `Market control ${marketSym} has no price data.` };
  }

  const cfg: SensConfig = {
    factorKind: kind,
    factorToBp: toBp,
    lag,
    startDate: lookbackStart(lookback),
    rollWindow: effRoll,
    regimeWindow: effRegime,
    minObs,
    sparkPoints: 60,
    ...(yView ? { yKind: yView.mode === "level" ? "level" as const : "log" as const, yScale: yView.spec.scale } : {}),
    ...(yPer100 ? { yPer100 } : {}),
  };
  const meta: MacroSensRunMeta = {
    factorLabel, factorKind: kind, freq: effFreq, market: marketSym, lag,
    lookback, rollWindow: effRoll, regimeWindow: effRegime, factorSpec,
    ...(yView ? { yMetric: yView.metric, yMode: yView.mode, yUnit: yView.unit } : {}),
    ...(yPer100 ? { yPer100 } : {}),
  };
  return { factor, market, cfg, meta };
}

/** What "Corr →" opens for a row: Correlation's Pair tab in Sensitivity mode with the run's own
 *  settings, so its β, number of periods and rolling β are the row's (read in Correlation.tsx). */
export function corrHandoffFor(ticker: string, meta: MacroSensRunMeta) {
  return {
    specA: `${ticker}:${meta.yMetric ?? "close"}`,
    specB: meta.factorSpec,
    mode: "sensitivity",
    freq: meta.freq,
    sample: meta.lookback,
    lag: meta.lag,
    window: Math.max(10, Math.floor(meta.rollWindow)), // the table's own floor
    timeRange: ({ "1y": "1Y", "3y": "3Y", "5y": "5Y" } as Record<string, string>)[meta.lookback] ?? "all",
    ...(meta.yMetric && meta.yMode ? { changeA: meta.yMode } : {}),
  };
}

/** One ticker's stock series as runItem samples it (null = no price data). */
export async function loadMacroSensStock(ticker: string, freq: SensFreq): Promise<PeriodSeries | null> {
  const o = await fetchTickerOHLCV(ticker);
  if (!o || o.dates.length < 30) return null;
  return samplePeriods(o.dates, o.adjCloses, freq);
}

/** One ticker's Y series for a run: price (loadMacroSensStock) or, on a metric run, the
 *  metric in client units, refused when it updates too rarely for the sampling. Names with
 *  no series for the metric (outside the workbook) are skipped as "no <metric>", never priced. */
export async function loadMacroSensY(ticker: string, meta: Pick<MacroSensRunMeta, "freq" | "yMetric">): Promise<PeriodSeries | { skip: string }> {
  if (!meta.yMetric) {
    const s = await loadMacroSensStock(ticker, meta.freq);
    return s ?? { skip: "no price data" };
  }
  const pts = (await getMetricSeries(ticker, meta.yMetric).catch(() => [])).filter((p) => p && Number.isFinite(p.value));
  if (pts.length < 30) return { skip: `no ${meta.yMetric}` };
  const why = sensDensityReason(pts, meta.freq, meta.yMetric);
  if (why) return { skip: why };
  return samplePeriods(pts.map((p) => p.time.slice(0, 10)), pts.map((p) => p.value), meta.freq);
}

/** Inline (no worker) per-ticker row — what the page's worker computes. */
export async function macroSensRow(ticker: string, inp: MacroSensInputs): Promise<SensRow | { skip: string } | null> {
  const y = await loadMacroSensY(ticker, inp.meta);
  if ("skip" in y) return y;
  const stock = y;
  return computeMacroSensitivity({ ticker, stock, factor: inp.factor, market: inp.market, cfg: inp.cfg }) as any;
}
