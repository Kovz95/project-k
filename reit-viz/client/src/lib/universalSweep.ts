// Universal Hit-Rate Screener — sweep engine.
//
// Orchestrates a Run: fetches each subject's series, evaluates every enabled
// catalog signal × preset × direction through the shared backtest kernel
// (buildBacktestResult — the same kernel every optimizer page uses), and
// qualifies setups by hit rate + occurrence count + firing frequency.
//
// Main-thread batched async (no web worker): the workload is fetch-dominated
// and per-subject compute is tens of ms — the same regime SetupsScreener
// handles with batches and Promise.all. Backtests run WITHOUT a benchmark
// series so hit rates are absolute-return based, matching the optimizers'
// default semantics.

import { createSweepPool } from "@/lib/sweepPool";
import { createYielder } from "@/lib/yieldMain";
import { buildBacktestResult, type HorizonRow } from "@/lib/backtestResult";
import { evaluateForwardStats, type MtfHorizon } from "@/lib/mtfEngine";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { fetchOhlcSeries } from "@/lib/fetchOhlcSeries";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import type { PeerGroupKey } from "@/lib/classTaxonomy";
import { getMetricSeries } from "@/lib/dataService";
import { maxStaleLag } from "@shared/derivedMetrics";
import { carryForwardOntoDates } from "@shared/metricChange";
import { densityGate } from "@shared/metricDensity";
import { GUIDANCE_SLOT, fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { isReportedMetric } from "@/lib/metricCatalog";
import { printOrdinalsOnDates, printsKey } from "@/lib/fundamentalSignals";
import {
  signalsForBundle,
  requiredValuationMetrics,
  UNIVERSAL_SIGNAL_CATALOG,
  VAL_ANY_ID,
  valAnyMetricOfPreset,
  paramsForBars,
  type CatalogSignal,
  type SeriesBundle,
  type SignalDirection,
  type SignalFamily,
} from "@/lib/universalSignalCatalog";

export interface SweepSettings {
  mode: "single" | "pair" | "both";
  /** Bar frequency the whole sweep runs on. Weekly/monthly resample every
   *  bundle (price + valuation series) to period-end bars before detection,
   *  and horizons are measured in bars of that frequency via the bar-agnostic
   *  MTF kernel (the shared daily kernel's horizons are hardwired). */
  barMode?: "daily" | "weekly" | "monthly";
  /** HORIZONS label the qualification reads (1W/2W/1M/3M/6M/1Y). */
  horizon: string;
  /** Strict > threshold on the horizon hit rate. */
  hitRateThreshold: number;
  minOccurrences: number;
  /** Signals must have fired at least this often per year of series span. */
  freqFloorPerYear: number;
  /**
   * Family override: valuation extremes (±1.5–2σ multiple z-scores) rarely
   * fire quarterly per ticker, so they get their own, lower floor.
   */
  valuationFreqFloorPerYear: number;
  /**
   * Target favorable excursion in PERCENT units for the UI (5 = +5%); the
   * sweep converts to the kernel's fraction convention (0.05) at the call.
   * A "hit" = the trade saw a ≥ targetPct% favorable move within the horizon.
   */
  targetPct: number;
  cooldown: number;
  /** "Firing now" = last signal within this many bars of the series end. */
  firingLookbackBars: number;
  /** As-of replay (YYYY-MM-DD): every subject's series is cut after this date
   *  before detection, so hit rates and "firing now" are what they were that day. */
  asOf?: string;
  families: SignalFamily[];
  enabledSignalIds: string[];
  /** The metric "Valuation z (any metric)" (val.any_z) runs on; absent = P/FFO FY2.
   *  Left unset at the default so existing scope hashes are unchanged. */
  valAnyMetric?: string;
  /** Technical signals on a METRIC (docs/metric-expansion-partial-plan.md P14): the close-only
   *  technical-family signals detect on this workbook metric instead of price; forward returns
   *  stay on price. Absent = price, so existing scope hashes are unchanged. */
  techSource?: string;
  /** "none" = every pair in the universe (capped), no shared-classification requirement. */
  pairCohortDim: PeerGroupKey | "none";
  /**
   * Where the pair list comes from: all within-cohort combinations, or the
   * cointegration screen's survivors (/api/pairs-screen, isCointegrated ===
   * true, ranked by ADF p-value; resolved at Run time).
   */
  pairSource: "cohort" | "cointegration";
  maxPairs: number;
  /** Global scope only. Null runs every pair, because pages never trim a group. */
  maxPairsGlobal?: number | null;
  minYearsData: number;
}

/**
 * Bar-denominated knobs per bar mode. The daily defaults are impossible on
 * coarser bars — a 10-bar cooldown is 10 MONTHS in monthly mode, capping
 * accepted signal frequency at ~1.2/yr, below the 4/yr floor, so a monthly
 * sweep could never qualify anything. The UI swaps these on bar-mode change
 * when the current values still sit at the old mode's defaults.
 */
export const BAR_MODE_DEFAULTS: Record<
  "daily" | "weekly" | "monthly",
  Pick<SweepSettings, "cooldown" | "firingLookbackBars" | "freqFloorPerYear" | "valuationFreqFloorPerYear" | "minOccurrences">
> = {
  daily: { cooldown: 10, firingLookbackBars: 5, freqFloorPerYear: 4, valuationFreqFloorPerYear: 2, minOccurrences: 8 },
  weekly: { cooldown: 2, firingLookbackBars: 2, freqFloorPerYear: 2, valuationFreqFloorPerYear: 1, minOccurrences: 8 },
  // Monthly floors are deliberately loose — even on 30-year tickers only a
  // couple dozen combos ever fire on monthly bars, at ~0.25-0.7/yr.
  monthly: { cooldown: 1, firingLookbackBars: 2, freqFloorPerYear: 0.25, valuationFreqFloorPerYear: 0.25, minOccurrences: 5 },
};

/** Guidance print-grain signals fire only a few times a year — their
 *  frequency floor caps well below the valuation family's. */
const FUND_FREQ_FLOOR = 0.3;

export const DEFAULT_SWEEP_SETTINGS: SweepSettings = {
  mode: "single",
  barMode: "daily",
  horizon: "3M",
  hitRateThreshold: 0.5,
  minOccurrences: 8,
  freqFloorPerYear: 4,
  valuationFreqFloorPerYear: 2,
  targetPct: 5,
  cooldown: 10,
  firingLookbackBars: 5,
  families: ["technical", "event", "valuation", "fundamental", "pair"],
  enabledSignalIds: [],
  pairCohortDim: "subindustry",
  pairSource: "cohort",
  maxPairs: 400,
  minYearsData: 2,
};

export interface SweepProgress {
  done: number;
  total: number;
  subject?: string;
}

export interface QualifiedSetup {
  /** `${subject}|${signalId}|${presetId}|${direction}` */
  key: string;
  subject: string;
  mode: "single" | "pair";
  family: SignalFamily;
  signalId: string;
  signalLabel: string;
  presetId: string;
  paramsLabel: string;
  direction: SignalDirection;
  horizon: string;
  hitRate: number;
  winRate: number;
  avgReturn: number;
  medianReturn: number;
  tStat: number;
  occurrences: number;
  freqPerYear: number;
  firstSignalDate: string | null;
  lastSignalDate: string | null;
  lastSignalBarsAgo: number | null;
  firingNow: boolean;
  allHorizons: HorizonRow[];
  /** Most recent signal dates (≤ 20) for chart hand-off. */
  recentSignalDates: string[];
  /** The metric a technical signal fired on (P14). Absent = price. */
  source?: string;
}

type Subject =
  | { kind: "single"; ticker: string }
  | { kind: "pair"; a: string; b: string };

function subjectLabel(s: Subject): string {
  return s.kind === "single" ? s.ticker : `${s.a}/${s.b}`;
}

// ---------------------------------------------------------------------------
// Bundle building
// ---------------------------------------------------------------------------

/** Forward-fill a sparse {time,value}[] metric series onto the price dates,
 *  at most `maxLag` bars past each print (shared maxStaleLag) — a series that
 *  stopped printing goes null instead of carrying a years-old value into
 *  "today", where signals would read it as current. */
function alignMetricToDates(
  pts: { time: string; value: number }[],
  dates: string[],
  maxLag = Infinity,
): (number | null)[] {
  // One implementation app-wide (docs/metric-expansion-plan.md §1.4).
  return carryForwardOntoDates(pts, dates, maxLag);
}

/** The bundle cut after `asOf` (last bar ≤ the date); null when too short. */
function truncateBundle(b: SeriesBundle, asOf: string, minBars: number): SeriesBundle | null {
  let n = b.dates.length;
  while (n > 0 && b.dates[n - 1] > asOf) n--;
  if (n === b.dates.length) return b;
  if (n < Math.max(2, minBars)) return null;
  const cut = <T,>(a: T[] | undefined): T[] | undefined => (a ? a.slice(0, n) : a);
  const valuation = b.valuation
    ? Object.fromEntries(Object.entries(b.valuation).map(([k, v]) => [k, v.slice(0, n)]))
    : b.valuation;
  const pair = b.pair ? { aCloses: b.pair.aCloses.slice(0, n), bCloses: b.pair.bCloses.slice(0, n) } : b.pair;
  return { ...b, dates: b.dates.slice(0, n), closes: b.closes.slice(0, n), opens: cut(b.opens), highs: cut(b.highs), lows: cut(b.lows), volumes: cut(b.volumes), benchCloses: cut(b.benchCloses), valuation, pair };
}

export async function buildSingleBundle(
  ticker: string,
  minBars: number,
  valuationMetrics: string[] = [],
): Promise<SeriesBundle | null> {
  let dates: string[] = [];
  let opens: number[] | undefined;
  let highs: number[] | undefined;
  let lows: number[] | undefined;
  let closes: number[] = [];
  let volumes: number[] | undefined;

  try {
    const r = await fetchTickerOHLCV(ticker);
    if (r.dates.length > 0) {
      dates = r.dates;
      opens = r.opens;
      highs = r.highs;
      lows = r.lows;
      closes = r.adjCloses.length === r.dates.length ? r.adjCloses : r.closes;
      volumes = r.volumes;
    }
  } catch {
    /* fall through to fallback */
  }

  if (dates.length === 0) {
    try {
      const r = await fetchOhlcSeries(ticker);
      dates = r.dates;
      opens = r.opens;
      highs = r.highs;
      lows = r.lows;
      closes = r.closes;
      volumes = undefined; // fetchOhlcSeries volumes are always 0 — don't pretend
    } catch {
      return null;
    }
  }

  if (dates.length < minBars) return null;
  if (volumes && !volumes.some((v) => v > 0)) volumes = undefined;

  let valuation: SeriesBundle["valuation"];
  if (valuationMetrics.length > 0) {
    const fetched = await Promise.all(
      valuationMetrics.map(async (m) => {
        try {
          // The guidance SLOT resolves per ticker to the first guidance family
          // with data; the series is stored under the SLOT key so signals can
          // look it up uniformly.
          const pts = m === GUIDANCE_SLOT
            ? await fetchGuidanceIssuePts(ticker)
            : await getMetricSeries(ticker, m, { slim: true });
          if (!pts) return [m, null, null] as const;
          // Reported ("Reported · …") series are sparse prints: keep a print-
          // ordinal companion so the print detectors place every print, even
          // one that repeats the previous value.
          const ords = isReportedMetric(m) ? printOrdinalsOnDates(pts, dates) : null;
          return [m, alignMetricToDates(pts, dates, maxStaleLag(m)), ords] as const;
        } catch {
          return [m, null, null] as const;
        }
      }),
    );
    for (const [m, series, ords] of fetched) {
      if (series && series.some((v) => v !== null)) {
        valuation = valuation ?? {};
        valuation[m] = series;
        if (ords) valuation[printsKey(m)] = ords;
      }
    }
  }

  return { subject: ticker, dates, closes, opens, highs, lows, volumes, valuation };
}

async function buildPairBundle(a: string, b: string, minBars: number): Promise<SeriesBundle | null> {
  try {
    const r = await getYahooPairsRatio(a, b);
    if (!r || !r.dates || r.dates.length < minBars) return null;

    // Best-effort real legs (needed by the OLS-spread signal). Leg fetches hit
    // dataService's per-ticker cache, so pairs sharing a leg don't refetch.
    let pair = { aCloses: [] as number[], bCloses: [] as number[] };
    try {
      const [legA, legB] = await Promise.all([
        buildSingleBundle(a, 0),
        buildSingleBundle(b, 0),
      ]);
      if (legA && legB) {
        const mapA = new Map(legA.dates.map((d, i) => [d, legA.closes[i]]));
        const mapB = new Map(legB.dates.map((d, i) => [d, legB.closes[i]]));
        const aCloses: number[] = [];
        const bCloses: number[] = [];
        let ok = true;
        for (const d of r.dates) {
          const va = mapA.get(d);
          const vb = mapB.get(d);
          if (va === undefined || vb === undefined) { ok = false; break; }
          aCloses.push(va);
          bCloses.push(vb);
        }
        if (ok) pair = { aCloses, bCloses };
      }
    } catch {
      /* legs stay empty — OLS signal self-gates */
    }

    return {
      subject: `${a}/${b}`,
      dates: r.dates,
      closes: r.ratio,
      pair,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Bar-mode resampling
// ---------------------------------------------------------------------------

/** Calendar-labelled horizons in BARS of the selected frequency. */
const WEEKLY_SWEEP_HORIZONS: MtfHorizon[] = [
  { label: "1W", bars: 1 }, { label: "2W", bars: 2 }, { label: "1M", bars: 4 },
  { label: "3M", bars: 13 }, { label: "6M", bars: 26 }, { label: "1Y", bars: 52 },
];
const MONTHLY_SWEEP_HORIZONS: MtfHorizon[] = [
  { label: "1M", bars: 1 }, { label: "3M", bars: 3 }, { label: "6M", bars: 6 }, { label: "1Y", bars: 12 },
];

/** Downsample a whole bundle to weekly/monthly period-end bars (last value
 *  per bucket for every aligned series). COMPLETED periods only: the forming week / month is
 *  dropped until it closes, so a weekly signal can't fire on Tuesday, vanish on Wednesday
 *  and re-fire (with a new date, so a new alert) on Thursday. */
export function resampleBundle(b: SeriesBundle, mode: "weekly" | "monthly", cal?: HolidayFn): SeriesBundle {
  const full = resampleBundleAll(b, mode);
  const n = full.dates.length;
  if (!n || isPeriodComplete(full.dates[n - 1], mode, cal)) return full;
  const cut = <T,>(a: T[] | undefined): T[] | undefined => (a ? a.slice(0, n - 1) : a);
  return {
    ...full,
    dates: full.dates.slice(0, n - 1),
    closes: full.closes.slice(0, n - 1),
    opens: cut(full.opens), highs: cut(full.highs), lows: cut(full.lows), volumes: cut(full.volumes),
    benchCloses: cut(full.benchCloses),
    valuation: full.valuation ? Object.fromEntries(Object.entries(full.valuation).map(([k, v]) => [k, v.slice(0, n - 1)])) : undefined,
    pair: full.pair ? { aCloses: full.pair.aCloses.slice(0, n - 1), bCloses: full.pair.bCloses.slice(0, n - 1) } : undefined,
  };
}

function resampleBundleAll(b: SeriesBundle, mode: "weekly" | "monthly"): SeriesBundle {
  const ds = weeklyDownsample(
    {
      dates: b.dates, closes: b.closes, adjCloses: b.closes,
      highs: b.highs ?? b.closes, lows: b.lows ?? b.closes,
      opens: b.opens ?? b.closes, volumes: b.volumes ?? [],
    },
    mode,
    // Every period: resampleBundle drops the one forming by its own rule (with the market's holidays).
    null,
  );
  const map = ds.dailyIndexMap;
  return {
    ...b,
    barMode: mode,
    dates: ds.dates,
    closes: ds.closes,
    opens: b.opens ? ds.opens : undefined,
    highs: b.highs ? ds.highs : undefined,
    lows: b.lows ? ds.lows : undefined,
    volumes: b.volumes ? ds.volumes : undefined,
    benchCloses: b.benchCloses ? map.map((di: number) => b.benchCloses![di]) : undefined,
    valuation: b.valuation
      ? Object.fromEntries(Object.entries(b.valuation).map(([k, v]) => [k, map.map((di: number) => v[di])]))
      : undefined,
    pair: b.pair
      ? { aCloses: map.map((di: number) => b.pair!.aCloses[di]), bCloses: map.map((di: number) => b.pair!.bCloses[di]) }
      : undefined,
  };
}

// ---------------------------------------------------------------------------
// Technical signals on a metric (P14)
// ---------------------------------------------------------------------------

/** The close-only view a technical signal reads when the sweep's technical source is a metric:
 *  the metric (already carried onto the price dates in `valuation`) from its first value on,
 *  with no OHLC, volume or benchmark. `offset` maps its bar i to the price bar i + offset, where
 *  the forward returns are measured. Null (with why) for a quarterly / monthly series, one with
 *  holes, or one that reaches zero or below (the % thresholds wouldn't mean anything). */
export function techSourceView(b: SeriesBundle, metric: string): { view: SeriesBundle; offset: number } | { skip: string } {
  const vals = b.valuation?.[metric];
  if (!vals) return { skip: `no ${metric}` };
  const start = vals.findIndex((v) => v !== null);
  if (start < 0) return { skip: `no ${metric}` };
  let end = vals.length;
  while (end > start && vals[end - 1] === null) end--;
  const closes: number[] = [];
  for (let i = start; i < end; i++) {
    const v = vals[i];
    if (v === null || !Number.isFinite(v)) return { skip: `${metric} has gaps` };
    if (!(v > 0)) return { skip: `${metric} reaches zero or below` };
    closes.push(v);
  }
  const dates = b.dates.slice(start, end);
  const g = densityGate("seasonal", dates.map((time, i) => ({ time, value: closes[i] })));
  if (g.verdict === "block") return { skip: `${metric}: ${g.reason}` };
  return { view: { subject: b.subject, dates, closes }, offset: start };
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export async function evaluateBundle(bundle: SeriesBundle, settings: SweepSettings, yieldIfDue: () => Promise<void>): Promise<QualifiedSetup[]> {
  const families = new Set<SignalFamily>(settings.families);
  const ids = new Set(settings.enabledSignalIds);
  const signals = signalsForBundle(bundle, families, ids, settings.valAnyMetric);
  const out: QualifiedSetup[] = [];

  const yearsBetween = (fromIdx: number) => {
    const ms =
      new Date(bundle.dates[bundle.dates.length - 1]).getTime() -
      new Date(bundle.dates[fromIdx]).getTime();
    return Math.max(ms / (365.25 * 24 * 3600 * 1000), 0.25);
  };
  const priceSpanYears = yearsBetween(0);
  // Valuation series usually start later than prices (forward-filled nulls
  // before the first observation); their firing frequency must be measured
  // over the metric's own span or late-starting signals get diluted out.
  const valuationStartIdx = (metrics: string[]): number => {
    let start = bundle.dates.length;
    for (const m of metrics) {
      const series = bundle.valuation?.[m];
      if (!series) continue;
      const first = series.findIndex((v) => v !== null);
      if (first >= 0) start = Math.min(start, first);
    }
    return start >= bundle.dates.length ? 0 : start;
  };
  const lastBar = bundle.dates.length - 1;
  // Technical signals on a metric (P14): detect on the metric's close-only view, measure on price.
  const techSource = settings.techSource && !bundle.pair ? settings.techSource : null;
  const tv = techSource ? techSourceView(bundle, techSource) : null;
  const techView = tv && "view" in tv ? tv : null;

  for (const sig of signals) {
    const onMetric = !!techSource && sig.family === "technical";
    // A metric has no intrabar high / low or volume: those signals are off; a name whose metric
    // can't be read close-only runs no technical signals at all.
    if (onMetric && (!techView || sig.requires.ohlc || sig.requires.volume)) continue;
    // One subject can take seconds with the costly breakout signals on
    // (walk-forward re-detection) — yield between signals when due.
    await yieldIfDue();
    for (const preset of sig.paramPresets) {
      for (const dir of sig.directions) {
        let indices: number[];
        try {
          indices = onMetric
            ? sig.detect(techView!.view, paramsForBars(sig.id, preset.params, settings.barMode), dir).map((i) => i + techView!.offset)
            : sig.detect(bundle, paramsForBars(sig.id, preset.params, settings.barMode), dir);
        } catch {
          continue;
        }
        if (indices.length < settings.minOccurrences) continue;

        const barMode = settings.barMode ?? "daily";
        let result: { rows: any[]; signalCount: number; firstSignalDate: string | null; lastSignalDate: string | null; signals: { date: string }[] };
        if (barMode === "weekly" || barMode === "monthly") {
          // Bar-agnostic MTF kernel: horizons count bars of the sweep's
          // frequency; semantics mirror buildBacktestResult exactly.
          const horizons = barMode === "weekly" ? WEEKLY_SWEEP_HORIZONS : MONTHLY_SWEEP_HORIZONS;
          const { rows: hrows, acceptedIndices } = evaluateForwardStats(
            bundle.closes, indices, dir as "long" | "short",
            settings.targetPct / 100, settings.cooldown, horizons,
          );
          result = {
            rows: hrows,
            signalCount: acceptedIndices.length,
            firstSignalDate: acceptedIndices.length ? bundle.dates[acceptedIndices[0]] ?? null : null,
            lastSignalDate: acceptedIndices.length ? bundle.dates[acceptedIndices[acceptedIndices.length - 1]] ?? null : null,
            signals: acceptedIndices.map((i) => ({ date: bundle.dates[i] ?? "" })),
          };
        } else {
          result = buildBacktestResult(
            bundle.closes,
            bundle.dates,
            indices,
            dir,
            settings.targetPct / 100,
            settings.cooldown,
            undefined,
            settings.horizon,
          ) as any;
        }

        // Monthly mode has no 1W/2W horizons — fall back to the shortest.
        const row = result.rows.find((r) => r.horizon === settings.horizon) ?? (barMode === "monthly" ? result.rows[0] : undefined);
        if (!row) continue;
        if (row.count < settings.minOccurrences) continue;
        // Pairs qualify on winRate (directionally-correct horizon return):
        // ratios are low-vol, so any reachable excursion target either
        // saturates hitRate or filters everything. Singles keep hitRate
        // (did the trade see a ≥ target% favorable move within the horizon).
        const qualStat = sig.family === "pair" ? row.winRate : row.hitRate;
        if (qualStat <= settings.hitRateThreshold) continue;

        const spanYears = onMetric
          ? yearsBetween(techView!.offset)
          : sig.requires.valuation?.length
            ? yearsBetween(valuationStartIdx(sig.requires.valuation))
            : priceSpanYears;
        const freqPerYear = result.signalCount / spanYears;
        const familyFloor =
          sig.family === "valuation"
            ? settings.valuationFreqFloorPerYear
            : sig.family === "fundamental"
              // Guidance prints fire a few times a year at most — the
              // valuation floor would kill them.
              ? Math.min(settings.valuationFreqFloorPerYear, FUND_FREQ_FLOOR)
              : settings.freqFloorPerYear;
        const freqFloor = sig.freqFloorPerYear != null ? Math.min(sig.freqFloorPerYear, familyFloor) : familyFloor;
        if (freqPerYear < freqFloor) continue;

        // Firing fields all come from the raw detector indices (pre-cooldown):
        // "is the condition on today" doesn't care that a backtest entry was
        // suppressed by cooldown, and refreshFiringStatus re-detects the same
        // way — keeping lastSignalDate consistent with firingNow.
        const lastIdx = indices[indices.length - 1];
        const lastSignalBarsAgo = lastBar - lastIdx;
        const recentSignalDates = result.signals.slice(-20).map((s) => s.date);

        out.push({
          key: `${bundle.subject}|${sig.id}|${preset.id}|${dir}`,
          subject: bundle.subject,
          mode: bundle.pair ? "pair" : "single",
          family: sig.family,
          signalId: sig.id,
          signalLabel: sig.label,
          presetId: preset.id,
          paramsLabel: preset.label,
          direction: dir,
          horizon: settings.horizon,
          hitRate: row.hitRate,
          winRate: row.winRate,
          avgReturn: row.avgReturn,
          medianReturn: row.medianReturn,
          tStat: row.tStat,
          occurrences: result.signalCount,
          freqPerYear,
          firstSignalDate: result.firstSignalDate,
          lastSignalDate: bundle.dates[lastIdx] ?? result.lastSignalDate,
          lastSignalBarsAgo,
          firingNow: lastSignalBarsAgo < settings.firingLookbackBars,
          allHorizons: result.rows,
          recentSignalDates,
          ...(onMetric ? { source: techSource! } : {}),
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

const BATCH = 5;

export async function runUniversalSweep(opts: {
  tickers: string[];
  pairList: [string, string][];
  settings: SweepSettings;
  onProgress: (p: SweepProgress) => void;
  onRows: (rows: QualifiedSetup[]) => void;
  cancelRef: { current: boolean };
  /** Names with no stored series, so nothing is fetched for valuation signals. */
  priceOnly?: Set<string>;
}): Promise<QualifiedSetup[]> {
  const { settings, onProgress, onRows, cancelRef } = opts;
  const minBars = Math.round(settings.minYearsData * 252);
  // Preload the metric series that enabled signals of enabled families read
  // (valuation / fundamental signals, and the event-family Regime edge).
  const famOn = new Set<string>(settings.families);
  const valMetrics = requiredValuationMetrics(new Set(settings.enabledSignalIds.filter((id) => {
    const fam = UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === id)?.family;
    return !!fam && famOn.has(fam);
  })), settings.valAnyMetric);
  if (settings.techSource && famOn.has("technical") && !valMetrics.includes(settings.techSource)) valMetrics.push(settings.techSource);

  const subjects: Subject[] = [];
  if (settings.mode !== "pair") {
    for (const t of opts.tickers) subjects.push({ kind: "single", ticker: t });
  }
  if (settings.mode !== "single") {
    for (const [a, b] of opts.pairList) subjects.push({ kind: "pair", a, b });
  }

  const all: QualifiedSetup[] = [];
  let done = 0;
  const yieldIfDue = createYielder(40);
  onProgress({ done, total: subjects.length });

  // Detection runs on a Web Worker pool (it ran serially on the main thread:
  // ~3.5 min for 74 names). Bundles are fetched here (shared caches), then each
  // subject is evaluated on a worker; the pool falls back to the same kernel
  // inline if a worker can't start. Rows stream in completion order.
  const pool = createSweepPool(() =>
    new Worker(new URL("../workers/universalSweep.worker.ts", import.meta.url), { type: "module" }));
  const queue = [...subjects];
  const evalOne = async (s: (typeof subjects)[number]) => {
    const bundle0 = s.kind === "single"
      ? await buildSingleBundle(s.ticker, minBars, opts.priceOnly?.has(s.ticker) ? [] : valMetrics)
      : await buildPairBundle(s.a, s.b, minBars);
    if (cancelRef.current) return;
    const bundleA = bundle0 && settings.asOf ? truncateBundle(bundle0, settings.asOf, minBars) : bundle0;
    const bundle = bundleA && settings.barMode && settings.barMode !== "daily" ? resampleBundle(bundleA, settings.barMode, s.kind === "single" ? holidayCalendarFor(s.ticker) : holidayCalendarFor(s.a, s.b)) : bundleA;
    if (bundle) {
      const rows = (await pool.run<QualifiedSetup[]>(
        { type: "run", payload: { bundle, settings } },
        () => evaluateBundle(bundle, settings, yieldIfDue),
      )) ?? [];
      if (rows.length > 0 && !cancelRef.current) {
        all.push(...rows);
        onRows(rows);
      }
    }
    done++;
    onProgress({ done, total: subjects.length, subject: subjectLabel(s) });
  };
  try {
    await Promise.all(
      Array.from({ length: Math.min(Math.max(pool.size, BATCH), queue.length) }, async () => {
        while (queue.length > 0 && !cancelRef.current) await evalOne(queue.shift()!);
      }),
    );
  } finally {
    pool.terminate(); // only after the dispatch loop drained (see sweepPool)
  }

  return all;
}

/**
 * Cheap daily refresh: re-detect only the (signal, preset, direction) combos
 * present in an existing library's rows and rewrite their firing fields.
 * Historical hit-rate stats are intentionally left as-built — one new bar
 * cannot meaningfully move them; a full Run rebuilds everything.
 */
export async function refreshFiringStatus(
  rows: QualifiedSetup[],
  settings: SweepSettings,
  onProgress?: (p: SweepProgress) => void,
  cancelRef?: { current: boolean },
): Promise<QualifiedSetup[]> {
  const minBars = Math.round(settings.minYearsData * 252);
  const bySubject = new Map<string, QualifiedSetup[]>();
  for (const r of rows) {
    const list = bySubject.get(r.subject) ?? [];
    list.push(r);
    bySubject.set(r.subject, list);
  }

  const updated: QualifiedSetup[] = [];
  const subjects = [...bySubject.keys()];
  let done = 0;

  for (const subject of subjects) {
    if (cancelRef?.current) {
      // Cancelled: pass through the untouched remainder.
      for (const s of subjects.slice(done)) updated.push(...bySubject.get(s)!);
      break;
    }
    const subjectRows = bySubject.get(subject)!;
    const isPair = subject.includes("/");
    // "Valuation z (any metric)" rows carry their metric in the preset id.
    const anyMetrics = [...new Set(subjectRows.filter((r) => r.signalId === VAL_ANY_ID).map((r) => valAnyMetricOfPreset(r.presetId)))];
    const valMetrics = requiredValuationMetrics(new Set(subjectRows.map((r) => r.signalId)), anyMetrics);
    // Technical rows found on a metric (P14) re-detect on that metric.
    for (const r of subjectRows) if (r.source && !valMetrics.includes(r.source)) valMetrics.push(r.source);
    const bundle0 = isPair
      ? await buildPairBundle(subject.split("/")[0], subject.split("/")[1], minBars)
      : await buildSingleBundle(subject, minBars, valMetrics);
    const bundleA = bundle0 && settings.asOf ? truncateBundle(bundle0, settings.asOf, minBars) : bundle0;
    const bundle = bundleA && settings.barMode && settings.barMode !== "daily" ? resampleBundle(bundleA, settings.barMode, holidayCalendarFor(subject)) : bundleA;

    for (const r of subjectRows) {
      if (!bundle) {
        updated.push(r);
        continue;
      }
      const sig = signalsForBundle(bundle, new Set([r.family]), new Set([r.signalId]),
        r.signalId === VAL_ANY_ID ? valAnyMetricOfPreset(r.presetId) : undefined)[0] as
        | CatalogSignal
        | undefined;
      const preset = sig?.paramPresets.find((p) => p.id === r.presetId);
      if (!sig || !preset) {
        updated.push(r);
        continue;
      }
      let indices: number[] = [];
      try {
        if (r.source) {
          const tv = techSourceView(bundle, r.source);
          if (!("view" in tv)) { updated.push(r); continue; }
          indices = sig.detect(tv.view, paramsForBars(sig.id, preset.params, settings.barMode), r.direction).map((i) => i + tv.offset);
        } else {
          indices = sig.detect(bundle, paramsForBars(sig.id, preset.params, settings.barMode), r.direction);
        }
      } catch {
        updated.push(r);
        continue;
      }
      const lastBar = bundle.dates.length - 1;
      const lastIdx = indices.length > 0 ? indices[indices.length - 1] : null;
      const lastSignalBarsAgo = lastIdx === null ? null : lastBar - lastIdx;
      updated.push({
        ...r,
        lastSignalDate: lastIdx === null ? r.lastSignalDate : bundle.dates[lastIdx],
        lastSignalBarsAgo,
        firingNow: lastSignalBarsAgo !== null && lastSignalBarsAgo < settings.firingLookbackBars,
      });
    }
    done++;
    onProgress?.({ done, total: subjects.length, subject });
    await new Promise((res) => setTimeout(res, 0));
  }

  return updated;
}
