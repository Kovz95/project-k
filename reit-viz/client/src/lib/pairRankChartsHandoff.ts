// Charts → Pair Rank: turn an indicator-on-indicator chain drawn on Charts
// ("RSI on a Z-score of ADX") into a Judge Builder pipe, and hand it to the
// Pair Rank page (docs/pair-rank-judge-builder-plan.md §3.6). Same
// module-cache + event shape as the Weekly Ranks hand-off: the event covers a
// mounted page, the pending slot covers navigation.
import type { ActiveIndicators, IndicatorOverlay } from "@/components/ChartPane";
import { getInstances, parseSubChartKey } from "@/lib/indicatorInstances";
import { computeIndicator } from "@/lib/indicatorCompute";
import { MA_TYPES } from "@/lib/maEngine";
import type { IndicatorPipe, PipeStep } from "@/lib/pairRankPipe";
import { defaultRuleFor, MAX_PIPE_STEPS } from "@/lib/pairRankPipe";

export const PAIR_RANK_BUILDER_EVENT = "reit-viz:pair-rank-builder";
let pending: IndicatorPipe | null = null;

export function stashBuilderPipe(pipe: IndicatorPipe): void {
  pending = pipe;
  if (typeof window !== "undefined") {
    window.location.hash = "#/pair-rank";
    window.dispatchEvent(new CustomEvent(PAIR_RANK_BUILDER_EVENT, { detail: pipe }));
  }
}
export function takeBuilderPipe(): IndicatorPipe | null {
  const p = pending; pending = null; return p;
}

const BASE_ALIAS: Record<string, string> = { stochastic: "stoch" };
const numParams = (p: Record<string, number | number[]> | undefined, ind: string): Record<string, number> => {
  const ci = computeIndicator(ind); const out: Record<string, number> = {};
  if (!ci || !p) return out;
  for (const pr of ci.params) { const v = p[pr.key]; const n = Array.isArray(v) ? v[0] : v; if (typeof n === "number" && Number.isFinite(n)) out[pr.key] = n; }
  return out;
};

/** The step an overlay adds (null = an overlay type with no builder equivalent). */
function overlayStep(o: IndicatorOverlay): PipeStep | null {
  if (o.type.startsWith("reg:")) { const id = o.type.slice(4); return computeIndicator(id) ? { ind: id, params: numParams(o.params, id) } : null; }
  switch (o.type) {
    case "rsi": return { ind: "rsi", params: { period: o.period } };
    case "roc": return { ind: "roc", params: { period: o.period } };
    case "macd": return { ind: "macd", params: { fast: o.period, slow: o.slow ?? 26, signal: o.signal ?? 9 } };
    case "zscore": return { ind: "zscore", params: { window: o.period } };
    case "pctrank": return { ind: "pctrank", params: { window: o.period } };
    case "autocorr": return { ind: "autocorr", params: { window: o.period, lag: o.lag ?? 1 } };
    default: {
      const mi = MA_TYPES.indexOf(o.type.toUpperCase() as (typeof MA_TYPES)[number]);
      return mi >= 0 ? { ind: "ma", params: { period: o.period, maType: mi } } : null;
    }
  }
}

/** The base indicator a chain starts on (its sub-pane key), with the pane group's params. */
function baseStep(sourceKey: string, ind: ActiveIndicators): PipeStep | null {
  const { baseId, group } = parseSubChartKey(sourceKey.replace(/^reg:/, ""));
  const id = BASE_ALIAS[baseId] ?? baseId;
  if (!computeIndicator(id)) return null;
  const inst = getInstances(ind, baseId).find((i) => i.pane === group) ?? getInstances(ind, baseId)[0];
  return { ind: id, params: numParams(inst?.params as Record<string, number | number[]> | undefined, id) };
}

export interface ChainResult { pipe: IndicatorPipe | null; why?: string }

/** Charts overlay chain ending at `overlayId` → a builder pipe on the run basis. */
export function overlayChainToPipe(overlayId: string, ind: ActiveIndicators): ChainResult {
  const all = ind.indicatorOverlays ?? [];
  const chain: IndicatorOverlay[] = [];
  let o = all.find((x) => x.id === overlayId);
  for (let guard = 0; o && guard < 8; guard++) {
    chain.unshift(o);
    o = o.source.startsWith("ovl:") ? all.find((x) => x.id === o!.source.slice(4)) : undefined;
  }
  if (!chain.length) return { pipe: null, why: "overlay not found" };
  const base = baseStep(chain[0].source, ind);
  if (!base) return { pipe: null, why: `"${chain[0].source}" has no Pair Rank equivalent` };
  const steps: PipeStep[] = [base];
  for (const ov of chain) {
    const st = overlayStep(ov);
    if (!st) return { pipe: null, why: `overlay type "${ov.type}" has no Pair Rank equivalent` };
    // The overlay's source line is the PREVIOUS step's output.
    if (ov.sourceLine) steps[steps.length - 1] = { ...steps[steps.length - 1], line: ov.sourceLine.includes(":") ? ov.sourceLine.slice(ov.sourceLine.indexOf(":") + 1) : ov.sourceLine };
    steps.push(st);
  }
  const used = steps.slice(0, MAX_PIPE_STEPS);
  const last = used[used.length - 1]?.ind;
  return { pipe: { source: { metric: null, mode: "ratio" }, steps: used, use: "vote", rule: defaultRuleFor(last, "ratio") } };
}

/** Same for a plain sub-pane indicator (no overlays): one step. */
export function paneIndicatorToPipe(subKey: string, ind: ActiveIndicators): ChainResult {
  const base = baseStep(subKey, ind);
  if (!base) return { pipe: null, why: `"${subKey}" has no Pair Rank equivalent` };
  return { pipe: { source: { metric: null, mode: "ratio" }, steps: [base], use: "vote", rule: defaultRuleFor(base.ind, "ratio") } };
}
