// The Range optimizer's settings as the page opens with them (pages/RangeOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values. Types only are imported.
import type { Frequency } from "@/lib/useFrequency";

/** How many indicators make one range (the page's Combo size menu). */
export const RANGE_COMBO_SIZES = [2, 3] as const;
/** How many buckets each indicator's readings are cut into (the page's Bins menu). */
export const RANGE_BINS = [3, 4, 5, 10] as const;
/** The horizons a range is judged at, in bars of the series searched (lib/rangeEngine re-exports it as
 *  HORIZON_OPTIONS). The labels are daily bars': on weekly bars 21 is 21 weeks, as the page's own hint says. */
export const RANGE_HORIZONS = [
  { days: 5, label: "1W" },
  { days: 10, label: "2W" },
  { days: 21, label: "1M" },
  { days: 42, label: "2M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

export const RANGE_DEFAULTS = {
  comboSize: 2 as (typeof RANGE_COMBO_SIZES)[number],
  bins: 5 as (typeof RANGE_BINS)[number],
  horizonDays: 21,
  /** The fewest bars a range needs inside it to be kept. */
  minHits: 30,
  /** Percentage points a range's mean return has to differ from every bar's mean. */
  minLiftPct: 1.5,
  walkForwardEnabled: false,
  /** With walk-forward on: the share of the bars, from the start, the ranges are found on. */
  trainPct: 70,
  frequency: "daily" as Frequency,
};

/** The bars a run reads (it was the page's own line): W/D and M/D read daily bars. */
export const rangeFreqMode = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

// ─── The indicators a range is made of (moved from lib/rangeEngine as they stood) ───────────────────────────────

export type IndicatorKind =
  | "rsi"
  | "roc"
  | "stoch_k"
  | "stoch_d"
  | "stoch_kd"
  | "ma_slope"
  | "price_vs_ma"
  | "ma_spread"
  | "harsi_rsi"
  | "harsi_ha_close"
  | "harsi_stoch_k"
  | "harsi_stoch_d"
  | "harsi_stoch_kd";

export interface HarsiOpts {
  candleLength?: number;
  candleSmoothing?: number;
  rsiLength?: number;
  rsiSmoothed?: boolean;
  stochLength?: number;
  smoothK?: number;
  smoothD?: number;
  stochFit?: number;
}

export interface Indicator {
  id: string;
  kind: IndicatorKind;
  fmt: string;
  label: string;
  period?: number;
  dPeriod?: number;
  maType?: string;
  maOpts?: Record<string, any>;
  fastMaType?: string;
  fastPeriod?: number;
  fastMaOpts?: Record<string, any>;
  slowMaType?: string;
  slowPeriod?: number;
  slowMaOpts?: Record<string, any>;
  slopeLookback?: number;
  harsi?: HarsiOpts;
  /** "weekly" / "monthly" = compute on weekly / calendar-month bars built from the run's bars and
   *  give each bar the value of the last COMPLETED week / month (no lookahead). Default: the
   *  run's own bars. Used to pair e.g. weekly HARSI RSI with daily HARSI RSI. */
  timeframe?: "weekly" | "monthly";
}

export const harsiIndicatorLabel = (field: string, opts: any): string => {
  const o = opts ?? {};
  const bits = [o.rsiLength != null ? `rsi ${o.rsiLength}` : null, o.stochLength != null ? `stoch ${o.stochLength}` : null].filter(Boolean);
  return `HARSI ${field}${bits.length ? ` (${bits.join(", ")})` : ""}`;
};

export const getMaLabel = (maType: string, period: number, _opts?: any): string => `${maType}(${period})`;

export function getFmtType(kind: IndicatorKind): string {
  switch (kind) {
    case "rsi":
    case "stoch_k":
    case "stoch_d":
    case "harsi_rsi":
    case "harsi_ha_close":
    case "harsi_stoch_k":
    case "harsi_stoch_d":
      return "num0";
    case "stoch_kd":
    case "harsi_stoch_kd":
      return "num2";
    case "roc":
    case "ma_slope":
    case "price_vs_ma":
    case "ma_spread":
      return "pct";
    default:
      return "num2";
  }
}

export function getIndicatorLabel(ind: Indicator): string {
  const base = baseIndicatorLabel(ind);
  return ind.timeframe === "weekly" ? `${base} [W]` : ind.timeframe === "monthly" ? `${base} [M]` : base;
}

function baseIndicatorLabel(ind: Indicator): string {
  switch (ind.kind) {
    case "rsi":
      return `RSI(${ind.period ?? 14})`;
    case "roc":
      return `ROC(${ind.period ?? 10})`;
    case "stoch_k":
      return `Stoch %K(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "stoch_d":
      return `Stoch %D(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "stoch_kd":
      return `Stoch %K−%D(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "ma_slope":
      return `${getMaLabel(ind.maType ?? "EMA", ind.period ?? 50, ind.maOpts)} slope(${ind.slopeLookback ?? 5})`;
    case "price_vs_ma":
      return `Px vs ${getMaLabel(ind.maType ?? "SMA", ind.period ?? 50, ind.maOpts)}`;
    case "ma_spread": {
      const fast = getMaLabel(ind.fastMaType ?? "EMA", ind.fastPeriod ?? 20, ind.fastMaOpts);
      const slow = getMaLabel(ind.slowMaType ?? "EMA", ind.slowPeriod ?? 50, ind.slowMaOpts);
      return `${fast} / ${slow} spread`;
    }
    case "harsi_rsi":
      return harsiIndicatorLabel("rsi", ind.harsi);
    case "harsi_ha_close":
      return harsiIndicatorLabel("ha_close", ind.harsi);
    case "harsi_stoch_k":
      return harsiIndicatorLabel("stoch_k", ind.harsi);
    case "harsi_stoch_d":
      return harsiIndicatorLabel("stoch_d", ind.harsi);
    case "harsi_stoch_kd":
      return harsiIndicatorLabel("stoch_kd", ind.harsi);
    default:
      return ind.kind;
  }
}

let _idCounter = 0;
export function genId(): string {
  _idCounter += 1;
  return `c${Date.now().toString(36)}-${_idCounter.toString(36)}`;
}

export const DEFAULT_HARSI_OPTS: HarsiOpts = {
  candleLength: 14,
  candleSmoothing: 1,
  rsiLength: 7,
  rsiSmoothed: true,
  stochLength: 14,
  smoothK: 3,
  smoothD: 3,
  stochFit: 80,
};

export function createIndicator(kind: IndicatorKind, overrides: Partial<Indicator> = {}): Indicator {
  const base: Indicator = {
    id: genId(),
    kind,
    fmt: getFmtType(kind),
    label: "",
    period: undefined,
    ...overrides,
  };
  switch (kind) {
    case "rsi":
      base.period = base.period ?? 14;
      break;
    case "roc":
      base.period = base.period ?? 10;
      break;
    case "stoch_k":
    case "stoch_d":
    case "stoch_kd":
      base.period = base.period ?? 14;
      base.dPeriod = base.dPeriod ?? 3;
      break;
    case "ma_slope":
      base.maType = base.maType ?? "EMA";
      base.period = base.period ?? 50;
      base.slopeLookback = base.slopeLookback ?? 5;
      break;
    case "price_vs_ma":
      base.maType = base.maType ?? "SMA";
      base.period = base.period ?? 50;
      break;
    case "ma_spread":
      base.fastMaType = base.fastMaType ?? "EMA";
      base.fastPeriod = base.fastPeriod ?? 20;
      base.slowMaType = base.slowMaType ?? "EMA";
      base.slowPeriod = base.slowPeriod ?? 50;
      break;
    case "harsi_rsi":
    case "harsi_ha_close":
    case "harsi_stoch_k":
    case "harsi_stoch_d":
    case "harsi_stoch_kd":
      base.harsi = { ...DEFAULT_HARSI_OPTS, ...base.harsi };
      break;
  }
  base.label = getIndicatorLabel(base);
  return base;
}

export function defaultIndicators(): Indicator[] {
  return [
    createIndicator("rsi", { period: 14 }),
    createIndicator("roc", { period: 20 }),
    createIndicator("stoch_k", { period: 14, dPeriod: 3 }),
    createIndicator("ma_slope", { maType: "EMA", period: 50, slopeLookback: 5 }),
    createIndicator("price_vs_ma", { maType: "SMA", period: 200 }),
    createIndicator("ma_spread", {
      fastMaType: "SMA",
      fastPeriod: 50,
      slowMaType: "SMA",
      slowPeriod: 200,
    }),
  ];
}

/** The six indicators the page opens with, under fixed ids: a screen built off the page is the same spec every time
 *  it is built (an id is only the indicator's key in the page's list). */
export const rangeOpeningIndicators = (): Indicator[] => defaultIndicators().map((ind, i) => ({ ...ind, id: `open-${i + 1}` }));

/** The input series the page opens on: the name's own close (lib/inputSeriesSelector DEFAULT_INPUT_SELECTION). */
export const RANGE_INPUT_SELECTION = { kind: "ohlcv", series: "close" };

/** How many bands a side the nightly screen reads: a name is reported when it sits in one of them now. */
export const RANGE_SCREEN_TOP_BANDS = 25;

/** The screen's name on a saved alert, after "Range · ". */
export const rangeScreenLabel = (activeIndicators: Indicator[], horizonDays: number) =>
  `${activeIndicators.map((i) => getIndicatorLabel(i)).join(" + ").slice(0, 60)} · ${horizonDays}d`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts rangeBands reads it): the names searched as one pool,
 *  the indicators and the search's settings. `metric`: the series the indicators read where it isn't the price. */
export function rangeScreenSpec(a: {
  tickers: string[]; inputSelection: unknown; freqMode: string; activeIndicators: Indicator[]; metric: string | null;
  horizonDays: number; bins: number; comboSize: number; minHits: number; minLiftPct: number;
}) {
  return {
    tickers: a.tickers, inputSelection: a.inputSelection, freqMode: a.freqMode, activeIndicators: a.activeIndicators,
    ...(a.metric ? { metric: a.metric } : {}),
    payload: { features: a.activeIndicators, horizonDays: a.horizonDays, bins: a.bins, comboSize: a.comboSize, minHits: a.minHits, minLift: a.minLiftPct / 100 },
    topBands: RANGE_SCREEN_TOP_BANDS,
  };
}
/** The line under "Alert me". */
export const rangeScreenSummary = (names: number) =>
  `Every night: rerun this range search on ${names} names and report names that newly sit in one of the top ${RANGE_SCREEN_TOP_BANDS} long or short bands.`;
