// Analogs engine (docs/indicator-analogs-plan.md §A7). Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-analogs.ts
import {
  adjustForManyTests, alignSeries, causalPercentile, decileOf, matchCondition, runAnalogs, spaced, toEpisodes, type AnalogCondition,
} from "../client/src/lib/analogEngine";
import { MEASURES, MEASURE_BY_ID, carryOnto, changeOver, defaultParams, measureName, measureSeries, publicationLagDays } from "../client/src/lib/analogMeasures";
import { analyzeName, bandsFrom, makeShifts, poolRegime, setupToday, summarizePool, type PoolBand } from "../client/src/lib/analogPool";
import { ratioOhlcv } from "../client/src/lib/analogPair";
import { legSpecs, pairSetOf, splitPair } from "../client/src/lib/analogPairSet";
import { buildPairName, buildRankName } from "../client/src/lib/analogRankBuild";
import { downsampleOhlc, periodKey } from "../client/src/lib/chartFrequency";
import { regimeLabels } from "../client/src/lib/analogRegime";
import type { OhlcBar } from "../client/src/lib/indicators";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
function makeBars(n: number, step: (i: number) => number): OhlcBar[] {
  const out: OhlcBar[] = [];
  const d = new Date("2008-01-01T00:00:00Z");
  let p = 100;
  for (let i = 0; i < n; i++) {
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
    const prev = p;
    p *= Math.exp(step(i));
    const hi = Math.max(prev, p) * (1 + Math.abs(gauss()) * 0.003), lo = Math.min(prev, p) * (1 - Math.abs(gauss()) * 0.003);
    out.push({ time: d.toISOString().slice(0, 10), open: prev, high: hi, low: lo, close: p });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const cond = (o: Partial<AnalogCondition> & { measure: string }): AnalogCondition => {
  const m = MEASURES.find((x) => x.id === o.measure)!;
  return { id: o.measure, params: defaultParams(m), mode: m.mode, width: m.width, direction: "any", ...o };
};

// Episodes and spacing.
const mask = Uint8Array.from([0, 1, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0]);
check("gap merges into one episode", JSON.stringify(toEpisodes(mask, 1)) === JSON.stringify([{ start: 1, days: 3 }, { start: 9, days: 1 }]), JSON.stringify(toEpisodes(mask, 1)));
check("no gap keeps runs apart", toEpisodes(mask, 0).length === 3);
check("spacing drops overlapping windows", spaced([1, 5, 21, 25, 50], 20).join() === "1,21,50", spaced([1, 5, 21, 25, 50], 20).join());

// Percentile sees only the past.
const vals = Float64Array.from({ length: 200 }, (_, i) => Math.sin(i / 7) + i / 100);
const full = causalPercentile(vals);
const cut = causalPercentile(vals.slice(0, 120));
check("percentile is causal", full[119] === cut[119], `${full[119]} = ${cut[119]}`);
check("percentile waits for history", Number.isNaN(full[10]) && Number.isFinite(full[70]));

// Today isn't its own match; modes.
const v = Float64Array.from([10, 20, 30, 30, 50, 30]);
const m1 = matchCondition(v, { id: "a", measure: "x", params: {}, mode: "near", width: 1, direction: "any" }, 5);
check("near finds the past, not today", Array.from(m1.mask).join("") === "001100", Array.from(m1.mask).join(""));
const m2 = matchCondition(v, { id: "a", measure: "x", params: {}, mode: "range", width: 0, lo: 15, hi: 35, direction: "any" }, 5);
check("range", Array.from(m2.mask).join("") === "011100", Array.from(m2.mask).join(""));
const m3 = matchCondition(Float64Array.from([1.004, 1.2, 1.001]), { id: "a", measure: "x", params: {}, mode: "exact", width: 0, direction: "any" }, 2, 2);
check("exact uses display precision", m3.mask[0] === 1 && m3.mask[1] === 0);
const rising = Float64Array.from([0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0, 3, 3]);
const up = matchCondition(rising, { id: "a", measure: "x", params: {}, mode: "near", width: 0.5, direction: "rising" }, 14);
const down = matchCondition(rising, { id: "a", measure: "x", params: {}, mode: "near", width: 0.5, direction: "falling" }, 14);
check("rising skips falling bars", up.mask.reduce((a, b) => a + b, 0) === 0, Array.from(up.mask).join(""));
check("falling finds them", down.mask[9] === 1 && down.mask[13] === 1, Array.from(down.mask).join(""));
check("many-tests correction", adjustForManyTests([0.01, 0.04, 0.03]).map((x) => x.toFixed(2)).join() === "0.03,0.04,0.04", adjustForManyTests([0.01, 0.04, 0.03]).join());

// Every measure gives a usable series, and later bars never change an earlier reading.
const bars = makeBars(1800, () => 0.0003 + gauss() * 0.012);
const times = bars.map((b) => b.time);
const cutAt = 1400;
let sane = 0, causal = 0;
const badSane: string[] = [], leaks: string[] = [];
const technical = MEASURES.filter((m) => !m.external);
for (const m of technical) {
  const p = defaultParams(m);
  const a = alignSeries(times, m.series(bars, p));
  const short = bars.slice(0, cutAt);
  const b = alignSeries(short.map((x) => x.time), m.series(short, p));
  if (Number.isFinite(a[bars.length - 1])) sane++; else badSane.push(m.id);
  let same = true;
  for (let i = cutAt - 40; i < cutAt; i++) if (Number.isFinite(a[i]) !== Number.isFinite(b[i]) || (Number.isFinite(a[i]) && Math.abs(a[i] - b[i]) > 1e-6 * (1 + Math.abs(a[i])))) same = false;
  if (same) causal++; else leaks.push(m.id);
}
check(`all ${technical.length} measures read`, sane === technical.length, badSane.join(" "));
check(`no measure looks ahead`, causal === technical.length, leaks.join(" "));

// Known answer: after a low RSI, a planted +4% over 20 bars.
const steps = Array.from({ length: 3000 }, () => gauss() * 0.01);
for (let i = 200; i < 2980; i += 150) {
  for (let k = 0; k < 3; k++) steps[i + k] = -0.04;
  for (let k = 3; k < 30; k++) steps[i + k] = 0.006 + gauss() * 0.002;
}
for (let k = 0; k < 3; k++) steps[2997 + k] = -0.04;
const planted = makeBars(3000, (i) => steps[i]);
const prices = planted.map((b) => b.close);
const res = runAnalogs({ bars: planted, prices, conditions: [cond({ measure: "rsi", mode: "range", lo: 0, hi: 30 })], horizons: [20], trials: 500 });
const row = res.sets[0].rows[0];
check("finds the planted pattern", row.n >= 10 && (row.vsNormal ?? 0) > 1, `n ${row.n}, vs normal ${row.vsNormal?.toFixed(2)}`);
check("luck test flags a real pattern", (row.luck ?? 1) < 0.05, row.luck);

// The luck test must run however tightly the episodes pack together.
const dense = makeBars(1600, () => gauss() * 0.012);
const wide = runAnalogs({ bars: dense, prices: dense.map((b) => b.close), conditions: [cond({ measure: "rsi", mode: "range", lo: 45, hi: 60 })], horizons: [63], mergeGap: 0, trials: 200 });
check("luck runs on a tightly packed set", wide.sets[0].rows[0].n >= 20 && wide.sets[0].rows[0].luck != null, `n ${wide.sets[0].rows[0].n}, luck ${wide.sets[0].rows[0].luck}`);

// No edge: random walk. The luck test shouldn't often claim one.
let claims = 0, runs = 0;
for (let k = 0; k < 20; k++) {
  const w = makeBars(2500, () => gauss() * 0.012);
  const x = runAnalogs({ bars: w, prices: w.map((b) => b.close), conditions: [cond({ measure: "rsi" })], horizons: [20], trials: 300 });
  const c = x.sets[0].rows[0];
  if (c.luck != null) { runs++; if (c.luck < 0.05) claims++; }
}
check("random walks rarely look real", claims <= Math.ceil(runs * 0.2), `${claims} of ${runs}`);

// Combination and each alone.
const three = runAnalogs({ bars, prices: bars.map((b) => b.close), conditions: [cond({ measure: "rsi" }), cond({ measure: "madist" }), cond({ measure: "zscore" })], horizons: [5, 21, 63], trials: 100 });
check("together, each alone, and normal", three.sets.map((s) => s.kind).join() === "together,alone,alone,alone,normal", three.sets.map((s) => s.kind).join());
const tog = three.sets[0], alone = three.sets.slice(1, 4);
check("together can't exceed any one alone", alone.every((s) => tog.matchedDays <= s.matchedDays), `${tog.matchedDays} vs ${alone.map((s) => s.matchedDays).join("/")}`);
check("n falls as the horizon lengthens", alone[0].rows[0].n >= alone[0].rows[2].n, alone[0].rows.map((x) => x.n).join("/"));
check("funnel only narrows", three.funnel.every((f, i) => !i || f.days <= three.funnel[i - 1].days), three.funnel.map((f) => f.days).join(">"));
check("today never matches", !three.episodes.some((e) => e.date === three.asOf));
check("unfinished horizons are out", three.sets[1].rows.every((x) => x.n + x.open <= three.sets[1].episodes));

// Outside readings: known only once public, and never older than allowed.
const carried = carryOnto(["2026-01-30", "2026-02-10", "2026-02-20", "2026-09-01"], [{ time: "2026-01-01", value: 5 }], 45, 100);
check("a monthly figure isn't known until it's public", carried.map((p) => p.time).join() === "2026-02-20", carried.map((p) => p.time).join());
check("publication lags", publicationLagDays("M") === 45 && publicationLagDays("D") === 1 && publicationLagDays("Q") === 100);
check("change over bars", changeOver([{ time: "a", value: 1 }, { time: "b", value: 2 }, { time: "c", value: 4 }], 2)[0].value === 3);
const ext = bars.map((b, i) => ({ time: b.time, value: Math.sin(i / 40) * 2 + 3 }));
const macroCond = cond({ measure: "macro", params: { series: "X", change: 0 }, mode: "near", width: 0.2 });
const mx = runAnalogs({ bars, prices: bars.map((b) => b.close), conditions: [macroCond, cond({ measure: "rsi" })], extra: { [macroCond.id]: ext }, horizons: [21], trials: 50 });
check("macro joins the combination", mx.sets.map((s) => s.kind).join() === "together,alone,alone,normal" && mx.readings[0].today != null, mx.readings[0].name);
const noExtra = runAnalogs({ bars, prices: bars.map((b) => b.close), conditions: [macroCond], horizons: [21], trials: 0 });
check("no outside data is reported, not guessed", noExtra.readings[0].error === "No reading on the last bar");

// A saved setup, checked on the last bar.
const lastBars = bars;
const rsiNow = alignSeries(times, MEASURES.find((m) => m.id === "rsi")!.series(lastBars, { period: 14 }));
const nowV = rsiNow[rsiNow.length - 1];
const inBand: PoolBand = { measure: "rsi", params: { period: 14 }, kind: "value", lo: nowV - 1, hi: nowV + 1, direction: "any" };
const outBand: PoolBand = { ...inBand, lo: nowV + 5, hi: nowV + 9 };
check("setup fires inside its range", setupToday(lastBars, [inBand]).inNow);
check("setup stays quiet outside it", !setupToday(lastBars, [outBand]).inNow);
check("every band must hold", !setupToday(lastBars, [inBand, outBand]).inNow);

// Relative returns.
const flat = bars.map((b) => b.close);
const rel = runAnalogs({ bars, prices: flat, bench: flat, conditions: [cond({ measure: "rsi" })], horizons: [21], trials: 0 });
check("vs itself is zero", Math.abs(rel.sets[0].rows[0].mean ?? 1) < 1e-9, rel.sets[0].rows[0].mean);

// Peers. The shifted test must not be fooled by names that move together.
const common = Array.from({ length: 2600 }, () => gauss() * 0.01);
const peerNames = Array.from({ length: 20 }, (_, k) => {
  const b = makeBars(2600, (i) => common[i] + gauss() * 0.002);
  return { label: `P${k}`, bars: b, prices: b.map((x) => x.close) };
});
const band: PoolBand = { measure: "rsi", params: { period: 14 }, kind: "value", lo: 25, hi: 35, direction: "any" };
const shifts = makeShifts(300, 63, 2400);
const pool = summarizePool(peerNames.map((p) => analyzeName(p, [band], [21, 63], 3, shifts)!), [], [21, 63]);
const pr = pool.rows[0];
check("pooled episodes are many", pr.n > 100, `${pr.n} episodes, ${pr.months} months`);
check("months are far fewer than episodes", pr.months < pr.n / 3, `${pr.months} of ${pr.n}`);
check("names that move together don't look significant", (pr.luck ?? 0) > 0.01, pr.luck);

const edge = Array.from({ length: 2600 }, () => gauss() * 0.01);
// Irregular gaps: at a fixed spacing, a shift by that spacing re-lines up the pattern.
for (let i = 200; i < 2560; i += 90 + Math.floor(rnd() * 170)) {
  for (let k = 0; k < 3; k++) edge[i + k] = -0.04;
  for (let k = 3; k < 30; k++) edge[i + k] = 0.006;
}
const real = Array.from({ length: 8 }, (_, k) => { const b = makeBars(2600, (i) => edge[i] + gauss() * 0.002); return { label: `E${k}`, bars: b, prices: b.map((x) => x.close) }; });
const rp = summarizePool(real.map((p) => analyzeName(p, [{ ...band, lo: 0, hi: 30 }], [21], 3, shifts)!), [], [21]).rows[0];
check("a real shared pattern still shows", (rp.luck ?? 1) < 0.05 && (rp.vsNormal ?? 0) > 1, `luck ${rp.luck}, vs normal ${rp.vsNormal?.toFixed(2)}`);
const shortName = analyzeName({ label: "S", bars: bars.slice(0, 100), prices: bars.slice(0, 100).map((b) => b.close) }, [band], [21], 3, shifts);
check("too little history is left out", shortName === null);
check("band today flag", typeof analyzeName(peerNames[0], [band], [21], 3, shifts)!.inNow === "boolean");

// Regime split.
const lab = regimeLabels(Float64Array.from([1, 2, 2, 1, NaN, 3]), { mode: "direction", bars: 1, level: 0 });
check("rising, falling, flat and missing", [...lab].join() === "0,1,0,-1,0,0", [...lab].join());
const lvl = regimeLabels(Float64Array.from([19, 20, 21]), { mode: "level", bars: 1, level: 20 });
check("a level splits, and on the line is neither", [...lvl].join() === "-1,0,1", [...lvl].join());
const future = Float64Array.from({ length: 300 }, (_, i) => Math.sin(i / 9) + i / 100);
const partial = regimeLabels(future.slice(0, 200), { mode: "direction", bars: 21, level: 0 });
const whole = regimeLabels(future, { mode: "direction", bars: 21, level: 0 });
check("a bar's regime ignores later data", [...partial].every((v, i) => v === whole[i]));

// Long regimes, like rate cycles, with lengths that don't repeat.
const cycles = (n: number) => {
  const v = new Array<number>(n);
  let level = 0, dir = 1, left = 0;
  for (let i = 0; i < n; i++) {
    if (left-- <= 0) { dir = -dir; left = 120 + Math.floor(rnd() * 380); }
    level += dir * 0.01;
    v[i] = level;
  }
  return v;
};
const spec = { mode: "direction" as const, bars: 63, level: 0 };
const splitRun = (b: OhlcBar[], r: number[], c: AnalogCondition, trials = 300) => runAnalogs({
  bars: b, prices: b.map((x) => x.close), conditions: [c], horizons: [21], trials,
  regime: { points: b.map((x, i) => ({ time: String(x.time), value: r[i] })), spec },
});

// The two regimes' counts add up to the main table's.
{
  const b = makeBars(2600, () => gauss() * 0.012);
  const out = splitRun(b, cycles(2600), cond({ measure: "rsi", mode: "range", lo: 25, hi: 40 }));
  const x = out.regime!.rows[0].horizons[0];
  const main = out.sets[0].rows[0].n;
  check("regime counts stay within the main table's", x.a.n + x.b.n <= main && x.a.n + x.b.n >= main * 0.9, `${x.a.n} + ${x.b.n} of ${main}`);
  check("every past bar has a place", out.regime!.daysA + out.regime!.daysB + out.regime!.daysNone === 2599);
}

// A regime that lifts every day isn't credited to the setup.
{
  const r = cycles(2600);
  const b = makeBars(2600, (i) => gauss() * 0.01 + (i >= 63 && r[i] > r[i - 63] ? 0.002 : -0.002));
  const x = splitRun(b, r, cond({ measure: "rsi", mode: "range", lo: 25, hi: 45 })).regime!;
  const h = x.rows[0].horizons[0];
  check("ordinary days differ by regime", (x.normalA[0] ?? 0) - (x.normalB[0] ?? 0) > 3, `${x.normalA[0]?.toFixed(2)} vs ${x.normalB[0]?.toFixed(2)}`);
  check("that gap isn't called the setup's", (h.luck ?? 0) > 0.01, `raw ${((h.a.mean ?? 0) - (h.b.mean ?? 0)).toFixed(2)}, gap ${h.gap?.toFixed(2)}, luck ${h.luck}`);
}

// False alarms: no real effect, sticky regimes, bunched episodes.
{
  let tried = 0, alarms = 0;
  for (let k = 0; k < 120; k++) {
    const b = makeBars(2000, () => gauss() * 0.012);
    const x = splitRun(b, cycles(2000), cond({ measure: "rsi", mode: "range", lo: 30, hi: 45 }), 200).regime!.rows[0].horizons[0];
    if (x.luck == null) continue;
    tried++;
    if (x.luck < 0.05) alarms++;
  }
  check("few false alarms at 5%", tried > 80 && alarms / tried <= 0.1, `${alarms} of ${tried}`);
}

// A setup that really works in one regime only.
{
  const r = cycles(3000);
  const steps = Array.from({ length: 3000 }, () => gauss() * 0.008);
  for (let i = 300; i < 2950; i += 40 + Math.floor(rnd() * 60)) {
    for (let k = 0; k < 4; k++) steps[i + k] = -0.03;
    if (r[i + 3] > r[i + 3 - 63]) for (let k = 4; k < 25; k++) steps[i + k] = 0.008;
  }
  const b = makeBars(3000, (i) => steps[i]);
  const h = splitRun(b, r, cond({ measure: "rsi", mode: "range", lo: 0, hi: 35 }), 500).regime!.rows[0].horizons[0];
  check("a one-regime setup shows", (h.gap ?? 0) > 3 && (h.luck ?? 1) < 0.05, `gap ${h.gap?.toFixed(2)}, luck ${h.luck}, ${h.a.n} and ${h.b.n}`);
}

// Regime split across peers.
const onBars = (b: OhlcBar[], r: number[]) => b.map((x, i) => ({ time: String(x.time), value: r[i] }));
const peerRun = (names: { label: string; bars: OhlcBar[]; prices: number[] }[], r: number[], b: PoolBand, trials = 300) => {
  const ts = names[0].bars.map((x) => String(x.time));
  const acc = poolRegime(ts, onBars(names[0].bars, r), spec, [21], trials);
  const sh = makeShifts(50, 21, 1500);
  return summarizePool(names.map((p) => analyzeName(p, [b], [21], 3, sh, acc)!), [], [21], acc).regime!;
};
const rsiBand = (lo: number, hi: number): PoolBand => ({ measure: "rsi", params: { period: 14 }, kind: "value", lo, hi, direction: "any" });

// One name through the pool must agree with the single-stock split.
{
  const b = makeBars(2600, () => gauss() * 0.012);
  const r = cycles(2600);
  const one = splitRun(b, r, cond({ measure: "rsi", mode: "range", lo: 30, hi: 45 }), 1000).regime!;
  const x = one.rows[0].horizons[0];
  const p = peerRun([{ label: "X", bars: b, prices: b.map((v) => v.close) }], r, rsiBand(30, 45), 1000);
  const y = p.rows[0];
  check("pool matches the single stock's counts", x.a.n === y.a.n && x.b.n === y.b.n, `${x.a.n}/${y.a.n} ${x.b.n}/${y.b.n}`);
  check("pool matches the single stock's gap", Math.abs((x.gap ?? 9) - (y.gap ?? 0)) < 1e-9, `${x.gap} vs ${y.gap}`);
  check("pool matches its ordinary days", Math.abs((one.normalA[0] ?? 9) - (y.a.normal ?? 0)) < 0.5, `${one.normalA[0]?.toFixed(3)} vs ${y.a.normal?.toFixed(3)}`);
  check("the two luck tests agree", Math.abs((x.luck ?? 0) - (y.luck ?? 1)) < 0.08, `${x.luck?.toFixed(3)} vs ${y.luck?.toFixed(3)}`);
  check("today's regime carries over", one.today === p.today);
}

const group = (n: number, step: (i: number) => number) => Array.from({ length: 8 }, (_, k) => { const b = makeBars(n, (i) => step(i) + gauss() * 0.003); return { label: `G${k}`, bars: b, prices: b.map((x) => x.close) }; });

// False alarms: names that move together, sticky regimes, no real effect.
{
  let tried = 0, alarms = 0;
  for (let k = 0; k < 100; k++) {
    const common2 = Array.from({ length: 2000 }, () => gauss() * 0.011);
    const x = peerRun(group(2000, (i) => common2[i]), cycles(2000), rsiBand(30, 45), 200).rows[0];
    if (x.luck == null) continue;
    tried++;
    if (x.luck < 0.05) alarms++;
  }
  check("few false alarms across peers at 5%", tried > 80 && alarms / tried <= 0.1, `${alarms} of ${tried}`);
}

// A regime that lifts the whole group isn't credited to the setup.
{
  const r = cycles(2600);
  const common2 = Array.from({ length: 2600 }, (_, i) => gauss() * 0.01 + (i >= 63 && r[i] > r[i - 63] ? 0.002 : -0.002));
  const x = peerRun(group(2600, (i) => common2[i]), r, rsiBand(25, 45)).rows[0];
  check("a group tailwind isn't the setup's", (x.a.normal ?? 0) - (x.b.normal ?? 0) > 3 && (x.luck ?? 0) > 0.01, `ordinary ${x.a.normal?.toFixed(2)} vs ${x.b.normal?.toFixed(2)}, gap ${x.gap?.toFixed(2)}, luck ${x.luck}`);
}

// A setup that works across the group in one regime only.
{
  const r = cycles(3000);
  const steps = Array.from({ length: 3000 }, () => gauss() * 0.008);
  for (let i = 300; i < 2950; i += 40 + Math.floor(rnd() * 60)) {
    for (let k = 0; k < 4; k++) steps[i + k] = -0.03;
    if (r[i + 3] > r[i + 3 - 63]) for (let k = 4; k < 25; k++) steps[i + k] = 0.008;
  }
  const x = peerRun(group(3000, (i) => steps[i]), r, rsiBand(0, 35), 500).rows[0];
  check("a one-regime group setup shows", (x.gap ?? 0) > 3 && (x.luck ?? 1) < 0.05, `gap ${x.gap?.toFixed(2)}, luck ${x.luck}, months ${x.a.months} and ${x.b.months}`);
}

// ── Indicator timeframe (weekly / monthly on daily bars) and Same decile ──
{
  const wkBars = makeBars(1500, () => 0.0002 + gauss() * 0.012);
  const wkTimes = wkBars.map((b) => b.time);
  const rsi = MEASURE_BY_ID.get("rsi")!;
  const W = { period: 14, tf: "W" };
  const wk = alignSeries(wkTimes, measureSeries(rsi, wkBars, W));
  // Each day carries the last COMPLETED week: the weekly RSI of the bars up to the
  // end of the previous week, exactly as the Charts weekly bars compute it.
  const keyOf = (t: string) => periodKey(t, "weekly");
  let parity = 0, tried = 0;
  for (const i of [300, 301, 555, 900, 1203, 1499]) {
    let j = i; while (j > 0 && keyOf(wkTimes[j - 1]) === keyOf(wkTimes[i])) j--; // first day of i's week
    const prior = downsampleOhlc(wkBars.slice(0, j), "weekly");
    const want = rsi.series(prior, { period: 14 }).at(-1)!.value;
    tried++;
    if (Math.abs(wk[i] - want) < 1e-9) parity++;
  }
  check("weekly RSI = last completed week's RSI", parity === tried, `${parity} of ${tried}`);
  let flat = true;
  for (let i = 400; i < 1400; i++) if (keyOf(wkTimes[i]) === keyOf(wkTimes[i - 1]) && wk[i] !== wk[i - 1]) flat = false;
  check("weekly reading holds through the week", flat);
  // The weekly reading on the first day of each week = the weekly-bar run's reading
  // on the previous week, so a weekly-bars page and daily + weekly timeframe agree.
  const wBars = downsampleOhlc(wkBars, "weekly");
  const onWeekly = new Map(rsi.series(wBars, { period: 14 }).map((p) => [String(p.time), p.value]));
  let agree = 0, firsts = 0;
  for (let i = 400; i < wkBars.length; i++) {
    if (keyOf(wkTimes[i]) === keyOf(wkTimes[i - 1])) continue;
    firsts++;
    if (onWeekly.get(wkTimes[i - 1]) === wk[i]) agree++;
  }
  check("matches the weekly-bars run", agree === firsts && firsts > 100, `${agree} of ${firsts}`);
  check("already-weekly bars are used as they are", JSON.stringify(measureSeries(rsi, wBars, W)) === JSON.stringify(rsi.series(wBars, { period: 14 })));
  check("name says the timeframe", measureName(rsi, W) === "Weekly RSI 14" && measureName(rsi, { period: 14 }) === "RSI 14");

  // No look-ahead on a coarser timeframe, cutting mid-week and mid-month.
  const leaks: string[] = [];
  for (const tf of ["W", "M"]) for (const m of MEASURES.filter((x) => !x.external)) {
    const p = { ...defaultParams(m), tf };
    const a = alignSeries(wkTimes, measureSeries(m, wkBars, p));
    for (const cut of [1203, 1207]) {
      const short = wkBars.slice(0, cut);
      const b = alignSeries(short.map((x) => x.time), measureSeries(m, short, p));
      for (let i = cut - 60; i < cut; i++) {
        if (Number.isFinite(a[i]) !== Number.isFinite(b[i]) || (Number.isFinite(a[i]) && Math.abs(a[i] - b[i]) > 1e-6 * (1 + Math.abs(a[i])))) { leaks.push(`${m.id}@${tf}`); break; }
      }
    }
  }
  check("no timeframe reading looks ahead", leaks.length === 0, [...new Set(leaks)].join(" "));

  // Same decile: the fixed tenth today sits in, both edges in.
  check("decile of a percentile", decileOf(0.4) === 1 && decileOf(10) === 2 && decileOf(19.99) === 2 && decileOf(95) === 10 && decileOf(100) === 10);
  const ramp = Float64Array.from({ length: 400 }, (_, i) => Math.sin(i / 11) * 30 + 50);
  const dm = matchCondition(ramp, { id: "d", measure: "x", params: {}, mode: "decile", width: 10, direction: "any" }, 399);
  const pr = causalPercentile(ramp);
  const d = decileOf(pr[399]);
  check("decile band is today's tenth", dm.lo === d * 10 - 10 && dm.hi === d * 10, `${dm.lo}–${dm.hi}, today ${pr[399].toFixed(1)}`);
  let inside = true;
  for (let i = 0; i < 399; i++) if (dm.mask[i] && !(pr[i] >= dm.lo! && pr[i] <= dm.hi!)) inside = false;
  check("decile matches stay inside it", inside && dm.mask.reduce((a, b) => a + b, 0) > 10);

  // Weekly × daily deciles end to end, and a saved band reads the same weekly value.
  const both = runAnalogs({
    bars: wkBars, prices: wkBars.map((b) => b.close), horizons: [21], trials: 0,
    conditions: [cond({ measure: "rsi", params: W, mode: "decile", width: 10 }), { ...cond({ measure: "rsi", mode: "decile", width: 10 }), id: "rsi-d" }],
  });
  check("weekly × daily run", both.readings[0].name === "Weekly RSI 14" && both.readings[0].today === wk[wk.length - 1] && both.readings[1].name === "RSI 14", both.readings.map((r) => `${r.name} ${r.today?.toFixed(1)}`).join(", "));
  const bands = bandsFrom([cond({ measure: "rsi", params: W, mode: "decile", width: 10 })], [both.readings[0]]);
  check("a decile band keeps its timeframe", bands[0].kind === "percentile" && bands[0].params.tf === "W" && bands[0].lo === both.readings[0].lo);
  check("a saved weekly band fires on today's week", setupToday(wkBars, bands).inNow && setupToday(wkBars, bands).readings[0] === wk[wk.length - 1]);

  // "Incl. Friday's close": a week also counts on its own last bar.
  const C = { period: 14, tf: "W", tfAt: "close" };
  const wc = alignSeries(wkTimes, measureSeries(rsi, wkBars, C));
  let onClose = 0, midWeek = 0, closes = 0, mids = 0;
  for (let i = 400; i < wkBars.length - 1; i++) {
    const last = keyOf(wkTimes[i + 1]) !== keyOf(wkTimes[i]);
    if (last) { closes++; if (wc[i] === onWeekly.get(wkTimes[i])) onClose++; } // this week's own value
    else { mids++; if (wc[i] === wk[i]) midWeek++; } // mid-week: same as "last completed"
  }
  check("Friday close counts its own week", onClose === closes && closes > 100, `${onClose} of ${closes}`);
  check("mid-week matches last completed", midWeek === mids, `${midWeek} of ${mids}`);
  check("Friday-close name", measureName(rsi, C) === "Weekly RSI 14 (Fri close)" && measureName(rsi, { period: 14, tf: "M", tfAt: "close" }) === "Monthly RSI 14 (month-end close)");
  // The newest bar: a Friday counts its week, a Wednesday doesn't (makeBars has every weekday).
  const dow = (t: string) => new Date(`${t}T00:00:00Z`).getUTCDay();
  const friEnd = wkTimes.findLastIndex((t, i) => i < 1490 && dow(t) === 5);
  const wedEnd = wkTimes.findLastIndex((t, i) => i < 1490 && dow(t) === 3);
  const tail = (end: number, p: Record<string, string | number>) => measureSeries(rsi, wkBars.slice(0, end + 1), p).at(-1)!.value;
  check("newest bar on a Friday includes its week", tail(friEnd, C) === onWeekly.get(wkTimes[friEnd]) && tail(friEnd, W) !== tail(friEnd, C));
  check("newest bar mid-week is last week's", tail(wedEnd, C) === tail(wedEnd, W));
  // Month-end close, and no look-ahead for any measure at either timing, cut on a Friday and mid-week.
  const mBars = downsampleOhlc(wkBars, "monthly");
  const onMonthly = new Map(rsi.series(mBars, { period: 14 }).map((p) => [String(p.time), p.value]));
  const mc = alignSeries(wkTimes, measureSeries(rsi, wkBars, { period: 14, tf: "M", tfAt: "close" }));
  let mOk = 0, mN = 0;
  for (let i = 400; i < wkBars.length - 1; i++) if (periodKey(wkTimes[i + 1], "monthly") !== periodKey(wkTimes[i], "monthly")) { mN++; if (mc[i] === onMonthly.get(wkTimes[i])) mOk++; }
  check("month-end close counts its own month", mOk === mN && mN > 30, `${mOk} of ${mN}`);
  const leaksC: string[] = [];
  for (const tf of ["W", "M"]) for (const m of MEASURES.filter((x) => !x.external)) {
    const p = { ...defaultParams(m), tf, tfAt: "close" };
    const a = alignSeries(wkTimes, measureSeries(m, wkBars, p));
    for (const cut of [friEnd + 1, wedEnd + 1]) {
      const short = wkBars.slice(0, cut);
      const b = alignSeries(short.map((x) => x.time), measureSeries(m, short, p));
      for (let i = cut - 60; i < cut; i++) {
        if (Number.isFinite(a[i]) !== Number.isFinite(b[i]) || (Number.isFinite(a[i]) && Math.abs(a[i] - b[i]) > 1e-6 * (1 + Math.abs(a[i])))) { leaksC.push(`${m.id}@${tf}`); break; }
      }
    }
  }
  check("Friday-close readings never look ahead", leaksC.length === 0, [...new Set(leaksC)].join(" "));
  const cBand = bandsFrom([cond({ measure: "rsi", params: C, mode: "decile", width: 10 })], [runAnalogs({ bars: wkBars, prices: wkBars.map((b) => b.close), horizons: [21], trials: 0, conditions: [cond({ measure: "rsi", params: C, mode: "decile", width: 10 })] }).readings[0]]);
  check("a Friday-close band keeps its timing", cBand[0].params.tfAt === "close" && setupToday(wkBars, cBand).readings[0] === wc[wc.length - 1]);

  // Pairs: the ratio, on common dates only.
  const A = { dates: ["d1", "d2", "d3"], opens: [1, 1, 1], highs: [1, 1, 1], lows: [1, 1, 1], closes: [10, 12, 9], adjCloses: [5, 6, 4.5] };
  const B = { dates: ["d1", "d3"], opens: [1, 1], highs: [1, 1], lows: [1, 1], closes: [2, 3], adjCloses: [1, 1.5] };
  const r = ratioOhlcv(A, B);
  check("pair ratio on shared dates", r.dates.join() === "d1,d3" && r.closes.join() === "5,3" && r.adjCloses.join() === "5,3" && r.highs === r.closes);

  // Pair sets for peers and rank.
  const grp = ["adc", "O", "NNN", "EPRT", "O"];
  const lab = (ps: { label: string }[]) => ps.map((x) => x.label).join(" ");
  check("each name ÷ B", lab(pairSetOf("vsB", "ADC", "O", grp, false)) === "ADC/O NNN/O EPRT/O", lab(pairSetOf("vsB", "ADC", "O", grp, false)));
  check("each name ÷ B, peers leave the anchor out", lab(pairSetOf("vsB", "ADC", "O", grp, true)) === "NNN/O EPRT/O");
  check("A ÷ each name", lab(pairSetOf("aVs", "ADC", "O", grp, false)) === "ADC/O ADC/NNN ADC/EPRT" && lab(pairSetOf("aVs", "ADC", "O", grp, true)) === "ADC/NNN ADC/EPRT");
  check("every pair, once each", lab(pairSetOf("all", "ADC", "O", grp, false)) === "ADC/O ADC/NNN ADC/EPRT O/NNN O/EPRT NNN/EPRT", lab(pairSetOf("all", "ADC", "O", grp, false)));
  check("every pair keeps the anchor's way up", lab(pairSetOf("all", "ADC", "O", ["O", "ADC", "NNN"], false)) === "ADC/O O/NNN ADC/NNN");
  check("every pair, peers leave the anchor out", !pairSetOf("all", "ADC", "O", grp, true).some((x) => x.label === "ADC/O" || x.label === "O/ADC"));
  const specs = legSpecs(pairSetOf("vsB", "ADC", "SPY", ["ADC", "GLOBALX"], false), [{ id: "ADC", label: "ADC", inWorkbook: true }, { id: "GLOBALX.L", label: "GLOBALX", inWorkbook: false }], new Set(["ADC"]));
  check("legs load as the group lists them", JSON.stringify(specs) === JSON.stringify([{ id: "ADC", label: "ADC", inWorkbook: true }, { id: "SPY", label: "SPY", inWorkbook: false }, { id: "GLOBALX.L", label: "GLOBALX", inWorkbook: false }]), JSON.stringify(specs));
  check("split a pair label", JSON.stringify(splitPair("ADC/O")) === '["ADC","O"]' && splitPair("ADC") === null);

  // Pair ratios built from leg prices (the worker's path) = the page's ratio, resampled the page's way.
  const legPx = (bs: OhlcBar[], k: number) => ({ dates: bs.map((b) => b.time), opens: bs.map((b) => b.open), highs: bs.map((b) => b.high), lows: bs.map((b) => b.low), closes: bs.map((b) => b.close), adjCloses: bs.map((b) => b.close * k) });
  const legA = makeBars(900, () => gauss() * 0.01), legB = makeBars(900, () => gauss() * 0.01);
  const rawLegs = { AAA: legPx(legA, 1), BBB: legPx(legB.filter((_, i) => i % 7 !== 3), 1.5) };
  const built = buildPairName({ a: "AAA", b: "BBB", label: "AAA/BBB" }, rawLegs, "weekly", legA[700].time);
  const direct = buildRankName("AAA/BBB", "AAA/BBB", ratioOhlcv(rawLegs.AAA, rawLegs.BBB), "weekly", legA[700].time);
  check("pair built from legs = page ratio", "name" in built && JSON.stringify(built.name) === JSON.stringify(direct) && built.name.bars.at(-1)!.time <= legA[700].time);
  const noLeg = buildPairName({ a: "AAA", b: "ZZZ", label: "AAA/ZZZ" }, rawLegs, "daily", "");
  check("missing leg is named", "skip" in noLeg && noLeg.skip === "AAA/ZZZ (no prices for ZZZ)", JSON.stringify(noLeg));
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
