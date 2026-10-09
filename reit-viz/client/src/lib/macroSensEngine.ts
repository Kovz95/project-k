// Macro Sensitivity — run inputs (factor + market control + regression config)
// and the per-ticker row, moved out of pages/MacroSensitivity.tsx handleRun so
// the page and its nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { fetchMacroSeries, type MacroSeriesMeta } from "@/lib/macroStatic";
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
}

export interface MacroSensInputs { factor: PeriodSeries; market: PeriodSeries | null; cfg: SensConfig; meta: MacroSensRunMeta }

/** Validate + load the factor and market control once per run. `error` is the page's message. */
export async function loadMacroSensInputs(st: MacroSensSettings): Promise<MacroSensInputs | { error: string }> {
  const { factorSource, macroId, factorTicker, factorMeta, effFreq, marketSym, lag, lookback, effRoll, effRegime } = st;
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
  };
  const meta: MacroSensRunMeta = {
    factorLabel, factorKind: kind, freq: effFreq, market: marketSym, lag,
    lookback, rollWindow: effRoll, regimeWindow: effRegime, factorSpec,
  };
  return { factor, market, cfg, meta };
}

/** One ticker's stock series as runItem samples it (null = no price data). */
export async function loadMacroSensStock(ticker: string, freq: SensFreq): Promise<PeriodSeries | null> {
  const o = await fetchTickerOHLCV(ticker);
  if (!o || o.dates.length < 30) return null;
  return samplePeriods(o.dates, o.adjCloses, freq);
}

/** Inline (no worker) per-ticker row — what the page's worker computes. */
export async function macroSensRow(ticker: string, inp: MacroSensInputs): Promise<SensRow | { skip: string } | null> {
  const stock = await loadMacroSensStock(ticker, inp.meta.freq);
  if (!stock) return { skip: "no price data" };
  return computeMacroSensitivity({ ticker, stock, factor: inp.factor, market: inp.market, cfg: inp.cfg }) as any;
}
