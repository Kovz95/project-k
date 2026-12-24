// The scan view's indicators (reit-viz/docs/scan-view-full-charts-plan.md, choice B1). Every indicator a timeframe's
// conditions read that Charts draws the same way as the alert engine (shared/indicatorCatalog.json says `same`)
// becomes that Charts indicator, at the scan's settings, so it can be changed like any other. The engine's own line
// stays for the rest, with the reason. A line read from another timeframe's bars (`ema(20)_weekly` on a daily chart)
// always stays the engine's: Charts resamples the bars itself, so mid-period it wouldn't show what the scan read.
//
// Also here: which line Charts drew for each carried operand (`readbackFor`), so the strip can set Charts' value at
// the read bar beside the scan's. Which indicator, settings and line come from the list too (the hand-off,
// condition-indicators.ts; docs/indicator-set-parity-plan.md §5 step 5). Pure, for tests: scripts/scan-charts.test.ts.

import { getMaLines, setMaLines, MA_KEYS, type ActiveIndicators, type DrawnLine, type MaKey, type SuppliedPane } from "@/components/ChartPane";
import { getInstances, setInstances, paneGroups, subChartKeyFor } from "@/lib/indicatorInstances";
import { instLinePrefix } from "@/lib/indicatorLines";
import { getIndicatorDef } from "@/lib/indicatorRegistry";
import { flagSetting, type HandoffFlag, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { catalogEntryOf, conditionCalls, HARSI_ALERT_FUNCTIONS, ICHIMOKU_FUNCTIONS, lineOf, STATISTIC_FUNCTIONS } from "./condition-indicators";
import { conditionLevels, type ScanChartData, type ScanChartLine, type ScanChartTf } from "./scan-charts";

const TF_WORD: Record<ScanChartTf, string> = { "1h": "hourly", "1d": "daily", "1wk": "weekly", "1mo": "monthly" };
const MA_SET = new Set<string>(MA_KEYS);
/** Built-in indicators Charts draws in a pane of their own (the rest, Bollinger, go on the candles). */
const BUILTIN_PANES = new Set(["rsi", "macd", "roc", "obv", "stochastic", "atr"]);

/** Charts' key for a drawn indicator, as the indicator list spells it ("ma:sma", "builtin:rsi", "registry:adx"). */
export function chartsKeyOf(d: HandoffIndicator): string | null {
  if (d.kind === "ma") return `ma:${d.maType}`;
  if (d.kind === "builtin") return `builtin:${d.key}`;
  if (d.kind === "registry") return `registry:${d.id}`;
  if (d.kind === "flag") return `builtin:${d.field}`;
  return null;
}

/** Whether two drawings are one: the same Charts indicator at the same settings. */
function sameDrawing(a: HandoffIndicator, b: HandoffIndicator): boolean {
  if (chartsKeyOf(a) === null || chartsKeyOf(a) !== chartsKeyOf(b)) return false;
  if (a.kind === "ma" && b.kind === "ma") return a.period === b.period;
  if ((a.kind === "builtin" || a.kind === "registry") && (b.kind === "builtin" || b.kind === "registry")) {
    return sameParams(a.params, b.params) && sameParams(b.params, a.params);
  }
  return a.kind === "flag" && b.kind === "flag" && sameParams(a.params ?? {}, b.params ?? {}) && sameParams(b.params ?? {}, a.params ?? {});
}

/** Whether Charts draws this engine function the same way (the indicator list) with the scan's numbers, and why not
 *  when it doesn't: the list says when Charts draws the indicator but not this number (OBV's running total, which
 *  starts at the stock's first bar on Charts and at the scan's window here; a Donchian channel's width). */
export function sameInCharts(name: string, d: HandoffIndicator): { same: true } | { same: false; why: string } {
  const key = chartsKeyOf(d);
  const e = catalogEntryOf(name);
  if (!e || !key || !e.charts?.includes(key)) return { same: false, why: "Charts has no indicator that gives the same numbers" };
  if (e.status === "same") {
    const line = lineOf(name);
    return line?.startsWith("!") ? { same: false, why: line.slice(1) } : { same: true };
  }
  return { same: false, why: notSameWhy(name) };
}

/** Why the list doesn't carry an engine function to Charts. */
function notSameWhy(name: string): string {
  const e = catalogEntryOf(name);
  if (e?.status === "differs") return `Charts' ${e.label} differs. ${e.note ?? ""}`.trim();
  if (e?.status === "unchecked") return `Charts' ${e.label} isn't checked against the engine yet`;
  if (e?.status === "same") return `Charts' ${e.label} gives the same numbers, but can't be opened from a condition yet`;
  // A workbook valuation (valuation-alerts-and-lists-plan.md V3): the line is the engine's reading on the scan's bars.
  if (e?.status === "data") return `drawn as the metric on Charts (the workbook's own ${e.label.toLowerCase()} series); here, the engine's reading of it`;
  return "Charts has no indicator that gives the same numbers";
}

/** The engine's name for a line ("rsi(14)", "ema(20)_weekly", "stoch_k(fast_k_period=5, …)"): function, numbers, timeframe. */
export function parseEngineLabel(label: string): { name: string; nums: number[]; timeframe?: string } {
  const m = /^(.*?)(?:_(hourly|daily|weekly|monthly))?$/.exec(label.trim().toLowerCase())!;
  const base = m[1];
  const name = /^[a-z0-9_]+/.exec(base)?.[0] ?? base;
  const nums = [...base.slice(name.length).matchAll(/-?\d+(?:\.\d+)?/g)].map((x) => Number(x[0]));
  return { name, nums, ...(m[2] ? { timeframe: m[2] } : {}) };
}

const drawnNums = (d: HandoffIndicator): number[] =>
  d.kind === "ma" ? [d.period] : d.kind === "builtin" || d.kind === "registry" ? Object.values(d.params ?? {}).filter((v): v is number => typeof v === "number") : [];

/** The preset an engine line stands for: the same function, and its first number among the preset's settings. A
 *  statistic's label names only its window (`entropy(20)`) or every setting, sorted
 *  (`winsor_zscore(input=Close, limit=0.05, lookback=20)`), so its first number may not be the window, and it may read
 *  another series (`zscore(input=rsi(14), lookback=20)`): it is read as the hand-off reads a condition, and matched by
 *  window. The engine's HARSI names one setting, read the same way: the RSI's length (`harsi_flip(14)`), or the MA's
 *  (`harsi_ma(9)`). Indicator Response's label names every setting and its input
 *  (`ind_response_pctile(history=500, input=harsi_rsi(14))`), and a switch (VWAP) draws at one: both are read as the
 *  hand-off reads a condition and matched whole. */
function presetForLine(label: string, p: ReturnType<typeof parseEngineLabel>, presets: ScanPreset[]): ScanPreset | undefined {
  const draw = catalogEntryOf(p.name)?.draw;
  if (draw?.source || draw?.flag) {
    const d = conditionCalls(label)[0]?.drawn;
    if (!d || typeof d === "string") return undefined;
    return presets.find((x) => x.name === p.name && sameDrawing(x.drawn, d));
  }
  if (STATISTIC_FUNCTIONS.has(p.name)) {
    const d = conditionCalls(label)[0]?.drawn;
    if (!d || typeof d === "string" || d.kind !== "registry") return undefined;
    return presets.find((x) => x.name === p.name && x.drawn.kind === "registry" && x.drawn.params.window === d.params.window);
  }
  if (HARSI_ALERT_FUNCTIONS.has(p.name)) {
    const d = conditionCalls(label)[0]?.drawn;
    if (!d || typeof d === "string" || d.kind !== "registry") return undefined;
    const k = p.name === "harsi_ma" ? "maPeriod" : "rsiLength";
    return presets.find((x) => x.name === p.name && x.drawn.kind === "registry" && x.drawn.params[k] === d.params[k]);
  }
  if (ICHIMOKU_FUNCTIONS.has(p.name)) {
    // By every setting: an unshifted span and a visual one at the same lengths are two drawings (displacement 0, 26).
    const d = conditionCalls(label)[0]?.drawn;
    if (!d || typeof d === "string" || d.kind !== "registry") return undefined;
    return presets.find((x) => x.name === p.name && x.drawn.kind === "registry" && sameParams(x.drawn.params, d.params));
  }
  return presets.find((x) => x.name === p.name && (p.nums.length === 0 || drawnNums(x.drawn).includes(p.nums[0])));
}

export interface ScanPreset {
  /** The engine function the condition calls ("rsi", "macd_line", "stoch_k"). */
  name: string;
  drawn: HandoffIndicator;
  /** The instance's id ("s1", …) for built-in and registry indicators; MAs are lines, without one. */
  iid?: string;
  /** Which of its lines the function reads (the list's; condition-indicators.ts lineOf). */
  line?: string;
}

export interface ScanEngineLine {
  line: ScanChartLine;
  /** Why the engine's own line is drawn, not Charts' indicator. */
  why: string;
}

export interface ScanPresets {
  /** The Charts indicators the conditions carry, with the numbers they compare with as levels on their panes. */
  indicators: ActiveIndicators;
  presets: ScanPreset[];
  /** Engine line label → the preset Charts draws in its place. */
  linked: Record<string, ScanPreset>;
  /** The engine's own lines still drawn: on the candles (`pane === "price"`) or in panes of their own. */
  engineLines: ScanEngineLine[];
  /** Those not on the candles, as ChartPane's supplied panes (one per engine pane kind), with their levels. */
  supplied: SuppliedPane[];
  /** MA lines the presets added to the starting setup (taken off again by `stripPresets`). */
  addedMa: { key: MaKey; p: number }[];
  /** Switches the presets turned on (VWAP, Heikin-Ashi, Fibonacci), taken off again by `stripPresets`. */
  addedFlags: HandoffFlag[];
}

/** A preset instance's id: "s1", "s2", … (the user's own are "i1", …, from nextIid). */
export const isPresetIid = (iid: string): boolean => /^s\d+$/.test(iid);

/** Vivid colours that read on light and dark backgrounds, for the engine's own lines. */
export const ENGINE_LINE_COLORS = ["#2962FF", "#FF6D00", "#00C853", "#AA00FF", "#00B8D4", "#D500F9", "#FFD600", "#6D4C41"];

/** The sub-pane a preset instance draws in ("rsi#s1"), or null for one drawn on the candles. */
function paneOfInstance(base: string, iid: string, ind: ActiveIndicators): string | null {
  const onPane = BUILTIN_PANES.has(base) || getIndicatorDef(base)?.renderTarget === "pane";
  if (!onPane) return null;
  const g = paneGroups(ind, base).find((x) => x.instances.some((i) => i.iid === iid));
  return g ? subChartKeyFor(base, g.group) : null;
}

/** A line's values as chart points: `times` holds each bar's chart time (null: a bar without one, left out). */
export function linePoints(values: (number | null)[], times: (string | number | null)[]): { time: string | number; value: number }[] {
  const out: { time: string | number; value: number }[] = [];
  values.forEach((v, i) => {
    const t = times[i];
    if (v !== null && Number.isFinite(v) && t !== null && t !== undefined) out.push({ time: t, value: v });
  });
  return out;
}

/** One timeframe's presets: its conditions' indicators, Charts' where the same, else the engine's lines.
 *  `times`: each bar's chart time, for the engine panes' points. `base`: the setup remembered for this timeframe
 *  (choice D2), which the presets join: an indicator already in it at the scan's settings stands for the operand. */
export function scanPresets(
  data: Pick<ScanChartData, "series" | "conditions">,
  tf: ScanChartTf,
  times: (string | number | null)[] = [],
  base: ActiveIndicators = {},
): ScanPresets {
  const own = TF_WORD[tf];
  let ind: ActiveIndicators = { ...base };
  delete ind.subLevels;
  const addedMa: { key: MaKey; p: number }[] = [];
  const addedFlags: HandoffFlag[] = [];
  const presets: ScanPreset[] = [];
  const notCarried = new Map<string, string>();
  let n = 0;
  for (const t of data.conditions) {
    for (const c of conditionCalls(t.condition)) {
      const other = c.timeframe && c.timeframe !== own ? c.timeframe : undefined;
      const key = other ? `${c.name}_${other}` : c.name;
      if (other) {
        notCarried.set(key, `read from ${other} bars as the scan lines them up; Charts would resample them itself`);
        continue;
      }
      if (typeof c.drawn === "string") {
        const why = c.drawn === c.name.toUpperCase() ? notSameWhy(c.name) : `Charts doesn't draw ${c.drawn}`;
        notCarried.set(key, why);
        continue;
      }
      const d = c.drawn;
      const same = sameInCharts(c.name, d);
      if (!same.same) {
        notCarried.set(key, same.why);
        continue;
      }
      if (d.kind === "ma") {
        if (!MA_SET.has(d.maType)) continue;
        const lines = getMaLines(ind, d.maType as MaKey);
        if (!lines.some((l) => l.p === d.period && (l.f ?? "chart") === "chart")) {
          ind = setMaLines(ind, d.maType as MaKey, [...lines, { p: d.period, f: "chart" }]);
          addedMa.push({ key: d.maType as MaKey, p: d.period });
        }
        if (!presets.some((p) => p.drawn.kind === "ma" && p.name === c.name && p.drawn.period === d.period)) presets.push({ name: c.name, drawn: d, line: "ma" });
      } else if (d.kind === "flag") {
        // A switch (VWAP 20 on the candles, Fibonacci 252, Heikin-Ashi below them), once.
        if (!ind[d.field]) {
          const { value, also } = flagSetting(d.field, d.params);
          ind = { ...ind, ...also, [d.field]: value };
          addedFlags.push(d.field);
        }
        if (!presets.some((p) => p.name === c.name && p.drawn.kind === "flag")) presets.push({ name: c.name, drawn: d, ...(c.line ? { line: c.line } : {}) });
      } else if (d.kind === "builtin" || d.kind === "registry") {
        const params: Record<string, number> = {};
        for (const [k, v] of Object.entries(d.params ?? {})) if (typeof v === "number" && Number.isFinite(v)) params[k] = v;
        const key = d.kind === "builtin" ? d.key : d.id;
        const list = getInstances(ind, key);
        let inst = list.find((i) => !i.freq && sameParams(i.params, params));
        if (!inst) {
          inst = { iid: `s${++n}`, params };
          ind = setInstances(ind, key, [...list, inst]);
        }
        if (!presets.some((p) => p.name === c.name && p.iid === inst!.iid)) presets.push({ name: c.name, drawn: d, iid: inst.iid, ...(c.line ? { line: c.line } : {}) });
      }
    }
  }

  // Which engine line each preset stands for: same function, and its first number among the preset's settings.
  const linked: Record<string, ScanPreset> = {};
  const engineLines: ScanEngineLine[] = [];
  for (const s of data.series) {
    const p = parseEngineLabel(s.label);
    const other = p.timeframe && p.timeframe !== own ? p.timeframe : undefined;
    const preset = other ? undefined : presetForLine(s.label, p, presets);
    if (preset) linked[s.label] = preset;
    else engineLines.push({ line: s, why: notCarried.get(other ? `${p.name}_${other}` : p.name) ?? "Charts has no indicator that gives the same numbers" });
  }

  // The numbers the conditions compare with: on the carried indicator's pane, or the engine line's.
  const subLevels: Record<string, number[]> = {};
  const lineLevels = new Map<string, number[]>();
  for (const t of data.conditions) {
    for (const { operand, level } of conditionLevels(t.condition, t.operands)) {
      const preset = linked[operand];
      if (preset) {
        // A code (a flip is 1 or 2, a colour 0 or 1) or marks: what a condition compares it with isn't a level on its pane.
        if (!preset.iid || preset.drawn.kind === "ma" || (preset.line ?? lineOf(preset.name)) === "marks") continue;
        const pane = paneOfInstance(preset.drawn.kind === "builtin" ? preset.drawn.key : (preset.drawn as { id: string }).id, preset.iid, ind);
        if (!pane) continue;
        const l = (subLevels[pane] ??= []);
        if (!l.includes(level)) l.push(level);
      } else {
        const l = lineLevels.get(operand) ?? [];
        if (!l.includes(level)) l.push(level);
        lineLevels.set(operand, l);
      }
    }
  }
  if (Object.keys(subLevels).length) ind = { ...ind, subLevels };

  const supplied: SuppliedPane[] = [];
  engineLines.forEach(({ line }, i) => {
    if (line.pane === "price") return;
    let sp = supplied.find((x) => x.key === line.pane);
    if (!sp) supplied.push((sp = { key: line.pane, title: `${line.label} (the engine's)`, lines: [], levels: [] }));
    else sp.title = `${line.pane} (the engine's)`;
    sp.lines.push({ label: line.label, color: ENGINE_LINE_COLORS[i % ENGINE_LINE_COLORS.length], data: linePoints(line.values, times) });
    for (const lv of lineLevels.get(line.label) ?? []) if (!sp.levels!.includes(lv)) sp.levels!.push(lv);
  });
  return { indicators: ind, presets, linked, engineLines, supplied, addedMa, addedFlags };
}

/** Whether an instance's settings are the preset's (every setting the preset names, at its value). */
function sameParams(have: Record<string, number | number[]>, want: Record<string, number>): boolean {
  return Object.entries(want).every(([k, v]) => {
    const pv = have[k];
    return (Array.isArray(pv) ? pv[0] : pv) === v;
  });
}

/** The setup to remember for a timeframe (D2): the view's indicators without what the scan's presets added (their
 *  instances, the MA lines and switches they added, the levels). What the user added or changed stays. */
export function stripPresets(ind: ActiveIndicators, presets: Pick<ScanPresets, "addedMa"> & Partial<Pick<ScanPresets, "addedFlags">>): ActiveIndicators {
  let out: ActiveIndicators = { ...ind };
  delete out.subLevels;
  for (const f of presets.addedFlags ?? []) {
    delete out[f];
    for (const k of Object.keys(flagSetting(f).also ?? {})) delete (out as Record<string, unknown>)[k];
  }
  for (const [key, list] of Object.entries((out.instances as Record<string, { iid: string }[]> | undefined) ?? {})) {
    const all = getInstances(out, key);
    const rest = all.filter((i) => !isPresetIid(i.iid));
    if (rest.length !== list.length) out = setInstances(out, key, rest);
  }
  for (const { key, p } of presets.addedMa) {
    const lines = getMaLines(out, key);
    const rest = lines.filter((l) => !(l.p === p && (l.f ?? "chart") === "chart"));
    if (rest.length !== lines.length) out = setMaLines(out, key, rest);
  }
  return out;
}

// ── Charts' value at the read bar ───────────────────────────────────────────

/** Where Charts drew a carried operand's line: a pane ("price" or a sub-pane key) and the line's key there. */
export interface Readback { where: string; key: string }

/** Where Charts drew the line standing for an engine operand, under the view's current indicators; null when it can't
 *  be told apart (bare `macd`, whose label drops which line; a band of several lines on the candles). */
export function readbackFor(preset: ScanPreset, ind: ActiveIndicators): Readback | null {
  const d = preset.drawn;
  if (d.kind === "ma") {
    const i = getMaLines(ind, d.maType as MaKey).findIndex((l) => l.p === d.period && (l.f ?? "chart") === "chart");
    return i < 0 ? null : { where: "price", key: `${d.maType}#${i}` };
  }
  // A switch's one line on the candles, tagged with its name (ChartPane's VWAP). Heikin-Ashi's and Fibonacci's numbers
  // aren't lines Charts draws ("!" in the list).
  if (d.kind === "flag") return ind[d.field] && d.field === "vwap" ? { where: "price", key: d.field } : null;
  if ((d.kind !== "builtin" && d.kind !== "registry") || !preset.iid) return null;
  const base = d.kind === "builtin" ? d.key : d.id;
  // Changed settings (RSI 14 made 21) are another line: nothing to compare with the scan's.
  const inst = getInstances(ind, base).find((i) => i.iid === preset.iid);
  if (!inst || inst.freq || !sameParams(inst.params, d.params ?? {})) return null;
  // The list's line: Charts' key for it, a line worked out from two (Aroon's up − down), or none to read (marks,
  // a number Charts doesn't draw, the cloud).
  const line = preset.line ?? lineOf(preset.name);
  if (!line || line === "marks" || line.startsWith("!") || (line.startsWith("=") && line !== "=up-down")) return null;
  const pane = paneOfInstance(base, preset.iid, ind);
  // On the candles every line of an instance has one tag (`psar#s1`): readable when the indicator draws one line.
  if (!pane) return singleLine(preset.name) ? { where: "price", key: `${base}#${preset.iid}` } : null;
  const group = paneGroups(ind, base).find((g) => g.instances.some((i) => i.iid === preset.iid))!;
  const at = group.instances.findIndex((i) => i.iid === preset.iid);
  // A line drawn without a key (computeLines' l0, or a built-in's one line: RSI, ROC, ATR) is the pane's first.
  if (line === "l0" || (preset.drawn.kind === "builtin" && singleLine(preset.name))) return at === 0 ? { where: pane, key: "first" } : null;
  if (/^l\d+$/.test(line)) return null;
  return { where: pane, key: `${instLinePrefix(at, preset.iid)}${line === "=up-down" ? "up-down" : line}` };
}

/** Whether the list names one line for the function's whole indicator (Parabolic SAR), not several (Keltner's three). */
function singleLine(name: string): boolean {
  const lines = Object.values(catalogEntryOf(name)?.draw?.lines ?? {});
  return lines.length > 0 && new Set(lines.filter((l): l is string => typeof l === "string" && !/^[!=]|^marks$/.test(l))).size === 1 && lines.every((l) => typeof l === "string");
}

const valueAt = (data: DrawnLine["data"] | undefined, time: string | number): number | null => {
  const p = data?.find((x) => x.time === time);
  return p && Number.isFinite(p.value) ? p.value : null;
};

/** Charts' value at one bar of a line it drew, from what the panes reported (ChartPane's onDrawnLines). */
export function chartsValueAt(rb: Readback, drawn: ReadonlyMap<string, DrawnLine[]>, time: string | number): number | null {
  const lines = drawn.get(rb.where);
  if (!lines) return null;
  if (rb.key.endsWith("up-down")) {
    const pre = rb.key.slice(0, -"up-down".length);
    const up = valueAt(lines.find((l) => l.key === `${pre}up`)?.data, time);
    const down = valueAt(lines.find((l) => l.key === `${pre}down`)?.data, time);
    return up === null || down === null ? null : up - down;
  }
  const match = lines.filter((l) => l.key === rb.key);
  return match.length === 1 ? valueAt(match[0].data, time) : null;
}
