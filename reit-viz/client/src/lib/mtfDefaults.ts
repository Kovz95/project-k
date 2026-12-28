// MTF Setups' settings, their defaults and choices (moved as they stood from lib/mtfEngine, which re-exports them),
// and the page's scan scopes and "Alert me" (moved as they stood from pages/MTFSetups.tsx). Pure: the connector
// (server/mcp/pageScreens.ts) builds the page's nightly screen from them on the server's own thread.

export interface MtfHorizon {
  label: string;
  bars: number;
}

/** Daily-base horizons (bars = trading days). */
export const DAILY_MTF_HORIZONS: MtfHorizon[] = [
  { label: "1W", bars: 5 },
  { label: "2W", bars: 10 },
  { label: "1M", bars: 21 },
  { label: "2M", bars: 42 },
  { label: "3M", bars: 63 },
];

/** Weekly-base horizons (bars = weeks; calendar-matched to the daily labels). */
export const WEEKLY_MTF_HORIZONS: MtfHorizon[] = [
  { label: "1W", bars: 1 },
  { label: "2W", bars: 2 },
  { label: "1M", bars: 4 },
  { label: "2M", bars: 9 },
  { label: "3M", bars: 13 },
];

/** Monthly-base horizons (bars = calendar months). */
export const MONTHLY_MTF_HORIZONS: MtfHorizon[] = [
  { label: "1M", bars: 1 },
  { label: "2M", bars: 2 },
  { label: "3M", bars: 3 },
  { label: "6M", bars: 6 },
  { label: "1Y", bars: 12 },
];

/** Hourly-base horizons (US regular session ≈ 7 hourly bars/day). */
export const HOURLY_MTF_HORIZONS: MtfHorizon[] = [
  { label: "1D", bars: 7 },
  { label: "3D", bars: 21 },
  { label: "1W", bars: 35 },
  { label: "2W", bars: 70 },
  { label: "1M", bars: 147 },
];

export type MtfDirection = "long" | "short";

/** The bar series a scan steps along (entries and forward returns). */
export type MtfBase = "H" | "D" | "W" | "M";

export interface MtfSettings {
  baseTf: MtfBase;
  /** PERCENT in the UI (5 = +5%); divided by 100 at the kernel call. */
  targetPct: number;
  cooldownBars: number;
  minOccurrences: number;
  /** Strict > threshold on the qualification-horizon hit rate. */
  hitRateThreshold: number;
  /** Which horizon label qualifies a setup. */
  horizonLabel: string;
  /**
   * Minimum accepted-signal frequency per year. Was a hardcoded 2 inside the
   * scan — on monthly bars conjunctions fire ~0.25-1/yr, so 2/yr killed every
   * combo before the visible knobs even applied.
   */
  freqFloorPerYear: number;
  deepScan: boolean;
  /** Conditions on a workbook METRIC (P15; single names only, daily-and-up, close-only
   *  conditions). Forward returns stay on price. Absent = price. */
  condMetric?: string;
}

// targetPct 3: REITs rarely make a 5% favorable excursion inside a month, so
// a 5% default returned zero setups on typical tickers (verified on AVB).
export const DEFAULT_MTF_SETTINGS: MtfSettings = {
  baseTf: "D",
  targetPct: 3,
  cooldownBars: 10,
  minOccurrences: 8,
  hitRateThreshold: 0.55,
  horizonLabel: "1M",
  freqFloorPerYear: 2,
  // Deep scan on by default: pairs first, then triples seeded from the
  // qualified pairs — full C(n,3) over the expanded catalog would be ~300k
  // combos, but seeded extension stays proportional to what qualified.
  deepScan: true,
};

/** Base-TF-appropriate defaults for the fields that depend on bar density. */
export function defaultsForBase(
  baseTf: MtfBase,
): Pick<MtfSettings, "cooldownBars" | "horizonLabel" | "freqFloorPerYear" | "minOccurrences"> {
  // Weekly: ~2 weeks between episodes, a 1-month read, about one setup a year.
  if (baseTf === "W") return { cooldownBars: 2, horizonLabel: "1M", freqFloorPerYear: 1, minOccurrences: 6 };
  // Monthly conjunctions are sparse (~0.25-1/yr even on 30-year tickers) —
  // the daily floors would qualify nothing.
  if (baseTf === "M") return { cooldownBars: 2, horizonLabel: "3M", freqFloorPerYear: 0.25, minOccurrences: 5 };
  return baseTf === "H"
    ? { cooldownBars: 21, horizonLabel: "1W", freqFloorPerYear: 2, minOccurrences: 8 }
    : { cooldownBars: 10, horizonLabel: "1M", freqFloorPerYear: 2, minOccurrences: 8 };
}

export function horizonsForBase(baseTf: MtfBase): MtfHorizon[] {
  return baseTf === "H" ? HOURLY_MTF_HORIZONS : baseTf === "M" ? MONTHLY_MTF_HORIZONS : baseTf === "W" ? WEEKLY_MTF_HORIZONS : DAILY_MTF_HORIZONS;
}

// ── The page's scan scopes ──
export type ScanScope = "single" | "universe" | "list" | "pair" | "combos";
export type ScanTarget = { kind: "ticker"; ticker: string } | { kind: "pair"; a: string; b: string };

export const SCOPE_LABEL: Record<ScanScope, string> = {
  single: "Single",
  universe: "Universe",
  list: "Ticker list",
  pair: "Pair",
  combos: "Pair combos",
};

/** Ratios move roughly half as much as outright prices, so the 3% default target finds ~nothing on pair scopes: the
 *  page swaps 3% <-> 1.5% when its scope crosses the pair boundary, only between the two defaults, never over a custom
 *  value typed. */
export const PAIR_DEFAULT_TARGET = 1.5;
export const isPairScope = (s: ScanScope) => s === "pair" || s === "combos";
export function targetOnScope(st: MtfSettings, prev: ScanScope, next: ScanScope): MtfSettings {
  const wasPair = isPairScope(prev), isPair = isPairScope(next);
  if (isPair === wasPair) return st;
  if (isPair && st.targetPct === DEFAULT_MTF_SETTINGS.targetPct) return { ...st, targetPct: PAIR_DEFAULT_TARGET };
  if (!isPair && st.targetPct === PAIR_DEFAULT_TARGET) return { ...st, targetPct: DEFAULT_MTF_SETTINGS.targetPct };
  return st;
}

/** Saved settings as the page restores them: its defaults under them, and a floor saved before freqFloorPerYear
 *  existed backfilled for the base (the daily 2/yr qualifies nothing on a monthly base). */
export function mtfSettingsOf(saved: Partial<MtfSettings>): MtfSettings {
  const merged: MtfSettings = { ...DEFAULT_MTF_SETTINGS, ...saved };
  if (saved.freqFloorPerYear == null) merged.freqFloorPerYear = defaultsForBase(merged.baseTf).freqFloorPerYear;
  return merged;
}

// ── The page's "Alert me" (kind mtf-setups) ──
export const MTF_ALERT_KEY = "reit-viz:mtf-setups:presets";
export const mtfScreenName = (scope: ScanScope, scanTargets: ScanTarget[]): string =>
  `MTF Setups · ${SCOPE_LABEL[scope]}${scanTargets.length === 1 ? ` · ${scanTargets[0].kind === "ticker" ? scanTargets[0].ticker : `${scanTargets[0].a}/${scanTargets[0].b}`}` : ""}`;
export function mtfScreenSpec(scanTargets: ScanTarget[], settings: MtfSettings, asOf: string): { error: string } | { spec: { targets: ScanTarget[]; settings: MtfSettings }; summary: string } {
  if (scanTargets.length === 0) return { error: "Nothing in scope to scan." };
  if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
  return {
    spec: { targets: scanTargets, settings },
    summary: `Every night: re-run the MTF scan on ${scanTargets.length} symbol${scanTargets.length === 1 ? "" : "s"} and report names where qualified setups (hit rate ≥ ${Math.round(settings.hitRateThreshold * 100)}%) fire on the latest bar.`,
  };
}
