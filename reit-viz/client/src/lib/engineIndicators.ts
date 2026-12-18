// The alert engine's own indicators as ordinary Charts indicators (docs/one-indicator-library-plan.md step 3 part 3b):
// every indicator only the engine had (the list's engine-only entries until then) is in Charts' panel under its own
// name and group, with its settings, several copies, W/M, indicator-on-indicator and the research pages' builder, as
// any other. Nothing here computes. Each line is the engine expression for the instance's settings, computed by Go's
// expr.ComputeLine through the Alert indicator's store (viz/alert-series): in this thread when the engine is started
// in it, else by PriceService.ComputeSeries. So the numbers are the ones an alert reads on the same bars, and what the
// bars lack (volume, candles) is refused with the engine's reason, which the panel shows.
//
// The defs come from the list (shared/indicatorCatalog.json):
// - an entry's `draw` says which engine keyword each Charts setting is (the alert hand-off reads conditions into the
//   same settings by it, and stockalert/expr/catalog_draw_test.go holds it to the engine's defaults and keywords);
// - its `panel` how the panel shows them: each setting's label and limits, each line's label, the levels;
// - `priceUnits` whether its lines go on the candles or in a pane.
//
// Tests: scripts/engine-indicators.test.ts.
import { LineSeries, type Time } from "lightweight-charts";
import catalog from "@shared/indicatorCatalog.json";
import { alertSeriesFor } from "@/stock-alerts/viz/alert-series/alert-series";
import type { IndicatorDef, IndicatorParam, OverlayRenderCtx, PaneRenderCtx } from "./indicatorRegistry";
import type { OhlcBar } from "./indicators";

/** [position (-1: keyword only), the engine's default, the engine's keywords…] (viz/condition-indicators DrawSetting). */
type Setting = [number, number | string | boolean, ...string[]];
interface Draw {
  params?: Record<string, Setting>;
  pick?: Record<string, { param: Setting; map: Record<string, number> }>;
  require?: Record<string, Setting>;
  fixedBy?: Record<string, Record<string, number>>;
  lines?: Record<string, string | { param: Setting; map: Record<string, string> }>;
}
/** How the panel shows an engine-drawn indicator. */
interface Panel {
  /** Setting → [label, min, max, step]; a pick's limits come from its choices. In panel order. */
  settings: Record<string, [string, number?, number?, number?]>;
  /** A choice's label by its engine word (a pick) or its number (a setting fixedBy picks a function with). */
  options?: Record<string, Record<string, string>>;
  /** Line → label, in draw order. */
  lines: Record<string, string>;
  /** Levels drawn across the pane. */
  levels?: number[];
}
interface Entry {
  id: string;
  label: string;
  group: string;
  charts?: string[];
  draw?: Draw;
  panel?: Panel;
}
const list = catalog as unknown as { entries: Entry[]; priceUnits: string[] };
const PRICE_UNITS = new Set(list.priceUnits);

/** One value as the condition language writes it: a word quoted, true or false bare. */
const literal = (v: number | string | boolean): string =>
  typeof v === "boolean" ? (v ? "True" : "False") : typeof v === "string" ? `'${v}'` : String(v);
/** A pick's number for an engine value (true / false are the words "true" / "false"). */
const pickNumber = (map: Record<string, number>, v: Setting[1]): number | undefined =>
  Object.entries(map).find(([w]) => w.toLowerCase() === String(v).toLowerCase())?.[1];

/** One line of an engine-drawn indicator: the engine call it draws for given settings. */
export interface EngineLine {
  key: string;
  label: string;
  /** The engine expression at these settings (the instance's, resolved). */
  expr: (p: Record<string, number>) => string;
}

/** An entry's lines: each the function `draw.lines` maps to it (picked by `fixedBy` when several do), with every
 *  setting as its keyword. */
function linesOf(e: Entry, d: Draw, panel: Panel): EngineLine[] {
  return Object.entries(panel.lines).map(([key, label]) => {
    const fns: { fn: string; word?: { kw: string; value: string } }[] = [];
    for (const [fn, l] of Object.entries(d.lines ?? {})) {
      if (l === key) fns.push({ fn });
      else if (typeof l === "object") {
        const w = Object.entries(l.map).find(([, v]) => v === key)?.[0];
        if (w !== undefined) fns.push({ fn, word: { kw: String(l.param[2]), value: w } });
      }
    }
    if (!fns.length) throw new Error(`${e.id}: no engine function draws its line ${key}`);
    return {
      key,
      label,
      expr: (p) => {
        const pick = fns.find(({ fn }) => Object.entries(d.fixedBy?.[fn] ?? {}).every(([k, v]) => p[k] === v)) ?? fns[0];
        const args: string[] = [];
        for (const [k, s] of Object.entries(d.params ?? {})) args.push(`${s[2]}=${literal(p[k] ?? (s[1] as number))}`);
        for (const [k, { param, map }] of Object.entries(d.pick ?? {})) {
          const word = Object.entries(map).find(([, v]) => v === p[k])?.[0];
          const value = word === undefined ? param[1] : typeof param[1] === "boolean" ? word.toLowerCase() === "true" : word;
          args.push(`${param[2]}=${literal(value)}`);
        }
        for (const s of Object.values(d.require ?? {})) args.push(`${s[2]}=${literal(s[1])}`);
        if (pick.word) args.push(`${pick.word.kw}=${literal(pick.word.value)}`);
        return `${pick.fn}(${args.join(", ")})`;
      },
    };
  });
}

/** The panel's settings: numbers with their limits, picks and fixedBy choices as lists. */
function paramsOf(e: Entry, d: Draw, panel: Panel): IndicatorParam[] {
  return Object.entries(panel.settings).map(([key, [label, min, max, step]]): IndicatorParam => {
    const s = d.params?.[key];
    if (s) {
      if (typeof s[1] !== "number" || min === undefined || max === undefined) throw new Error(`${e.id}: ${key} needs a number and limits`);
      return { key, label, default: s[1], min, max, ...(step !== undefined ? { step } : {}) };
    }
    const pk = d.pick?.[key];
    if (pk) {
      const def = pickNumber(pk.map, pk.param[1]);
      if (def === undefined) throw new Error(`${e.id}: ${key}'s default isn't one of its choices`);
      const values = Object.values(pk.map);
      const options = Object.entries(pk.map).map(([w, value]) => ({ value, label: panel.options?.[key]?.[w] ?? w }));
      return { key, label, default: def, min: Math.min(...values), max: Math.max(...values), options };
    }
    // A setting that picks the function (MA Slope's SMA / EMA / HMA): its choices are the numbers fixedBy gives.
    const values = [...new Set(Object.values(d.fixedBy ?? {}).flatMap((f) => (f[key] === undefined ? [] : [f[key]])))].sort((a, b) => a - b);
    if (!values.length) throw new Error(`${e.id}: ${key} is neither a setting nor a choice of the list's draw`);
    return {
      key, label, default: values[0], min: values[0], max: values[values.length - 1],
      options: values.map((value) => ({ value, label: panel.options?.[key]?.[String(value)] ?? String(value) })),
    };
  });
}

const LINE_COLORS = { pane: ["engine_line1", "engine_line2"], price: ["engine_price1", "engine_price2"] } as const;

/** A line's title: its label and the instance's numbers (its words show in the panel). */
const titleOf = (label: string, params: IndicatorParam[], p: Record<string, number>): string => {
  const nums = params.filter((x) => !x.options).map((x) => p[x.key]);
  return nums.length ? `${label} ${nums.join(" ")}` : label;
};

function drawLines(
  ctx: PaneRenderCtx | OverlayRenderCtx,
  bars: OhlcBar[],
  p: Record<string, number>,
  where: "pane" | "price",
  lines: EngineLine[],
  params: IndicatorParam[],
  levels: number[] | undefined,
): void {
  if (!bars.length) return;
  const source = ctx.source ?? { candles: false, volume: false };
  lines.forEach((l, i) => {
    if (ctx.hiddenParts?.has(l.key)) return;
    const r = alertSeriesFor(bars, l.expr(p), source);
    if (r.state !== "ok" || !r.data.length) return;
    const colors = LINE_COLORS[where];
    const s = ctx.chart.addSeries(LineSeries, {
      color: ctx.colors[colors[i % colors.length]],
      lineWidth: 1,
      priceLineVisible: false,
      title: `${titleOf(l.label, params, p)}${ctx.baseLabel}`,
    });
    s.setData(r.data.map((x) => ({ time: x.time as Time, value: x.value })));
    ctx.register(s, l.key);
  });
  if (where === "pane" && levels?.length && "refLine" in ctx) {
    const first = bars[0].time, last = bars[bars.length - 1].time;
    for (const lv of levels) ctx.refLine(lv, ctx.colors.engine_ref, first, last);
  }
}

/** The lines each engine-drawn indicator draws, by its registry id. */
const LINES = new Map<string, EngineLine[]>();

function defOf(e: Entry): IndicatorDef {
  const d = e.draw!, panel = e.panel!;
  const id = e.charts![0].slice("registry:".length);
  const lines = linesOf(e, d, panel);
  const params = paramsOf(e, d, panel);
  // On the candles when every line it draws is in price units, else in a pane (a mix is the list's mistake).
  const drawnFns = Object.entries(d.lines ?? {}).filter(([, l]) => typeof l === "object" || !/^[!=]|^marks$/.test(l)).map(([fn]) => fn);
  const onPrice = drawnFns.filter((fn) => PRICE_UNITS.has(fn)).length;
  if (onPrice && onPrice !== drawnFns.length) throw new Error(`${e.id}: some of its lines are in price units and some aren't`);
  const where = onPrice ? "price" : "pane";
  LINES.set(id, lines);
  return {
    id,
    label: e.label,
    category: e.group,
    renderTarget: where === "price" ? "overlay" : "pane",
    ownCandles: true,
    params,
    outputs: lines.map(({ key, label }) => ({ key, label })),
    ...(lines.length > 1 ? { components: lines.map(({ key, label }, i) => ({ key, label, colorKey: LINE_COLORS[where][i % 2] })) } : {}),
    colorKeys: [...LINE_COLORS[where].slice(0, Math.max(1, Math.min(2, lines.length))), ...(where === "pane" && panel.levels?.length ? ["engine_ref"] : [])],
    ...(where === "price"
      ? { renderOverlay: (ctx, bars, p) => drawLines(ctx, bars, p, "price", lines, params, undefined) }
      : { renderPane: (ctx, bars, p) => drawLines(ctx, bars, p, "pane", lines, params, panel.levels) }),
  };
}

/** Every indicator Charts draws from the engine alone, from the list. */
export const ENGINE_INDICATORS: IndicatorDef[] = list.entries
  .filter((e) => e.panel && e.draw && e.charts?.[0]?.startsWith("registry:"))
  .map(defOf);

/** An engine-drawn indicator's lines (for the panel's note and the tests); undefined for any other indicator. */
export function engineLinesOf(id: string): readonly EngineLine[] | undefined {
  return LINES.get(id);
}
