// Macro regimes engine checks (docs/macro-regimes-plan.md R0). Pure TS, no browser:
//   npx tsx --tsconfig tsconfig.json verify-macro-regimes.mts
// 1. Known-when: a CPI value is dated by its real release day; daily series +1 day.
// 2. Direction / level / percentile labels on hand-made drivers; hysteresis.
// 3. Causality: changing FUTURE driver values never changes past states.
// 4. A return is credited to the state at the PREVIOUS close.
// 5. Injected drift in one state is recovered, and the luck test flags it.
// 6. Placebo: random-walk drivers unrelated to the stock give ≈ 5% luck < 0.05.
// 7. Peer excess = own return minus the self-excluded peer mean (≥ 2 others).
// 8. The sensitivity grid's current cell equals the main stats.
import macroEvents from "./server/macro-events.json";
import {
  buildKnown, regimeTimeline, labelDates, statesForReturns, regimeStats, dailyReturns, peerExcess,
  normalizeSpec, sensitivityGrid, timelineSummary, seriesRegimeStats, type RawPoint, type KnownPoint,
  crossTimeline, afterStats, stateStarts, episodePaths, flattenAfter, spells, driverOf,
  validateRegimeRank, rankToday, regimeEdgeSeries, regimeCourseAll,
} from "./shared/macroRegimes.ts";

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log(`${c ? "PASS" : "FAIL"}  ${msg}`); if (!c) fails++; };
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => iso(Date.parse(from + "T00:00:00Z") + i * DAY));
let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const tradingDays = (from: string, n: number) => days(from, Math.ceil(n * 1.45)).filter((d) => { const w = new Date(d + "T00:00:00Z").getUTCDay(); return w !== 0 && w !== 6; }).slice(0, n);

// 1. Known-when
{
  const cpi: RawPoint[] = [];
  for (let y = 2022; y <= 2024; y++) for (let m = 1; m <= 12; m++) cpi.push({ time: `${y}-${String(m).padStart(2, "0")}-01`, value: 100 * Math.pow(1.003, (y - 2022) * 12 + m) });
  const k = buildKnown(normalizeSpec({ driver: "CPI", transform: "yoy" }), { CPIAUCSL: cpi }, macroEvents as Record<string, string[]>);
  const mar = k.find((p) => p.time === "2024-03-01");
  ok(mar?.at === "2024-04-10", `CPI Mar-2024 known on its release day 2024-04-10 (got ${mar?.at})`);
  ok(Math.abs((mar?.value ?? 0) - (Math.pow(1.003, 12) - 1) * 100) < 1e-9, `CPI YoY transform = ${(mar?.value ?? 0).toFixed(4)}%`);
  ok(k.every((p) => p.at > p.time.slice(0, 7) + "-31".slice(0, 3)), "every CPI value is public only after its month");
  const k3 = buildKnown(normalizeSpec({ driver: "CPI", transform: "ann3m" }), { CPIAUCSL: cpi }, macroEvents as Record<string, string[]>);
  ok(Math.abs(k3[k3.length - 1].value - (Math.pow(1.003, 12) - 1) * 100) < 1e-9, "CPI annualised 3M of a steady 0.3%/mo = YoY");
  const d = buildKnown(normalizeSpec({ driver: "DGS10" }), { DGS10: [{ time: "2024-05-03", value: 4.5 }] });
  ok(d[0].at === "2024-05-04", "daily series known the next day");
  const curve = buildKnown(normalizeSpec({ driver: "CURVE_10_2" }), { DGS10: [{ time: "2024-05-03", value: 4.5 }, { time: "2024-05-06", value: 4.4 }], DGS2: [{ time: "2024-05-03", value: 4.9 }] });
  ok(curve.length === 1 && Math.abs(curve[0].value + 0.4) < 1e-12, "two-series driver = A − B on shared dates only");
}

// 2. Labels
{
  const ds = days("2020-01-01", 400);
  // Rises 1bp/day for 200 days, then falls 1bp/day.
  const raw = ds.map((t, i) => ({ time: t, value: 2 + (i < 200 ? i : 400 - i) / 100 }));
  const spec = normalizeSpec({ driver: "DGS10", mode: "direction", lookbackDays: 30, band: 10, confirmDays: 0 });
  const tl = regimeTimeline(buildKnown(spec, { DGS10: raw }), spec, ds[ds.length - 1]);
  const at = (d: string) => tl.state[Math.round((Date.parse(d) - Date.parse(tl.start)) / DAY)];
  ok(at("2020-01-20") === -1, "no state before the lookback has history");
  ok(at("2020-04-01") === 0, "rising 30bp/30d > 10bp band → Rising");
  ok(at("2020-08-04") === 2, "around the turn the 30d change is inside the band → Flat");
  ok(at("2020-10-01") === 1, "falling → Falling");
  const conf = normalizeSpec({ ...spec, confirmDays: 20 });
  const tlc = regimeTimeline(buildKnown(conf, { DGS10: raw }), conf, ds[ds.length - 1]);
  const firstFall = (t: typeof tl) => t.state.findIndex((s) => s === 1);
  ok(firstFall(tlc) === firstFall(tl) + 19, `confirm 20 days: the new state takes over on its 20th day (${firstFall(tl)} → ${firstFall(tlc)})`);
  const lv = normalizeSpec({ driver: "DGS10", mode: "level", hi: 3, lo: 2.5, confirmDays: 0 });
  const tll = regimeTimeline(buildKnown(lv, { DGS10: raw }), lv, ds[ds.length - 1]);
  const atl = (d: string) => tll.state[Math.round((Date.parse(d) - Date.parse(tll.start)) / DAY)];
  ok(atl("2020-01-10") === 1 && atl("2020-03-01") === 2 && atl("2020-05-01") === 0, "level: below lo / between / at or above hi");
  ok(timelineSummary(tl).episodes[0] === 1 && timelineSummary(tl).episodes[1] === 1, "one rising and one falling spell");
  // A monthly value goes stale after 80 days with no new reading.
  const sparse = normalizeSpec({ driver: "UNRATE", mode: "level", hi: 5, lo: 5 });
  const tls = regimeTimeline(buildKnown(sparse, { UNRATE: [{ time: "2020-01-01", value: 4 }] }, macroEvents as Record<string, string[]>), sparse, "2020-12-31");
  ok(tls.state[0] === 1 && tls.state[tls.state.length - 1] === -1, "a monthly reading stops counting after 80 days");
}

// 3. Causality (percentile and direction)
{
  const ds = days("2012-01-01", 3000);
  let v = 2;
  const raw = ds.map((t) => ({ time: t, value: (v += gauss() * 0.03) }));
  for (const mode of ["percentile", "direction", "level"] as const) {
    const spec = normalizeSpec({ driver: "DGS10", mode, pctYears: 5, hi: 2, lo: 1.5 });
    const end = ds[ds.length - 1];
    const a = regimeTimeline(buildKnown(spec, { DGS10: raw }), spec, end);
    const cut = 2000;
    const raw2 = raw.map((p, i) => (i > cut ? { ...p, value: p.value + 5 } : p));
    const b = regimeTimeline(buildKnown(spec, { DGS10: raw2 }), spec, end);
    let same = true;
    for (let i = 0; i <= cut; i++) if (a.state[i] !== b.state[i]) { same = false; break; }
    let differs = false;
    for (let i = cut + 2; i < a.state.length; i++) if (a.state[i] !== b.state[i]) { differs = true; break; }
    ok(same && differs, `${mode}: shifting future values leaves past states unchanged (and does change later ones)`);
  }
}

// 4. Credited to the previous close
{
  const lab = new Int8Array([0, 1, 1, 0]);
  const st = statesForReturns(lab);
  ok(st[0] === -1 && st[1] === 0 && st[2] === 1 && st[3] === 1, "return i gets the state at close i−1");
}

// 5 + 6. Drift recovery and placebo
{
  const N = 2600;
  const dates = tradingDays("2012-01-03", N);
  const end = dates[N - 1];
  const mkDriver = () => { let x = 3; return days("2011-06-01", 5600).map((t) => ({ time: t, value: (x += gauss() * 0.04) })); };
  const spec = normalizeSpec({ driver: "DGS10", mode: "direction", lookbackDays: 91, band: 25 });
  // Drift: +8 bp/day (≈ +22%/yr) only on days whose previous close was in state 0.
  {
    // Confirm 0 here: this checks the mechanism. Longer confirms mean fewer, longer
    // spells and so a weaker luck test — that is the honest result, not a bug.
    const sp0 = normalizeSpec({ ...spec, confirmDays: 0 });
    const known = buildKnown(sp0, { DGS10: mkDriver() });
    const tl = regimeTimeline(known, sp0, end);
    const st = statesForReturns(labelDates(dates, tl));
    const closes = [100];
    for (let i = 1; i < N; i++) closes.push(closes[i - 1] * (1 + gauss() * 0.012 + (st[i] === 0 ? 0.0008 : 0)));
    const r = regimeStats(dailyReturns(closes), st, null);
    ok((r.spread ?? 0) > 10, `injected drift recovered: Rising − Falling = ${r.spread?.toFixed(1)}%/yr`);
    ok((r.luck ?? 1) < 0.05, `luck test flags it (luck ${r.luck?.toFixed(3)})`);
    ok(r.abs[0].episodes >= 2 && r.abs[0].blocks > 0 && r.abs[0].medBlock !== null, `episodes ${r.abs[0].episodes}, blocks ${r.abs[0].blocks}, median block ${r.abs[0].medBlock?.toFixed(2)}%`);
    const viaSeries = seriesRegimeStats(dates, closes, tl, null, { luck: false });
    ok(viaSeries.spread === r.spread, "seriesRegimeStats = regimeStats on the same inputs");
  }
  // Placebo
  let hits = 0, runs = 0;
  for (let k = 0; k < 120; k++) {
    const known = buildKnown(spec, { DGS10: mkDriver() });
    const tl = regimeTimeline(known, spec, end);
    const closes = [100];
    for (let i = 1; i < N; i++) closes.push(closes[i - 1] * (1 + gauss() * 0.012));
    const r = seriesRegimeStats(dates, closes, tl, null, { shifts: 100 });
    if (r.luck === null) continue;
    runs++;
    if (r.luck < 0.05) hits++;
  }
  const rate = hits / Math.max(1, runs);
  ok(runs >= 100 && rate <= 0.12, `placebo: ${hits}/${runs} = ${(rate * 100).toFixed(1)}% with luck < 0.05 (expect ≈ 5%)`);
}

// 7. Peer excess
{
  const a = new Float64Array([NaN, 0.01, 0.02]), b = new Float64Array([NaN, 0.03, 0.0]), c = new Float64Array([NaN, -0.01, NaN]), d = new Float64Array([NaN, 0.05, 0.01]);
  const ex = peerExcess([a, b, c, d], ["X", "X", "X", "Y"]);
  ok(Math.abs(ex[0]![1] - (0.01 - (0.03 - 0.01) / 2)) < 1e-12, "excess = own − mean of the other members");
  ok(Number.isNaN(ex[0]![2]), "needs ≥ 2 other members with a return that day");
  ok(ex[3] === null, "a group of one has no peers");
}

// 8. Sensitivity grid current cell
{
  const N = 1500;
  const dates = tradingDays("2014-01-02", N);
  let x = 2;
  const raw = days("2013-06-01", 2400).map((t) => ({ time: t, value: (x += gauss() * 0.04) }));
  const spec = normalizeSpec({ driver: "DGS10" });
  const known: KnownPoint[] = buildKnown(spec, { DGS10: raw });
  const closes = [100];
  for (let i = 1; i < N; i++) closes.push(closes[i - 1] * (1 + gauss() * 0.01));
  const ret = dailyReturns(closes);
  const g = sensitivityGrid(known, spec, dates[N - 1], [{ dates, ret, excess: null }], 0);
  const cur = g.cells.find((c) => c.current);
  const main = seriesRegimeStats(dates, closes, regimeTimeline(known, spec, dates[N - 1]), null, { luck: false });
  ok(!!cur && cur.one?.spread === main.spread && g.cells.length === 25, `grid has 25 cells and its current cell = main spread (${main.spread?.toFixed(2)})`);
  const lvl = sensitivityGrid(known, normalizeSpec({ driver: "DGS10", mode: "level", hi: 2, lo: 1.5 }), dates[N - 1], [{ dates, ret, excess: null }], null);
  ok(lvl.cells.some((c) => !c.ok) && lvl.cells.filter((c) => c.ok).every((c) => c.names <= 1), "level grid skips lower-above-upper cells");
}

// 9. R2 cross: cells add up to the single-regime totals
{
  const ds = days("2015-01-01", 2500);
  let x = 2, y = 2;
  const ra = ds.map((t) => ({ time: t, value: (x += gauss() * 0.04) }));
  const rb = ds.map((t) => ({ time: t, value: (y += gauss() * 0.04) }));
  const spa = normalizeSpec({ driver: "DGS10" }), spb = normalizeSpec({ driver: "DGS2", mode: "percentile" });
  const end = ds[ds.length - 1];
  const ta = regimeTimeline(buildKnown(spa, { DGS10: ra }), spa, end);
  const tb = regimeTimeline(buildKnown(spb, { DGS2: rb }), spb, end);
  const tx = crossTimeline(ta, tb);
  const closes = ds.map((_, i) => 100 * Math.pow(1.0003, i));
  const sx = seriesRegimeStats(ds, closes, tx, null, { luck: false });
  const sa = statesForReturns(labelDates(ds, ta)), sb = statesForReturns(labelDates(ds, tb));
  let okSum = true;
  for (let s1 = 0; s1 < 3; s1++) {
    const crossDays = [0, 1, 2].reduce((a, s2) => a + sx.abs[s1 * 3 + s2].days, 0);
    let both = 0; for (let i = 1; i < ds.length; i++) if (sa[i] === s1 && sb[i] >= 0) both++;
    if (crossDays !== both) okSum = false;
  }
  ok(okSum && sx.abs.length === 9, "cross: each row of cells adds up to the first regime's days where the second has a reading");
  ok(tx.valid.length === 9 && tx.names[4] === `${ta.names[1]} · ${tb.names[1]}`, `cross names "${tx.names[4]}", 9 valid cells`);
  ok(sx.spread === null && sx.luck === null, "cross: no first-minus-second spread or luck (not meaningful for 9 cells)");
  const lv = normalizeSpec({ driver: "DGS10", mode: "level", hi: 2, lo: 2 });
  const tl2 = crossTimeline(ta, regimeTimeline(buildKnown(lv, { DGS10: ra }), lv, end));
  ok(tl2.valid.length === 6 && !tl2.valid.includes(2), "cross with a two-state regime leaves its third state out");
}

// 10–11, 13. R3 starts = spells; forward returns after a start; paths
{
  const ds = days("2013-01-01", 3200);
  let x = 2;
  const raw = ds.map((t) => ({ time: t, value: (x += gauss() * 0.04) }));
  const spec = normalizeSpec({ driver: "DGS10", confirmDays: 0 });
  const tl = regimeTimeline(buildKnown(spec, { DGS10: raw }), spec, ds[ds.length - 1]);
  const lab = labelDates(ds, tl);
  const sp = spells(tl), sum = timelineSummary(tl);
  const firstState = sp[0]?.state;
  ok([0, 1, 2].every((s) => stateStarts(lab, s).length === sum.episodes[s] - (firstState === s ? 1 : 0)), `starts = spells on the strip (minus the first, already running): ${[0, 1, 2].map((s) => stateStarts(lab, s).length).join("/")}`);
  // +0.5% a day for the 21 closes after each start of state 0, noise otherwise.
  const st0 = new Set(stateStarts(lab, 0));
  const boost = new Int32Array(ds.length);
  for (const i of st0) for (let k = 1; k <= 21 && i + k < ds.length; k++) boost[i + k] = 1;
  const closes = [100];
  for (let i = 1; i < ds.length; i++) closes.push(closes[i - 1] * (1 + gauss() * 0.004 + (boost[i] ? 0.005 : 0)));
  const a = afterStats(closes, lab, null, 3);
  const c = a.abs[0][1]; // h = 21
  ok(c.n > 20 && Math.abs((c.avg ?? 0) - (Math.pow(1.005, 21) - 1) * 100) < 3 && (c.edge ?? 0) > 5, `after-start drift recovered: state 0 +1M avg ${c.avg?.toFixed(2)}% (expect ≈ ${((Math.pow(1.005, 21) - 1) * 100).toFixed(2)}), edge ${c.edge?.toFixed(2)}, n ${c.n}`);
  ok(a.starts[0] === st0.size && c.n <= a.starts[0], "finished starts ≤ all starts");
  const f = flattenAfter(a);
  ok(f.a0h21Avg === c.avg && f.asp21 === (a.abs[0][1].avg! - a.abs[1][1].avg!), "flattened fields match");
  const ps = episodePaths(ds, closes, lab, 0, "x");
  const fin = ps.instances.find((q) => !q.live)!;
  const i0 = ds.indexOf(fin.label);
  ok(ps.instances.length === a.starts[0] && ps.instances.every((q) => q.points[21] === 0), "one path per start, rebased to 0 at the start");
  ok(Math.abs(fin.points[21 + 21] - (closes[i0 + 21] / closes[i0] - 1) * 100) < 1e-9, "path at +21 = the +1M forward return");
}

// 12. Custom drivers
{
  const ds = days("2018-01-01", 400);
  const spec = normalizeSpec({ driver: "CUSTOM", custom: { kind: "ticker", id: "spy", label: "", freq: "M", unit: "x" }, mode: "direction", lookbackDays: 30, band: 5, confirmDays: 0 });
  ok(spec.custom?.id === "SPY" && spec.custom.freq === "D" && driverOf(spec).changeUnit === "%chg", "custom ticker normalised: upper-case, daily, % change");
  const tl = regimeTimeline(buildKnown(spec, { SPY: ds.map((t, i) => ({ time: t, value: 100 * Math.pow(1.01, i) })) }), spec, ds[ds.length - 1]);
  const k = 200;
  ok(Math.abs(tl.metric[k] - (Math.pow(1.01, 30) - 1) * 100) < 1e-6 && tl.state[k] === 0, `30d % change ${tl.metric[k].toFixed(2)}% → Rising`);
  const fs = normalizeSpec({ driver: "CUSTOM", custom: { kind: "fred", id: "VIXCLS", label: "VIX", freq: "D", unit: "Idx" } });
  const fb = normalizeSpec({ driver: "CUSTOM", custom: { kind: "fred", id: "SPREAD_10Y_2Y", label: "10Y-2Y", freq: "D", unit: "bps" } });
  ok(driverOf(fs).changeUnit === "%chg" && driverOf(fb).changeUnit === "bp" && driverOf(fb).changeScale === 1, "FRED custom: index → % change, bps series → bp ×1");
  ok(normalizeSpec({ driver: "CUSTOM", custom: { kind: "fred", id: "bad id!", label: "", freq: "D", unit: "" } }).driver === "DGS10", "an invalid custom id falls back to the default driver");
}

// 14. R4 rank validate: placebo ≈ 0, planted persistent sensitivity → positive IC
{
  const N = 2800, NAMES = 50;
  const dates = tradingDays("2012-01-03", N);
  let x = 3;
  const raw = days("2011-06-01", 4300).map((t) => ({ time: t, value: (x += gauss() * 0.04) }));
  const spec = normalizeSpec({ driver: "DGS10" });
  const tl = regimeTimeline(buildKnown(spec, { DGS10: raw }), spec, dates[N - 1]);
  const lab = labelDates(dates, tl), st = statesForReturns(lab);
  const mk = (beta: number[]) => beta.map((b) => {
    const r = new Float64Array(N).fill(NaN);
    for (let i = 1; i < N; i++) r[i] = gauss() * 0.012 + (st[i] === 0 ? b : st[i] === 1 ? -b : 0);
    return r;
  });
  const noise = mk(Array(NAMES).fill(0));
  const v0 = validateRegimeRank(dates, noise, noise, lab, 3, { years: 0 });
  ok(Math.abs(v0.real[0].icT ?? 9) < 2.6, `no effect: IC t ${v0.real[0].icT?.toFixed(2)} (1M), ${v0.rebalances} month-ends, ${v0.real[0].dates} scored`);
  const betas = Array.from({ length: NAMES }, () => gauss() * 0.0015);
  const sig = mk(betas);
  const v1 = validateRegimeRank(dates, sig, sig, lab, 3, { years: 0 });
  ok((v1.real[0].icT ?? 0) > 3 && (v1.real[0].icMean ?? 0) > 0, `planted regime sensitivity found: IC ${v1.real[0].icMean?.toFixed(3)}, t ${v1.real[0].icT?.toFixed(2)}, Q1−Q5 ${v1.real[0].lsMean?.toFixed(2)}%`);
  ok((v1.placeboMedAbsT[0] ?? 9) < (v1.real[0].icT ?? 0), `placebo (shifted regimes) median |t| ${v1.placeboMedAbsT[0]?.toFixed(2)} < real ${v1.real[0].icT?.toFixed(2)}`);
  const tday = rankToday(sig[0], lab, lab[N - 1], 3);
  ok(tday.n >= 3 && tday.score !== null, `rank today: ${tday.n} blocks, score ${tday.score?.toFixed(2)}`);
}

// 15. Regime edge series is point-in-time
{
  const ds = days("2016-01-01", 2000);
  let x = 2;
  const raw = ds.map((t) => ({ time: t, value: (x += gauss() * 0.04) }));
  const spec = normalizeSpec({ driver: "DGS10" });
  const tl = regimeTimeline(buildKnown(spec, { DGS10: raw }), spec, ds[ds.length - 1]);
  const lab = labelDates(ds, tl);
  const closes = [100]; for (let i = 1; i < ds.length; i++) closes.push(closes[i - 1] * (1 + gauss() * 0.01));
  const e1 = regimeEdgeSeries(closes, lab, 3);
  const c2 = closes.map((c, i) => (i > 1500 ? c * 1.5 : c));
  const e2 = regimeEdgeSeries(c2, lab, 3);
  let same = true; for (let i = 0; i <= 1500; i++) if (!(Number.isNaN(e1[i]) && Number.isNaN(e2[i])) && e1[i] !== e2[i]) { same = false; break; }
  ok(same && e1.some(Number.isFinite), "regime edge: changing later prices leaves earlier values unchanged");
}

// 16. Course of the current regime spell
{
  const n = 400;
  const lab = new Int8Array(n);
  const blocks: [number, number, number][] = [[0, 49, 1], [50, 99, 0], [100, 149, 1], [150, 199, 0], [200, 249, 1], [250, 299, 0], [300, 379, 1], [380, 399, 0]];
  for (const [a, z, s] of blocks) for (let i = a; i <= z; i++) lab[i] = s;
  const closes = new Array(n).fill(100);
  closes[69] = 95; closes[71] = 104;   // start 50: against by day 19, finishes up at 21
  closes[169] = 102; closes[171] = 103; // start 150: on track, holds
  closes[269] = 97; closes[271] = 98;   // start 250: against, fails
  closes[399] = 99;                     // current spell (start 380): day 19, −1%
  const rc = regimeCourseAll(closes, null, lab, 0);
  const c = rc[21]?.abs;
  ok(!!c && c.day === 19 && c.against && c.dir === 1 && c.n === 3, `1M: day ${c?.day}, against ${c?.against}, dir ${c?.dir}, n ${c?.n}`);
  ok(c?.nAgainst === 2 && c?.recovered === 1 && c?.nOnTrack === 1 && c?.held === 1, `against spells ${c?.nAgainst}, recovered ${c?.recovered}; on track ${c?.nOnTrack}, held ${c?.held}`);
  const exp = (((1.04 / 0.95) - 1) * 100 + ((0.98 / 0.97) - 1) * 100) / 2;
  ok(Math.abs((c?.restMean ?? 0) - exp) < 1e-9, `rest of horizon ${c?.restMean?.toFixed(3)}% (expect ${exp.toFixed(3)})`);
  ok(rc[5]?.abs === null, "1W: the spell is past the horizon → no reading");
  ok(rc[21]?.rel === null, "no excess series → no vs-Subind reading");
  ok(Object.keys(regimeCourseAll(closes, null, lab, 1)).length === 0, "a state that isn't today's → nothing");
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
