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

/** The kinds the page's Add menu offers, by its groups (moved from lib/rangeEngine as it stood). */
export const INDICATOR_KINDS: { kind: IndicatorKind; group: string; label: string }[] = [
  { kind: "rsi", group: "Oscillators", label: "RSI" },
  { kind: "roc", group: "Oscillators", label: "Rate of Change" },
  { kind: "stoch_k", group: "Oscillators", label: "Stochastic %K" },
  { kind: "stoch_d", group: "Oscillators", label: "Stochastic %D" },
  { kind: "stoch_kd", group: "Oscillators", label: "Stochastic %K − %D" },
  { kind: "ma_slope", group: "Moving Averages", label: "MA Slope" },
  { kind: "price_vs_ma", group: "Moving Averages", label: "Price vs MA" },
  { kind: "ma_spread", group: "Moving Averages", label: "MA Spread (fast/slow)" },
  { kind: "harsi_rsi", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI RSI line" },
  { kind: "harsi_ha_close", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI HA-Candle Close" },
  { kind: "harsi_stoch_k", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %K" },
  { kind: "harsi_stoch_d", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %D" },
  { kind: "harsi_stoch_kd", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %K − %D" },
];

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

// ─── An indicator as the connector names one (research_optimize and research_screen's `indicators`) ──────────────

/** The averages the page's editor offers (its MA Family menus, lib/maEngine MA_TYPES). */
export const RANGE_MA_TYPES = ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"] as const;
/** The editor's limits on each number it takes (pages/RangeOptimizer.tsx IndicatorEditor and HarsiFields). */
export const RANGE_INDICATOR_LIMITS = {
  period: [2, 1000], d_period: [1, 50], slope_lookback: [1, 500], fast_period: [2, 1000], slow_period: [2, 1000],
  candle_length: [2, 200], candle_smoothing: [1, 100], rsi_length: [2, 200], stoch_length: [2, 200], smooth_k: [1, 50], smooth_d: [1, 50], stoch_fit: [1, 100],
} as const;
const HARSI_FIELDS = ["candle_length", "candle_smoothing", "rsi_length", "rsi_smoothed", "stoch_length", "smooth_k", "smooth_d", "stoch_fit"] as const;
/** What the editor shows for each kind (beside its Timeframe, which every kind has): the fields a kind reads. */
export const RANGE_INDICATOR_FIELDS: Record<IndicatorKind, readonly string[]> = {
  rsi: ["period"], roc: ["period"],
  stoch_k: ["period", "d_period"], stoch_d: ["period", "d_period"], stoch_kd: ["period", "d_period"],
  ma_slope: ["ma_type", "period", "slope_lookback"], price_vs_ma: ["ma_type", "period"],
  ma_spread: ["fast_ma_type", "fast_period", "slow_ma_type", "slow_period"],
  harsi_rsi: HARSI_FIELDS, harsi_ha_close: HARSI_FIELDS, harsi_stoch_k: HARSI_FIELDS, harsi_stoch_d: HARSI_FIELDS, harsi_stoch_kd: HARSI_FIELDS,
};
/** One indicator in the connector's words: a kind and the editor's fields for it, each left out at the page's default. */
export type RangeToolIndicator = { kind: IndicatorKind; timeframe?: "run" | "weekly" | "monthly" } & Partial<Record<string, string | number | boolean>>;
/** The six the page opens with (defaultIndicators), in the connector's words. */
export const RANGE_OPENING_TOOL_INDICATORS: RangeToolIndicator[] = [
  { kind: "rsi", period: 14 }, { kind: "roc", period: 20 }, { kind: "stoch_k", period: 14, d_period: 3 },
  { kind: "ma_slope", ma_type: "EMA", period: 50, slope_lookback: 5 }, { kind: "price_vs_ma", ma_type: "SMA", period: 200 },
  { kind: "ma_spread", fast_ma_type: "SMA", fast_period: 50, slow_ma_type: "SMA", slow_period: 200 },
];
const HARSI_KEY: Record<string, keyof HarsiOpts> = {
  candle_length: "candleLength", candle_smoothing: "candleSmoothing", rsi_length: "rsiLength", rsi_smoothed: "rsiSmoothed",
  stoch_length: "stochLength", smooth_k: "smoothK", smooth_d: "smoothD", stoch_fit: "stochFit",
};
const FIELD_KEY: Record<string, keyof Indicator> = {
  period: "period", d_period: "dPeriod", ma_type: "maType", slope_lookback: "slopeLookback",
  fast_ma_type: "fastMaType", fast_period: "fastPeriod", slow_ma_type: "slowMaType", slow_period: "slowPeriod",
};
/** The indicator the page makes of it: its Add menu's createIndicator with the editor's fields set, then the label
 *  and format its Save gives (saveIndicator). The ids are fixed (`open-1`, …, as rangeOpeningIndicators'): a spec
 *  built off the page is the same every time, and the six the page opens with are rangeOpeningIndicators(). */
export function rangeIndicatorsOf(list: RangeToolIndicator[]): Indicator[] {
  return list.map((x, i) => {
    const overrides: Partial<Indicator> = { id: `open-${i + 1}` };
    const harsi: HarsiOpts = {};
    for (const [k, v] of Object.entries(x)) {
      if (v === undefined || k === "kind" || k === "timeframe") continue;
      if (HARSI_KEY[k]) Object.assign(harsi, { [HARSI_KEY[k]]: v });
      else if (FIELD_KEY[k]) Object.assign(overrides, { [FIELD_KEY[k]]: v });
    }
    if (Object.keys(harsi).length) overrides.harsi = harsi;
    if (x.timeframe === "weekly" || x.timeframe === "monthly") overrides.timeframe = x.timeframe;
    const ind = createIndicator(x.kind, overrides);
    return { ...ind, label: getIndicatorLabel(ind), fmt: ind.fmt ?? getFmtType(ind.kind) };
  });
}
/** A field a kind doesn't read is refused, in the editor's words for the kinds. */
export function rangeIndicatorRefusal(list: RangeToolIndicator[]): string | undefined {
  for (const [i, x] of list.entries()) {
    const reads = RANGE_INDICATOR_FIELDS[x.kind];
    const extra = Object.keys(x).filter((k) => k !== "kind" && k !== "timeframe" && x[k] !== undefined && !reads.includes(k));
    if (extra.length) return `indicator ${i + 1} (${x.kind}) doesn't read ${extra.join(", ")}: it reads ${[...reads, "timeframe"].join(", ")}`;
  }
  return undefined;
}
