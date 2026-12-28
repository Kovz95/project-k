// Correlation's Pairwise templates (pages/Correlation.tsx): what a template keeps, how the page makes one from its
// state, and the list a save or a delete leaves. Moved out of the page as they stood, so that the connector's
// save_pair_template makes the page's own template. No React and no fetches: the page and the connector both load it.
import type { CorrFrequency, LegTransform } from "@/lib/correlationEngine";
import type { CorrSample } from "@/lib/correlationRuns";
import type { ActiveIndicators } from "@/components/ChartPane";
import type { GridLayout } from "@/components/GridLayoutPicker";
import type { ChangeMode } from "@shared/metricChange";

// Templates/presets are server-synced (shared across computers); localStorage
// is only the boot cache — see serverPrefs.ts.
export const PAIR_TEMPLATES_KEY = "reit-viz:corr-pair-templates";

/** Correlation's series lists write a basket leg as this and the basket's id (lib/driverScanRun BASKET_SPEC_PREFIX,
 *  which loads the basket code: mcp.test holds the two). */
const BASKET_LEG_PREFIX = "BASKET:";

export const CHART_KEYS = ["levels", "rolling", "rollingBeta", "tfDivergence", "scatter", "crossCorr", "acfA", "acfB"] as const;

/** The Pairwise tab's chart choices as it opens: the page's own state starts from these. */
export const PAIRWISE_VIEW_OPENING = {
  visibleWindows: [60, 252],
  customWindow: "90",
  corrLayout: "2x2" as GridLayout,
  corrPanesVisible: 4 as number | "all",
  corrTimeRange: "1Y",
};

/** Sensitivity mode: how a leg's metric is measured, when chosen. Kept with the metric it was chosen
 *  for, so a new ticker keeps it and a new metric starts on its own default. */
export interface LegChange { metric: string; mode: ChangeMode }
export type LegChanges = { a?: LegChange; b?: LegChange };

// ── Pairwise templates: everything about the analysis EXCEPT the tickers ──
// (metrics per leg, transforms, lag, mode, frequency, windows, plots, layout,
// indicators). Applying keeps the current tickers and swaps the config in.
export interface PairTemplate {
  id: string;
  name: string;
  metricA: string | null;   // stock metric for leg A; null when the leg was macro
  macroA: string | null;    // full MACRO: spec (used verbatim)
  metricB: string | null;
  macroB: string | null;
  transformA: LegTransform | null;
  transformB: LegTransform | null;
  corrMode: string;
  corrFreq: CorrFrequency;
  corrWindow: string;
  corrLag: string;
  visibleWindows: number[];
  customWindow: string;
  customWindowOn: boolean;
  visibleCorrCharts: string[];
  corrLayout: GridLayout;
  corrPanesVisible: number | "all";
  corrTimeRange: string;
  corrSample?: CorrSample;
  corrChange?: LegChanges;
  indicators: Record<number, ActiveIndicators>;
}

/** A leg's indicator transform as a template or a link carries it, or null when it isn't one the tab offers. */
export function sanitizeTransform(raw: any): LegTransform | null {
  if (!raw || typeof raw !== "object") return null;
  const kinds = ["rsi", "sma", "ema", "roc", "zscore", "vol"];
  if (!kinds.includes(raw.kind)) return null;
  const period = parseInt(raw.period);
  if (!Number.isFinite(period) || period < 2 || period > 500) return null;
  return { kind: raw.kind, period };
}

/** The Pairwise tab's state a template is made from. */
export interface PairTemplateState {
  specA: string; specB: string;
  corrTransformA: LegTransform | null; corrTransformB: LegTransform | null;
  corrMode: string; corrFreq: CorrFrequency; corrWindow: string; corrLag: string;
  visibleWindows: Iterable<number>; customWindow: string; customWindowOn: boolean;
  visibleCorrCharts: Iterable<string>; corrLayout: GridLayout; corrPanesVisible: number | "all"; corrTimeRange: string;
  corrSample: CorrSample; corrChange: LegChanges;
  indicatorsMap: Record<number, ActiveIndicators>;
}

/** The template the tab's Save makes of its state, under `name`, at `now`. */
export function pairTemplateOf(s: PairTemplateState, name: string, now: number): PairTemplate {
  const legInfo = (spec: string) =>
    spec.startsWith("MACRO:")
      ? { metric: null as string | null, macro: spec }
      : spec.startsWith(BASKET_LEG_PREFIX)
        // Basket legs are close-only — no metric to carry; applying the
        // template keeps the current basket leg as-is.
        ? { metric: null as string | null, macro: null as string | null }
        : { metric: spec.split(":").slice(1).join(":") || "close", macro: null as string | null };
  const a = legInfo(s.specA);
  const b = legInfo(s.specB);
  return {
    id: `tpl-${now}`,
    name,
    metricA: a.metric, macroA: a.macro,
    metricB: b.metric, macroB: b.macro,
    transformA: s.corrTransformA, transformB: s.corrTransformB,
    corrMode: s.corrMode, corrFreq: s.corrFreq, corrWindow: s.corrWindow, corrLag: s.corrLag,
    visibleWindows: Array.from(s.visibleWindows),
    customWindow: s.customWindow, customWindowOn: s.customWindowOn,
    visibleCorrCharts: Array.from(s.visibleCorrCharts),
    corrLayout: s.corrLayout, corrPanesVisible: s.corrPanesVisible, corrTimeRange: s.corrTimeRange, corrSample: s.corrSample, corrChange: s.corrChange,
    indicators: s.indicatorsMap,
  };
}

/** The list a save leaves: a template of the same name gives way, and the new one goes last. */
export const withPairTemplate = (list: PairTemplate[], tpl: PairTemplate): PairTemplate[] => [...list.filter((t) => t.name !== tpl.name), tpl];

/** The list a delete leaves. */
export const pairTemplatesWithout = (list: PairTemplate[], id: string): PairTemplate[] => list.filter((t) => t.id !== id);
