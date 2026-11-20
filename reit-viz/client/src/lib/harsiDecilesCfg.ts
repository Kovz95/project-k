// Settings of HARSI Optimizer › MTF Deciles (held by the page so they persist
// across reloads and ride along in workspaces and presets). Kept tiny and
// separate from the lazily-loaded view so the page can import it cheaply.
import type { SavedScope } from "@/lib/scopeResolve";
import { isPriceMetric } from "@shared/metricChange";

export type DecilesScopeKind = "universe" | "group" | "basket";

export interface DecilesCfg {
  horizon: string;
  metric: "excess" | "shrunk" | "mean" | "median" | "hit" | "n";
  minN: number;
  split: "all" | "train" | "test";
  /** First test day ("" = 60% of the date span). */
  testStart: string;
  sigOnly: boolean;
  todayMode: "own" | "fixed" | "xs";
  /** Which decile meanings get a heatmap (own = own history, fixed = RSI levels, xs = vs peers that day). */
  modes: ("own" | "fixed" | "xs")[];
  /** Weekly value: last completed week (default) or the live in-progress week (re-run to apply). */
  weeklyMode: "completed" | "live";
  /** Rows × columns timeframes (frequency plan F3 #9): weekly × daily (default), monthly × daily,
   *  monthly × weekly. Re-run to apply. */
  axes: "wd" | "md" | "mw";
  /** All observation days, or only the day a name enters a cell. */
  events: "all" | "entries";
  scope: DecilesScopeKind;
  basketId?: string;
  /** Group rule (useGroupScope serialize) when scope = "group". */
  group?: SavedScope | null;
  /** Signal metric (docs/metric-expansion-partial-plan.md P6): the weekly × daily HARSI RSIs on
   *  this metric, forward returns on price. Absent = price (never stored for price). Distinct
   *  from `metric`, which is the statistic the heatmap shows. */
  signalMetric?: string;
}

export const DEFAULT_DECILES_CFG: DecilesCfg = {
  horizon: "1M",
  metric: "excess",
  minN: 30,
  split: "all",
  testStart: "",
  sigOnly: false,
  todayMode: "own",
  modes: ["own", "fixed"],
  weeklyMode: "completed",
  axes: "wd",
  events: "all",
  scope: "universe",
  basketId: undefined,
  group: null,
};

/** Merge a stored / restored object over the defaults, dropping junk. */
export function normalizeDecilesCfg(v: any): DecilesCfg {
  const o = v && typeof v === "object" ? v : {};
  const out: DecilesCfg = { ...DEFAULT_DECILES_CFG };
  if (typeof o.horizon === "string") out.horizon = o.horizon;
  if (["excess", "shrunk", "mean", "median", "hit", "n"].includes(o.metric)) out.metric = o.metric;
  if (typeof o.minN === "number" && o.minN >= 1) out.minN = o.minN;
  if (o.split === "all" || o.split === "train" || o.split === "test") out.split = o.split;
  if (typeof o.testStart === "string") out.testStart = o.testStart;
  if (typeof o.sigOnly === "boolean") out.sigOnly = o.sigOnly;
  if (o.todayMode === "own" || o.todayMode === "fixed" || o.todayMode === "xs") out.todayMode = o.todayMode;
  if (Array.isArray(o.modes)) {
    const m = o.modes.filter((x: any) => x === "own" || x === "fixed" || x === "xs");
    if (m.length) out.modes = m;
  }
  if (o.weeklyMode === "completed" || o.weeklyMode === "live") out.weeklyMode = o.weeklyMode;
  if (o.axes === "wd" || o.axes === "md" || o.axes === "mw") out.axes = o.axes;
  if (o.events === "all" || o.events === "entries") out.events = o.events;
  if (o.scope === "universe" || o.scope === "group" || o.scope === "basket") out.scope = o.scope;
  if (typeof o.basketId === "string") out.basketId = o.basketId;
  if (o.group && typeof o.group === "object") out.group = o.group;
  // Only a non-price metric is kept (absent = price, so price configs stay byte-identical).
  if (typeof o.signalMetric === "string" && o.signalMetric.trim() && !isPriceMetric(o.signalMetric)) out.signalMetric = o.signalMetric.trim();
  return out;
}
