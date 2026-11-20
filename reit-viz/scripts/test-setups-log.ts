// Golden tests for the Setups monthly log: shared/usMarketCalendar.ts + lib/setupsLog.ts.
//   npx tsx scripts/test-setups-log.ts <prices.json> <market.json>
// prices.json / market.json = the study price files ({ TICKER: { dates, o, h, l, c, a } }).
import fs from "fs";
import { nyseHolidays, isNyseTradingDay, lastNyseTradingDayOfMonth, nextNyseTradingDay, nextNyseMonthEnd, easterSunday } from "../shared/usMarketCalendar";
import {
  compactSetupsResult, scoreSetupsLogEntry, setupsLogRecord, dueMonthEnds, isLateEntry, normalizeSetupsLogSpec, sameSetupsLogSpec,
  setupsLogCfg, SETUPS_LOG_SETTINGS_DEFAULTS, type SetupsLogPayload, type ScoredEntry,
} from "../client/src/lib/setupsLog";
import { runPairSetups, nwT, type SetupsBarRow } from "../client/src/lib/pairSetupsRun";

const [, , PRICES, MARKET] = process.argv;
// The study data files aren't in the repo: without them the data-free calendar checks still run and
// the data sections are skipped, so a full test run stays readable.
const HAVE_DATA = [PRICES, MARKET].every((f) => f && fs.existsSync(f));
const raw: Record<string, any> = HAVE_DATA ? JSON.parse(fs.readFileSync(PRICES, "utf8")) : {};
const mkt: Record<string, any> = HAVE_DATA ? JSON.parse(fs.readFileSync(MARKET, "utf8")) : {};
const toRow = (r: any): SetupsBarRow => ({ dates: r.dates, opens: r.o, highs: r.h, lows: r.l, closes: r.c, adjCloses: r.a });
let fails = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`); if (!ok) fails++; };
const near = (x: number | null, y: number | null, tol: number) => (x == null || y == null ? x === y : Math.abs(x - y) <= tol);

// ── 1. NYSE calendar ──
{
  const want2026 = ["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"];
  const want2027 = ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"];
  const got = (y: number) => [...nyseHolidays(y)].sort();
  check("NYSE holidays 2026 (Jul 4 on a Saturday → Fri Jul 3)", JSON.stringify(got(2026)) === JSON.stringify(want2026), got(2026).join(" "));
  check("NYSE holidays 2027 (Juneteenth Sat → Fri, Jul 4 Sun → Mon, Christmas Sat → Fri)", JSON.stringify(got(2027)) === JSON.stringify(want2027), got(2027).join(" "));
  check("Saturday New Year (2022, 2028) is not observed; Sunday (2023) → Monday", !got(2022).some((d) => d.endsWith("-01-01") || d === "2021-12-31") && !got(2028).some((d) => d.startsWith("2028-01-0")) && got(2023).includes("2023-01-02"));
  check("Easter dates", easterSunday(2024) === "2024-03-31" && easterSunday(2025) === "2025-04-20" && easterSunday(2026) === "2026-04-05" && easterSunday(2029) === "2029-04-01");
  const lt = [["2026-11-10", "2026-11-30"], ["2026-12-01", "2026-12-31"], ["2027-05-03", "2027-05-28"], ["2029-03-01", "2029-03-29"], ["2026-10-02", "2026-10-30"], ["2026-01-15", "2026-01-30"]];
  check("last trading day of the month (Memorial Day / Good Friday month-ends)", lt.every(([d, w]) => lastNyseTradingDayOfMonth(d) === w), lt.map(([d]) => lastNyseTradingDayOfMonth(d)).join(" "));
  check("next trading day (over Thanksgiving, a weekend, New Year)", nextNyseTradingDay("2026-11-25") === "2026-11-27" && nextNyseTradingDay("2026-10-30") === "2026-11-02" && nextNyseTradingDay("2026-12-31") === "2027-01-04");
  check("next month-end on/after a date", nextNyseMonthEnd("2026-11-19") === "2026-11-30" && nextNyseMonthEnd("2026-11-30") === "2026-11-30" && nextNyseMonthEnd("2027-05-29") === "2027-06-30");
  // against 16 years of real VNQ trading days
  if (HAVE_DATA) {
  const vnq: string[] = mkt.VNQ.dates;
  const special = new Set(["2012-10-29", "2012-10-30", "2018-12-05", "2025-01-09"]); // Sandy, two days of mourning
  const notTrading = vnq.filter((d) => !isNyseTradingDay(d));
  const have = new Set(vnq), missing: string[] = [];
  for (let t = new Date(`${vnq[0]}T12:00:00Z`); t.toISOString().slice(0, 10) <= vnq[vnq.length - 1]; t.setUTCDate(t.getUTCDate() + 1)) {
    const d = t.toISOString().slice(0, 10);
    if (isNyseTradingDay(d) && !have.has(d) && !special.has(d)) missing.push(d);
  }
  check(`calendar = VNQ's ${vnq.length} trading days ${vnq[0]} … ${vnq[vnq.length - 1]} (bar the 4 one-off closures)`, !notTrading.length && !missing.length, `data on a "holiday": ${notTrading.slice(0, 5).join(" ") || "none"} · calendar day with no data: ${missing.slice(0, 5).join(" ") || "none"}`);
  const dataMe = vnq.filter((d, i) => i < vnq.length - 1 && vnq[i + 1].slice(0, 7) !== d.slice(0, 7));
  check(`every month-end in the data = lastNyseTradingDayOfMonth (${dataMe.length} months)`, dataMe.every((d) => lastNyseTradingDayOfMonth(d) === d), dataMe.filter((d) => lastNyseTradingDayOfMonth(d) !== d).join(" ") || "all match");
  }
}

if (!HAVE_DATA) {
  console.log(fails ? `${fails} FAILED` : "calendar checks passed; SKIP the data sections — needs npx tsx scripts/test-setups-log.ts <prices.json> <market.json>");
  process.exit(fails ? 1 : 0);
}

// ── 2. due month-ends + late flag ──
{
  const axis = ["2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02", "2026-11-27", "2026-11-30"];
  const none = new Set<string>();
  check("a finished month-end mid-axis is due", JSON.stringify(dueMonthEnds(axis, "2026-10-01", none, { date: "2026-11-30", mins: 600 })) === JSON.stringify(["2026-10-30"]));
  check("the month-end itself: not before 16:30 New York, due after", dueMonthEnds(axis, "2026-11-01", none, { date: "2026-11-30", mins: 16 * 60 + 29 }).length === 0
    && JSON.stringify(dueMonthEnds(axis, "2026-11-01", none, { date: "2026-11-30", mins: 17 * 60 + 35 })) === JSON.stringify(["2026-11-30"]));
  check("the last bar mid-month is never due", dueMonthEnds(axis.slice(0, 5), "2026-11-01", none, { date: "2026-11-27", mins: 20 * 60 }).length === 0);
  check("startFrom and already-logged month-ends are skipped", dueMonthEnds(axis, "2026-11-01", none, { date: "2026-12-01", mins: 600 }).join() === "2026-11-30"
    && dueMonthEnds(axis, "2026-10-01", new Set(["2026-10-30"]), { date: "2026-12-01", mins: 600 }).join() === "2026-11-30");
  check("late = written after the next session's close", !isLateEntry("2026-11-30", { date: "2026-11-30", mins: 17 * 60 + 35 }) && !isLateEntry("2026-11-30", { date: "2026-12-01", mins: 9 * 60 })
    && isLateEntry("2026-11-30", { date: "2026-12-01", mins: 16 * 60 }) && isLateEntry("2026-10-30", { date: "2026-11-03", mins: 0 }) && !isLateEntry("2026-10-30", { date: "2026-11-01", mins: 0 }));
  const s = normalizeSetupsLogSpec({ legs: ["O", " ADC", "O", "AMT", ""], settings: { maDLen: 9999, zMin: "x", aggregation: "bt" } });
  check("spec: legs trimmed/deduped/sorted, settings clamped", !!s && s.legs.join() === "ADC,AMT,O" && s.settings.maDLen === 400 && s.settings.zMin === 1 && s.settings.aggregation === "bt");
  check("spec: < 3 legs refused; same spec compares equal", normalizeSetupsLogSpec({ legs: ["A", "B"] }) === null && sameSetupsLogSpec(s!, normalizeSetupsLogSpec({ legs: ["AMT", "O", "ADC"], settings: s!.settings })!));
}

// ── 3. compaction + no look-ahead (the property late / caught-up entries rely on) ──
const legs = Object.keys(raw).filter((t) => raw[t].dates.length > 3000).sort().slice(0, 24);
const bars: Record<string, SetupsBarRow> = Object.fromEntries(legs.map((l) => [l, toRow(raw[l])]));
const market = toRow(mkt.VNQ);
const settings = SETUPS_LOG_SETTINGS_DEFAULTS;
const run = (b: Record<string, SetupsBarRow>, m: SetupsBarRow, asOf?: string) =>
  runPairSetups({ legs, bars: b, market: m, cfg: setupsLogCfg(settings), zMin: settings.zMin, aggregation: settings.aggregation, asOf });
const cut = (r: SetupsBarRow, at: string): SetupsBarRow => {
  const k = r.dates.filter((d) => d <= at).length;
  return { dates: r.dates.slice(0, k), opens: r.opens!.slice(0, k), highs: r.highs!.slice(0, k), lows: r.lows!.slice(0, k), closes: r.closes!.slice(0, k), adjCloses: r.adjCloses!.slice(0, k) };
};
const M = "2026-08-31";
const full = run(bars, market, M);
const pFull = compactSetupsResult(full, bars, settings.aggregation);
{
  const cutBars = Object.fromEntries(legs.map((l) => [l, cut(bars[l], M)]));
  const pCut = compactSetupsResult(run(cutBars, cut(market, M), M), cutBars, settings.aggregation);
  const strip = (p: SetupsLogPayload) => JSON.stringify({ ...p, ms: 0 });
  check(`entry for ${M} from full data = from data cut at ${M} (no look-ahead)`, strip(pFull) === strip(pCut), `${pFull.horizons.map((H) => `${H.h}d: ${H.pairs.length} pairs, model ${H.modelDates}`).join(" · ")}`);
  const H = full.horizons[0], P = pFull.horizons[0];
  check("payload keeps every pair (edge, z) and the ranking as run", P.allPairs && P.pairs.length === H.calls.length && P.pairs.every((p, k) => p[0] === H.calls[k].i && p[1] === H.calls[k].j && p[2] === H.calls[k].edgeBp && p[3] === H.calls[k].z) && JSON.stringify(P.order) === JSON.stringify(H.order));
  check("payload close = raw close on asOf; legDist = the run's", pFull.close.every((c, k) => c === Math.round(raw[pFull.legs[k]].c[raw[pFull.legs[k]].dates.indexOf(M)] * 1e4) / 1e4) && pFull.legDist.every((d, k) => near(d, full.legDist[k], 1e-4)));
}

// ── 4. scoring = brute force on the raw prices ──
{
  const rt = JSON.parse(JSON.stringify(pFull)) as SetupsLogPayload; // as stored (NaN → null)
  const sc = scoreSetupsLogEntry(rt, bars);
  const axis = [...new Set(legs.flatMap((l) => raw[l].dates as string[]))].sort();
  const e = axis.findIndex((d) => d > M);
  const adj = (l: string, d: string) => { const k = raw[l].dates.indexOf(d); return k >= 0 && raw[l].c[k] > 0 && raw[l].a[k] > 0 ? raw[l].a[k] : NaN; };
  for (const H of sc.horizons) {
    const P = rt.horizons.find((x) => x.h === H.h)!;
    const x = Math.min(e + H.h, axis.length - 1);
    const ret = (k: number) => Math.log(adj(rt.legs[k], axis[x]) / adj(rt.legs[k], axis[e]));
    const sy: number[] = [];
    for (const [i, j, , z] of P.pairs) if (Math.abs(z) >= rt.zMin) { const y = ret(i) - ret(j); if (Number.isFinite(y)) sy.push(z > 0 ? y : -y); }
    const mean = sy.reduce((a, b) => a + b, 0) / sy.length * 1e4, hit = sy.filter((v) => v > 0).length / sy.length;
    // ranking: demeaned, top fifth minus bottom fifth in the stored order
    const live = P.order.filter((k) => P.score[k] != null && Number.isFinite(ret(k)));
    const r = live.map(ret), m = r.reduce((a, b) => a + b, 0) / r.length, q = Math.max(1, Math.floor(live.length / 5));
    const tmb = (r.slice(0, q).reduce((a, v) => a + v - m, 0) / q - r.slice(-q).reduce((a, v) => a + v - m, 0) / q) * 1e4;
    const status = e + H.h <= axis.length - 1 ? "closed" : "open";
    check(`${H.h}d scoring = brute force (${H.status}, entry ${H.entryDate} → ${H.markDate})`,
      H.status === status && H.entryDate === axis[e] && H.markDate === axis[x] && H.calls.n === sy.length && near(H.calls.meanBp, mean, 1e-6) && near(H.calls.hit, hit, 1e-12) && near(H.rank.topMinusBottomBp, tmb, 1e-6),
      `${H.calls.n} calls ${H.calls.meanBp?.toFixed(1)} bp hit ${((H.calls.hit ?? 0) * 100).toFixed(0)}% · top−bottom ${H.rank.topMinusBottomBp?.toFixed(1)} bp · IC ${H.rank.ic?.toFixed(3)} · pair IC ${H.pairIC?.toFixed(3)}`);
    const sides = Object.values(H.bySide).reduce((a, b) => a + b.n, 0);
    check(`${H.h}d sides partition the calls`, sides <= H.calls.n && sides >= H.calls.n - 2, `${JSON.stringify(Object.fromEntries(Object.entries(H.bySide).map(([k, v]) => [k, v.n])))}`);
  }
  // an entry on the last bar has no entry close yet
  const last = raw[legs[0]].dates[raw[legs[0]].dates.length - 1];
  const pend = scoreSetupsLogEntry({ ...rt, asOf: last }, bars);
  check(`an entry dated the last bar (${last}) is pending`, pend.horizons.every((H) => H.status === "pending" && H.calls.n === 0));
  // only bars AFTER asOf matter: rewriting history before the entry close changes nothing
  const doctored = Object.fromEntries(legs.map((l) => [l, { ...bars[l], adjCloses: bars[l].adjCloses!.map((v, k) => (bars[l].dates[k] < axis[e] ? v * 3 : v)) }]));
  const sd = scoreSetupsLogEntry(rt, doctored);
  check("scoring reads nothing before the entry close", JSON.stringify(sd) === JSON.stringify(sc));
}

// ── 5. the record ──
{
  const mk = (asOf: string, status: "closed" | "open", meanBp: number, hit: number, tmb: number, ic: number): ScoredEntry => ({
    asOf, horizons: [{ h: 21, status, elapsed: 21, entryDate: asOf, markDate: asOf, calls: { n: 10, meanBp, hit }, bySide: { bothAbove: { n: 0, meanBp: null, hit: null }, splitLong: { n: 0, meanBp: null, hit: null }, splitShort: { n: 0, meanBp: null, hit: null }, bothBelow: { n: 0, meanBp: null, hit: null } }, rank: { n: 20, topMinusBottomBp: tmb, ic }, pairIC: null, callRows: [], legRet: [] }],
  });
  const vals = [12, -5, 30, 8, -2, 15, 4];
  const entries = vals.map((v, k) => ({ manual: false, scored: mk(`2027-0${k + 1}-28`, "closed", v, 0.5 + v / 100, v * 2, v / 100) }));
  entries.push({ manual: true, scored: mk("2026-10-30", "closed", 999, 1, 999, 1) }, { manual: false, scored: mk("2027-08-31", "open", 50, 1, 50, 1) });
  const rec = setupsLogRecord(entries, 21);
  const t = nwT(vals, 1);
  check("record: closed months only, back-filled excluded, open counted apart", rec.months === 7 && rec.open === 1 && rec.first === "2027-01-28" && rec.last === "2027-07-28");
  check("record: monthly means + Newey-West t", near(rec.callSpread.mean, vals.reduce((a, b) => a + b, 0) / 7, 1e-12) && near(rec.callSpread.t, t, 1e-12) && near(rec.callHit.mean, vals.reduce((a, b) => a + b, 0) / 7, 1e-9) && near(rec.topMinusBottom.mean, 2 * vals.reduce((a, b) => a + b, 0) / 7, 1e-9),
    `mean ${rec.callSpread.mean?.toFixed(2)} bp, t ${rec.callSpread.t?.toFixed(2)}`);
  check("record: t is n/a below 6 months", setupsLogRecord(entries.slice(0, 5), 21).callSpread.t === null);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL OK");
process.exit(fails ? 1 : 0);
