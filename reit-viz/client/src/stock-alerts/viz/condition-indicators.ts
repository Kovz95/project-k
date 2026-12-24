// An alert's conditions → the indicators viz's Charts draws for them (merge plan P7), for "Open in Charts" from the
// alert pages and for the scan view. What is carried, how, and which line each engine function reads all come from
// the indicator list (shared/indicatorCatalog.json, `draw`; reit-viz/docs/indicator-set-parity-plan.md §5 step 5):
// only an entry the list calls `same` is drawn, at the settings the engine reads from the expression, defaults
// included (stockalert/expr/catalog_draw_test.go reads every one the engine's way). What Charts can't draw as its own
// (engine-only, differs, unchecked, settings its panel doesn't take, another series as input) is drawn as the Alert
// indicator, the engine's own numbers on Charts' bars (step 6): the call as the alert wrote it, on the candles when it
// is in price units (the list's priceUnits). What even that can't draw is named in `omitted`, so the hand-off says what
// it left out. The alert app's own HARSI (harsi_*) is drawn as Charts' "HARSI (alert
// version)", a copy of the engine's; Charts' own HARSI is computed differently, and is what harsi_charts_* reads.
// A workbook valuation (valuation(key='…'), docs/valuation-alerts-and-lists-plan.md V3) is never an engine line: a
// chart's bars carry no valuation inputs. Its keys are in `valuations`, and Open in Charts opens each as the
// workbook's own metric; a statistic over one (its z-score, its average) is named in `omitted`.

import catalog from "@shared/indicatorCatalog.json";
import type { HandoffFlag, HandoffFreq, HandoffIndicator } from "@/lib/chartIndicatorHandoff";
import { MA_KEYS } from "@/components/ChartPane";
import { ALERT_EXPR_ID, ALERT_EXPR_PRICE_ID, getIndicatorDef } from "@/lib/indicatorRegistry";
import { BUILTIN_INSTANCE_DEFS } from "@/lib/indicatorInstances";
import { HARSI_ALERT_MA_TYPES } from "@/lib/harsiAlert";

export interface ConditionIndicators {
  indicators: HandoffIndicator[];
  /** Indicators in the conditions that Charts doesn't draw at all, e.g. ["PRICE_ABOVE"]. */
  omitted: string[];
  /** The expressions drawn as Alert indicators (the engine's numbers), e.g. ["mfi(14)"]. */
  engine: string[];
  /** The valuation keys the conditions read (["p_ffo_fy1"]): Charts draws each as the workbook's metric. Only when
   *  there are any. */
  valuations?: string[];
}

/** The engine's valuation function: a workbook series, which a chart's bars don't carry. */
export const VALUATION_FUNCTION = "valuation";
const READS_VALUATION = /\bvaluation\s*\(/i;

/** The valuation keys conditions read (`valuation(key='p_ffo_fy1')`, `valuation('p_ffo_fy1')`), sorted. */
export function valuationKeysIn(conditions: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const c of conditions) {
    for (const m of c.matchAll(/\bvaluation\s*\(\s*(?:key\s*=\s*)?['"]?([a-z0-9_]+)['"]?\s*[,)]/gi)) keys.add(m[1].toLowerCase());
  }
  return [...keys].sort();
}

const MA_SET = new Set<string>(MA_KEYS);
const num = (s: string | undefined, d: number) => {
  const n = Number(s);
  return s !== undefined && Number.isFinite(n) && n > 0 ? n : d;
};

/** The bars an alert runs on, as a Charts indicator frequency. */
export function timeframeFreq(timeframe: string | undefined): HandoffFreq | undefined {
  if (timeframe === "1wk" || timeframe === "weekly") return "weekly";
  if (timeframe === "1mo" || timeframe === "monthly") return "monthly";
  return undefined;
}

// ── The indicator list ──────────────────────────────────────────────────────

/** One setting: [its position in the call (-1: keyword only), the engine's default, the engine's keywords…]. */
export type DrawSetting = [number, number | string, ...string[]];
/** Where the engine reads each of the Charts indicator's settings. */
export interface DrawSettings {
  /** Charts setting → where the engine reads it. */
  params?: Record<string, DrawSetting>;
  /** A Charts setting picked by a string: MA Slope's type is its place in lib/maEngine MA_TYPES. A string not in the
   *  map isn't drawn. */
  pick?: Record<string, { param: DrawSetting; map: Record<string, number> }>;
  /** Charts settings the engine has no counterpart for, at the value that gives the engine's numbers. */
  fixed?: Record<string, number>;
  /** Charts setting → factor (the engine's 0.05 is Charts' 5 %). */
  scale?: Record<string, number>;
  /** What Charts can only draw at one value, the engine's default (FRAMA's price is HL2). */
  require?: Record<string, DrawSetting>;
  /** An engine setting that must equal one of Charts' (TTM Squeeze has one length: the engine's Keltner length, 20
   *  when not given, must be its Bollinger length). */
  equal?: Record<string, { param: DrawSetting; to: string }>;
}
/** One of a Charts indicator's input choices (Indicator Response's Input): the Charts indicator the engine's input is
 *  drawn as ("Close": the close), which of its settings is the choice's length, the values the others must have, and
 *  the line it must be. */
export interface DrawSourceChoice {
  value: number;
  charts: string;
  period?: string;
  same?: Record<string, number>;
  line?: string;
}
/** How the hand-off reads an engine expression into the entry's Charts indicator (its first `charts` key). */
export interface DrawSpec extends DrawSettings {
  /** The series the function reads must be the close: `input=`, or at this position too (0). */
  input?: number;
  /** The series the function reads, as one of the Charts indicator's input choices: where the engine reads it, the
   *  Charts settings the choice and its length go in, and the choices. Another series isn't drawn. */
  source?: { param: string; period: string; at: DrawSetting; from: DrawSourceChoice[] };
  /** A Charts setting fixed by which function it is (Indicator Response's Plot). */
  fixedBy?: Record<string, Record<string, number>>;
  /** Charts draws it as a switch (VWAP over 20 bars, which `require` holds; Heikin-Ashi with its smoothing, from
   *  `params` and `pick`). */
  flag?: HandoffFlag;
  /** One function's own settings, in place of all the entry's (slow_stoch_k on the Stochastic). */
  byFunction?: Record<string, DrawSettings>;
  /** Code for what the settings alone don't say (lib below). */
  reader?: "statistic" | "harsiAlert" | "ichimoku";
  /** Engine function → Charts' line (computeLines' key), "=<derived>", "marks" (drawn as marks, colours or levels:
   *  no one line), or "!<why>" (Charts draws the indicator, but not this number as the engine reads it). A line picked
   *  by a keyword (`bbands(type='lower')`) is `{ param, map }`. */
  lines?: Record<string, string | { param: DrawSetting; map: Record<string, string> }>;
}
export interface CatalogEntry {
  id: string;
  label: string;
  group: string;
  engine?: string[];
  charts?: string[];
  status: string;
  note?: string;
  draw?: DrawSpec;
}
export const CATALOG: readonly CatalogEntry[] = (catalog as unknown as { entries: CatalogEntry[] }).entries;
/** The engine functions in price units (the list's priceUnits, held to expr.PaneFor by indicator_catalog_test.go). */
export const PRICE_UNITS: ReadonlySet<string> = new Set((catalog as unknown as { priceUnits: string[] }).priceUnits);
/** The engine's own aliases (expr/evaluator.go indicatorAliases). */
export const ENGINE_ALIASES: Readonly<Record<string, string>> = { bb: "bbands", psar: "sar", harsi: "harsi_flip" };
const BY_ENGINE = new Map(CATALOG.flatMap((e) => (e.engine ?? []).map((f) => [f, e] as const)));

/** The list's entry for an engine function (aliases followed). */
export function catalogEntryOf(fn: string): CatalogEntry | undefined {
  return BY_ENGINE.get(ENGINE_ALIASES[fn] ?? fn);
}
const readerFunctions = (reader: DrawSpec["reader"]): ReadonlySet<string> =>
  new Set(CATALOG.filter((e) => e.draw?.reader === reader).flatMap((e) => e.engine ?? []));
/** The statistics the engine computes as Charts does (since 2026-12-15). */
export const STATISTIC_FUNCTIONS = readerFunctions("statistic");
/** The engine's own HARSI functions (`harsi` is harsi_flip's alias). */
export const HARSI_ALERT_FUNCTIONS: ReadonlySet<string> = new Set([...readerFunctions("harsiAlert"), "harsi"]);
/** The engine's Ichimoku functions (indicator/ichimoku.go). */
export const ICHIMOKU_FUNCTIONS = readerFunctions("ichimoku");

/** Which of Charts' lines an engine function is, as the list says (see DrawSpec.lines); undefined when the list has
 *  no draw for it. A line a keyword picks needs the call; without one it is undefined. */
export function lineOf(fn: string, call?: { positional: string[]; named: Record<string, string> }): string | undefined {
  const name = ENGINE_ALIASES[fn] ?? fn;
  const l = catalogEntryOf(name)?.draw?.lines?.[name];
  if (l === undefined || typeof l === "string") return l;
  if (!call) return undefined;
  const v = String(settingOf(call, l.param)).toLowerCase();
  return Object.entries(l.map).find(([k]) => k.toLowerCase() === v)?.[1];
}

// ── Reading a condition ─────────────────────────────────────────────────────

interface Call {
  name: string;
  positional: string[];
  named: Record<string, string>;
  /** The `_weekly` on `ema(20)_weekly[-1]`. */
  timeframe?: string;
  /** The call as the condition wrote it, without its `_weekly` (`mfi(14)`; a bare name is `td_combo()`). */
  text?: string;
}

/** The value the engine reads for one setting: its first keyword given, else its position, else its default. A
 *  leading `df` (`KAMA(df, length=20)`, Add Alert's form) isn't a position. */
function settingOf(c: Pick<Call, "positional" | "named">, s: DrawSetting): string | number {
  const [pos, def, ...keywords] = s;
  for (const k of keywords) {
    const v = c.named[k.toLowerCase()];
    if (v !== undefined) return v;
  }
  const args = c.positional[0] === "df" ? c.positional.slice(1) : c.positional;
  return pos >= 0 && args[pos] !== undefined ? args[pos] : def;
}
const sameValue = (got: string | number, want: string | number) =>
  typeof want === "number" ? Number(got) === want : String(got).toLowerCase() === want.toLowerCase();
/** A series given as an argument (`rsi(14)`, `close`), not a number. */
const isSeries = (a: string | undefined) => a !== undefined && /^[a-z]/.test(a) && a !== "df";

/** Whether Charts' panel takes these settings: each one it has, within its limits, whole unless it steps in fractions. */
function chartsTakes(kind: string, key: string, params: Record<string, number>, scaled: Record<string, number>): boolean {
  const specs: { key: string; default: number; min?: number; max?: number; step?: number }[] | undefined =
    kind === "registry" ? getIndicatorDef(key)?.params : kind === "builtin" ? BUILTIN_INSTANCE_DEFS[key]?.params : undefined;
  if (!specs) return false;
  return Object.entries(params).every(([k, v]) => {
    const p = specs.find((x) => x.key === k);
    if (!p || !Number.isFinite(v) || (p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max)) return false;
    const fractional = !!scaled[k] || !Number.isInteger(p.step ?? 1) || !Number.isInteger(p.default);
    return fractional || Number.isInteger(v);
  });
}

/** The entry's Charts indicator at the settings the engine reads from the call, or why it can't be drawn. */
function drawFrom(c: Call, e: CatalogEntry, d: DrawSpec): HandoffIndicator | string {
  const label = e.label;
  if (d.reader === "harsiAlert") return harsiAlertOf(c);
  if (d.reader === "ichimoku") return ichimokuOf(c);
  if (d.input !== undefined) {
    const input = c.named.input ?? (d.input === 0 && isSeries(c.positional[0]) ? c.positional[0] : undefined);
    if (input !== undefined && input !== "close") return `${label} of another series`;
  }
  const params: Record<string, number> = {};
  if (d.source) {
    const choice = sourceOf(String(settingOf(c, d.source.at)), d.source.from);
    if (!choice) return `${label} of a series Charts' Input doesn't offer`;
    params[d.source.param] = choice.value;
    if (choice.period !== undefined) params[d.source.period] = choice.period;
  }
  for (const [k, s] of Object.entries(d.params ?? {})) {
    // Read as written, not defaulted when odd: the engine would run a 0 or a fraction its own way.
    const v = Number(settingOf(c, s));
    const f = d.scale?.[k];
    params[k] = f ? Math.round(v * f * 1e4) / 1e4 : v;
  }
  for (const [k, { param, map }] of Object.entries(d.pick ?? {})) {
    const v = String(settingOf(c, param)).toLowerCase();
    const hit = Object.entries(map).find(([name]) => name.toLowerCase() === v);
    if (!hit) return `${label} with its own settings`;
    params[k] = hit[1];
  }
  for (const s of Object.values(d.require ?? {})) {
    if (!sameValue(settingOf(c, s), s[1])) return d.flag ? `${label} at other settings (Charts' is a switch at fixed ones)` : `${label} with its own settings`;
  }
  for (const { param, to } of Object.values(d.equal ?? {})) {
    if (Number(settingOf(c, param)) !== params[to]) return `${label} with its own settings`;
  }
  if ((d.reader === "statistic" && c.name === "percent_rank") || c.name === "percentile") {
    const given = (v: string | undefined, dflt: number) => (v === undefined ? dflt : Number(v));
    const smoothed = (len: string | undefined, kind: string | undefined, dflt: number) => given(len, dflt) >= 2 && !!kind && kind !== "none";
    if (smoothed(c.named.smooth, c.named.smooth_type, 0) || smoothed(c.named.output_smooth_len, c.named.output_smooth, 3)) return `${label}, smoothed`;
  }
  if (d.flag) return { kind: "flag", field: d.flag, ...(Object.keys(params).length ? { params } : {}) };
  const [kind, key] = (e.charts?.[0] ?? "").split(":");
  if (kind === "ma") {
    const period = params.period;
    return MA_SET.has(key) && Number.isInteger(period) && period >= 1 ? { kind: "ma", maType: key, period } : `${label} at settings Charts' panel doesn't take`;
  }
  if (kind !== "builtin" && kind !== "registry") return label;
  if (!chartsTakes(kind, key, params, d.scale ?? {})) return `${label} at settings Charts' panel doesn't take`;
  const all = { ...params, ...(d.fixed ?? {}), ...(d.fixedBy?.[ENGINE_ALIASES[c.name] ?? c.name] ?? {}) };
  return kind === "builtin" ? { kind: "builtin", key: key as Extract<HandoffIndicator, { kind: "builtin" }>["key"], params: all } : { kind: "registry", id: key, params: all };
}

/** Which of the Charts indicator's input choices a series is (`harsi_rsi(14)` → RSI, length 14): the close, or the
 *  Charts indicator the hand-off draws it as, at the choice's settings and line. Read as written: a series with an
 *  index of its own (`rsi(14)[-2]`) or another timeframe's isn't one. */
function sourceOf(arg: string, from: DrawSourceChoice[]): { value: number; period?: number } | undefined {
  const a = arg.trim().toLowerCase().replace(/\[\s*-1\s*\]$/, "");
  if (a === "close") {
    const f = from.find((x) => x.charts === "Close");
    return f && { value: f.value };
  }
  const m = /^([a-z_][a-z0-9_]*)(\(.*\))?$/.exec(a);
  if (!m) return undefined;
  const call = callsIn(m[2] ? a : `${a}()`)[0];
  if (!call || call.name !== m[1] || call.timeframe) return undefined;
  const d = drawn(call);
  if (typeof d === "string" || (d.kind !== "builtin" && d.kind !== "registry")) return undefined;
  const key = d.kind === "builtin" ? `builtin:${d.key}` : `registry:${d.id}`;
  const line = lineOf(call.name, call);
  for (const f of from) {
    if (f.charts !== key || (f.line !== undefined && f.line !== line)) continue;
    if (!Object.entries(f.same ?? {}).every(([k, v]) => d.params[k] === v)) continue;
    const period = f.period === undefined ? undefined : d.params[f.period];
    return { value: f.value, ...(period !== undefined ? { period } : {}) };
  }
  return undefined;
}

/** Split "14, input=obv(), 3" at its top-level commas. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Every function call in a (lower-case) condition, the ones inside other calls too. `src`: the condition as written
 *  (the same length), for each call's text. */
function callsIn(s: string, src: string = s): Call[] {
  const out: Call[] = [];
  const re = /\b([a-z_][a-z0-9_]*)\(/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[1] === "and" || m[1] === "or" || m[1] === "not") continue;
    let depth = 1, end = re.lastIndex;
    for (; end < s.length && depth > 0; end++) depth += s[end] === "(" ? 1 : s[end] === ")" ? -1 : 0;
    const call: Call = { name: m[1], positional: [], named: {}, timeframe: /^_(hourly|daily|weekly|monthly)\b/.exec(s.slice(end))?.[1], text: src.slice(m.index, end) };
    for (const a of splitArgs(s.slice(re.lastIndex, end - 1))) {
      const kw = /^([a-z0-9_]+)\s*=\s*(.*)$/.exec(a);
      if (kw) call.named[kw[1]] = kw[2].replace(/["']/g, "");
      else call.positional.push(a.replace(/["']/g, ""));
    }
    out.push(call);
  }
  // A bare name the engine knows is the call at its defaults: Add Alert writes TD Combo as `td_combo[-1] == 13`. Not
  // inside a string, not a keyword (`lookback=`), not a keyword's value (`type=line`).
  const bare = s.replace(/'[^']*'|"[^"]*"/g, "''");
  for (const m of bare.matchAll(/(?<!(?:^|[^=!<>])=\s*)\b([a-z_][a-z0-9_]*)\b(?!\s*\()(?!\s*=(?!=))/g)) {
    const tf = /^(.+?)_(hourly|daily|weekly|monthly)$/.exec(m[1]);
    const name = tf && !catalogEntryOf(m[1]) ? tf[1] : m[1];
    if (catalogEntryOf(name)) out.push({ name, positional: [], named: {}, text: `${name}()`, ...(tf && name !== m[1] ? { timeframe: tf[2] } : {}) });
  }
  return out;
}

/** Functions of another series: what they read is drawn, and they have no line of their own to name. */
const TRANSFORMS = new Set([
  "crossover", "crossunder", "cross", "rising", "falling", "change", "highest", "lowest", "slope", "bars_since", "streak",
  "gap", "gap_pct", "converging", "bars_to_cross", "relative_gap",
]);

/** The ones that read the leading spans: drawn `displacement` bars ahead only with `visual=True`. */
const ICHIMOKU_SPANS = new Set(["ichimoku_span_a", "ichimoku_span_b", "ichimoku_cloud_top", "ichimoku_cloud_bottom", "ichimoku_cloud_signal"]);

/** Ichimoku at the engine's settings, read as the engine reads them, with its spans drawn where the engine reads them.
 *  The engine takes a span on the bar it is worked out for, or, with `visual=True` (every cloud condition Add Alert
 *  writes), `displacement` bars later, where a chart draws it. Charts draws the spans `displacement` bars ahead, so
 *  an unshifted span is drawn with a displacement of 0. Each function reads only its own keywords (the Tenkan
 *  `periods`, not `conversion_periods`; Span B `periods`, not `span_b_periods`); the others it ignores, and so does
 *  this. A number given by position, or a keyword it doesn't know, leaves the engine's line. */
function ichimokuOf(c: Call): HandoffIndicator | string {
  const title = c.name.toUpperCase();
  const known = new Set(["periods", "conversion_periods", "base_periods", "span_b_periods", "displacement", "visual"]);
  if (c.positional.length || !Object.keys(c.named).every((k) => known.has(k))) return title;
  // Read as written, not defaulted when odd: a displacement of 0 is a real one.
  const given = (k: string, d: number) => (c.named[k] === undefined ? d : Number(c.named[k]));
  const visual = /^true$/i.test(c.named.visual ?? "");
  const displacement = given("displacement", 26);
  const params = {
    conv: c.name === "ichimoku_conversion" ? given("periods", 9) : given("conversion_periods", 9),
    base: c.name === "ichimoku_base" ? given("periods", 26) : given("base_periods", 26),
    spanB: c.name === "ichimoku_span_b" ? given("periods", 52) : given("span_b_periods", 52),
    displacement: ICHIMOKU_SPANS.has(c.name) && !visual ? 0 : displacement,
  };
  const def = getIndicatorDef("ichimoku");
  const ok = !!def && Number.isInteger(displacement) && displacement >= 0 && Object.entries(params).every(([k, v]) => {
    const p = def.params.find((x) => x.key === k);
    return !!p && Number.isInteger(v) && v >= p.min && v <= p.max;
  });
  return ok ? { kind: "registry", id: "ichimoku", params } : "Ichimoku at settings Charts' panel doesn't take";
}

/** The engine's own HARSI as Charts' "HARSI (alert version)" at the engine's settings, or why it isn't drawn. Read as
 *  the parser reads them (expr/parser.go): `period` wins over `timeperiod`; harsi_flip, harsi_open, harsi_high and
 *  harsi_low take the RSI length and the smoothing positionally, harsi_close and harsi_rsi only the length (a second number is dropped, so the smoothing is
 *  1), and harsi_ma's first number is its MA's length, the RSI's being harsi_period. Every setting is spelled out, so
 *  a condition on the close and one on its MA at the same lengths share a pane. */
function harsiAlertOf(c: Call): HandoffIndicator | string {
  const label = "HARSI (alert version)";
  // Read as written, not defaulted when odd: the engine would run a 0 its own way.
  const given = (v: string | undefined, d: number) => (v === undefined ? d : Number(v));
  const isMa = c.name === "harsi_ma";
  const isFlip = c.name === "harsi_flip" || c.name === "harsi" || /^harsi_(open|high|low)$/.test(c.name);
  const rsiLength = given(isMa ? c.named.harsi_period : c.named.period ?? c.positional[0] ?? c.named.timeperiod, 14);
  const smoothing = given(isFlip ? c.positional[1] ?? c.named.smoothing : c.named.smoothing, 1);
  const maType = isMa ? (c.named.ma_type ?? "EMA").toUpperCase() : "EMA";
  const maPeriod = isMa ? given(c.named.period ?? c.positional[0], 9) : 9;
  const typeAt = (HARSI_ALERT_MA_TYPES as readonly string[]).indexOf(maType);
  if (typeAt < 0) return `${label} with a ${maType} average`;
  const params = { rsiLength, smoothing, maType: typeAt, maPeriod };
  const def = getIndicatorDef("harsialert");
  const ok = !!def && Object.entries(params).every(([k, v]) => {
    const p = def.params.find((x) => x.key === k);
    return !!p && Number.isInteger(v) && v >= p.min && v <= p.max;
  });
  return ok ? { kind: "registry", id: "harsialert", params } : `${label} at settings Charts' panel doesn't take`;
}

/** What Charts draws for one function, or the name to say wasn't drawn: only an entry the list calls `same` (with
 *  `anyStatus`, any entry with a Charts side: the fixture draws a `differs` one to show it differs). */
function drawn(c: Call, anyStatus = false): HandoffIndicator | string {
  const e = catalogEntryOf(c.name);
  if (!e?.draw || !(e.status === "same" || anyStatus)) return !e && c.name.startsWith("harsi") ? "HARSI" : c.name.toUpperCase();
  // A function with settings of its own (slow_stoch_k on the Stochastic) reads only those.
  const own = e.draw.byFunction?.[ENGINE_ALIASES[c.name] ?? c.name];
  if (!own) return drawFrom(c, e, e.draw);
  const { input, source, reader, lines, fixedBy, flag } = e.draw;
  return drawFrom(c, e, { input, source, reader, lines, fixedBy, flag, ...own });
}

// ── An alert's conditions ───────────────────────────────────────────────────

/** One indicator a condition reads: the engine function, and what Charts draws for it (a name when nothing). */
export interface ConditionCall {
  name: string;
  /** The `_weekly` on `ema(20)_weekly[-1]`. */
  timeframe?: string;
  drawn: HandoffIndicator | string;
  /** Which of the drawn indicator's lines the function reads (lineOf). */
  line?: string;
  /** The engine expression for it, when the engine can draw it alone: Open in Charts draws it as the Alert indicator
   *  where Charts can't draw it as its own (`drawn` a name) or doesn't plot the number it reads (`line` "!…"). */
  engine?: string;
  /** It reads a workbook valuation (valuation() itself, or a statistic over one): never an engine line on a chart. */
  valuation?: true;
}

/** A `!` line about where the total starts, not a number Charts leaves out: on all of Charts' bars the engine's OBV
 *  starts where Charts' does, so its line would repeat Charts' own. */
const SAME_ON_CHARTS_BARS: ReadonlySet<string> = new Set(["obv"]);

/** The longest expression the engine computes (compute_series.go maxComputeExprLen). */
const MAX_ENGINE_EXPR = 400;

/** The call as the engine computes it alone, or undefined: one holding another timeframe's operand (`_weekly` inside)
 *  would read the price database's bars, which the engine refuses on a chart's. */
function engineExpr(c: Call): string | undefined {
  const t = c.text?.trim();
  if (!t || t.length > MAX_ENGINE_EXPR || /_(hourly|daily|weekly|monthly)\b/i.test(t)) return undefined;
  return t;
}

const callDrawing = (c: Call, anyStatus = false): ConditionCall => {
  const line = lineOf(c.name, c);
  const valuation = c.name === VALUATION_FUNCTION || READS_VALUATION.test(c.text ?? "");
  const engine = valuation ? undefined : engineExpr(c);
  return {
    name: c.name,
    ...(c.timeframe ? { timeframe: c.timeframe } : {}),
    drawn: drawn(c, anyStatus),
    ...(line !== undefined ? { line } : {}),
    ...(engine ? { engine } : {}),
    ...(valuation ? { valuation: true as const } : {}),
  };
};

/** The Alert indicator for an engine expression: on the candles when the function is in price units. */
export function alertIndicatorFor(name: string, expr: string): HandoffIndicator {
  const id = PRICE_UNITS.has(ENGINE_ALIASES[name] ?? name) ? ALERT_EXPR_PRICE_ID : ALERT_EXPR_ID;
  return { kind: "registry", id, params: {}, text: { expr } };
}

/** One engine operand (`bbands(20, 2, type='lower')`): its Charts indicator and line, at any status the list has a
 *  draw for (scripts/indicator-parity-fixture.ts draws a `differs` entry too, to show where it differs). */
export function operandDrawing(expr: string): ConditionCall | undefined {
  const e = expr.trim().toLowerCase();
  // A bare name (`tdst_resistance`) is the call at its defaults.
  const c = callsIn(/^[a-z_][a-z0-9_]*$/.test(e) ? `${e}()` : e).find((x) => !TRANSFORMS.has(x.name));
  return c && callDrawing(c, true);
}

/** Every indicator one condition reads (transforms left out, the shorthand forms spelled out). */
export function conditionCalls(raw: string): ConditionCall[] {
  const src = raw.trim();
  const lower = src.toLowerCase();
  if (!lower) return [];
  // The shorthand forms (stockalert/expr/catalog.go): MACD is 12/26/9, the bands 20 / 2.
  if (/^macd_(bullish_crossover|bearish_crossover|histogram_positive)\b/.test(lower)) {
    return [{ name: "macd", drawn: { kind: "builtin", key: "macd", params: { fast: 12, slow: 26, signal: 9 } } }];
  }
  if (/^price_(above_upper|below_lower)_band\b/.test(lower)) {
    return [{ name: "bbands", drawn: { kind: "builtin", key: "bollinger", params: { period: 20, mult: 2 } }, line: lower.includes("upper") ? "upper" : "lower" }];
  }
  const ma = (type: string, period: number): ConditionCall => {
    const t = type.toLowerCase();
    if (MA_SET.has(t)) return { name: t, drawn: { kind: "ma", maType: t, period }, line: "ma" };
    // Another average the engine has (RMA, TRIMA, VWMA…), as the list draws it: Charts' own since one-indicator-library
    // step 3 part 3b.
    const c = callsIn(`${t}(${period})`)[0];
    return c ? callDrawing(c) : { name: t, drawn: t.toUpperCase() };
  };
  // "price_above_ma: 200 (SMA)", "price_near_ma: 50 within 2 (EMA)", "ma_crossover: 50 > 200"
  const price = /^price_(?:above|below|cross_above|cross_below|near)_ma:\s*(\d+)\s*(?:within\s*[\d.]+\s*)?(?:\(\s*(\w+)\s*\))?/.exec(lower);
  if (price) return [ma(price[2] ?? "sma", num(price[1], 200))];
  const cross = /^ma_cross(?:over|under):\s*(\d+)\s*[<>]\s*(\d+)\s*(?:\(\s*(\w+)\s*\))?/.exec(lower);
  if (cross) return [ma(cross[3] ?? "sma", num(cross[1], 50)), ma(cross[3] ?? "sma", num(cross[2], 200))];
  const rsi = /^rsi_(oversold|overbought)\b(?:.*\((\d+)\))?/.exec(lower);
  if (rsi) return [{ name: "rsi", drawn: { kind: "builtin", key: "rsi", params: { period: num(rsi[2], 14) } }, line: "rsi" }];

  // Each call's text from the condition as written (the same length: conditions are ASCII).
  const calls = callsIn(lower, src.length === lower.length ? src : lower);
  if (calls.length) return calls.filter((c) => !TRANSFORMS.has(c.name)).map((c) => callDrawing(c));
  const name = /^([a-z_]+?)(?:_(?:hourly|daily|weekly|monthly))?(?:\(|:|\[|\s|$)/.exec(lower)?.[1];
  return name && !["close", "open", "high", "low", "volume"].includes(name) ? [{ name, drawn: name.toUpperCase() }] : [];
}

export function conditionIndicators(conditions: string[], timeframe?: string): ConditionIndicators {
  const out: HandoffIndicator[] = [];
  const omitted = new Set<string>();
  const engine = new Set<string>();
  const add = (d: HandoffIndicator, tf: string | undefined = timeframe) => {
    const freq = timeframeFreq(tf);
    const withFreq = freq ? { ...d, freq } : d;
    const key = JSON.stringify(withFreq);
    if (!out.some((x) => JSON.stringify(x) === key)) out.push(withFreq);
  };
  for (const raw of conditions) {
    for (const c of conditionCalls(raw)) {
      if (c.valuation) {
        // The workbook's metric (`valuations`), never an engine line: what a statistic over it reads isn't drawn.
        if (c.name !== VALUATION_FUNCTION) omitted.add(`${catalogEntryOf(c.name)?.label ?? c.name.toUpperCase()} of the valuation`);
        continue;
      }
      const freq = timeframeFreq(c.timeframe ?? timeframe);
      // Charts' own, or why not. A switch (VWAP) draws on the chart's own bars: it has no weekly or monthly form.
      const notOwn = typeof c.drawn === "string" ? c.drawn
        : c.drawn.kind === "flag" && freq ? `${catalogEntryOf(c.name)?.label ?? c.name.toUpperCase()} on ${freq} bars`
          : null;
      if (typeof c.drawn !== "string" && notOwn === null) add(c.drawn, c.timeframe ?? timeframe);
      // The engine's own line where Charts' isn't it, or doesn't plot the number the condition reads.
      if (notOwn !== null || (c.line?.startsWith("!") && !SAME_ON_CHARTS_BARS.has(c.name))) {
        if (c.engine) {
          add(alertIndicatorFor(c.name, c.engine), c.timeframe ?? timeframe);
          engine.add(c.engine);
        } else if (notOwn !== null) omitted.add(notOwn);
      }
    }
  }
  const valuations = valuationKeysIn(conditions);
  return { indicators: out, omitted: [...omitted], engine: [...engine], ...(valuations.length ? { valuations } : {}) };
}
