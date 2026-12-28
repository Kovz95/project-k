// Performance › Regimes' settings and its nightly "Regime flip" alert, moved out of pages/eventlab/RegimesSection.tsx
// as they stood, so the connector (server/mcp/pageScreens.ts) saves the alert the page's "Alert me" saves. Pure: types
// and shared/macroRegimes only.
import { AFTER_H, DEFAULT_REGIME_SPEC, REGIME_PRESETS, normalizeSpec, specLabel, type RegimeSpec } from "@shared/macroRegimes";
import type { ChangeMode } from "@shared/metricChange";
import type { BarMode } from "@shared/barMode";

export type Measure = "during" | "after" | "rank";
export type Horizon = (typeof AFTER_H)[number];

export interface RegimeCfg {
  spec: RegimeSpec;
  /** Second regime to cross with (R2); null = single regime. */
  spec2: RegimeSpec | null;
  /** Preset the spec came from (null once edited). */
  preset: string | null;
  basis: "rel" | "abs";
  hideFlat: boolean;
  showSens: boolean;
  /** While the state lasts (R1), after it starts (R3), or rank for today's state (R4). */
  measure: Measure;
  horizon: Horizon;
  /** Cross mode: the statistic each cell column shows. */
  crossStat: string;
}
/** presetKey of the macro-regime-flip alert: Performance reopens on Regimes with the alert's
 *  settings and outcome metric (PerfFamily useAlertApply). */
export const REGIME_ALERT_KEY = "page:macro-regime-flip";
export const REGIME_CFG_DEFAULTS: RegimeCfg = { spec: DEFAULT_REGIME_SPEC, spec2: null, preset: REGIME_PRESETS[0].key, basis: "rel", hideFlat: false, showSens: false, measure: "during", horizon: 21, crossStat: "Ann" };
export function hydrateRegimeCfg(x: any): RegimeCfg {
  if (!x || typeof x !== "object") return REGIME_CFG_DEFAULTS;
  return {
    spec: normalizeSpec(x.spec),
    spec2: x.spec2 && typeof x.spec2 === "object" ? normalizeSpec(x.spec2) : null,
    preset: typeof x.preset === "string" && REGIME_PRESETS.some((p) => p.key === x.preset) ? x.preset : null,
    basis: x.basis === "abs" ? "abs" : "rel",
    hideFlat: !!x.hideFlat,
    showSens: !!x.showSens,
    measure: x.measure === "after" || x.measure === "rank" ? x.measure : "during",
    horizon: (AFTER_H as readonly number[]).includes(x.horizon) ? x.horizon : 21,
    crossStat: typeof x.crossStat === "string" ? x.crossStat : "Ann",
  };
}

/** The outcome metric the view runs on (lib/metricView's MetricView, the parts the alert reads). */
export interface RegimeAlertMetric { isPrice: boolean; metric: string; mode: ChangeMode; label: string }

/** The "Alert me" name. */
export function regimeScreenName(spec: RegimeSpec, spec2: RegimeSpec | null, mv: Pick<RegimeAlertMetric, "isPrice" | "metric">): string {
  const onMetric = !mv.isPrice;
  return `Regime flip · ${specLabel(spec)}${spec2 ? ` × ${specLabel(spec2)}` : ""}${onMetric ? ` (${mv.metric})` : ""}`;
}

/** The "Alert me" spec and its summary. */
export function regimeScreenSpec(spec: RegimeSpec, spec2: RegimeSpec | null, basis: RegimeCfg["basis"], mv: RegimeAlertMetric, bar: BarMode) {
  const onMetric = !mv.isPrice;
  return { spec: { spec, spec2, basis, ...(onMetric ? { metric: mv.metric, change: mv.mode } : {}), ...(bar !== "daily" ? { bar } : {}) }, summary: `Every night: label ${specLabel(spec)}${spec2 ? ` crossed with ${specLabel(spec2)}` : ""}; alert when it enters a new state, with the names that ranked best in that state before${onMetric ? ` on ${mv.label}` : ""}.` };
}

/** Reopen: Regimes view with these settings and the outcome metric (absent = price). */
export function regimeScreenConfig(cfg: RegimeCfg, mv: Pick<RegimeAlertMetric, "isPrice" | "metric" | "mode">, bar: BarMode) {
  const onMetric = !mv.isPrice;
  return { regimes: cfg, ...(onMetric ? { metric: mv.metric, changeMode: mv.mode } : {}), ...(bar !== "daily" ? { barMode: bar } : {}) };
}
