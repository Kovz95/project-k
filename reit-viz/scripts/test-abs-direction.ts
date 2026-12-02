// lib/absDirection — "Chart says" engine. Run: npx tsx --tsconfig tsconfig.json scripts/test-abs-direction.ts
import { buildRecord, directionNow, directionSeries, monthEndObs, readingAt, verdictOf, verdictAge, DIR_PARTS, type DirObs } from "../client/src/lib/absDirection";

let fails = 0;
const check = (n: string, ok: boolean, x: unknown = "") => { if (!ok) { fails++; console.log(`FAIL ${n} ${x === "" ? "" : JSON.stringify(x)}`); } else console.log(`ok   ${n}`); };

// Business-day dates from 2016-01-04.
function dates(n: number): string[] {
  const out: string[] = []; const d = new Date(Date.UTC(2016, 0, 4));
  while (out.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
function series(n: number, drift: number, vol = 0.01, start = 100): number[] {
  const c = [start];
  for (let i = 1; i < n; i++) c.push(c[i - 1] * (1 + drift + vol * rnd() * 2));
  return c;
}
const bars = (c: number[]) => ({ dates: dates(c.length), closes: c, highs: c.map((x) => x * 1.005), lows: c.map((x) => x * 0.995) });

// Verdict thresholds.
check("verdictOf thresholds", [5, 3, 2, 1, 0, -1, -2, -3, -5].map(verdictOf).join() === "up,up,leanUp,leanUp,flat,leanDown,leanDown,down,down");

// A steady uptrend reads Up; a steady downtrend reads Down.
const upB = bars(series(900, 0.0012));
const dnB = bars(series(900, -0.0012));
const up = directionNow(upB), dn = directionNow(dnB);
check("uptrend → Up (score ≥ 3)", !!up && up.s >= 3, up);
check("downtrend → Down (score ≤ −3)", !!dn && dn.s <= -3, dn);
check("uptrend parts: long/weekly/momentum all +", !!up && up.p[0] === "+" && up.p[2] === "+" && up.p[3] === "+", up?.p);
check("downtrend parts: long/weekly/momentum all −", !!dn && dn.p[0] === "-" && dn.p[2] === "-" && dn.p[3] === "-", dn?.p);
check("reading carries the last date", up?.a === upB.dates[upB.dates.length - 1]);

// Not enough history → no reading.
check("under a year of bars → no score", directionNow(bars(series(200, 0.001))) === null);
const s0 = directionSeries(upB);
check("first score at or after the 12-month mark", s0.firstIdx >= 252 && s0.firstIdx < 300, s0.firstIdx);

// NO LOOKAHEAD: the reading at bar i is identical with or without the bars after i.
const mixed = bars([...series(500, 0.001), ...series(400, -0.0015, 0.015, 150)]);
const full = directionSeries(mixed);
let mism = 0;
for (const i of [300, 360, 420, 499, 500, 520, 560, 640, 700, 777, 850, 899]) {
  const cut = { dates: mixed.dates.slice(0, i + 1), closes: mixed.closes.slice(0, i + 1), highs: mixed.highs.slice(0, i + 1), lows: mixed.lows.slice(0, i + 1) };
  const part = directionSeries(cut);
  for (const k of DIR_PARTS) if (part.parts[k][i] !== full.parts[k][i] && !(Number.isNaN(part.parts[k][i]) && Number.isNaN(full.parts[k][i]))) { mism++; console.log(`  lookahead: ${k} at ${i}: cut ${part.parts[k][i]} full ${full.parts[k][i]}`); }
}
check("no lookahead: every part at bar i is the same with the future cut off", mism === 0, mism);

// A turn: up then down → the verdict flips to Down eventually and the age counts from the flip.
const last = full.n - 1;
check("after a long decline the reading is Down", verdictOf(full.score[last]) === "down", full.score[last]);
const age = verdictAge(full, last);
check("days held counts back to the last change", age > 0 && verdictOf(full.score[last - age]) !== "down", age);
const r = readingAt(full, mixed.dates, last);
check("readingAt matches the series", !!r && r.s === full.score[last] && r.d === age);

// Month-end observations: one per complete month after the first score, forward returns from bars ahead.
const obs = monthEndObs(full, mixed.dates, mixed.closes);
check("one observation per month-end", obs.length > 20 && new Set(obs.map((o) => o.month)).size === obs.length, obs.length);
check("the last months have no 3-month return yet", obs[obs.length - 1].r3 === null);

// Record: winsorized means, base rate, spread sign.
const fake: DirObs[] = [];
for (let m = 0; m < 60; m++) {
  const month = `20${String(10 + Math.floor(m / 12)).padStart(2, "0")}-${String((m % 12) + 1).padStart(2, "0")}`;
  for (let k = 0; k < 10; k++) { fake.push({ month, v: "up", r1: 0.02 + 0.001 * k, r3: 0.05 }); fake.push({ month, v: "down", r1: -0.01 - 0.001 * k, r3: -0.02 }); }
  fake.push({ month, v: "flat", r1: m === 5 ? 50 : 0, r3: 0 }); // one absurd print
}
const rec = buildRecord(fake, 21, "2010-01-01");
check("record: Up rose 100%, Down 0%", rec.h1!.by.up.rose === 1 && rec.h1!.by.down.rose === 0);
check("record: positive Up − Down spread with a big t", rec.h1!.spread > 0.02 && rec.h1!.t > 5, [rec.h1!.spread, rec.h1!.t]);
check("record: the absurd print is winsorized", rec.h1!.by.flat.mean < 0.1, rec.h1!.by.flat.mean);
check("record: too few observations → null", buildRecord(fake.slice(0, 10), 1, "2010-01-01").h1 === null);

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
