// The one translation table between viz's conditions (MTF Setups, the Stock
// Screener) and the alert engine's expressions (stockalert/expr).
// Plan: reit-viz/docs/alerts-research-setups-overlap-plan.md, step 1.
//
// Rules:
//   - A condition is carried only when both engines give the same answer. The
//     answers are compared bar by bar, on the bars an alert really loads, by
//     scripts/condition-bridge.test.ts (viz's side) and
//     stockalert/expr/viz_parity_test.go (the alert engine's side). Both read
//     stockalert/expr/testdata/viz_parity.json, written by
//     scripts/condition-bridge-fixture.ts.
//   - A condition that isn't carried says why (`reason`), and the page shows it.
//   - No page or .tsx imports here: the tests and the screeners both load it.

import { MTF_CONDITIONS, OHLC_FAMILIES, type ConditionDef } from "@/lib/mtfConditions";
import type { Timeframe } from "@/lib/mtfData";

export type AlertTimeframe = "1h" | "1d" | "1wk" | "1mo";

export const TF_TO_ALERT: Record<Timeframe, AlertTimeframe> = { H: "1h", D: "1d", W: "1wk", M: "1mo" };
/** An alert timeframe as Setups' letter; reads the spellings the alert rows use too. */
export function tfOfAlert(timeframe: string | null | undefined): Timeframe | null {
  switch ((timeframe ?? "").trim().toLowerCase()) {
    case "1h": case "hourly": case "60m": return "H";
    case "1d": case "daily": return "D";
    case "1wk": case "weekly": return "W";
    case "1mo": case "monthly": return "M";
    default: return null;
  }
}
const TF_WORD: Record<Timeframe, string> = { H: "hourly", D: "daily", W: "weekly", M: "monthly" };
/** Finest first. */
const TF_ORDER: Timeframe[] = ["H", "D", "W", "M"];

/**
 * Bars an alert has loaded when it reads each timeframe, at the least
 * (apps/scheduler/internal/handler/common.go, alert/checker.go): hourly 90
 * days, daily 365, weekly 2000 days (260 bars when it's the second timeframe),
 * monthly all there is (the database starts in March 2021).
 */
export const ALERT_BARS: Record<Timeframe, number> = { H: 380, D: 248, W: 258, M: 66 };

export interface CarriedCondition {
  expression: string;
  label: string;
}
export interface LeftOut {
  label: string;
  reason: string;
}
export type BridgeResult = ({ ok: true } & CarriedCondition) | ({ ok: false } & LeftOut);
export const isCarried = (r: BridgeResult): r is { ok: true } & CarriedCondition => r.ok;

// ── viz → alert ─────────────────────────────────────────────────────────────

interface Entry {
  /** The alert expression on the alert's own timeframe. */
  expression: string;
  /** Bars needed before the two engines agree: the window, plus the settling time of a recursive average. */
  bars: number;
}

/** The alert engine's moving average for a viz type, on a page that has the bars (FRAMA and T3 read highs and lows).
 *  KAMA is written `length=` (until 2026-12-15 parser.go dropped its positional period). */
function maOperand(type: string, period: number): { op: string; bars: number } | null {
  switch (type) {
    case "SMA": case "WMA": case "ALMA": case "LSMA":
      return { op: `${type.toLowerCase()}(${period})`, bars: period };
    case "HMA":
      return { op: `hma(${period})`, bars: period + Math.ceil(Math.sqrt(period)) };
    case "SLSMA":
      return { op: `slsma(${period})`, bars: 2 * period };
    case "EMA":
      return { op: `ema(${period})`, bars: Math.round(3.2 * period) };
    case "DEMA":
      return { op: `dema(${period})`, bars: 4 * period };
    case "TEMA":
      return { op: `tema(${period})`, bars: Math.round(4.9 * period) };
    case "KAMA":
      return { op: `kama(length=${period})`, bars: Math.round(4.5 * period) };
    case "T3":
      // TA-Lib's T3 starts at bar 6×(period−1); its six chained averages settle by about 7×period.
      return { op: `t3(${period})`, bars: 7 * period };
    case "FRAMA":
      // Adaptive, so how long its start lingers depends on the prices: 4.6×period on the bridge's three sets gave the
      // error the EMA has at its 3.2×period.
      return { op: `frama(${period})`, bars: Math.round(4.6 * period) };
    default:
      return null;
  }
}

/** FRAMA and T3 read the bars' highs and lows in the alert engine, so a page that has only closes can't carry them. */
export const NEEDS_BARS = new Set(["FRAMA", "T3"]);

/**
 * An indicator of the close, as an alert operand (without its `[-1]`) and the
 * bars it needs, for the pages whose periods are free to choose (the Stock
 * Screener's list, the Universal Screener's signals). null = the two engines
 * don't agree on it.
 */
export function closeOperand(type: string, period: number): { op: string; bars: number } | null {
  if (!(period >= 1) || !Number.isInteger(period)) return null;
  switch (type) {
    case "RSI": return period < 2 ? null : { op: `rsi(${period})`, bars: Math.round(4.3 * period) };
    case "ROC": return { op: `roc(${period})`, bars: period + 1 };
    case "MACD Line": return { op: "macd(12, 26, 9, type=line)", bars: 120 };
    case "MACD Signal": return { op: "macd(12, 26, 9, type=signal)", bars: 120 };
    case "MACD Hist": return { op: "macd(12, 26, 9, type=histogram)", bars: 120 };
    case "BB Upper": return { op: `bbands(${period}, 2.0, type='upper')`, bars: period };
    case "BB Basis": return { op: `sma(${period})`, bars: period };
    case "BB Lower": return { op: `bbands(${period}, 2.0, type='lower')`, bars: period };
    default: return period < 2 || NEEDS_BARS.has(type) ? null : maOperand(type, period);
  }
}

/** Why a condition that needs `bars` can't run on alerts of this timeframe, or null when it can. */
export function tooLong(bars: number, tf: Timeframe): string | null {
  return bars > ALERT_BARS[tf] ? `on ${TF_WORD[tf]} bars it needs about ${bars}, and alerts load ${ALERT_BARS[tf]}` : null;
}

const C = "Close[-1]";
const MACD = (part: string) => `macd(12, 26, 9, type=${part})[-1]`;
const CLOUD = { top: "ichimoku_cloud_top()[-27]", bottom: "ichimoku_cloud_bottom()[-27]" };

const FIXED: Record<string, Entry> = {
  rsi_ob: { expression: "rsi(14)[-1] > 70", bars: 60 },
  rsi_os: { expression: "rsi(14)[-1] < 30", bars: 60 },
  rsi_bull: { expression: "rsi(14)[-1] >= 50", bars: 60 },
  rsi_bear: { expression: "rsi(14)[-1] < 50", bars: 60 },
  rsi_rising: { expression: "rsi(14)[-1] > rsi(14)[-4]", bars: 60 },
  rsi_falling: { expression: "rsi(14)[-1] < rsi(14)[-4]", bars: 60 },
  macd_bull: { expression: `${MACD("line")} > ${MACD("signal")}`, bars: 120 },
  macd_bear: { expression: `${MACD("line")} < ${MACD("signal")}`, bars: 120 },
  stoch_ob: { expression: "slow_stoch_k(14, 3, 3)[-1] > 80", bars: 20 },
  stoch_os: { expression: "slow_stoch_k(14, 3, 3)[-1] < 20", bars: 20 },
  adx_strong: { expression: "adx(14)[-1] > 25", bars: 130 },
  adx_weak: { expression: "adx(14)[-1] < 20", bars: 130 },
  dmi_bull: { expression: "plus_di(14)[-1] > minus_di(14)[-1]", bars: 110 },
  dmi_bear: { expression: "plus_di(14)[-1] < minus_di(14)[-1]", bars: 110 },
  cci_ob: { expression: "cci(20)[-1] > 100", bars: 20 },
  cci_os: { expression: "cci(20)[-1] < -100", bars: 20 },
  willr_ob: { expression: "willr(14)[-1] > -20", bars: 14 },
  willr_os: { expression: "willr(14)[-1] < -80", bars: 14 },
  aroon_bull: { expression: "aroon_osc(14)[-1] > 0", bars: 15 },
  aroon_bear: { expression: "aroon_osc(14)[-1] < 0", bars: 15 },
  st_bull: { expression: "supertrend(10, multiplier=3.0)[-1] > 0", bars: 150 },
  st_bear: { expression: "supertrend(10, multiplier=3.0)[-1] < 0", bars: 150 },
  psar_bull: { expression: `${C} > sar(0.02, 0.2)[-1]`, bars: 120 },
  psar_bear: { expression: `${C} < sar(0.02, 0.2)[-1]`, bars: 120 },
  kc_above: { expression: `${C} > keltner_upper(20, 2, 10)[-1]`, bars: 80 },
  kc_below: { expression: `${C} < keltner_lower(20, 2, 10)[-1]`, bars: 80 },
  bb_above: { expression: `${C} > bbands(20, 2.0, type='upper')[-1]`, bars: 20 },
  bb_below: { expression: `${C} < bbands(20, 2.0, type='lower')[-1]`, bars: 20 },
  donch_hi: { expression: "High[-1] >= donchian_upper(20)[-1]", bars: 20 },
  donch_lo: { expression: "Low[-1] <= donchian_lower(20)[-1]", bars: 20 },
  ichi_above: { expression: `${C} > ${CLOUD.top}`, bars: 78 },
  ichi_below: { expression: `${C} < ${CLOUD.bottom}`, bars: 78 },
  ichi_tk_bull: { expression: "ichimoku_conversion()[-1] > ichimoku_base()[-1]", bars: 26 },
  ichi_tk_bear: { expression: "ichimoku_conversion()[-1] < ichimoku_base()[-1]", bars: 26 },
};

const STRETCH = "it ranks today's distance from the average against the past year, which the alert engine has no function for";

function entryOf(id: string): Entry | { reason: string } {
  const fixed = FIXED[id];
  if (fixed) return fixed;
  const ma = (type: string, period: number, f: (op: string) => string): Entry | { reason: string } => {
    const m = maOperand(type.toUpperCase(), period);
    return m ? { expression: f(m.op), bars: m.bars } : { reason: `the two apps calculate ${type.toUpperCase()} differently` };
  };
  let m: RegExpExecArray | null;
  if ((m = /^px_(gt|lt)_(t3|[a-z]+)(\d{2,3})$/.exec(id))) return ma(m[2], Number(m[3]), (op) => `${C} ${m![1] === "gt" ? ">" : "<"} ${op}[-1]`);
  if ((m = /^trend_(up|down)$/.exec(id))) return ma("SMA", 10, (op) => `${C} ${m![1] === "up" ? ">" : "<"} ${op}[-1]`);
  if ((m = /^cross_([a-z0-9]+)_(bull|bear)$/.exec(id)) || (m = /^(?:golden|death)_(sma|ema)$/.exec(id))) {
    const cross = id.startsWith("cross_");
    const [fast, slow] = cross ? [21, 50] : [50, 200];
    const up = cross ? m[2] === "bull" : id.startsWith("golden_");
    const a = maOperand(m[1].toUpperCase(), fast);
    return ma(m[1], slow, (op) => `${a!.op}[-1] ${up ? ">" : "<"} ${op}[-1]`);
  }
  if ((m = /^pctma_(hi|lo)_(\d+)$/.exec(id))) {
    const period = Number(m[2]);
    const th = ({ 21: 3, 50: 5, 200: 10 } as Record<number, number>)[period];
    if (!th) return { reason: "its threshold isn't in the translation table" };
    const hi = m[1] === "hi";
    return { expression: `${C} / sma(${period})[-1] ${hi ? ">=" : "<="} ${(hi ? 1 + th / 100 : 1 - th / 100).toFixed(2)}`, bars: period };
  }
  if (id.startsWith("stretch_")) return { reason: STRETCH };
  if (id === "near_range_hi" || id === "near_range_lo") return { reason: "it needs 252 bars, and alerts don't load that many" };
  return { reason: "it isn't in the translation table yet" };
}

const DEFS = new Map<string, ConditionDef>(MTF_CONDITIONS.map((d) => [d.id, d]));

export interface BridgeOpts {
  /** The subject is a ratio: the two apps build its highs and lows differently. */
  pair?: boolean;
}
const readsHighLow = (id: string) => OHLC_FAMILIES.has(DEFS.get(id)!.family);

/** One Setups condition on one timeframe, as an alert expression, or why not. */
export function setupConditionToAlert(id: string, tf: Timeframe, opts: BridgeOpts = {}): BridgeResult {
  const def = DEFS.get(id);
  const label = def?.label ?? id;
  if (!def) return { ok: false, label, reason: "it isn't a Setups condition any more" };
  const e = entryOf(id);
  if ("reason" in e) return { ok: false, label, reason: e.reason };
  if (opts.pair && readsHighLow(id)) return { ok: false, label, reason: "it reads highs and lows, which the two apps work out differently for a ratio" };
  const long = tooLong(e.bars, tf);
  if (long) return { ok: false, label, reason: long };
  return { ok: true, label, expression: e.expression };
}

/** The expression and the bars it needs, whatever the timeframe (for the fixture and tests). */
export function bridgeEntry(id: string): Entry | null {
  const e = entryOf(id);
  return "reason" in e ? null : e;
}

// ── A set of legs → an alert's conditions ───────────────────────────────────

export interface SetupLeg {
  id: string;
  tf: Timeframe;
}
/** "rsi_ob@W" ↔ a leg. */
export const legKey = (l: SetupLeg): string => `${l.id}@${l.tf}`;
export function parseLegKey(key: string): SetupLeg | null {
  const at = key.lastIndexOf("@");
  const tf = key.slice(at + 1) as Timeframe;
  return at > 0 && TF_ORDER.includes(tf) ? { id: key.slice(0, at), tf } : null;
}

export interface AlertLegs {
  /** One entry per timeframe, finest first (that one is the alert's own). Empty when nothing carries. */
  groups: { timeframe: AlertTimeframe; conditions: CarriedCondition[] }[];
  leftOut: LeftOut[];
}

/** Carry a setup's legs: the alert fires when they all hold. */
export function setupLegsToAlert(legs: SetupLeg[], opts: BridgeOpts = {}): AlertLegs {
  const leftOut: LeftOut[] = [];
  const byTf = new Map<Timeframe, CarriedCondition[]>();
  for (const leg of legs) {
    const r = setupConditionToAlert(leg.id, leg.tf, opts);
    if (!isCarried(r)) {
      leftOut.push({ label: `${r.label} (${TF_WORD[leg.tf]})`, reason: r.reason });
      continue;
    }
    const list = byTf.get(leg.tf) ?? [];
    list.push({ expression: r.expression, label: r.label });
    byTf.set(leg.tf, list);
  }
  const tfs = TF_ORDER.filter((t) => byTf.has(t));
  return { groups: tfs.map((t) => ({ timeframe: TF_TO_ALERT[t], conditions: byTf.get(t)! })), leftOut };
}

// ── Alert → viz ("Test this setup") ─────────────────────────────────────────

/** Split "(a) and (b)" at its top level. */
function splitAnd(expr: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  const s = expr.trim();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /^\s+and\s+/i.test(s.slice(i))) {
      out.push(s.slice(start, i));
      i += /^\s+and\s+/i.exec(s.slice(i))![0].length - 1;
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.map(stripParens);
}
function stripParens(s: string): string {
  let t = s.trim();
  while (t.startsWith("(") && t.endsWith(")")) {
    let depth = 0, wraps = true;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i] === "(") depth++;
      else if (t[i] === ")" && --depth === 0) { wraps = false; break; }
    }
    if (!wraps) break;
    t = t.slice(1, -1).trim();
  }
  return t;
}

const FLIP: Record<string, string> = { ">": "<", "<": ">", ">=": "<=", "<=": ">=" };
const NOT: Record<string, string> = { ">": "<=", "<": ">=", ">=": "<", "<=": ">" };

/** The shorthand the alert app stores for its oldest conditions (expr/catalog.go), written out. */
function expandShorthand(raw: string): string {
  const s = raw.trim();
  const m = /^([a-z_]+)\s*(?::\s*(.*))?$/i.exec(s);
  if (!m) return s;
  const key = m[1].toLowerCase();
  const val = (m[2] ?? "").trim();
  const paren = /\(([^)]*)\)\s*$/.exec(val)?.[1]?.trim() ?? "";
  const head = val.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const ma = (p: string) => `${(paren || "sma").toLowerCase()}(${p || 20})[-1]`;
  switch (key) {
    case "price_above_ma": case "price_cross_above_ma": return `close[-1] > ${ma(head)}`;
    case "price_below_ma": case "price_cross_below_ma": return `close[-1] < ${ma(head)}`;
    case "ma_crossover": case "ma_crossunder": {
      const [f, sl] = head.split(">").map((x) => x.trim());
      return f && sl ? `${ma(f)} ${key === "ma_crossover" ? ">" : "<"} ${ma(sl)}` : s;
    }
    case "rsi_oversold": return `rsi(${paren || 14})[-1] < ${head || 30}`;
    case "rsi_overbought": return `rsi(14)[-1] > ${head || 70}`;
    case "macd_bullish_crossover": return FIXED.macd_bull.expression;
    case "macd_bearish_crossover": return FIXED.macd_bear.expression;
    case "macd_histogram_positive": return FIXED.macd_bull.expression;
    case "price_above_upper_band": return FIXED.bb_above.expression;
    case "price_below_lower_band": return FIXED.bb_below.expression;
    default: return s;
  }
}

interface Parsed {
  /** Canonical comparison without its timeframe. */
  key: string;
  /** The same comparison, negated and one bar earlier removed: a cross's first half. */
  before: string | null;
  index: number;
  tf: Timeframe | null;
}

/** "RSI( 14 )_weekly[-1] <= 30.0" → key "rsi(14)<30", tf W. null when it isn't one plain comparison. */
function parseComparison(raw: string): Parsed | null {
  let s = raw.toLowerCase().replace(/["']/g, "").replace(/\s+/g, "");
  const tfs = new Set<Timeframe>();
  let suffixed = 0;
  s = s.replace(/_(hourly|daily|weekly|monthly)(?=\[)/g, (_x, w: string) => { suffixed++; tfs.add(tfOfAlert(w)!); return ""; });
  const series = (s.match(/\[-?\d+\]/g) ?? []).length;
  // Every side on the same timeframe, or it isn't a one-timeframe condition.
  if (tfs.size > 1 || (suffixed > 0 && suffixed !== series)) return null;
  s = s
    .replace(/\b(timeperiod|period|length|smooth_k|fast_period|slow_period|signal_period|multiplier|std_dev|mult)=/g, "")
    .replace(/,input=close\b/g, "")
    .replace(/\b(kama)\(df,(\d+),fast_end=0\.666,slow_end=0\.0645\)/g, "$1($2)")
    .replace(/(\d)\.0+(?=\D|$)/g, "$1")
    // Add Alert's FRAMA at its default FC and SC (`FRAMA(df, length=50, FC=1, SC=198)`).
    .replace(/\bframa\(df,(\d+),fc=1,sc=198\)/g, "frama($1)");
  const m = /^(.+?)(>=|<=|>|<)(.+)$/.exec(s);
  if (!m) return null;
  let [, a, op, b] = m;
  if (/^-?[\d.]+$/.test(a)) { [a, b] = [b, a]; op = FLIP[op]; }
  // The cloud reads 26 bars back on purpose; leave it.
  const idx = [...`${a}${op}${b}`.matchAll(/\[-(\d+)\]/g)].map((x) => Number(x[1])).filter((n) => n !== 27);
  if (!idx.length) return null;
  const shift = Math.min(...idx);
  const at = (t: string) => t.replace(/\[-(\d+)\]/g, (x, n) => (Number(n) === 27 ? x : `[${Number(n) - shift}]`));
  const A = at(a), B = at(b);
  // "<" and "<=" differ only on an exact tie: the same leg.
  const key = (x: string, o: string, y: string) => {
    const strict = o[0];
    return strict === ">" || /^-?[\d.]+$/.test(y) ? `${x}${strict}${y}` : `${y}>${x}`;
  };
  return { key: key(A, op, B), before: key(A, NOT[op], B), index: shift, tf: tfs.size ? [...tfs][0] : null };
}

/** Other ways the alert app writes the same condition. */
const ALSO: Record<string, string[]> = {
  macd_bull: ["macd(12, 26, 9, type=histogram)[-1] > 0", "macd_line(12, 26, 9)[-1] > macd_signal(12, 26, 9)[-1]", "macd_histogram(12, 26, 9)[-1] > 0"],
  macd_bear: ["macd(12, 26, 9, type=histogram)[-1] < 0", "macd_line(12, 26, 9)[-1] < macd_signal(12, 26, 9)[-1]", "macd_histogram(12, 26, 9)[-1] < 0"],
  stoch_ob: ["stoch_k(14, 3, 3)[-1] > 80", "slow_stoch_k(14, 3)[-1] > 80", "slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > 80"],
  stoch_os: ["stoch_k(14, 3, 3)[-1] < 20", "slow_stoch_k(14, 3)[-1] < 20", "slow_stoch_k(smooth_k=14, smooth_d=3)[-1] < 20"],
  st_bull: ["supertrend(10, multiplier=3.0)[-1] >= 1", "Close[-1] > supertrend_line(10, multiplier=3.0)[-1]"],
  st_bear: ["supertrend(10, multiplier=3.0)[-1] <= -1", "Close[-1] < supertrend_line(10, multiplier=3.0)[-1]"],
  psar_bull: [`${C} > sar()[-1]`],
  psar_bear: [`${C} < sar()[-1]`],
  donch_hi: ["High[-1] >= highest(High, 20)[-1]"],
  donch_lo: ["Low[-1] <= lowest(Low, 20)[-1]"],
  rsi_rising: ["change(rsi(14), 3)[-1] > 0"],
  rsi_falling: ["change(rsi(14), 3)[-1] < 0"],
};

let reverse: Map<string, string> | null = null;
function reverseMap(): Map<string, string> {
  if (reverse) return reverse;
  const m = new Map<string, string>();
  for (const def of MTF_CONDITIONS) {
    const e = entryOf(def.id);
    const list = [...("reason" in e ? [] : [e.expression]), ...(ALSO[def.id] ?? [])];
    for (const x of list) {
      const p = parseComparison(x);
      if (p && !m.has(p.key)) m.set(p.key, def.id);
    }
  }
  return (reverse = m);
}

/**
 * One alert condition as Setups legs, or null when Setups has no such
 * condition. A cross ("above now and not above a bar ago") becomes the state
 * it enters: Setups tests the bar a state turns on, which is that cross.
 */
export function alertConditionToLegs(expression: string, alertTimeframe: string): SetupLeg[] | null {
  const own = tfOfAlert(alertTimeframe);
  if (!own) return null;
  const parsed = splitAnd(expandShorthand(stripParens(expression))).map(parseComparison);
  if (parsed.some((p) => !p)) return null;
  const now = (parsed as Parsed[]).filter((p) => p.index === 1);
  const earlier = (parsed as Parsed[]).filter((p) => p.index !== 1);
  if (!now.length || !earlier.every((e) => e.index === 2 && now.some((n) => n.before === e.key && n.tf === e.tf))) return null;
  const legs: SetupLeg[] = [];
  for (const p of now) {
    const id = reverseMap().get(p.key);
    const tf = p.tf ?? own;
    if (!id || !DEFS.get(id)!.tfs.includes(tf)) return null;
    legs.push({ id, tf });
  }
  return legs;
}

export interface SetupFromAlert {
  legs: SetupLeg[];
  /** Conditions Setups can't test, as the alert writes them. */
  leftOut: string[];
}

/** The most legs a custom setup takes (pages/MTFSetups.tsx). */
export const MAX_SETUP_LEGS = 3;

/** An alert's conditions (plain, or one list per timeframe) as Setups legs. */
export function alertToSetup(groups: { timeframe: string; conditions: string[] }[], opts: BridgeOpts = {}): SetupFromAlert {
  const legs: SetupLeg[] = [];
  const leftOut: string[] = [];
  for (const g of groups) {
    for (const c of g.conditions) {
      let l = alertConditionToLegs(c, g.timeframe);
      if (opts.pair && l?.some((x) => readsHighLow(x.id))) l = null;
      const fresh = l?.filter((x) => !legs.some((y) => legKey(y) === legKey(x)));
      if (!l) leftOut.push(c);
      else if (legs.length + fresh!.length > MAX_SETUP_LEGS) leftOut.push(c);
      else legs.push(...fresh!);
    }
  }
  return { legs, leftOut };
}
