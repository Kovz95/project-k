// Research registry — the single source of truth for every screener and
// optimizer page the /research hub can mount (docs/screeners-optimizers-merge-plan.md).
//
// Each entry describes an EXISTING page component (mounted unmodified) plus the
// metadata the hub groups and filters by: signal family and which of the three
// research verbs the page provides —
//   screen   "which names meet this condition now"
//   optimize "which config is best" (sweep / grid / shootout / walk-forward)
//   evaluate "how does this one config perform"
// "full" = the page has a dedicated mode/tab for the verb; "partial" = a column
// or a light form of it (e.g. a Current Signal column, an n-list sweep).
//
// Keys are unique across both former hubs. `legacy` records which hub an entry
// came from so the hub can keep the old testid prefixes (all-scr-* / all-opt-*)
// and migrate saved selections from the "all-screeners" / "all-optimizers"
// workspace slots.

import { lazy, type ComponentType } from "react";

export type ResearchVerb = "screen" | "optimize" | "evaluate";
export type VerbLevel = "full" | "partial";
export type ResearchFamilyKey =
  | "ma"
  | "oscillators"
  | "statistical"
  | "pairs"
  | "geometry"
  | "fundamental"
  | "analogs"
  | "liquidity";

export interface ResearchFamily {
  key: ResearchFamilyKey;
  label: string;
  blurb: string;
}

export interface ResearchEntry {
  key: string;
  label: string;
  /** Direct route (unchanged, still registered in App.tsx). */
  route: string;
  family: ResearchFamilyKey;
  verbs: Partial<Record<ResearchVerb, VerbLevel>>;
  /** Former hub: "scr" = Screeners, "opt" = Optimizers (testid prefix + migration). */
  legacy: "scr" | "opt";
  /** Old hub key when it differs from `key` (selection migration). */
  legacyKey?: string;
  /** Subscribes to useOptimizerRunAll → participates in "Run selected". */
  runAll?: boolean;
  /** One-line description shown in the picker tooltip. */
  blurb: string;
  Component: ComponentType<any>;
}

export const RESEARCH_VERBS: { key: ResearchVerb; label: string; blurb: string }[] = [
  { key: "screen", label: "Screen", blurb: "Which names meet this condition now" },
  { key: "optimize", label: "Optimize", blurb: "Which config is best, from a backtest sweep" },
  { key: "evaluate", label: "Evaluate", blurb: "How one specific config performs" },
];

export const RESEARCH_FAMILIES: ResearchFamily[] = [
  { key: "ma", label: "Moving Averages", blurb: "Crossovers, dual-MA trade backtests, slope inflections" },
  { key: "oscillators", label: "Oscillators", blurb: "RSI, Stoch/EWO, Slow Stoch, HARSI, TVA, ROC" },
  { key: "statistical", label: "Statistical", blurb: "Z-score transforms, momentum, trigger×filter, range buckets, PCA" },
  { key: "pairs", label: "Pairs", blurb: "Cointegration screens and metric-spread optimization" },
  { key: "geometry", label: "Geometry", blurb: "Patterns, levels, trendlines, fibs, gaps" },
  { key: "fundamental", label: "Fundamental & Valuation", blurb: "Condition builder, peer premium/discount, cross-family hit rates" },
  { key: "analogs", label: "Analogs", blurb: "Nearest-neighbour setups" },
  { key: "liquidity", label: "Liquidity", blurb: "Capacity by position-size tier" },
];

// Order within a family = display order. Families are ordered by RESEARCH_FAMILIES.
export const RESEARCH_REGISTRY: ResearchEntry[] = [
  // ── Moving averages ──
  { key: "macross", label: "MA Cross", route: "/ma-crossover", family: "ma", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "MA crossover / price×MA / slope-curvature / indicator×MA sweeps, Find Best Combo grid, Evaluate",
    Component: lazy(() => import("@/pages/MACrossoverOptimizer")) },
  { key: "dualma", label: "DualMA Opt", route: "/dual-ma-optimizer", family: "ma", legacy: "opt", runAll: true,
    verbs: { optimize: "full", evaluate: "full" },
    blurb: "Fast/slow MA + slope-filter grid with a trade-level backtest (Sharpe, MaxDD, vs buy-and-hold)",
    Component: lazy(() => import("@/pages/DualMAOptimizer")) },
  { key: "maslope", label: "MA Slope", route: "/ma-slope", family: "ma", legacy: "scr",
    verbs: { screen: "full", optimize: "full", evaluate: "full" },
    blurb: "Slope inflection Universe Scan, Deep Dive sweep + Shootout, event study with holdout",
    Component: lazy(() => import("@/pages/MaSlope")) },
  { key: "trendtemplate", label: "Trend Template", route: "/trend-template", family: "ma", legacy: "scr",
    verbs: { screen: "full" },
    blurb: "Mark Minervini's 8-point Trend Template: which names pass on daily / weekly / monthly bars, criterion by criterion, with near-misses",
    Component: lazy(() => import("@/pages/TrendTemplate")) },
  // ── Oscillators ──
  { key: "rsi", label: "RSI Regime", route: "/rsi-regime", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "RSI zone / transition regimes vs forward returns",
    Component: lazy(() => import("@/pages/RSIRegimeOptimizer")) },
  { key: "oscillators", label: "Oscillators", route: "/oscillators", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Stochastic and Elliott Wave Oscillator parameter grids",
    Component: lazy(() => import("@/pages/Oscillators")) },
  { key: "slowstoch", label: "SlowStoch Opt", route: "/slow-stoch-optimizer", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Slow Stochastic %K/%D grid search",
    Component: lazy(() => import("@/pages/SlowStochOptimizer")) },
  { key: "harsi", label: "HARSI Opt", route: "/harsi-optimizer", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Heikin-Ashi RSI signal configurations",
    Component: lazy(() => import("@/pages/HarsiOptimizer")) },
  { key: "tva", label: "TVA Opt", route: "/tva-optimizer", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Trend/Volume/Amplitude oscillator configurations",
    Component: lazy(() => import("@/pages/TVAOptimizer")) },
  { key: "roc", label: "ROC Opt", route: "/roc-optimizer", family: "oscillators", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Rate-of-change signal families, sweep + grid ladder",
    Component: lazy(() => import("@/pages/ROCOptimizer")) },
  { key: "scanner", label: "Scanner", route: "/scanner", family: "oscillators", legacy: "scr",
    verbs: { screen: "full", evaluate: "partial" },
    blurb: "Conditional buckets on z-60 / dist-200MA / RSI14 / percentile with current-bucket forward stats; singles + pairs",
    Component: lazy(() => import("@/pages/Scanner")) },
  // ── Statistical ──
  { key: "z", label: "Z Optimizer", route: "/z-optimizer", family: "statistical", legacy: "opt", runAll: true,
    verbs: { optimize: "full", evaluate: "full" },
    blurb: "Rolling-window z-score and 10 alternative transforms of any metric",
    Component: lazy(() => import("@/pages/ZScoreOptimizer")) },
  { key: "momentum", label: "Momentum", route: "/momentum", family: "statistical", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full", evaluate: "full" },
    blurb: "Fundamental/price momentum, estimate revisions, cross-sectional percentiles",
    Component: lazy(() => import("@/pages/MomentumOptimizer")) },
  { key: "combo", label: "Combo Opt", route: "/combo-optimizer", family: "statistical", legacy: "opt", runAll: true,
    verbs: { optimize: "full", evaluate: "full" },
    blurb: "Best trigger × regime-filter pairing (Lift)",
    Component: lazy(() => import("@/pages/ComboOptimizer")) },
  { key: "range", label: "Range Opt", route: "/range-optimizer", family: "statistical", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "full" },
    blurb: "Conjunctive indicator-range buckets with walk-forward IS/OOS and t-stats",
    Component: lazy(() => import("@/pages/RangeOptimizer")) },
  { key: "pca", label: "PCA", route: "/pca", family: "statistical", legacy: "opt", runAll: true,
    verbs: { optimize: "partial" },
    blurb: "Factors, clustering, residual mean-reversion, fundamentals PCA",
    Component: lazy(() => import("@/pages/PCA")) },
  { key: "macrosens", label: "Macro Sensitivity", route: "/macro-sensitivity", family: "statistical", legacy: "scr",
    verbs: { screen: "full" },
    blurb: "Rank stocks by beta to any macro factor (10Y, 2s10s, real rates, oil, CPI, any ticker) with a market control, rolling-beta history and rising/falling regimes",
    Component: lazy(() => import("@/pages/MacroSensitivity")) },
  // ── Pairs ──
  // Pair Screener → the Stock Screener's "Cointegration" mode (plan §21); key "pair" aliases to "stock".
  { key: "pairopt", label: "Pair Opt", route: "/pair-optimizer", family: "pairs", legacy: "opt", legacyKey: "pair", runAll: true,
    verbs: { optimize: "full" },
    blurb: "Best z-score window per pair inside a classification group",
    Component: lazy(() => import("@/pages/PairOptimizer")) },
  // ── Geometry ──
  { key: "pattern", label: "Pattern Screener", route: "/pattern-screener", family: "geometry", legacy: "scr",
    verbs: { screen: "full" },
    blurb: "18 chart patterns + channels; hits plot on Charts",
    Component: lazy(() => import("@/pages/PatternScreener")) },
  { key: "levels", label: "Levels & Trendlines", route: "/levels", family: "geometry", legacy: "opt", runAll: true,
    verbs: { screen: "full", evaluate: "partial" },
    blurb: "S/R, MA, fib, diagonal, Donchian, squeeze levels + crossing screener; sends levels/lines to Charts",
    Component: lazy(() => import("@/pages/LevelsAndTrendlines")) },
  { key: "autotl", label: "Fractal Trendline BT", route: "/auto-trendline-backtest", family: "geometry", legacy: "opt", runAll: true,
    verbs: { screen: "partial", optimize: "partial", evaluate: "full" },
    blurb: "Fractal-pivot channel crossings backtest, n-list sweep",
    Component: lazy(() => import("@/pages/AutoTrendlineBacktest")) },
  { key: "fib", label: "Fibonacci", route: "/fib-analysis", family: "geometry", legacy: "scr",
    verbs: { screen: "full", evaluate: "partial" },
    blurb: "Fib ladder off the dominant swing with level touch/bounce/hold stats; tickers + pairs",
    Component: lazy(() => import("@/pages/FibScreener")) },
  { key: "gapfill", label: "Gap Analysis", route: "/gap-analysis", family: "geometry", legacy: "scr",
    verbs: { screen: "full", evaluate: "full" },
    blurb: "Every gap and how often / how fast it filled, by size and pre-gap indicators; 1H/D/W/M, names + pairs; Open gaps screen with fill odds",
    Component: lazy(() => import("@/pages/GapAnalysis")) },
  // ── Fundamental & valuation ──
  { key: "universal", label: "Universal Hit-Rate", route: "/universal-screener", family: "fundamental", legacy: "scr",
    verbs: { screen: "full", evaluate: "full" },
    blurb: "Every signal family screened for historical hit rate + firing today; deep-links into the optimizers",
    Component: lazy(() => import("@/pages/UniversalScreener")) },
  { key: "stock", label: "Stock Screener", route: "/screener", family: "fundamental", legacy: "scr",
    verbs: { screen: "full" },
    blurb: "Condition builder over metrics / indicators / derived pair series; single, pairs, pair-combo",
    Component: lazy(() => import("@/pages/Screener")) },
  // Attribution Screener + P/D Screener → one Valuation Screener with two tabs under one
  // scope (docs/valuation-pairs-consolidation-plan.md X4); the old keys resolve via RESEARCH_KEY_ALIASES.
  { key: "valscreen", label: "Valuation Screener", route: "/valuation-screener", family: "fundamental", legacy: "scr",
    verbs: { screen: "full", evaluate: "full" },
    blurb: "Attribution tab: screen by re-rating vs estimate revisions (own-history + peer-relative) and event-study what happened after any setup; Premium ÷ Discount tab: peer-relative premium/discount adjusted for growth",
    Component: lazy(() => import("@/pages/ValuationScreener")) },
  // ── Analogs ──
  { key: "setups", label: "Setups Screener", route: "/setups-screener", family: "analogs", legacy: "scr",
    verbs: { screen: "full", optimize: "partial", evaluate: "full" },
    blurb: "Nearest-neighbour analogs per name with forward-return distributions; consensus ensemble",
    Component: lazy(() => import("@/pages/SetupsScreener")) },
  // ── Liquidity ──
  { key: "liqcap", label: "Liquidity Capacity", route: "/liquidity-capacity", family: "liquidity", legacy: "scr",
    verbs: { screen: "full" },
    blurb: "Which names and pairs clear each position-size tier on real $ ADV",
    Component: lazy(() => import("@/pages/LiquidityCapacity")) },
];

/** The bar sizes each tool runs on (frequency plan F3 low; docs/frequency-coverage-plan.md §1):
 *  H hourly · D daily · W weekly · M monthly · Q quarterly. "—" = not price-bar based. */
export const RESEARCH_BARS: Record<string, string> = {
  macross: "D W M", dualma: "D W M", maslope: "H D W M", trendtemplate: "D W M",
  rsi: "D W M", oscillators: "D W M", slowstoch: "D W M", harsi: "D W M", tva: "D W M", roc: "D W M", scanner: "D",
  z: "D W M", momentum: "D W M", combo: "D W M", range: "D W M", pca: "D W", macrosens: "D W M Q",
  pairopt: "D W M",
  pattern: "D W M", levels: "D W M", autotl: "D W M", fib: "D W M", gapfill: "H D W M",
  universal: "D W M", stock: "D W M", valscreen: "—",
  setups: "D",
  liqcap: "D",
};
export const researchBarsOf = (key: string): string | null => RESEARCH_BARS[key] ?? null;

export const RESEARCH_BY_KEY: ReadonlyMap<string, ResearchEntry> = new Map(RESEARCH_REGISTRY.map((e) => [e.key, e]));
/** Retired keys → their new home (saved selections / alias routes keep working). */
export const RESEARCH_KEY_ALIASES: Record<string, string> = { pd: "valscreen", attrscreen: "valscreen", pair: "stock" };
export const canonicalResearchKey = (k: string): string => RESEARCH_KEY_ALIASES[k] ?? k;
/** Keys → canonical, known, de-duplicated (order kept). */
export function normalizeResearchKeys(keys: unknown): string[] {
  const out: string[] = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    if (typeof k !== "string") continue;
    const c = canonicalResearchKey(k);
    if (RESEARCH_BY_KEY.has(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

export function entriesForFamily(family: ResearchFamilyKey): ResearchEntry[] {
  return RESEARCH_REGISTRY.filter((e) => e.family === family);
}

export function entryHasVerb(e: ResearchEntry, verb: ResearchVerb | "all"): boolean {
  return verb === "all" || e.verbs[verb] != null;
}

/** Old hub key → registry key, per former hub. */
export function migrateLegacyKey(hub: "scr" | "opt", oldKey: string): string | null {
  const hit = RESEARCH_REGISTRY.find((e) => e.legacy === hub && (e.legacyKey ?? e.key) === oldKey)
    ?? RESEARCH_REGISTRY.find((e) => e.key === RESEARCH_KEY_ALIASES[oldKey]);
  return hit ? hit.key : null;
}
