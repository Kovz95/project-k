// The fiscal-year roll between uploads (docs/live-valuation-plan.md §4.3, P5): which series an
// FY1 row takes over, the day it does, and that the roll-aware math reads it as a roll.
// Run from reit-viz/: npx tsx scripts/test-fy-roll.ts
import fs from "fs";
import { fyLabelOf, nextYearSeries } from "../shared/fyLabels";
import { detectFyRolls, fyRollsFromDates, rollFactorsOn, sameYearFrom } from "../shared/fyRoll";
import { ntmRows } from "../shared/growthAdjusted";
import { computeRevisionMomentum } from "../shared/revisionMomentum";
import { classifyPriceSeries } from "../shared/valuationRules";
import { asOfDetail, asOfText, summarizeAsOf, valuationTitle, type ValuationAsOf } from "../shared/valuationAsOf";
import { pastRolls, rollDayFor, rollSeason, type Print } from "../server/fyRollDay";
import { makePriceStat, tailAcrossRoll, type TailInput } from "../server/priceTail";
import { ntmEstimate } from "../client/src/lib/bullBearMultiple";

let fails = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? ` ${JSON.stringify(detail)?.slice(0, 500)}` : ""}`); };
const near = (a: number | null | undefined, b: number, tol = 1e-9) => a != null && Math.abs(a / b - 1) < tol;

// ── labels ──
const names = Object.keys(JSON.parse(fs.readFileSync(new URL("./fixtures/valuation-metric-names.json", import.meta.url), "utf8")).kinds);
const has = (n: string) => names.includes(n);
const want: Record<string, string | null> = {
  "P/FFO (FY1)": "P/FFO FY2", "P/AFFO (FY1)": "P/AFFO FY2", "P/E (FY1)": "P/E FY2", "P / EPRA Earnings (FY1)": "P / EPRA Earnings (FY2)", "P/B (FY1)": "P/B (FY2)",
  "FFO FY1": "FFO FY2", "Sales FY1": "Sales FY2", "Operating Income (consensus FY1)": "Operating Income (consensus FY2)", "EPRA Earnings per share (consensus FY1)": "EPRA Earnings per share (consensus FY2)",
  "FY1 FFO Growth": "FY2 FFO Growth", "Sales growth (FY1)": "Sales growth (FY2)", "AFFO Yield FY1": "AFFO Yield FY2", "FCF/P (FY1)": "FCF/P (FY2)",
  // reported numbers, next-year rows, and rows the vendor doesn't roll at the report
  "FFO FY0": null, "P/FFO (FY0)": null, "FFO LTM": null, "P/FFO FY2": null, "FY2 FFO Growth": null, "FFO (guidance FY1)": null, "Implied FY1 growth vs reported FFO": null,
  "Dividend per share (consensus FY1)": null, "Dividend Yield (FY1)": null, "NAV per share (consensus FY1)": null, "Return on equity (consensus FY1)": null, "P/TBV (FY1)": null, "close": null,
};
for (const [m, w] of Object.entries(want)) check(`${m} → ${w ?? "its own"}`, nextYearSeries(m, has) === w, nextYearSeries(m, has));
check("every FY1 row that rolls has its FY2 row and the same kind", names.filter((m) => fyLabelOf(m) === 1).every((m) => { const s = nextYearSeries(m, has); return !!s && classifyPriceSeries(s) === classifyPriceSeries(m); }), names.filter((m) => fyLabelOf(m) === 1 && !nextYearSeries(m, has)));
check("without an FY2 row it keeps its own", nextYearSeries("FFO FY1", (n) => n === "FFO FY1") === null);

// ── a name with four years of history, rolling each February the day after its report ──
const D: string[] = [];
for (let d = new Date("2023-01-02T00:00:00Z"); d <= new Date("2027-03-12T00:00:00Z"); d = new Date(d.getTime() + 864e5)) if (d.getUTCDay() % 6) D.push(d.toISOString().slice(0, 10));
const ROLLS = ["2023-02-10", "2024-02-09", "2025-02-13", "2026-02-12"], WB = "2027-01-29", REPORT = "2027-02-10", ROLL = "2027-02-11";
const n = D.indexOf(WB) + 1, yearOf = (d: string) => ROLLS.filter((r) => r <= d).length; // fiscal years passed
const G = 1.05, fy1 = D.slice(0, n).map((d, i) => 4 * G ** yearOf(d) + (i % 40 === 7 ? 0.004 : 0)), fy2 = fy1.map((v, i) => 4 * G ** (yearOf(D[i]) + 1));
const close = D.map((_, i) => 80 + 6 * Math.sin(i / 17));
const S: Record<string, (number | null)[]> = {
  close: close.slice(0, n), "FFO FY1": fy1, "FFO FY2": fy2, "Sales FY1": fy1.map((v) => v * 100), "Sales FY2": fy2.map((v) => v * 100),
  "P/FFO (FY1)": fy1.map((v, i) => close[i] / v), "P/FFO FY2": fy2.map((v, i) => close[i] / v), "FFO FY0": fy1.map((v) => v / G), "FY1 FFO Growth": fy1.map(() => 0.05), "FY2 FFO Growth": fy1.map(() => 0.05),
  "EPS FY1": fy1.map(() => 1), "EPS FY2": fy1.map(() => -0.2), "P/E (FY1)": close.slice(0, n), "P/E FY2": fy1.map(() => null), // next year's earnings negative
  "AFFO FY1": fy1, "P/AFFO (FY1)": fy1.map((v, i) => close[i] / v),                                                  // no FY2 estimate at all
};
const get = (m: string) => S[m];
const rolls = pastRolls(get, D, n);
check("the history's own rolls are found", JSON.stringify(rolls) === JSON.stringify(ROLLS), rolls);
const ext = D.slice(n), P = (date: string, time: Print["time"], eps: number | null = 1): Print => ({ date, time, epsActual: eps, revenueActual: null });
const day = (prints: Print[], wb = WB) => rollDayFor(rolls, prints, wb, D.slice(D.indexOf(wb) + 1));
check("after the close: the next trading day", day([P(REPORT, "amc")]) === ROLL, day([P(REPORT, "amc")]));
check("no time given: the next trading day", day([P(REPORT, "")]) === ROLL);
check("before the open: the same day", day([P(REPORT, "bmo")]) === REPORT);
check("a Friday after-close report: Monday", day([P("2027-02-12", "amc")]) === "2027-02-15", day([P("2027-02-12", "amc")]));
check("a date without results isn't a report", day([P(REPORT, "amc", null)]) === null);
check("other quarters' reports don't roll", day([P("2027-02-26", "amc")].map((p) => ({ ...p, date: "2027-04-28" }))) === null && rollDayFor(rolls, [P("2026-10-28", "amc")], "2026-10-20", D.slice(D.indexOf("2026-10-21"))) === null);
check("a report the workbook covers is the vendor's to roll", day([P(REPORT, "amc")], "2027-02-12") === null && day([P(REPORT, "bmo")], REPORT) === null);
check("…and on the workbook's last day, after the close, ours", rollDayFor(rolls, [P(REPORT, "amc")], REPORT, D.slice(D.indexOf(REPORT) + 1)) === ROLL);
check("…unless the workbook rolled that day (a wrong report time)", rollDayFor([...rolls, REPORT], [P(REPORT, "")], REPORT, D.slice(D.indexOf(REPORT) + 1)) === null);
check("a report later than the last close waits", rollDayFor(rolls, [P("2027-03-12", "amc")], WB, ext) === null);
check("no usual roll date, no roll", rollSeason(["2018-11-05", "2019-02-28"]) === null && rollSeason(["2026-02-01"]) === null && rollSeason([]) === null);

// ── the new days ──
const closeExt = close.slice(n), none = ext.map(() => null);
const t: TailInput = { n, ext: ext.length, closeWb: S.close, closeExt, bars: { open: none, high: none, low: none }, lastIdx: n - 1, priceStat: makePriceStat(D, close, close, close) };
const k = ext.indexOf(ROLL), tail = (m: string, from = k) => tailAcrossRoll(m, get, t, from);
const e1 = fy1[n - 1], e2 = fy2[n - 1];
check("FFO FY1 is the old FY2 from the roll, the old FY1 before", tail("FFO FY1").every((v, i) => v === (i < k ? e1 : e2)));
check("P/FFO (FY1) is the close ÷ the old FY2 from the roll", tail("P/FFO (FY1)").every((v, i) => near(v, closeExt[i]! / (i < k ? e1 : e2))));
check("P/FFO FY2 goes on with the price, on the same estimate", tail("P/FFO FY2").every((v, i) => near(v, closeExt[i]! / e2)));
check("FY0 and everything without a label is untouched", tail("FFO FY0").every((v) => v === S["FFO FY0"][n - 1]) && tail("close").every((v, i) => near(v, closeExt[i]!)));
check("next year's earnings negative: no P/E from the roll", tail("P/E (FY1)").every((v, i) => (i < k ? v != null : v == null)) && tail("EPS FY1")[k] === -0.2);
check("no estimate for next year: the row keeps its own", tail("AFFO FY1").every((v) => v === e1) && tail("P/AFFO (FY1)").every((v, i) => near(v, closeExt[i]! / e1)));
check("no roll: exactly the held values", tail("FFO FY1", -1).every((v) => v === e1));

// ── math that compares FY1 with FY2 ──
const full1 = [...fy1, ...tail("FFO FY1")] as number[], full2 = [...fy2, ...tail("FFO FY2")] as number[];
const r = n + k;
check("the stretch where both are the same year is found", sameYearFrom(full1, full2) === r && sameYearFrom(fy1, fy2) === -1 && sameYearFrom([1, 1, 1], [1, 1, 1]) === -1, sameYearFrom(full1, full2));
const pts = (a: number[]) => a.map((value, i) => ({ time: D[i], value }));
for (const [what, info] of [["detected", detectFyRolls(pts(full1), pts(full2), "FY1")], ["beside recorded roll days", fyRollsFromDates(pts(full1), pts(full2), "FY1", ROLLS)]] as const) {
  const f = rollFactorsOn(D, info);
  check(`FY1's step is a roll, not a revision (${what})`, info.dates.includes(ROLL) && near(full1[r - 1] * f[r - 1], full1[r] * f[r]), info.dates);
}
check("FY2 didn't step, so nothing is taken out of it", near(rollFactorsOn([D[r - 1]], detectFyRolls(pts(full1), pts(full2), "FY2"))[0], 1));
const pairs = (a: number[]) => a.map((v, i) => [i, v] as [number, number]);
const rm = computeRevisionMomentum(pairs(full1), D, null, { period: "FY1", fy1: pairs(full1), fy2: pairs(full2) });
check("Ranking's 30-day revision across the roll is zero", Math.abs(rm.rev30d ?? 9) < 1e-6 && !!rm.rollsRemoved?.includes(ROLL), rm);
const g = (m: string) => ({ close: pairs(close), "FFO FY1": pairs(full1), "FFO FY2": pairs(full2), "FY1 FFO Growth": pairs([...fy1.map(() => 0.05), ...tail("FY1 FFO Growth") as number[]]) } as Record<string, [number, number][]>)[m];
const ntm = ntmRows("FFO", g)!, at = (i: number) => ntm.find((x) => x.i === i)!;
check("the next-12-month estimate doesn't step back a year", near(at(D.length - 1).est, e2) && Math.abs(at(r).est / at(r - 1).est - 1) < 0.01, [at(r - 1), at(r)]);
check("…and its growth stays the last known, not zero", near(at(D.length - 1).g, 0.05, 1e-6), at(D.length - 1));
const est = ntmEstimate(D, full1, full2, [...ROLLS, ROLL])!;
check("Bull / Bear's next-12-month estimate likewise", near(est[D.length - 1], e2) && Math.abs(est[r] / est[r - 1] - 1) < 0.01, [est[r - 1], est[r], e2]);

// ── the words ──
const T = (rolled?: string) => ({ price: "2027-02-19", source: "yahoo" as const, estimates: WB, ev: WB, ...(rolled ? { rolled } : {}) });
const A: ValuationAsOf = { mode: "factset", workbookLastDate: WB, extendedThrough: "2027-02-19", appliedAt: "x", tickers: { AAA: T(ROLL), BBB: T() }, globalUniverse: { exportDate: null } };
check("tooltip on FY1", /FY1 is the next year since 02-11 \(Q4 reported\): the workbook's FY2 estimate/.test(valuationTitle(A, "AAA", "P/FFO (FY1)") ?? ""), valuationTitle(A, "AAA", "P/FFO (FY1)"));
check("tooltip on FY2", /the same year as FY1 since 02-11/.test(valuationTitle(A, "AAA", "P/FFO FY2") ?? ""));
check("nothing on LTM or on a name that hasn't rolled", !/FY1/.test(valuationTitle(A, "AAA", "P/FFO LTM") ?? "") && !/FY1/.test(valuationTitle(A, "BBB", "P/FFO (FY1)") ?? ""));
const s = summarizeAsOf(A, ["P/FFO FY2"])!;
check("the chip counts them, its tooltip names them", asOfText(s).endsWith("FY1 = FY2 for 1 name") && /One name has reported Q4[\s\S]*AAA 02-11/.test(asOfDetail(s)) && !/FY1/.test(asOfText(s, true)), [asOfText(s), asOfDetail(s)]);
check("not on an LTM multiple, nor on a page set before the roll", !summarizeAsOf(A, ["P/FFO LTM"])!.rolled.length && !summarizeAsOf(A, ["P/FFO FY2"], undefined, undefined, "2027-02-10")!.rolled.length);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
