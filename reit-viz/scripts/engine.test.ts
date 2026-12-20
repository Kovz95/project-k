// The one indicator library's door (docs/one-indicator-library-plan.md step 2): the alert engine, built as WebAssembly
// (scripts/build-engine.mjs), gives the alert engine's numbers here as it does in the alert services.
//   node scripts/build-engine.mjs && npx tsx --tsconfig tsconfig.json --test scripts/engine.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import {
  BATCH_VALUES,
  engineBatch,
  engineBatchCloses,
  engineLine,
  engineMemoryBytes,
  engineDays,
  engineSeries,
  type EngineBars,
} from "@/lib/engine/index";
import { computePSAR, computeWilliamsR, type OhlcBar } from "@/lib/indicators";

const TESTDATA = path.resolve(import.meta.dirname, "../../stockalert/expr/testdata");
type Series = { name: string; dates: string[]; bars: number[][] };
type Case = { id: string; expression: string; charts: string; values: (number | null)[][]; sparse?: true };
const parity: { keep: number; ratio: Series; ticks: Series; weekly: Series; cases: Case[] } = JSON.parse(
  fs.readFileSync(path.join(TESTDATA, "indicator_parity.json"), "utf8"),
);
const bridge: Series[] = JSON.parse(fs.readFileSync(path.join(TESTDATA, "viz_parity.json"), "utf8")).series;
const catalog: { entries: { id: string; status: string }[] } = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8"),
);

const barsOf = (s: Series): EngineBars => ({
  open: s.bars.map((b) => b[0]),
  high: s.bars.map((b) => b[1]),
  low: s.bars.map((b) => b[2]),
  close: s.bars.map((b) => b[3]),
  volume: s.bars.map((b) => b[4]),
  day: engineDays(s.dates), // the functions that read the bars' dates (harsi_week_decile)
});
test("engineDays: a bar's date as days since 1970, only where every time is a date", () => {
  assert.deepEqual(Array.from(engineDays(["1970-01-01", "2026-12-18", "2026-12-21"])!), [0, 20805, 20808]);
  assert.equal(engineDays(["2026-12-18", "2026-12-18T14:30:00Z"]), undefined);
  assert.equal(engineDays([1_766_000_000]), undefined);
  assert.equal(engineDays(["2026-12-18", "2026-1x-05"]), undefined);
});

const same = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.from(a).every((x, i) => Object.is(x, b[i]) || x === b[i]);

before(async () => {
  await engineReadyNode();
});

// The rule stockalert/expr/indicator_parity_test.go holds the native engine to: an entry the list calls `same` agrees
// with Charts' line to 1e-6 (1e-3 on the short weekly set), one it calls `differs` disagrees somewhere. Holding the
// WebAssembly build to the same fixture shows it is the same engine.
test("the WebAssembly engine draws what the list says, as the native engine does", () => {
  const status = new Map(catalog.entries.map((e) => [e.id, e.status]));
  const series = [...bridge, parity.ratio, parity.ticks, parity.weekly].map(barsOf);
  const agree = new Map<string, boolean>();
  const first = new Map<string, string>();
  for (const c of parity.cases) {
    series.forEach((bars, i) => {
      let got: Float64Array;
      try {
        got = engineSeries(c.expression, bars);
      } catch {
        got = new Float64Array(bars.close.length).fill(Number.NaN); // too few bars for some TA-Lib functions
      }
      const want = c.values[i];
      const tail = got.subarray(got.length - want.length);
      const rel = i === series.length - 1 ? 1e-3 : 1e-6;
      want.forEach((w, k) => {
        if (w === null) return;
        const e = tail[k];
        const ok = Number.isFinite(e) && Math.abs(e - w) <= 1e-9 + rel * Math.abs(w);
        if (!agree.has(c.id)) agree.set(c.id, true);
        if (!ok && agree.get(c.id)) {
          agree.set(c.id, false);
          first.set(c.id, `${c.expression} on series ${i}, ${want.length - k} bars from the end: engine ${e}, Charts ${w}`);
        }
      });
    });
  }
  const wrong: string[] = [];
  for (const [id, ok] of agree) {
    const st = status.get(id);
    if (st === "same" && !ok) wrong.push(`${id} is \`same\`, but ${first.get(id)}`);
    if (st === "differs" && ok) wrong.push(`${id} is \`differs\`, but every case agrees`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(agree.size >= 60, `only ${agree.size} entries compared`);
});

// Charts' SAR and Williams %R are TA-Lib's arithmetic, step for step (one-indicator-library-plan.md §2.6): the same
// numbers to the bit, so a tie goes the same way on both sides (a low that touches the SAR reverses it; a close at the
// window's low is the engine's -99.99…, which Indicator Response's zigzag on %R turns on). On the bridge's bars and the
// cent-priced set, where such ties happen.
test("Charts' SAR and Williams %R are the engine's to the bit", () => {
  for (const s of [...bridge, parity.ticks]) {
    const bars: OhlcBar[] = s.bars.map((b, i) => ({ time: s.dates[i], open: b[0], high: b[1], low: b[2], close: b[3], volume: b[4] }));
    const eb = barsOf(s);
    for (const [step, max] of [[0.02, 0.2], [0.03, 0.3], [0.05, 0.03]]) {
      const got = engineSeries(`sar(${step}, ${max})`, eb);
      const pts = computePSAR(bars, step, max);
      assert.equal(pts.length, bars.length - 1);
      pts.forEach((p, k) => {
        assert.ok(Object.is(p.value, got[k + 1]), `${s.name} sar(${step}, ${max}) bar ${k + 1}: Charts ${p.value}, engine ${got[k + 1]}`);
      });
    }
    const wr = computeWilliamsR(bars, 14);
    const gw = engineSeries("willr(14)", eb);
    let compared = 0;
    wr.forEach((p, k) => {
      const e = gw[k + 13];
      if (Number.isNaN(e)) return; // a frozen window: no reading in the engine (E1)
      compared++;
      assert.ok(p.value === e, `${s.name} willr(14) bar ${k + 13}: Charts ${p.value}, engine ${e}`);
    });
    assert.ok(compared > bars.length / 2, `${s.name}: only ${compared} %R bars compared`);
  }
});

test("closes alone are bars whose open, high and low are the close, with no volume", () => {
  const closes = barsOf(bridge[0]).close;
  const flat: EngineBars = { open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 0) };
  for (const e of ["rsi(14)", "atr(14)", "bbands(20, 2, type='upper')", "willr(14)"]) {
    assert.ok(same(engineSeries(e, closes), engineSeries(e, flat)), e);
  }
});

// engineSeries passes its bars through the engine's own memory (vizSeriesIO): the same lines and errors as the
// js.FuncOf door it replaced (vizEngineSeries), also when the buffer grows and a call after it is shorter.
test("a series through the engine's memory is what vizEngineSeries gives", () => {
  const old = (globalThis as any).vizEngineSeries as (e: string, b: Uint8Array, n: number, o: Uint8Array) => string | null;
  const viaOld = (e: string, bars: EngineBars | number[]) => {
    const n = Array.isArray(bars) ? bars.length : bars.close.length;
    const cols = Array.isArray(bars) ? [bars] : [bars.open, bars.high, bars.low, bars.close, bars.volume];
    const f = new Float64Array(cols.length * n);
    cols.forEach((c, k) => f.set(c as ArrayLike<number>, k * n));
    const out = new Float64Array(n);
    const err = old(e, new Uint8Array(f.buffer), n, new Uint8Array(out.buffer));
    if (err) throw new Error(`${e}: ${err}`);
    return out;
  };
  const long: EngineBars = { open: [], high: [], low: [], close: [], volume: [] } as unknown as EngineBars;
  for (let r = 0; r < 8; r++) for (const s of bridge) {
    const b = barsOf(s);
    for (const k of ["open", "high", "low", "close", "volume"] as const) (long[k] as number[]).push(...(b[k] as number[]));
  }
  const first = (b: EngineBars, n: number) => ({ open: b.open.slice(0, n), high: b.high.slice(0, n), low: b.low.slice(0, n), close: b.close.slice(0, n), volume: b.volume.slice(0, n) }) as EngineBars;
  const short = barsOf(bridge[2]);
  const tiny = first(short, 30);
  // The memory path takes a call that fits in what the engine keeps (10,000 bars with candles, 16,000 closes); a bigger
  // one goes through vizEngineSeries (13,500 bars with candles; 20,000 closes).
  for (const bars of [barsOf(bridge[0]), first(long, 10_000), first(long, 13_500), first(long, 20_000), tiny, short]) {
    for (const e of ["sma(20)", "rsi(14)", "atr(14)", "stoch_k(14, 3, 3)", "kama(length=10)", "zscore(rsi(14), lookback=20)", "mfi(14)", "close", "volume"]) {
      assert.ok(same(engineSeries(e, bars), viaOld(e, bars)), `${e} on ${bars.close.length} bars`);
      const closes = Array.from(bars.close as ArrayLike<number>);
      assert.ok(same(engineSeries(e, closes), viaOld(e, closes)), `${e} on ${closes.length} closes`);
    }
  }
  for (const e of ["nope(3)", "sma(20) + 1", "sma(200)"]) {
    const why = (f: () => unknown) => { try { f(); return "none"; } catch (x) { return (x as Error).message; } };
    assert.equal(why(() => engineSeries(e, tiny)), why(() => viaOld(e, tiny)), e);
  }
  assert.deepEqual(Array.from(engineSeries("sma(2)", [])), []);
});

test("a line is the engine's series, null where it has no reading", () => {
  const bars = barsOf(bridge[1]);
  const s = engineSeries("sma(20)", bars);
  const l = engineLine("sma(20)", bars);
  assert.equal(l.length, s.length);
  assert.equal(l[0], null);
  assert.equal(l[l.length - 1], s[s.length - 1]);
});

test("a batch is each series on its own, also when it goes in parts", () => {
  const all = bridge.map(barsOf);
  const many: EngineBars[] = [];
  let total = 0;
  for (let k = 0; total < BATCH_VALUES * 1.5; k++) {
    const b = all[k % all.length], from = (k * 37) % 300, to = b.close.length - ((k * 11) % 200);
    const cut = (c: ArrayLike<number>) => Array.from(c).slice(from, to);
    many.push({ open: cut(b.open), high: cut(b.high), low: cut(b.low), close: cut(b.close), volume: cut(b.volume) });
    total += 5 * (to - from);
  }
  for (const e of ["bbands(20, 2, type='lower')", "mfi(14)", "zscore(rsi(14), lookback=20)"]) {
    const got = engineBatch(e, many);
    many.forEach((b, k) => assert.ok(same(got[k], engineSeries(e, b)), `${e}, series ${k}`));
  }
  // Closes over BATCH_VALUES go in several calls; one series longer than a part goes alone.
  const long = Array.from({ length: 3 }, (_, k) => {
    const c = all[k].close;
    return Array.from({ length: Math.floor(BATCH_VALUES * 0.6) }, (_, i) => c[i % c.length] * (1 + i / 1e6));
  });
  const huge = [Array.from({ length: BATCH_VALUES + 1000 }, (_, i) => 100 + Math.sin(i / 50) * 10), ...long];
  const got = engineBatchCloses("ema(50)", huge);
  huge.forEach((c, k) => assert.ok(same(got[k], engineSeries("ema(50)", c)), `closes series ${k}`));
});

test("what has no line is refused, with why", () => {
  const bars = barsOf(bridge[0]);
  assert.throws(() => engineSeries("close - sma(20)", bars), /arithmetic/);
  assert.throws(() => engineSeries("30", bars), /number/);
  assert.throws(() => engineSeries("rsi(14)[-2]", bars), /index/);
  assert.throws(() => engineSeries("no_such_function(3)", bars), /no_such_function/);
  // A series the engine can't compute (RSI on three bars) names itself: the batch throws, or with onError that line
  // is all NaN and the rest are computed.
  const short: EngineBars = { open: [10, 11, 10.5], high: [10.2, 11.1, 10.9], low: [9.9, 10.8, 10.4], close: [10.1, 11, 10.5], volume: [5, 6, 7] };
  assert.throws(() => engineBatch("rsi(14)", [bars, short]), /series 1: .*too short/);
  const errs: number[] = [];
  const lines = engineBatch("rsi(14)", [bars, short, bars], (k) => errs.push(k));
  assert.deepEqual(errs, [1]);
  assert.ok(Array.from(lines[1]).every(Number.isNaN));
  assert.ok(same(lines[2], engineSeries("rsi(14)", bars)));
});

// E1: a frozen price has no reading (stockalert/indicator/frozen.go), here as in the alerts.
test("a frozen price has no RSI, and reads again when it moves", () => {
  const c = barsOf(bridge[0]).close.slice(0, 300);
  const frozen = [...c, ...Array(250).fill(c[c.length - 1]), ...c.slice(0, 20).map((x) => (x * c[c.length - 1]) / c[0])];
  const v = engineSeries("rsi(14)", frozen);
  assert.ok(Number.isFinite(v[299]));
  assert.equal(v.slice(300 + 15, 550).filter(Number.isFinite).length, 0);
  assert.ok(Number.isFinite(v[v.length - 1]));
});

test("the engine's memory stays inside the plan's 64 MB a thread", () => {
  const all = bridge.map(barsOf);
  const series = Array.from({ length: 400 }, (_, k) => all[k % all.length]);
  for (const e of ["rsi(14)", "bbands(20, 2, type='upper')", "percentile(252, 50)", "hma(20, input=rsi(14))"]) engineBatch(e, series);
  const mb = engineMemoryBytes() / 2 ** 20;
  assert.ok(mb < 64, `${mb.toFixed(1)} MB`);
});
