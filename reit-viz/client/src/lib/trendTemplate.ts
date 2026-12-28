// Since one-indicator-library step 8 (2026-12-21) this module keeps the Trend Template's frames, settings, labels and
// relative strength; the indicator itself is the alert engine's, through lib/engine/charts (gradeTrendTemplate,
// trendTemplateHistory).
//
// Mark Minervini's Trend Template (docs/minervini-trend-template-plan.md).
// ONE pure, React-free engine shared by the /trend-template page, the Charts
// indicator, the Universal Screener signal and the nightly alert.
//
// The 8 criteria (book defaults; thresholds editable via TrendTemplateParams):
//   C1 close > MA(mid) and close > MA(slow)        (daily 150 / 200)
//   C2 MA(mid) > MA(slow)
//   C3 MA(slow) rising over the last `slopeMonths` month(s)
//   C4 MA(fast) > MA(mid) and MA(fast) > MA(slow)  (daily 50)
//   C5 close > MA(fast)
//   C6 close ≥ (1 + aboveLowPct) × 52-week low
//   C7 close ≥ (1 − withinHighPct) × 52-week high
//   C8 RS rating ≥ rsMin — a percentile against OTHER names, so it is passed in
//      (rsPercentiles) and only known as of today; per-bar history (passing since,
//      the chart's pass count) covers the 7 price criteria C1–C7.
// MAs are simple MAs. Bars scale with the frame (weekly = Minervini's own
// 10 / 30 / 40-week form). Too little history → criterion `pass: null`, never a fail.
import { downsampleOhlc } from "@/lib/chartFrequency";
import { finishRuleForDates, splitForming, type FinishRule } from "@shared/formingPeriod";

export type TrendFrame = "daily" | "weekly" | "monthly";

export interface TrendFrameSpec {
  fast: number;
  mid: number;
  slow: number;
  /** Bars in 52 weeks. */
  year: number;
  /** Bars in ~1 month (C3 slope step). */
  month: number;
  label: string;
}

export const TREND_FRAMES: Record<TrendFrame, TrendFrameSpec> = {
  daily: { fast: 50, mid: 150, slow: 200, year: 252, month: 21, label: "Daily" },
  weekly: { fast: 10, mid: 30, slow: 40, year: 52, month: 4, label: "Weekly" },
  // Scaled from the daily form; coarse, so the page labels it experimental.
  monthly: { fast: 3, mid: 7, slow: 10, year: 12, month: 1, label: "Monthly (experimental)" },
};

export interface TrendTemplateParams {
  /** C6: minimum % above the 52-week low (book: 30). */
  aboveLowPct: number;
  /** C7: maximum % below the 52-week high (book: 25). */
  withinHighPct: number;
  /** C8: minimum RS rating 1–99 (book: 70). */
  rsMin: number;
  /** C3: months the slow MA must have been rising (book: at least 1, ideally 4–5). */
  slopeMonths: number;
}

export const TREND_TEMPLATE_DEFAULTS: TrendTemplateParams = { aboveLowPct: 30, withinHighPct: 25, rsMin: 70, slopeMonths: 1 };
/** The page's inputs' bounds: a value typed outside them is held to them. */
export const TREND_PARAM_BOUNDS: Record<keyof TrendTemplateParams, readonly [number, number]> = { aboveLowPct: [0, 300], withinHighPct: [1, 90], rsMin: [1, 99], slopeMonths: [1, 12] };

/** Daily input bar. high / low optional (close-only series use the close). */
export interface TrendBar {
  time: string;
  close: number;
  high?: number;
  low?: number;
}

export type CriterionId = "c1" | "c2" | "c3" | "c4" | "c5" | "c6" | "c7" | "c8";

export interface TrendCriterion {
  id: CriterionId;
  label: string;
  /** null = can't be graded (not enough history / no RS). */
  pass: boolean | null;
  /** Headline measured value (units in `unit`). */
  value: number | null;
  unit: "%" | "rs" | "months";
  /** Human threshold, e.g. "≥ 30% above". */
  threshold: string;
  /** One-line explanation with the numbers. */
  detail: string;
}

export interface TrendGrade {
  frame: TrendFrame;
  asOf: string | null;
  criteria: TrendCriterion[];
  /** Criteria passing (of those that could be graded). */
  passCount: number;
  /** Criteria that could be graded (8 when RS and history are available). */
  graded: number;
  allPass: boolean;
  /** Enough bars for the slow MA, its slope and the 52-week window. */
  enoughHistory: boolean;
  /** First bar of the current unbroken run where C1–C7 all pass (null if not passing now). */
  since: string | null;
  /** Bars in that run. */
  /** The run reaches back to the first gradeable bar, so it began at or before `since`. */
  sinceIsFloor: boolean;
  barsPassing: number;
  /** Raw numbers for tables / tooltips. */
  values: {
    close: number | null;
    maFast: number | null;
    maMid: number | null;
    maSlow: number | null;
    low52: number | null;
    high52: number | null;
    pctAboveLow: number | null;
    pctBelowHigh: number | null;
    slowSlopePct: number | null;
    monthsRising: number | null;
    rs: number | null;
  };
  /** Whether the 52-week high / low came from intraday highs / lows (else closes). */
  usesHighLow: boolean;
}

export const CRITERIA_LABELS: Record<CriterionId, string> = {
  c1: "Price above the 150- and 200-day MAs",
  c2: "150-day MA above the 200-day",
  c3: "200-day MA trending up",
  c4: "50-day MA above the 150- and 200-day",
  c5: "Price above the 50-day MA",
  c6: "Price well above the 52-week low",
  c7: "Price near the 52-week high",
  c8: "Relative Strength rating",
};

/** Frame-correct criterion labels (weekly reads 10 / 30 / 40-week). */
export function criterionLabel(id: CriterionId, frame: TrendFrame): string {
  const f = TREND_FRAMES[frame];
  const u = frame === "daily" ? "day" : frame === "weekly" ? "week" : "month";
  switch (id) {
    case "c1": return `Price above the ${f.mid}- and ${f.slow}-${u} MAs`;
    case "c2": return `${f.mid}-${u} MA above the ${f.slow}-${u}`;
    case "c3": return `${f.slow}-${u} MA trending up`;
    case "c4": return `${f.fast}-${u} MA above the ${f.mid}- and ${f.slow}-${u}`;
    case "c5": return `Price above the ${f.fast}-${u} MA`;
    default: return CRITERIA_LABELS[id];
  }
}

/** Short, frame- and threshold-aware column header for a criterion
 *  (docs/plain-english-headers-plan.md §E6): "Above 150/200d MA", "30%+ above 52w low". */
export function criterionHeader(id: CriterionId, frame: TrendFrame, p: TrendTemplateParams = TREND_TEMPLATE_DEFAULTS): string {
  const f = TREND_FRAMES[frame];
  const u = frame === "daily" ? "d" : frame === "weekly" ? "w" : "mo";
  switch (id) {
    case "c1": return `Above ${f.mid}/${f.slow}${u} MA`;
    case "c2": return `${f.mid}${u} MA above ${f.slow}${u}`;
    case "c3": return `${f.slow}${u} MA rising`;
    case "c4": return `${f.fast}${u} MA above ${f.mid}/${f.slow}${u}`;
    case "c5": return `Above ${f.fast}${u} MA`;
    case "c6": return `${p.aboveLowPct}%+ above 52w low`;
    case "c7": return `Within ${p.withinHighPct}% of 52w high`;
    case "c8": return `RS ${p.rsMin}+`;
  }
}

/** Frame from bar spacing (median gap of the last ~40 bars): ≤ 3.5 days daily,
 *  ≤ 10 weekly, else monthly; intraday (< 0.9 day) → null (not offered). */
export function frameOfDates(dates: string[]): TrendFrame | null {
  const n = dates.length;
  if (n < 3) return null;
  const gaps: number[] = [];
  for (let i = Math.max(1, n - 40); i < n; i++) {
    const a = Date.parse(dates[i - 1]), b = Date.parse(dates[i]);
    if (Number.isFinite(a) && Number.isFinite(b)) gaps.push((b - a) / 86400000);
  }
  if (!gaps.length) return null;
  gaps.sort((x, y) => x - y);
  const g = gaps[Math.floor(gaps.length / 2)];
  if (g < 0.9) return null;
  return g <= 3.5 ? "daily" : g <= 10 ? "weekly" : "monthly";
}

/** Daily bars → the frame's bars (weekly / monthly via the Charts downsampler). */
/** Daily bars in a frame's periods: finished weeks or months only (F1, shared/formingPeriod.ts: the one still forming
 *  is left out, as an alert never reads it; `finish: null` keeps it, default today and the bars' own days). */
export function toFrameBars(bars: TrendBar[], frame: TrendFrame, finish?: FinishRule | null): TrendBar[] {
  if (frame === "daily") return bars;
  const ohlc = bars.map((b) => ({ time: b.time, open: b.close, high: b.high ?? b.close, low: b.low ?? b.close, close: b.close }));
  const out = downsampleOhlc(ohlc as any, frame).map((b: any) => ({ time: b.time, close: b.close, high: b.high, low: b.low }));
  if (finish === null) return out;
  return splitForming(out, frame, finish ?? finishRuleForDates(bars.slice(-60).map((b) => String(b.time)))).final;
}

/** What the grade reads on each bar. The door (lib/engine/charts gradeTrendTemplate) fills it from the engine's
 *  trend_template_parts, with the 52-week low and high; without them the grade scans for them itself. */
export interface TrendSeries {
  closes: number[];
  highs: number[];
  lows: number[];
  fast: (number | null)[];
  mid: (number | null)[];
  slow: (number | null)[];
  /** The 52-week low and high, null before a full year (the engine's trend_template_parts). */
  low52: (number | null)[];
  high52: (number | null)[];
  usesHighLow: boolean;
}
type Series = TrendSeries;

const pct = (a: number, b: number) => (a / b - 1) * 100;
const fmt = (v: number | null, dp = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%`);

/** C1–C7 at bar i (null = not gradeable there). */
function priceChecks(s: Series, i: number, spec: TrendFrameSpec, p: TrendTemplateParams) {
  const c = s.closes[i];
  const f = s.fast[i], m = s.mid[i], sl = s.slow[i];
  const step = spec.month * Math.max(1, Math.round(p.slopeMonths));
  const slPrev = i - step >= 0 ? s.slow[i - step] : null;
  const low52 = s.low52[i] ?? null, high52 = s.high52[i] ?? null;
  const c1 = m != null && sl != null ? c > m && c > sl : null;
  const c2 = m != null && sl != null ? m > sl : null;
  const c3 = sl != null && slPrev != null ? sl > slPrev : null;
  const c4 = f != null && m != null && sl != null ? f > m && f > sl : null;
  const c5 = f != null ? c > f : null;
  const c6 = low52 != null && low52 > 0 ? c >= low52 * (1 + p.aboveLowPct / 100) : null;
  const c7 = high52 != null && high52 > 0 ? c >= high52 * (1 - p.withinHighPct / 100) : null;
  return { c1, c2, c3, c4, c5, c6, c7, low52, high52, slPrev };
}

/** The grade on a series already computed (the door's, from the engine). */
export function gradeTrendTemplateOn(
  s: TrendSeries,
  bars: TrendBar[],
  frame: TrendFrame,
  params: TrendTemplateParams = TREND_TEMPLATE_DEFAULTS,
  rs: number | null = null,
): TrendGrade {
  const spec = TREND_FRAMES[frame];
  const i = bars.length - 1;
  const u = frame === "daily" ? "day" : frame === "weekly" ? "week" : "month";
  const empty: TrendGrade["values"] = { close: null, maFast: null, maMid: null, maSlow: null, low52: null, high52: null, pctAboveLow: null, pctBelowHigh: null, slowSlopePct: null, monthsRising: null, rs };
  if (i < 0) {
    return { frame, asOf: null, criteria: [], passCount: 0, graded: 0, allPass: false, enoughHistory: false, since: null, barsPassing: 0, sinceIsFloor: false, values: empty, usesHighLow: false };
  }
  const r = priceChecks(s, i, spec, params);
  const c = s.closes[i], f = s.fast[i], m = s.mid[i], sl = s.slow[i];
  // C3 extra: how many consecutive months the slow MA has risen.
  let monthsRising: number | null = null;
  if (sl != null) {
    monthsRising = 0;
    for (let k = 0; ; k++) {
      const a = s.slow[i - k * spec.month], b = s.slow[i - (k + 1) * spec.month];
      if (a == null || b == null || !(a > b)) break;
      monthsRising++;
    }
  }
  const slowSlopePct = sl != null && r.slPrev != null ? pct(sl, r.slPrev) : null;
  const pctAboveLow = r.low52 != null ? pct(c, r.low52) : null;
  const pctBelowHigh = r.high52 != null ? pct(c, r.high52) : null;
  const hl = s.usesHighLow ? "" : " (closes)";
  const criteria: TrendCriterion[] = [
    { id: "c1", label: criterionLabel("c1", frame), pass: r.c1, value: m != null && sl != null ? Math.min(pct(c, m), pct(c, sl)) : null, unit: "%", threshold: "> 0% above both",
      detail: m != null && sl != null ? `Price ${fmt(pct(c, m))} vs the ${spec.mid}-${u}, ${fmt(pct(c, sl))} vs the ${spec.slow}-${u}` : `Needs ${spec.slow} bars` },
    { id: "c2", label: criterionLabel("c2", frame), pass: r.c2, value: m != null && sl != null ? pct(m, sl) : null, unit: "%", threshold: "> 0%",
      detail: m != null && sl != null ? `${spec.mid}-${u} is ${fmt(pct(m, sl))} vs the ${spec.slow}-${u}` : `Needs ${spec.slow} bars` },
    { id: "c3", label: criterionLabel("c3", frame), pass: r.c3, value: monthsRising, unit: "months", threshold: `rising over ${params.slopeMonths} month${params.slopeMonths === 1 ? "" : "s"}`,
      detail: slowSlopePct != null ? `${fmt(slowSlopePct, 2)} over ${params.slopeMonths} month${params.slopeMonths === 1 ? "" : "s"}; rising ${monthsRising} month${monthsRising === 1 ? "" : "s"} in a row (ideal 4–5)` : `Needs ${spec.slow + spec.month * params.slopeMonths} bars` },
    { id: "c4", label: criterionLabel("c4", frame), pass: r.c4, value: f != null && m != null && sl != null ? Math.min(pct(f, m), pct(f, sl)) : null, unit: "%", threshold: "> 0% above both",
      detail: f != null && m != null && sl != null ? `${spec.fast}-${u} ${fmt(pct(f, m))} vs the ${spec.mid}-${u}, ${fmt(pct(f, sl))} vs the ${spec.slow}-${u}` : `Needs ${spec.slow} bars` },
    { id: "c5", label: criterionLabel("c5", frame), pass: r.c5, value: f != null ? pct(c, f) : null, unit: "%", threshold: "> 0%",
      detail: f != null ? `Price ${fmt(pct(c, f))} vs the ${spec.fast}-${u}` : `Needs ${spec.fast} bars` },
    { id: "c6", label: CRITERIA_LABELS.c6, pass: r.c6, value: pctAboveLow, unit: "%", threshold: `≥ ${params.aboveLowPct}% above`,
      detail: pctAboveLow != null ? `${fmt(pctAboveLow)} above the 52-week low${hl} of ${r.low52!.toFixed(2)}` : `Needs ${spec.year} bars` },
    { id: "c7", label: CRITERIA_LABELS.c7, pass: r.c7, value: pctBelowHigh, unit: "%", threshold: `within ${params.withinHighPct}%`,
      detail: pctBelowHigh != null ? `${fmt(pctBelowHigh)} from the 52-week high${hl} of ${r.high52!.toFixed(2)}` : `Needs ${spec.year} bars` },
    { id: "c8", label: CRITERIA_LABELS.c8, pass: rs == null ? null : rs >= params.rsMin, value: rs, unit: "rs", threshold: `≥ ${params.rsMin}`,
      detail: rs == null ? "No RS rating for this name" : `RS ${Math.round(rs)} (ideal 80–90+)` },
  ];
  const graded = criteria.filter((x) => x.pass !== null).length;
  const passCount = criteria.filter((x) => x.pass === true).length;
  // Passing since: the unbroken run of C1–C7 all passing up to today.
  let barsPassing = 0;
  const priceAll = (k: number) => { const q = priceChecks(s, k, spec, params); return [q.c1, q.c2, q.c3, q.c4, q.c5, q.c6, q.c7].every((x) => x === true); };
  if (criteria.slice(0, 7).every((x) => x.pass === true)) {
    for (let k = i; k >= 0 && priceAll(k); k--) barsPassing++;
  }
  const enoughHistory = criteria.slice(0, 7).every((x) => x.pass !== null);
  return {
    frame,
    asOf: bars[i].time,
    criteria,
    passCount,
    graded,
    allPass: graded === 8 && passCount === 8,
    enoughHistory,
    since: barsPassing > 0 ? bars[i - barsPassing + 1].time : null,
    barsPassing,
    sinceIsFloor: barsPassing > 0 && (i - barsPassing < 0 || [priceChecks(s, i - barsPassing, spec, params)].some((q) => [q.c1, q.c2, q.c3, q.c4, q.c5, q.c6, q.c7].some((x) => x === null))),
    values: { close: c, maFast: f, maMid: m, maSlow: sl, low52: r.low52, high52: r.high52, pctAboveLow, pctBelowHigh, slowSlopePct, monthsRising, rs },
    usesHighLow: s.usesHighLow,
  };
}

/** Fill C8 into a grade made without RS (scope runs rank RS only after every name
 *  has loaded, so bars needn't be kept). Recomputes the counts and allPass. */
export function withRs(g: TrendGrade, rs: number | null, params: TrendTemplateParams = TREND_TEMPLATE_DEFAULTS): TrendGrade {
  const criteria = g.criteria.map((c) => (c.id !== "c8" ? c : {
    ...c,
    pass: rs == null ? null : rs >= params.rsMin,
    value: rs,
    threshold: `≥ ${params.rsMin}`,
    detail: rs == null ? "No RS rating for this name" : `RS ${Math.round(rs)} (ideal 80–90+)`,
  }));
  const graded = criteria.filter((x) => x.pass !== null).length;
  const passCount = criteria.filter((x) => x.pass === true).length;
  return { ...g, criteria, graded, passCount, allPass: graded === 8 && passCount === 8, values: { ...g.values, rs } };
}

/** A grade on a METRIC (docs/metric-expansion-partial-plan.md P11): C8 (relative strength) is a
 *  price-relative concept, so it is left ungraded and a pass means C1–C7 all pass (7 of 7). */
export function withoutRs(g: TrendGrade): TrendGrade {
  const criteria = g.criteria.map((c) => (c.id !== "c8" ? c : {
    ...c, pass: null, value: null, threshold: "n/a on a metric",
    detail: "Not graded on a metric: relative strength is a price-relative concept.",
  }));
  const graded = criteria.filter((x) => x.pass !== null).length;
  const passCount = criteria.filter((x) => x.pass === true).length;
  return { ...g, criteria, graded, passCount, allPass: criteria.slice(0, 7).every((x) => x.pass === true), values: { ...g.values, rs: null } };
}

// ── RS rating (C8) ────────────────────────────────────────────────────────────

/** IBD-style weighted 12-month return on frame bars:
 *  0.4·r(3m) + 0.2·r(6m) + 0.2·r(9m) + 0.2·r(12m). null without a year of bars. */
export function rsScore(closes: number[], frame: TrendFrame): number | null {
  const q = Math.round(TREND_FRAMES[frame].year / 4);
  const n = closes.length - 1;
  if (n - 4 * q < 0) return null;
  const r = (k: number) => closes[n] / closes[n - k * q] - 1;
  const v = 0.4 * r(1) + 0.2 * r(2) + 0.2 * r(3) + 0.2 * r(4);
  return Number.isFinite(v) ? v : null;
}

/** Percentile rank 1–99 of each score among all scores (ties share a rank). */
export function rsPercentiles(scores: Map<string, number>): Map<string, number> {
  const entries = [...scores.entries()].filter(([, v]) => Number.isFinite(v));
  const out = new Map<string, number>();
  const n = entries.length;
  if (n === 0) return out;
  if (n === 1) { out.set(entries[0][0], 99); return out; }
  const sorted = entries.map(([, v]) => v).sort((a, b) => a - b);
  for (const [k, v] of entries) {
    // Share of other names this score beats (mid-rank for ties).
    let lo = 0, hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
    let eq = lo; while (eq < n && sorted[eq] === v) eq++;
    const below = lo + (eq - lo - 1) / 2;
    out.set(k, Math.max(1, Math.min(99, Math.round(1 + (below / (n - 1)) * 98))));
  }
  return out;
}

/** The page's quick view buttons: every name, all 8, 7 of 8, 6+. */
export type TrendQuick = "any" | "all" | "near" | "six";

/** The page's "Alert me" (pages/TrendTemplate.tsx), moved here as it stood: its name for the screen, and the spec the
 *  nightly kind reads (the names in scope, the frame, the thresholds, and "all 8" or "7+ of 8" from the quick view). */
export const trendTemplateScreenName = (frame: TrendFrame, quick: TrendQuick) =>
  `Trend Template · ${TREND_FRAMES[frame].label} · ${quick === "near" || quick === "six" ? "7+ of 8" : "all 8"}`;
export function trendTemplateScreenSpec(targets: { ticker: string; name: string }[], frame: TrendFrame, params: TrendTemplateParams, quick: TrendQuick, metricSel: string | null):
  { error: string } | { spec: { targets: { ticker: string; name: string }[]; frame: TrendFrame; params: TrendTemplateParams; mode: "near" | "all" }; summary: string } {
  if (metricSel) return { error: "Alerts grade price (all 8 criteria). Set Graded on back to Price to save one." };
  if (!targets.length) return { error: "Nothing in scope: pick a group, add names or choose a basket." };
  const mode = quick === "near" || quick === "six" ? "near" : "all";
  return {
    spec: { targets: targets.map((t) => ({ ticker: t.ticker, name: t.name })), frame, params, mode },
    summary: `Every night: grade ${targets.length.toLocaleString()} name${targets.length === 1 ? "" : "s"} on ${TREND_FRAMES[frame].label.toLowerCase()} bars and report each one that newly passes ${mode === "near" ? "at least 7 of the 8" : "all 8"} Trend Template criteria (RS from the global nightly table).`,
  };
}
