// M4 of docs/metric-expansion-plan.md: Event Lab › Event Study (§3.9) on any metric.
//   • (a) OUTCOME metric: forward changes of the chosen metric after each event, in its unit —
//     % change on a multiple (15 → 16.5 = +10%), level change in bp on a yield, incl. THE ×100
//     GOTCHA (getMetricSeries hands Dividend Yield over ×100, so 4.00 → 4.40 must read +40bp);
//     sparse outcome points are carried onto the bars as of their own dates (no lookahead)
//   • (b) "Metric condition" trigger: crosses above / below, z ≥ k / z ≤ −k, σ move ≥ k, new
//     52-week high / low each fire on the planted dates, once per episode (rising edge) with
//     the cooldown, and truncating the future never changes a past firing (no lookahead);
//     the density gate refuses z / σ on a quarterly series but allows crossings on it
//   • trigger on a metric, outcome on price
//   • a gap trigger is refused for a metric outcome
//   • price trigger + price outcome bit-identical to verbatim copies of the pre-M4 code
//     (computeStudy + the eventSources mask / combine functions), headers unchanged on price
// Run: npx tsx scripts/test-metric-m4.ts
import {
  newStudyCondition, metricConditionMask, metricConditionGate, combineConditions, studyConditionLabel,
  type StudyCondition, type CalendarDates, type StudyMaskOpts, type CalendarEventType,
} from "../client/src/lib/eventSources";
import { computeStudy, metricOutcomeRefusal, type StudyOutcome } from "../client/src/lib/eventStudyRun";
import {
  runEventStudy, emptyStudyResult, resampleEventBundle, HORIZONS_BY_BAR_MODE, EXTREME_WINDOW_BY_BAR_MODE, mean,
  type EventBundle, type StudyResult, type StudyBarMode,
} from "../client/src/lib/eventStudy";
import { detectSigmaMoves, datesToBarIndices } from "../client/src/lib/sigmaDetect";
import { printsOf, printsKey, printOrdinalsOnDates } from "../client/src/lib/fundamentalSignals";
import { fundSeriesKey } from "../client/src/lib/eventSources";
import { forwardFillOnDates } from "../client/src/lib/guidanceMetrics";
import { metricView, upVerb } from "../client/src/lib/metricView";
import { studyHead, STUDY_COLS } from "../client/src/lib/studyColumns";
import { fsHead, FS } from "../client/src/lib/forwardStatsColumns";
import { headerOf } from "../client/src/lib/columns/types";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, to: string): string[] {
  const out: string[] = []; for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
function gbm(n: number, seed: number, start = 50, vol = 0.015): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < n; i++) { p *= Math.exp(gauss(r) * vol); out.push(p); }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// Verbatim copies of the pre-M4 code (git HEAD 4f627e0): eventSources' mask / combine
// functions and StudyFamily's computeStudy, for the price bit-identical checks.
// ════════════════════════════════════════════════════════════════════════════
interface ConditionMask { mask: boolean[]; value: (number | null)[] }
type FundPts = Record<string, { time: string; value: number }[]>;
const OLD = (() => {
/** Trailing daily % returns aligned to the bundle (index 0 = null). */
function dailyReturns(closes: (number | null)[]): (number | null)[] {
  const n = closes.length;
  const rets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p = closes[i - 1], c = closes[i];
    if (p != null && c != null && p > 0) rets[i] = (c / p - 1) * 100;
  }
  return rets;
}

/** Compute one condition's raw mask over the bundle. Technical branches are a
 *  verbatim port of PriceAction's computeConditionMask; calendar branches mark
 *  the mapped bars with that day's % move as the trigger value (0 when the
 *  move is unavailable). */
interface StudyMaskOpts {
  extremeWindow?: number;
  /** Fundamental print series (forward-filled onto the bundle's bars), keyed by
   *  fundSeriesKey(condition), each optionally with its print-ordinal companion
   *  under printsKey(key) — required for type "fundamental" conditions. */
  fundSeries?: Record<string, (number | null)[] | undefined>;
}

function computeStudyMask(
  cond: StudyCondition,
  bundle: EventBundle,
  calendar?: CalendarDates | null,
  opts?: StudyMaskOpts,
): ConditionMask {
  // "52-week" extreme lookback in BARS — 252 on daily bars; coarse-bar
  // studies pass 52 (weekly) / 12 (monthly) so the condition keeps meaning
  // "one-year extreme" instead of demanding 21 years of monthly bars.
  const extremeWindow = Math.max(2, Math.floor(opts?.extremeWindow ?? 252));
  const closes = bundle.closes;
  const opens = bundle.opens ?? [];
  const n = closes.length;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);

  if (cond.type === "sigma") {
    // Single detector shared with the Sigma tab's analogs (lib/sigmaDetect.ts).
    const det = detectSigmaMoves(closes, {
      sigma: cond.sigma, sigmaMax: cond.sigmaMax, sigmaWindow: cond.sigmaWindow,
      sigmaDirection: cond.sigmaDirection, sigmaBasis: cond.sigmaBasis,
    });
    return { mask: det.mask, value: det.value };
  } else if (cond.type === "high52" || cond.type === "low52") {
    for (let i = extremeWindow; i < n; i++) {
      const v = closes[i];
      if (v == null) continue;
      let extreme = cond.type === "high52" ? -Infinity : Infinity;
      let cnt = 0;
      for (let j = i - extremeWindow; j < i; j++) {
        const x = closes[j];
        if (x != null) {
          cnt++;
          if (cond.type === "high52" ? x > extreme : x < extreme) extreme = x;
        }
      }
      if (cnt < Math.floor(extremeWindow * 0.6)) continue;
      if (cond.type === "high52" ? v > extreme : v < extreme) { mask[i] = true; value[i] = v; }
    }
  } else if (cond.type === "gap") {
    for (let i = 1; i < n; i++) {
      const prev = closes[i - 1], openVal = opens[i];
      if (prev == null || openVal == null || prev <= 0) continue;
      const gap = (openVal / prev - 1) * 100;
      const absGap = Math.abs(gap);
      let fire = false;
      if (cond.gapDirection === "either") fire = absGap >= cond.gapPct;
      else if (cond.gapDirection === "up") fire = gap >= cond.gapPct;
      else fire = gap <= -cond.gapPct;
      if (fire) { mask[i] = true; value[i] = gap; }
    }
  } else if (cond.type === "fundamental") {
    // Fires on print bars (the ordinal companion's ticks, else value changes
    // of the forward-filled series) that pass the comparator; the trigger
    // value is the print itself, so the study's trigger-value column reads as
    // the guidance gap / the reported value.
    const key = fundSeriesKey(cond);
    const series = opts?.fundSeries?.[key];
    if (series && series.length === n) {
      const op = cond.fundOp ?? "gte";
      for (const { idx: i, value: v } of printsOf(series, opts?.fundSeries?.[printsKey(key)])) {
        const fire = op === "any" || (op === "gte" ? v >= cond.fundThreshold : v <= cond.fundThreshold);
        if (fire) { mask[i] = true; value[i] = v; }
      }
    }
  } else {
    // Calendar branches — resolve trigger bar indices, mark with day's % move.
    const rets = dailyReturns(closes);
    let idxs: number[] = [];
    if (cond.type === "month") {
      const m = String(Math.min(12, Math.max(1, Math.round(cond.month)))).padStart(2, "0");
      let prevKey = "";
      for (let i = 0; i < n; i++) {
        const d = bundle.dates[i] ?? "";
        const key = d.slice(0, 7);
        if (key !== prevKey) {
          if (d.slice(5, 7) === m) idxs.push(i);
          prevKey = key;
        }
      }
    } else if (cond.type === "window") {
      const mmdd = /^\d{2}-\d{2}$/.test(cond.startMMDD) ? cond.startMMDD : "01-01";
      const years = new Set<string>();
      for (const d of bundle.dates) if (d) years.add(d.slice(0, 4));
      const targets = [...years].sort().map((y) => `${y}-${mmdd}`);
      idxs = datesToBarIndices(targets, bundle.dates);
    } else {
      const dates = calendar?.[cond.type as CalendarEventType] ?? [];
      idxs = datesToBarIndices(dates, bundle.dates);
    }
    for (const i of idxs) {
      mask[i] = true;
      value[i] = rets[i] ?? 0;
    }
  }
  return { mask, value };
}

/** Warmup bars a condition needs before its mask is meaningful (verbatim for
 *  technical types; calendar types need only 1 prior bar for the day-move). */
function warmupFor(cond: StudyCondition, extremeWindow = 252): number {
  if (cond.type === "sigma") return cond.sigmaBasis === "full" ? 30 : cond.sigmaWindow + 2;
  if (cond.type === "high52" || cond.type === "low52") return extremeWindow + 1;
  if (cond.type === "gap") return 2;
  return 1; // calendar + guidance prints need only the prior bar's close
}

/** Smear a mask forward: out[i] fires if mask fired anywhere in [i-within, i]. */
function smearMask(m: ConditionMask, within: number, n: number): ConditionMask {
  if (within <= 0) return m;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);
  let lastFire = -1;
  let lastVal: number | null = null;
  for (let i = 0; i < n; i++) {
    if (m.mask[i]) { lastFire = i; lastVal = m.value[i]; }
    if (lastFire >= 0 && i - lastFire <= within) { mask[i] = true; value[i] = lastVal; }
  }
  return { mask, value };
}

/** Combine condition masks into trigger hits. With every withinBars at 0 this
 *  reproduces PriceAction's combination exactly (AND: fires where all fire,
 *  value from the FIRST condition; OR: value from the first FIRING condition). */
function combineConditions(
  conditions: StudyCondition[],
  bundle: EventBundle,
  combinator: "AND" | "OR",
  calendar?: CalendarDates | null,
  opts?: StudyMaskOpts,
): Array<{ idx: number; val: number }> {
  const n = bundle.closes.length;
  const valid = conditions.filter(Boolean);
  if (!valid.length) return [];
  const masks = valid.map((c) => smearMask(computeStudyMask(c, bundle, calendar, opts), c.withinBars, n));
  const warmup = Math.max(...valid.map((c) => warmupFor(c, opts?.extremeWindow ?? 252)));
  const hits: Array<{ idx: number; val: number }> = [];
  for (let i = warmup; i < n; i++) {
    let fire = combinator === "AND";
    let val: number | null = null;
    for (let k = 0; k < masks.length; k++) {
      const m = masks[k].mask[i];
      if (combinator === "AND") {
        if (!m) { fire = false; break; }
        if (val == null) val = masks[k].value[i];
      } else if (m) {
        fire = true; val = masks[k].value[i]; break;
      }
    }
    if (fire && val != null) hits.push({ idx: i, val });
  }
  return hits;
}
function computeStudy(
  bundle: EventBundle,
  conditions: StudyCondition[],
  combinator: "AND" | "OR",
  calendar: CalendarDates | null,
  barMode: StudyBarMode = "daily",
  fundPts: FundPts | null = null,
): StudyResult {
  const validConds = conditions.filter(Boolean);
  const horizons = HORIZONS_BY_BAR_MODE[barMode];
  if (validConds.length === 0) return emptyStudyResult(horizons);
  // Coarse bar modes resample to period-end bars BEFORE condition evaluation,
  // so conditions AND horizons are bar-denominated (a 2σ weekly move, +3
  // months forward). Calendar dates map onto the containing coarse bar.
  const b = resampleEventBundle(bundle, barMode);
  // Each print series travels with its print-ordinal companion, so two
  // consecutive equal prints still count as two events.
  const fundSeries = fundPts
    ? Object.fromEntries(
        Object.entries(fundPts).flatMap(([k, pts]) => [
          [k, forwardFillOnDates(pts ?? [], b.dates)],
          [printsKey(k), printOrdinalsOnDates(pts ?? [], b.dates)],
        ]),
      )
    : undefined;
  const hits = combineConditions(validConds, b, combinator, calendar, {
    extremeWindow: EXTREME_WINDOW_BY_BAR_MODE[barMode],
    fundSeries,
  });
  return runEventStudy(b, hits, { horizons });
}
return { combineConditions, computeStudy };
})();

// ── Fixtures ──
const dates = weekdays("2018-01-01", "2023-12-29");
const N = dates.length;
const close = gbm(N, 11, 50, 0.015);
const open = close.map((c, i) => (i === 0 ? c : close[i - 1] * (1 + (rng(i)() - 0.5) * 0.03)));
const bundle: EventBundle = { dates, closes: close, opens: open };
const pts = (vals: number[]) => vals.map((v, i) => ({ time: dates[i], value: v }));
const cond = (over: Partial<StudyCondition>): StudyCondition => ({ ...newStudyCondition(over.type ?? "metric"), ...over });
const firing = (m: { mask: boolean[] }) => m.mask.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);

// ════════════════════════════════════════════════════════════════════════════
// 1. Outcome metric: forward changes in the metric's unit
// ════════════════════════════════════════════════════════════════════════════
{
  const dy = metricView("Dividend Yield");
  check("×100 gotcha: Dividend Yield client spec is level, bp, scale 100", dy.mode === "level" && dy.unit === "bp" && dy.spec.scale === 100, JSON.stringify(dy.spec));
  // A yield stored decimal (0.04) arrives ×100 (4.00); plant 4.00 on each event day and 4.40 five bars later.
  const winCond = cond({ type: "window", startMMDD: "03-01" });
  const yieldVals = dates.map(() => 4.0);
  const evIdx = datesToBarIndices([2018, 2019, 2020, 2021, 2022, 2023].map((y) => `${y}-03-01`), dates);
  for (const i of evIdx) for (let k = 1; k <= 25 && i + k < N; k++) yieldVals[i + k] = k >= 5 ? 4.4 : 4.0;
  const outcome: StudyOutcome = { metric: "Dividend Yield", mode: dy.mode, scale: dy.spec.scale, unit: dy.unit };
  const res = computeStudy(bundle, [winCond], "AND", null, "daily", null, { outcome, outcomePts: pts(yieldVals) });
  const ev2019 = res.events.find((e) => e.date.startsWith("2019-03"));
  check("yield 4.00 → 4.40 reads +40bp (Fwd 5d)", near(ev2019?.fwd[5], 40, 1e-9), String(ev2019?.fwd[5]));
  check("Fwd 1d = 0bp before the move", near(ev2019?.fwd[1], 0), String(ev2019?.fwd[1]));
  check("events come from the trigger (6 March windows)", res.events.length === evIdx.length, `${res.events.length} vs ${evIdx.length}`);
  check("level stats: mean of Fwd 5d = +40bp", near(res.stats.find((s) => s.horizon === 5)?.mean, 40, 1e-9));
  check("level stats: % rose at 5d = 100%", near(res.stats.find((s) => s.horizon === 5)?.pUp, 1));
  // Trigger value stays the trigger's (calendar = that day's PRICE % move).
  const i0 = evIdx[0];
  check("trigger value stays the price trigger's day move", near(res.events[0].triggerValue, (close[i0] / close[i0 - 1] - 1) * 100));

  // % mode on a multiple: 15 → 16.5 = +10%.
  const pf = metricView("P/FFO FY2");
  check("P/FFO FY2 defaults to % change", pf.mode === "pct" && pf.unit === "%");
  const mult = dates.map(() => 15);
  for (const i of evIdx) for (let k = 20; k <= 25 && i + k < N; k++) mult[i + k] = 16.5;
  const resP = computeStudy(bundle, [winCond], "AND", null, "daily", null, { outcome: { metric: "P/FFO FY2", mode: pf.mode, scale: pf.spec.scale, unit: pf.unit }, outcomePts: pts(mult) });
  check("P/FFO 15× → 16.5× reads +10% (Fwd 20d)", near(resP.events[0]?.fwd[20], 10, 1e-9), String(resP.events[0]?.fwd[20]));
  // Same multiple forced to level mode: +1.5 in its own units.
  const pfL = metricView("P/FFO FY2", "level");
  const resPL = computeStudy(bundle, [winCond], "AND", null, "daily", null, { outcome: { metric: "P/FFO FY2", mode: "level", scale: pfL.spec.scale, unit: pfL.unit }, outcomePts: pts(mult) });
  check("P/FFO level mode reads +1.5 (own units)", near(resPL.events[0]?.fwd[20], 1.5, 1e-9) && pfL.unit === "", `${resPL.events[0]?.fwd[20]} unit=${JSON.stringify(pfL.unit)}`);

  // Sparse outcome (quarterly prints on weekends): carried as of their dates, never earlier.
  const q = [{ time: "2019-03-02", value: 10 }, { time: "2019-03-09", value: 12 }]; // Saturdays
  const resQ = computeStudy(bundle, [cond({ type: "window", startMMDD: "03-04" })], "AND", null, "daily", null, { outcome: { metric: "FFO FY2", mode: "level", scale: 1, unit: "" }, outcomePts: q });
  const e19 = resQ.events.find((e) => e.date === "2019-03-04");
  // Event Mon 2019-03-04 (value 10); the Sat 03-09 print first counts on Mon 03-11 = 5 bars later.
  check("sparse outcome: Fwd 4d = 0 (print not yet usable)", near(e19?.fwd[1], 0) && e19 != null);
  check("sparse outcome: Fwd 5d = +2 (first usable on the next bar)", near(e19?.fwd[5], 2), String(e19?.fwd[5]));

  // Names without the metric: no fallback to price.
  const resNone = computeStudy(bundle, [winCond], "AND", null, "daily", null, { outcome, outcomePts: [] });
  check("no outcome series → noOutcome, zero events (never price)", resNone.noOutcome === true && resNone.events.length === 0);

  // Weekly bars: the outcome is carried onto the resampled bars.
  const resW = computeStudy(bundle, [winCond], "AND", null, "weekly", null, { outcome, outcomePts: pts(yieldVals) });
  check("weekly bars: Fwd 1w on the planted yield = +40bp", resW.events.length > 0 && resW.events.every((e) => e.fwd[1] == null || near(e.fwd[1], 40, 1e-9) || near(e.fwd[1], 0)), JSON.stringify(resW.events.map((e) => e.fwd[1])));

  // Headers in the outcome's unit; "% up" follows directionWords.
  const dyCtx = { metric: "Dividend Yield", mUnit: dy.unit, upVerb: upVerb(dy) };
  check("event log header: Fwd 5d (bp)", studyHead("fwd", { h: 5, unit: "d", ...dyCtx }).label === "Fwd 5d (bp)", studyHead("fwd", { h: 5, unit: "d", ...dyCtx }).label);
  check("upVerb: Dividend Yield = cheapened, P/FFO = richened, 10Y = rose",
    upVerb(dy) === "cheapened" && upVerb(pf) === "richened" && upVerb(metricView("Short Interest%")) === "rose",
    `${upVerb(dy)} / ${upVerb(pf)} / ${upVerb(metricView("Short Interest%"))}`);
  const fsC = { metric: "Dividend Yield", unit: dy.unit, upVerb: upVerb(dy) };
  check("forward stats headers in bp", fsHead("mean", fsC).label === "Avg change (bp)" && fsHead("std", fsC).label === "Std dev (bp)" && fsHead("vsAnyDay", fsC).label === "vs any day (bp)",
    [fsHead("mean", fsC).label, fsHead("std", fsC).label, fsHead("vsAnyDay", fsC).label].join(" | "));
  check("% up → % cheapened / % richened", fsHead("pUp", fsC).label === "% cheapened" && fsHead("pUp", { metric: "P/FFO FY2", unit: "%", upVerb: "richened" }).label === "% richened");
  check("cross headers: Avg fwd 20d (bp), vs any day 20d (bp)", studyHead("mean", { h: 20, unit: "d", ...dyCtx }).label === "Avg fwd 20d (bp)" && studyHead("edge", { h: 20, unit: "d", ...dyCtx }).label === "vs any day 20d (bp)",
    `${studyHead("mean", { h: 20, unit: "d", ...dyCtx }).label} | ${studyHead("edge", { h: 20, unit: "d", ...dyCtx }).label}`);
  check("% mode metric keeps % / pp headers", studyHead("fwd", { h: 5, unit: "d", metric: "P/FFO FY2", mUnit: "%", upVerb: "richened" }).label === "Fwd 5d %"
    && studyHead("edge", { h: 5, unit: "d", metric: "P/FFO FY2", mUnit: "%" }).label === "vs any day 5d (pp)");
}

// ════════════════════════════════════════════════════════════════════════════
// 2. Metric-condition trigger: each op on planted dates, edge + cooldown, no lookahead
// ════════════════════════════════════════════════════════════════════════════
const noLookahead = (name: string, vals: (number | null)[], c: StudyCondition, opts: { level?: number; extremeWindow?: number } = {}) => {
  const full = metricConditionMask(vals, c, opts);
  let ok = true;
  for (const k of [300, 600, 900, 1200]) {
    // Replace the future with garbage: no firing at or before k may change.
    const r = rng(k);
    const cut = vals.map((v, i) => (i > k ? (v == null ? null : v * (0.5 + r()) + (r() - 0.5) * 50) : v));
    const part = metricConditionMask(cut, c, opts);
    for (let i = 0; i <= k; i++) if (part.mask[i] !== full.mask[i] || part.value[i] !== full.value[i]) { ok = false; break; }
  }
  check(`${name}: no lookahead (future scrambled, past firings unchanged)`, ok);
};
{
  // Crosses above / below on a slow wave.
  const wave = dates.map((_, i) => 15 + 3 * Math.sin((2 * Math.PI * i) / 250));
  const up = metricConditionMask(wave, cond({ mcOp: "crossAbove", mcThreshold: 17, mcCooldown: 0 }));
  const expUp: number[] = []; for (let i = 1; i < N; i++) if (wave[i - 1] < 17 && wave[i] >= 17) expUp.push(i);
  check("crossAbove fires exactly on the upward crossings", same(firing(up), expUp) && expUp.length > 3, `${firing(up).length} vs ${expUp.length}`);
  check("crossAbove trigger value = the metric", near(up.value[expUp[0]], wave[expUp[0]]));
  const dn = metricConditionMask(wave, cond({ mcOp: "crossBelow", mcThreshold: 13, mcCooldown: 0 }));
  const expDn: number[] = []; for (let i = 1; i < N; i++) if (wave[i - 1] > 13 && wave[i] <= 13) expDn.push(i);
  check("crossBelow fires exactly on the downward crossings", same(firing(dn), expDn) && expDn.length > 3);
  noLookahead("crossAbove", wave, cond({ mcOp: "crossAbove", mcThreshold: 17 }));
  // Cooldown: a flicker around the level.
  const flick = dates.map(() => 10);
  flick[400] = 12; flick[401] = 9; flick[403] = 12; flick[404] = 9; flick[420] = 12;
  const fc = metricConditionMask(flick, cond({ mcOp: "crossAbove", mcThreshold: 11, mcCooldown: 10 }));
  check("crossAbove cooldown 10: 400 fires, 403 suppressed, 420 fires", same(firing(fc), [400, 420]), JSON.stringify(firing(fc)));
  const fc0 = metricConditionMask(flick, cond({ mcOp: "crossAbove", mcThreshold: 11, mcCooldown: 0 }));
  check("cooldown 0 keeps every crossing", same(firing(fc0), [400, 403, 420]));
  // Quarterly (sparse) points carried onto the bars: crossings fire on the first bar ≥ the print date.
  const qp = [{ time: "2019-02-15", value: 14 }, { time: "2019-05-18", value: 16 }, { time: "2019-08-15", value: 13 }, { time: "2019-11-16", value: 17 }];
  const qc = cond({ mcOp: "crossAbove", mcThreshold: 15, mcCooldown: 0, mcMetric: "FFO FY2" });
  check("gate allows a crossing on a quarterly series", metricConditionGate(qc, qp).verdict === "allow");
  const qres = computeStudy(bundle, [qc], "AND", null, "daily", null, { metricPts: { "FFO FY2": qp } });
  check("quarterly crossing fires on the first bar at/after each print (Sat 05-18 → Mon 05-20; 11-16 → 11-18)",
    same(qres.events.map((e) => e.date), ["2019-05-20", "2019-11-18"]), JSON.stringify(qres.events.map((e) => e.date)));

  // z-score: noise, then a drop that STAYS low for 40 bars → one event (rising edge).
  const r = rng(5);
  const z = dates.map(() => 15 + gauss(r) * 0.2);
  for (let i = 800; i < 840; i++) z[i] = 13;
  for (let i = 900; i < 903; i++) z[i] = 13; // a short dip …
  for (let i = 906; i < 909; i++) z[i] = 13; // … and a re-dip 6 bars after it fired (within cooldown 10)
  for (let i = 1000; i < 1003; i++) z[i] = 13; // a third, far away
  const zc = cond({ mcOp: "zLte", mcK: 2, mcWindow: 252, mcCooldown: 10 });
  const zm = metricConditionMask(z, zc);
  check("zLte: the 40-bar dip fires once, on its first bar", zm.mask[800] && !zm.mask.slice(801, 840).some(Boolean), JSON.stringify(firing(zm).filter((i) => i >= 790 && i < 860)));
  check("zLte: a short dip fires; the re-dip 6 bars later is inside the cooldown (suppressed)", zm.mask[900] && !zm.mask.slice(901, 915).some(Boolean), JSON.stringify(firing(zm).filter((i) => i >= 890 && i < 920)));
  check("zLte: a later dip fires again", zm.mask[1000], JSON.stringify(firing(zm).filter((i) => i > 860)));
  check("zLte trigger value = the z-score (< −2)", (zm.value[800] ?? 0) < -2);
  const zmNoCd = metricConditionMask(z, { ...zc, mcCooldown: 0 });
  check("zLte cooldown 0: the re-dip (new episode) fires", zmNoCd.mask[906]);
  noLookahead("zLte", z, zc);
  const zg = metricConditionMask(z.map((v) => 30 - v), cond({ mcOp: "zGte", mcK: 2, mcWindow: 252 }));
  check("zGte mirrors zLte on the flipped series", zg.mask[800] && zg.mask[1000]);
  check("gate refuses a z condition on a quarterly series", metricConditionGate(zc, qp).verdict === "block");
  const zq = computeStudy(bundle, [{ ...zc, mcMetric: "FFO FY2" }], "AND", null, "daily", null, { metricPts: { "FFO FY2": qp } });
  check("computeStudy: blocked z condition → no events + reason", zq.events.length === 0 && (zq.mcBlocked?.length ?? 0) === 1, JSON.stringify(zq.mcBlocked));
  check("gate allows z on a daily series", metricConditionGate(zc, pts(z)).verdict !== "block");

  // σ move in the metric's change unit: a +0.5pt (×100 yield = +50bp) jump on a quiet yield.
  const y = dates.map(() => 4 + gauss(r) * 0.01);
  for (let i = 1; i < N; i++) y[i] = y[i - 1] + gauss(r) * 0.01; // random walk, σ ≈ 1bp
  for (let i = 700; i < N; i++) y[i] += 0.5;
  const sc = cond({ mcOp: "sigmaMove", mcK: 4, mcWindow: 60, mcDirection: "up", mcCooldown: 5 });
  const sm = metricConditionMask(y, sc, { level: 100 });
  check("σ move ≥ 4 fires on the planted jump", sm.mask[700]);
  check("σ move trigger value is in bp (≈ +50bp)", Math.abs((sm.value[700] ?? 0) - 50) < 5, String(sm.value[700]));
  check("σ move: only the planted jump on this quiet walk", firing(sm).length <= 3, JSON.stringify(firing(sm)));
  const smDown = metricConditionMask(y, { ...sc, mcDirection: "down" }, { level: 100 });
  check("σ move direction down ignores the up jump", !smDown.mask[700]);
  noLookahead("sigmaMove", y, sc, { level: 100 });
  const smPct = metricConditionMask(y, sc);
  check("σ move in % change mode also flags the jump", smPct.mask[700] && Math.abs((smPct.value[700] ?? 0) - (y[700] / y[699] - 1) * 100) < 1e-9);

  // New 52-week high / low on a walk with a planted breakout; consecutive new highs = one episode.
  const h = dates.map(() => 20 + gauss(r) * 0.3);
  for (let i = 900; i < 910; i++) h[i] = 25 + (i - 900) * 0.1; // ten consecutive new highs
  const hc = cond({ mcOp: "high52", mcCooldown: 10 });
  const hm = metricConditionMask(h, hc, { extremeWindow: 252 });
  check("high52 fires on the breakout's first bar only", hm.mask[900] && !hm.mask.slice(901, 912).some(Boolean), JSON.stringify(firing(hm).filter((i) => i > 880 && i < 930)));
  check("high52 trigger value = the metric", near(hm.value[900], 25));
  for (let i = 1100; i < 1105; i++) h[i] = 15;
  const lm = metricConditionMask(h, cond({ mcOp: "low52" }), { extremeWindow: 252 });
  check("low52 fires on the planted low", lm.mask[1100] && !lm.mask[1101]);
  noLookahead("high52", h, hc, { extremeWindow: 252 });

  check("label names the metric and condition", studyConditionLabel(cond({ mcOp: "zLte", mcK: 2, mcWindow: 252, mcMetric: "P/FFO FY2", mcCooldown: 10 })) === "P/FFO FY2 z(252) ≤ −2 (10b cooldown)",
    studyConditionLabel(cond({ mcOp: "zLte", mcK: 2, mcWindow: 252, mcMetric: "P/FFO FY2", mcCooldown: 10 })));
  // A pre-M4 condition (no mc* fields) of type metric still evaluates with defaults.
  const bare = { ...newStudyCondition("metric") } as any;
  for (const k of Object.keys(bare)) if (k.startsWith("mc")) delete bare[k];
  check("a condition without mc* fields runs on the defaults (P/FFO FY2 z ≤ −2)", same(firing(metricConditionMask(z, bare)), firing(metricConditionMask(z, cond({ mcOp: "zLte", mcK: 2, mcWindow: 252, mcCooldown: 10 })))));
}

// ════════════════════════════════════════════════════════════════════════════
// 3. Trigger on a metric, outcome on price
// ════════════════════════════════════════════════════════════════════════════
{
  const r = rng(9);
  const pffo = dates.map(() => 15 + gauss(r) * 0.2);
  for (let i = 600; i < 620; i++) pffo[i] = 13;
  const c = cond({ mcOp: "zLte", mcK: 2, mcWindow: 252, mcMetric: "P/FFO FY2", mcCooldown: 10 });
  const res = computeStudy(bundle, [c], "AND", null, "daily", null, { metricPts: { "P/FFO FY2": pts(pffo) } });
  const ev = res.events.find((e) => e.dateIdx === 600);
  check("P/FFO z ≤ −2 fires on the planted day", !!ev, JSON.stringify(res.events.map((e) => e.dateIdx)));
  check("outcome on price: Fwd 20d = price % return from that bar", ev != null && near(ev.fwd[20], (close[620] / close[600] - 1) * 100, 1e-9));
  check("price baseline unchanged by the metric trigger", same(res.baseline, runEventStudy(bundle, [], { horizons: HORIZONS_BY_BAR_MODE.daily }).baseline));
  // Trigger metric ≠ outcome metric: z on P/FFO, outcome on a yield.
  const yv = dates.map((_, i) => 4 + (i >= 605 ? 0.25 : 0));
  const dy = metricView("Dividend Yield");
  const res2 = computeStudy(bundle, [c], "AND", null, "daily", null, {
    metricPts: { "P/FFO FY2": pts(pffo) }, outcome: { metric: "Dividend Yield", mode: "level", scale: dy.spec.scale, unit: "bp" }, outcomePts: pts(yv),
  });
  const ev2 = res2.events.find((e) => e.dateIdx === 600);
  check("trigger P/FFO, outcome Dividend Yield: Fwd 5d = +25bp", near(ev2?.fwd[5], 25, 1e-9), String(ev2?.fwd[5]));
  // AND with a price condition: the price sigma still uses price.
  const both = computeStudy(bundle, [c, cond({ type: "month", month: Number(dates[600].slice(5, 7)), withinBars: 30 })], "AND", null, "daily", null, { metricPts: { "P/FFO FY2": pts(pffo) } });
  check("metric condition ANDs with calendar conditions", both.events.every((e) => res.events.some((x) => x.dateIdx === e.dateIdx)));
}

// ════════════════════════════════════════════════════════════════════════════
// 4. Gap / open-based triggers refused for a metric outcome
// ════════════════════════════════════════════════════════════════════════════
{
  const gap = cond({ type: "gap", gapPct: 1 });
  const o: StudyOutcome = { metric: "Dividend Yield", mode: "level", scale: 100, unit: "bp" };
  check("metricOutcomeRefusal: gap + metric outcome → refused", !!metricOutcomeRefusal([gap], o));
  check("metricOutcomeRefusal: gap + price outcome → allowed", metricOutcomeRefusal([gap], null) === null);
  check("metricOutcomeRefusal: sigma + metric outcome → allowed", metricOutcomeRefusal([cond({ type: "sigma" })], o) === null);
  const res = computeStudy(bundle, [gap], "AND", null, "daily", null, { outcome: o, outcomePts: pts(dates.map(() => 4)) });
  check("computeStudy refuses a gap trigger with a metric outcome (no events)", !!res.refused && res.events.length === 0);
  const resP = computeStudy(bundle, [gap], "AND", null, "daily", null);
  check("the same gap trigger on price still runs", !resP.refused && resP.events.length > 0, String(resP.events.length));
}

// ════════════════════════════════════════════════════════════════════════════
// 5. Price trigger + price outcome: bit-identical to the pre-M4 code
// ════════════════════════════════════════════════════════════════════════════
{
  const cal: CalendarDates = {
    earnings: ["2019-02-14", "2019-05-02", "2020-02-13", "2021-07-29", "2022-10-27"],
    ex_dividend: ["2019-03-28", "2020-06-29", "2022-12-29"],
    CPI: ["2019-01-11", "2020-03-10", "2021-05-12", "2022-07-13", "2023-09-13"],
    NFP: ["2019-02-01", "2021-03-05"], FOMC: ["2019-07-31", "2020-03-15", "2022-06-15"], GDP: ["2020-07-30"],
  };
  const fundPts: FundPts = {
    "Guidance": [{ time: "2019-02-14", value: 1.5 }, { time: "2020-02-13", value: -2 }, { time: "2021-07-29", value: 0.5 }],
  };
  const C = (o: Partial<StudyCondition>) => ({ ...newStudyCondition(o.type ?? "sigma"), ...o, id: "x" } as StudyCondition);
  const suites: Array<[string, StudyCondition[], "AND" | "OR"]> = [
    ["sigma 2 rolling", [C({ type: "sigma", sigma: 2 })], "AND"],
    ["sigma band up full", [C({ type: "sigma", sigma: 1.5, sigmaMax: 3, sigmaDirection: "up", sigmaBasis: "full" })], "AND"],
    ["high52", [C({ type: "high52" })], "AND"],
    ["low52", [C({ type: "low52" })], "AND"],
    ["gap down", [C({ type: "gap", gapPct: 1, gapDirection: "down" })], "AND"],
    ["earnings", [C({ type: "earnings" })], "AND"],
    ["CPI within 3 AND sigma", [C({ type: "CPI" }), C({ type: "sigma", sigma: 1, withinBars: 3 })], "AND"],
    ["month OR window", [C({ type: "month", month: 3 }), C({ type: "window", startMMDD: "07-04" })], "OR"],
    ["guidance ≥ 0", [C({ type: "fundamental", fundKind: "Guidance", fundOp: "gte", fundThreshold: 0 })], "AND"],
    ["guidance any", [C({ type: "fundamental", fundKind: "Guidance", fundOp: "any" })], "AND"],
  ];
  const withNulls: EventBundle = { dates, closes: close.map((c, i) => (i % 97 === 5 ? null : c)), opens: open.map((o, i) => (i % 89 === 3 ? null : o)) };
  let allSame = true;
  const diffs: string[] = [];
  for (const [name, conds, comb] of suites) {
    for (const bm of ["daily", "weekly", "monthly"] as StudyBarMode[]) {
      for (const [bn, b] of [["clean", bundle], ["nulls", withNulls]] as const) {
        const oldR = OLD.computeStudy(b, conds, comb, cal, bm, fundPts);
        const newR = computeStudy(b, conds, comb, cal, bm, fundPts);
        const newR2 = computeStudy(b, conds, comb, cal, bm, fundPts, undefined);
        const newR3 = computeStudy(b, conds, comb, cal, bm, fundPts, { outcome: null });
        if (!same(oldR, newR) || !same(oldR, newR2) || !same(oldR, newR3)) { allSame = false; diffs.push(`${name}/${bm}/${bn}`); }
        // combineConditions itself, on the resampled bundle.
        const rb = resampleEventBundle(b, bm);
        const opts: StudyMaskOpts = { extremeWindow: EXTREME_WINDOW_BY_BAR_MODE[bm] };
        if (!same(OLD.combineConditions(conds, rb, comb, cal, opts as any), combineConditions(conds, rb, comb, cal, opts))) { allSame = false; diffs.push(`combine ${name}/${bm}/${bn}`); }
      }
    }
  }
  check("price studies bit-identical to the pre-M4 computeStudy (10 trigger sets × D/W/M × clean/nulls)", allSame, diffs.join(", "));
  const anyEvents = suites.every(([, conds, comb]) => computeStudy(bundle, conds, comb, cal, "daily", fundPts).events.length > 0);
  check("…and every price suite produced events (the comparison is not vacuous)", anyEvents);
  check("empty conditions unchanged", same(computeStudy(bundle, [], "AND", cal, "daily"), OLD.computeStudy(bundle, [], "AND", cal, "daily")));

  // Price headers unchanged (no metric ctx).
  const priceHeads: Record<string, string> = {
    fwd: "Fwd 5d %", "agg-avgMean": "Avg of name means %", "agg-medMean": "Median name mean %", "agg-avgPUp": "Avg % up",
    "agg-avgVsAnyDay": "Avg vs any day (pp)", mean: "Avg fwd 5d %", median: "Median fwd 5d %", pUp: "% up 5d", baseMean: "Any-day avg 5d %", edge: "vs any day 5d (pp)",
  };
  const bad = Object.entries(priceHeads).filter(([k, v]) => headerOf(STUDY_COLS[k], { h: 5, unit: "d" }) !== v).map(([k]) => `${k}=${headerOf(STUDY_COLS[k], { h: 5, unit: "d" })}`);
  check("price study headers unchanged", bad.length === 0, bad.join(", "));
  const fsPrice: Record<string, string> = {
    mean: "Avg return %", median: "Median return %", std: "Std dev %", pUp: "% up", p25p75: "25th / 75th pct %", minMax: "Min / max %",
    anyDayMean: "Any-day avg %", anyDayPUp: "Any-day % up", vsAnyDay: "vs any day (pp)",
  };
  const badFs = Object.entries(fsPrice).filter(([k, v]) => headerOf(FS[k], {}) !== v).map(([k]) => `${k}=${headerOf(FS[k], {})}`);
  check("price forward-stats headers unchanged", badFs.length === 0, badFs.join(", "));
  check("price forward-stats headers with a horizon unchanged", headerOf(FS.mean, { h: "21d" }) === "Avg return 21d %" && headerOf(FS.vsAnyDay, { h: "21d" }) === "vs any day 21d (pp)");
}

console.log(fails ? `\n${fails} FAILURE(S)` : "\nall M4 checks passed");
process.exit(fails ? 1 : 0);
