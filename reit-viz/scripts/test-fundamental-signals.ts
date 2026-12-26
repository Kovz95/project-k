// Golden tests for the fundamental print-signal kernel (lib/fundamentalSignals)
// and its two consumers that need no browser: the Universal catalog's
// `fundamental` family and the Event Lab's "Fundamental print" condition.
// Run: npx tsx scripts/test-fundamental-signals.ts
import {
  printOrdinalsOnDates, printsOf, printsKey, conceptSignalMetric, fundMeasureUnit, fundSignalMetrics, detectFundSignal,
  detectYoySignFlip, detectAcceleration, detectInflection, detectPrintExtreme, detectChange, detectLevelCross,
  detectVsInitialGuidance, vsInitialGuidanceGap, FUND_SIGNAL_IDS, type Print,
} from "../client/src/lib/fundamentalSignals";
import { UNIVERSAL_SIGNAL_CATALOG, requiredValuationMetrics } from "../client/src/lib/universalSignalCatalog";
import { newStudyCondition, computeStudyMask, studyConditionLabel, fundSeriesKey, fundSeriesMetric } from "../client/src/lib/eventSources";
import { forwardFillOnDates } from "../client/src/lib/guidanceMetrics";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const P = (vals: number[]): Print[] => vals.map((value, idx) => ({ idx: idx * 10, value }));
const idx = (vals: number[]) => vals.map((_, i) => i * 10);

console.log("1. prints of a forward-filled series");
{
  const dates = ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09"];
  const pts = [{ time: "2024-01-03", value: 95 }, { time: "2024-01-05", value: 95 }, { time: "2024-01-09", value: 96 }];
  const values = forwardFillOnDates(pts, dates);
  const ords = printOrdinalsOnDates(pts, dates);
  check(eq(ords, [null, 1, 1, 2, 2, 3]), "ordinals forward-fill 1,2,3 from each print date", ords);
  check(eq(printsOf(values, ords).map((p) => p.idx), [1, 3, 5]), "with ordinals: an equal consecutive print (95 → 95) is still a print");
  check(eq(printsOf(values).map((p) => p.idx), [1, 5]), "without ordinals: only value changes count (the guidance fallback)");
  check(eq(printsOf(values, ords).map((p) => p.value), [95, 95, 96]), "print values ride along");
  const stale: (number | null)[] = [null, 95, 95, null, null, 96];
  check(eq(printsOf(stale, ords).map((p) => p.idx), [1, 5]), "a null (stale) value bar is never a print even when the ordinal ticks");
  check(eq(printOrdinalsOnDates([{ time: "2024-01-04", value: NaN }, { time: "2024-01-05", value: 1 }], dates), [null, null, null, 1, 1, 1]), "non-finite points are skipped in the ordinals");
}

console.log("2. metric names");
{
  check(conceptSignalMetric("revenue", "level") === "Reported · Revenue (Q)", "level = the virtual base");
  check(conceptSignalMetric("revenue", "yoy") === "Reported · Revenue (Q) YoY %", "YoY of a $m concept is a % change");
  check(conceptSignalMetric("noi_margin", "yoy") === "Reported · NOI margin (Q) YoY Δpts", "YoY of a percent-unit concept is Δpts");
  check(conceptSignalMetric("noi_margin", "yoy_bps") === "Reported · NOI margin (Q) YoY Δbps", "margin inflection reads Δbps");
  check(conceptSignalMetric("dps", "qoq") === "Reported · Dividend per share (Q) QoQ %", "dividend change reads QoQ %");
  check(conceptSignalMetric("ffo_ps", "level", "FY") === "Reported · FFO per share (FY)", "FY cadence");
  check(conceptSignalMetric("revenue", "yoy_accel") === "Reported · Revenue (Q) YoY % ΔQoQ" && conceptSignalMetric("occupancy", "yoy_accel") === "Reported · Occupancy (Q) YoY Δpts ΔQoQ" && conceptSignalMetric("ffo_ps", "yoy_accel", "FY") === "Reported · FFO per share (FY) YoY % ΔYoY", "YoY acceleration reads the second-order transform (ΔQoQ on Q, ΔYoY on FY)");
  check(fundMeasureUnit("revenue", "yoy_accel") === "pts" && fundMeasureUnit("occupancy", "yoy_accel") === "pts", "acceleration is always in points");
  check(fundMeasureUnit("noi_margin", "yoy") === "pts" && fundMeasureUnit("revenue", "yoy") === "%" && fundMeasureUnit("net_debt_ebitda", "level") === "mult", "measure units");
  check(eq(fundSignalMetrics("fund.vs_guidance_mid", { family: "FFO/share", k: 1 }), ["Reported FFO/share actual vs initial guidance %"]), "vs-guidance reads the shared guidance-walk series (Phase D: one definition app-wide)");
  check(fundSignalMetrics("fund.print_today", {}).length === 6 && fundSignalMetrics("fund.print_today", {})[0] === "Reported · Revenue (Q)", "print_today lists the headline concepts, revenue first");
}

console.log("3. detectors");
{
  const yoy = P([-3, -1, 2, 4, -0.5, 1]);
  check(eq(detectYoySignFlip(yoy, "long"), [20, 50]) && eq(detectYoySignFlip(yoy, "short"), [40]), "sign flip: to positive at prints 3 and 6, to negative at print 5");
  check(eq(detectYoySignFlip(P([0, 2, -1]), "long"), []), "0 → positive is not a flip (strict sign change)");
  check(eq(detectAcceleration(yoy, 2, "long"), [10, 20, 30]) && eq(detectAcceleration(yoy, 2, "short"), [40]) && eq(detectAcceleration(yoy, 2.5, "long"), [20]), "acceleration ±2 pts: +2, +3, +2 long; −4.5 short; ±2.5 keeps only the +3");
  const bps = P([-50, -120, -30, 40, 60, -10]);
  check(eq(detectInflection(bps, 2, "long"), [30]) && eq(detectInflection(bps, 2, "short"), [50]), "inflection after 2 same-sign prints: turns positive at print 4, negative at print 6");
  check(eq(detectInflection(bps, 3, "long"), [30]) && eq(detectInflection(bps, 3, "short"), []), "N=3: the negative turn had only 2 positives before it");
  const occ = P([94, 95, 96, 95.5, 97, 93, 92]);
  check(eq(detectPrintExtreme(occ, 3, "long"), [40]) && eq(detectPrintExtreme(occ, 3, "short"), [50, 60]), "3-print extremes: new high at 97 (96 had only 2 prints before it), new lows at 93 and 92");
  check(eq(detectPrintExtreme(occ, 8, "long"), []), "not enough prior prints → nothing");
  const dps = P([0, 2.5, 0, -10, 1]);
  check(eq(detectChange(dps, 0, "long"), [10, 40]) && eq(detectChange(dps, 2, "long"), [10]) && eq(detectChange(dps, 0, "short"), [30]) && eq(detectChange(dps, 15, "short"), []), "dividend change: any raise / ≥2% raise / cut / ≥15% cut");
  const lev = P([5.8, 6.2, 6.0, 5.9, 7.1]);
  check(eq(detectLevelCross(lev, 6, "short"), [10, 40]) && eq(detectLevelCross(lev, 6, "long"), [30]), "leverage crosses 6×: above at prints 2 and 5, below at print 4 (6.0 is not below)");
  check(eq(detectFundSignal("fund.print_today", {}, "long", (k) => (k === "Reported · FFO per share (Q)" ? [null, 1, 1, 2] : undefined)), [1, 3]), "print_today falls through to the first headline concept the company maps (revenue missing → FFO/share) and reads value changes without ordinals");
  check(eq(detectFundSignal("fund.print_today", {}, "short", (k) => (k === "Reported · Revenue (Q)" ? [1, 1, 1] : k === printsKey("Reported · Revenue (Q)") ? [1, 2, 3] : undefined)), [0, 1, 2]), "…and with ordinals every print counts, both directions alike");
}

console.log("4. FY actual vs initial guidance");
{
  // FY prints at bars 100 (FY23 = 6.00) and 200 (FY24 = 6.60); guidance mid prints: on the FY23 bar (ambiguous: next year's
  // guidance issued with Q4), then 1Q24 (bar 120) 6.30 = the year's INITIAL, raised at 2Q24 (bar 150) 6.50.
  const fy = [{ idx: 100, value: 6.0 }, { idx: 200, value: 6.6 }];
  const g = [{ idx: 100, value: 6.1 }, { idx: 120, value: 6.3 }, { idx: 150, value: 6.5 }];
  check(Math.abs((vsInitialGuidanceGap(fy, g, 200) ?? 0) - (6.6 / 6.3 - 1) * 100) < 1e-9, "gap uses the first in-year print (bar 120 = 6.30), not the same-day print on the prior FY bar nor the later raise");
  check(eq(detectVsInitialGuidance(fy, g, 1, "long"), [200]) && eq(detectVsInitialGuidance(fy, g, 5, "long"), []) && eq(detectVsInitialGuidance(fy, g, 1, "short"), []), "fires long at ±1% (gap +4.8%), not at ±5%, never short");
  check(vsInitialGuidanceGap(fy, g, 100) === null, "the first FY print has no in-year guidance before it → no gap");
  check(eq(detectVsInitialGuidance(fy, [{ idx: 120, value: 0 }], 1, "long"), []), "a zero guidance midpoint is skipped");
}

console.log("5. Universal catalog wiring");
{
  const fund = UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.family === "fundamental");
  check(fund.length === 9, "fundamental family = guidance gap + 8 reported-print signals", fund.map((s) => s.id));
  check(FUND_SIGNAL_IDS.every((id) => fund.some((s) => s.id === id)), "every kernel signal id is in the catalog");
  const yoyFlip = fund.find((s) => s.id === "fund.yoy_sign_flip")!;
  check(eq(yoyFlip.requires.valuation, ["Reported · Revenue (Q) YoY %", "Reported · NOI (Q) YoY %", "Reported · FFO per share (Q) YoY %", "Reported · AFFO per share (Q) YoY %", "Reported · EPS (Q) YoY %"]), "requires.valuation = the union of the presets' virtual metrics", yoyFlip.requires.valuation);
  check(yoyFlip.paramPresets.every((p) => p.id === p.params.concept), "concept presets are keyed by the concept id (saved screens stay readable)");
  const req = requiredValuationMetrics(new Set(["fund.margin_inflection", "fund.dividend_change"]));
  check(eq(req.sort(), ["Reported · Dividend per share (Q) QoQ %", "Reported · EBITDA margin (Q) YoY Δbps", "Reported · NOI margin (Q) YoY Δbps"]), "requiredValuationMetrics unions only the enabled signals", req);
  // detect() through the bundle: a NOI-margin Δbps series on a 60-bar axis with prints every 10 bars
  const dates = Array.from({ length: 60 }, (_, i) => `2024-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`);
  const pts = [-50, -120, -30, 40, 60, -10].map((value, k) => ({ time: dates[k * 10], value }));
  const m = "Reported · NOI margin (Q) YoY Δbps";
  const bundle: any = { subject: "AAA", dates, closes: dates.map(() => 1), valuation: { [m]: forwardFillOnDates(pts, dates), [printsKey(m)]: printOrdinalsOnDates(pts, dates) } };
  const infl = fund.find((s) => s.id === "fund.margin_inflection")!;
  check(eq(infl.detect(bundle, { concept: "noi_margin", n: 2 }, "long"), [30]) && eq(infl.detect(bundle, { concept: "noi_margin", n: 2 }, "short"), [50]), "margin inflection through the catalog's detect() on a bundle");
  check(eq(infl.detect(bundle, { concept: "ebitda_margin", n: 2 }, "long"), []), "a concept the bundle lacks yields nothing (unmapped company)");
}

console.log("6. Event Lab condition");
{
  const c = newStudyCondition("fundamental");
  check(c.fundKind === "Concept" && c.fundConcept === "ffo_ps" && c.fundMeasure === "yoy" && c.fundOp === "gte" && c.fundThreshold === 0, "new fundamental condition defaults to FFO/share YoY ≥ 0");
  check(fundSeriesKey(c) === "Reported · FFO per share (Q) YoY %" && fundSeriesMetric(c) === fundSeriesKey(c), "a Concept condition's series key is its virtual metric");
  check(fundSeriesKey({ fundKind: "Guidance", fundConcept: "", fundMeasure: "yoy" }) === "Guidance" && fundSeriesMetric({ fundKind: "Guidance", fundConcept: "", fundMeasure: "yoy" }) === null, "the guidance slot keeps its key and fetches no metric");
  check(studyConditionLabel(c) === "FFO per share YoY change ≥ 0 %", "label", studyConditionLabel(c));
  check(studyConditionLabel({ ...c, fundOp: "any", fundConcept: "occupancy", fundMeasure: "level" }) === "Occupancy print", "'any' reads as a plain print event");
  check(studyConditionLabel({ ...c, fundKind: "Guidance", fundOp: "lte", fundThreshold: -1 }) === "Guidance vs consensus @ issuance ≤ -1", "guidance label unchanged");
  const dates = Array.from({ length: 40 }, (_, i) => `2024-01-${String(1 + i).padStart(2, "0")}`);
  const pts = [{ time: dates[5], value: 2 }, { time: dates[15], value: 2 }, { time: dates[25], value: -3 }, { time: dates[35], value: 4 }];
  const key = fundSeriesKey(c);
  const fundSeries = { [key]: forwardFillOnDates(pts, dates), [printsKey(key)]: printOrdinalsOnDates(pts, dates) };
  const bundle: any = { dates, closes: dates.map(() => 1), opens: dates.map(() => 1) };
  const on = (mask: { mask: boolean[]; value: (number | null)[] }) => mask.mask.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  check(eq(on(computeStudyMask(c, bundle, null, { fundSeries })), [5, 15, 35]), "≥ 0 fires on the three non-negative prints, including the repeated 2");
  check(eq(on(computeStudyMask({ ...c, fundOp: "any" }, bundle, null, { fundSeries })), [5, 15, 25, 35]), "'any print' fires on every print");
  check(eq(on(computeStudyMask({ ...c, fundOp: "lte", fundThreshold: -1 }, bundle, null, { fundSeries })), [25]), "≤ −1 fires on the −3 print only");
  const m = computeStudyMask({ ...c, fundOp: "any" }, bundle, null, { fundSeries });
  check(m.value[25] === -3 && m.value[35] === 4, "the trigger value is the printed value");
  check(eq(on(computeStudyMask(c, bundle, null, { fundSeries: { Guidance: fundSeries[key] } })), []), "a series stored under another key yields no events");
}

console.log(failures ? `${failures} FAILURE(S)` : "all fundamental-signal tests passed");
process.exit(failures ? 1 : 0);
