// HARSI pullback signal (docs/harsi-mtf-study-results.md §5): candle-colour
// parity with the Charts HARSI candles, weekly flip timing, no lookahead,
// the Universal Screener detector and the MTF Deciles Today "pullback" field.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-harsi-pullback.ts
import { harsiCompute, harsiCandleColors } from "../client/src/lib/engine/charts";
import { haCandlesOfLine } from "../client/src/lib/indicatorRegistry";
import {
  harsiPullbackSeries, harsiCandleSeries, pullbackEvents, chartsHarsiOpts, runHarsiDeciles,
  PULLBACK_RULES, PULLBACK_FRESH_BARS, PULLBACK_RSI_LENGTH, harsiDailyWeekly, ownHistoryDeciles,
  type DecileTickerInput,
} from "../client/src/lib/harsiDeciles";
import { weeklyBarsFromDaily } from "../client/src/lib/completedWeeks";
import { getCatalogSignal } from "../client/src/lib/universalSignalCatalog";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`); };

const days = (n: number) => {
  const out: string[] = []; const d = new Date(Date.UTC(2016, 0, 4));
  while (out.length < n) { if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
// Deterministic PRNG (mulberry32).
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function walk(n: number, seed: number, drift = (_i: number) => 0): DecileTickerInput {
  const r = rng(seed), dates = days(n), closes: number[] = [], highs: number[] = [], lows: number[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    p *= Math.exp(drift(i) + (r() - 0.5) * 0.03);
    closes.push(p); highs.push(p * (1 + r() * 0.01)); lows.push(p * (1 - r() * 0.01));
  }
  return { ticker: `T${seed}`, dates, closes, highs, lows };
}
const sliceInp = (inp: DecileTickerInput, k: number): DecileTickerInput => ({ ...inp, dates: inp.dates.slice(0, k), closes: inp.closes.slice(0, k), highs: inp.highs.slice(0, k), lows: inp.lows.slice(0, k) });
const eq = (a: ArrayLike<number | null>, b: ArrayLike<number | null>, k = Math.min(a.length, b.length)) => { for (let i = 0; i < k; i++) if (a[i] !== b[i]) return i; return -1; };

// 1. Colour parity with the Charts candles (indicatorRegistry.haCandlesOfLine), daily and weekly bars.
for (const seed of [1, 2, 3]) {
  const inp = walk(900, seed);
  for (const len of [14, 7]) {
    const out = harsiCompute(inp.closes, inp.highs, inp.lows, chartsHarsiOpts(len));
    const pts: { time: string; value: number }[] = [];
    out.rsi.forEach((v, i) => { if (v != null && Number.isFinite(v)) pts.push({ time: inp.dates[i], value: v }); });
    const charts = new Map(haCandlesOfLine(pts).map((c) => [c.time, c.close > c.open ? 1 : c.close < c.open ? 0 : -1]));
    const mine = harsiCandleColors(out.rsi);
    let bad = 0, n = 0;
    inp.dates.forEach((d, i) => { const c = charts.get(d); if (c === undefined || c === -1) return; n++; if (mine[i] !== c) bad++; });
    check(`colour parity seed ${seed} RSI ${len}`, bad === 0 && n > 800, `${n} candles, ${bad} mismatches`);
  }
}
// The colour is scale-free: raw 0–100 RSI gives the same colours as the centred line.
{
  const inp = walk(600, 9);
  const out = harsiCompute(inp.closes, inp.highs, inp.lows, chartsHarsiOpts(14));
  const raw = out.rsi.map((v) => (v == null ? null : v * (50 / 80) + 50));
  check("colour is scale-free (raw = centred)", eq(harsiCandleColors(raw), harsiCandleColors(out.rsi)) === -1);
}

// 2. Weekly candles: completed weeks only, flips on the first day of the next week.
{
  const inp = walk(900, 4);
  const opts = chartsHarsiOpts(14);
  const c = harsiCandleSeries(inp, opts);
  const wk = weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows);
  const wBars = harsiCandleColors(harsiCompute(wk.closes, wk.highs, wk.lows, opts).rsi);
  let projBad = 0, flipBad = 0, flips = 0;
  for (let i = 0; i < inp.dates.length; i++) {
    const k = wk.weekOfBar[i] - 1;
    if ((k >= 0 ? wBars[k] : null) !== c.wCol[i]) projBad++;
    if (c.wFlip[i] !== 0) {
      flips++;
      const first = i === 0 || wk.weekOfBar[i - 1] !== wk.weekOfBar[i];
      const expect = wBars[k - 1] === 0 && wBars[k] === 1 ? 1 : wBars[k - 1] === 1 && wBars[k] === 0 ? -1 : 0;
      if (!first || c.wFlip[i] !== expect) flipBad++;
    }
  }
  check("weekly colour = previous completed week", projBad === 0, `${projBad} mismatches`);
  check("weekly flips only on a week's first day, matching the bar colours", flipBad === 0 && flips > 20, `${flips} flips, ${flipBad} bad`);
  const runningWeek = wk.weekOfBar[inp.dates.length - 1];
  check("the running (last) week never shows its own colour", c.wCol[inp.dates.length - 1] === wBars[runningWeek - 1]);
}

// 3. No lookahead: every series and event on a prefix equals the full run up to the cut.
for (const seed of [5, 6]) {
  const inp = walk(1100, seed, (i) => (i > 500 && i < 800 ? 0.002 : 0));
  const full = harsiPullbackSeries(inp, 14);
  const evFull = { dflip: pullbackEvents(full, full.own, PULLBACK_RULES.dflip), wred: pullbackEvents(full, full.own, PULLBACK_RULES.wred) };
  for (const cut of [700, 853, 1001]) {
    const pre = harsiPullbackSeries(sliceInp(inp, cut), 14);
    const same = [eq(pre.dCol, full.dCol, cut), eq(pre.wCol, full.wCol, cut), eq(pre.dFlip, full.dFlip, cut), eq(pre.wFlip, full.wFlip, cut), eq(pre.own.w, full.own.w, cut), eq(pre.own.d, full.own.d, cut)];
    check(`prefix ${cut} seed ${seed}: colours / flips / deciles unchanged`, same.every((x) => x === -1), same.join(","));
    for (const v of ["dflip", "wred"] as const) {
      const ev = pullbackEvents(pre, pre.own, PULLBACK_RULES[v]);
      const want = evFull[v].filter((i) => i < cut);
      check(`prefix ${cut} seed ${seed}: ${v} events unchanged`, JSON.stringify(ev) === JSON.stringify(want), `${ev.length} vs ${want.length}`);
    }
  }
}

// 4. Deciles match harsiCellSeries / harsiDailyWeekly at the same settings.
{
  const inp = walk(800, 7);
  const s = harsiPullbackSeries(inp, 7);
  const dw = harsiDailyWeekly(inp, chartsHarsiOpts(7), "completed");
  check("own deciles = ownHistoryDeciles of the daily/weekly HARSI RSI", eq(s.own.d, ownHistoryDeciles(dw.d, 252)) === -1 && eq(s.own.w, ownHistoryDeciles(dw.w, 252)) === -1);
}

// 5. A hot run, a sharp dip, then a bounce → the daily green flip fires inside the bounce.
{
  const n = 800, dipAt = 700;
  const drift = (i: number) => (i < 450 ? 0 : i < dipAt ? 0.004 : i < dipAt + 6 ? -0.03 : 0.012);
  const inp = walk(n, 11, drift);
  const s = harsiPullbackSeries(inp, 14);
  const ev = pullbackEvents(s, s.own, PULLBACK_RULES.dflip);
  const hit = ev.find((i) => i > dipAt && i <= dipAt + 15);
  check("dip inside a hot run → daily green flip fires on the bounce", hit != null, `events after the dip: ${ev.filter((i) => i > dipAt).join(",")} · w decile at dip ${s.own.w[dipAt + 5]}, d decile ${s.own.d[dipAt + 5]}`);
  if (hit != null) check("…with the weekly hot and the daily cooled on the flip bar", (s.own.w[hit] ?? -1) >= 6 && (s.own.d[hit] ?? 99) <= 3 && s.dFlip[hit] === 1);
}

// 6. Universal Screener detector = the shared rule; long only; daily bundles only.
{
  const sig = getCatalogSignal("tech.harsi_pullback");
  check("catalog has tech.harsi_pullback: wred14, wred7, dflip14 (no RSI 7 daily flip), long only", !!sig && sig.paramPresets.map((p) => p.id).join() === "wred14,wred7,dflip14" && sig.directions.join() === "long");
  const inp = walk(1100, 12, (i) => (i > 400 && i < 900 ? 0.0015 : 0));
  const bundle = { subject: inp.ticker, dates: inp.dates, closes: inp.closes, highs: inp.highs, lows: inp.lows, opens: inp.closes.map((c, i) => (i ? inp.closes[i - 1] : c)) };
  for (const p of sig!.paramPresets) {
    const len = Number(p.params.rsiLength);
    const s = harsiPullbackSeries(inp, len);
    const want = pullbackEvents(s, s.own, PULLBACK_RULES[p.params.variant as "dflip" | "wred"]);
    const got = sig!.detect(bundle, p.params, "long");
    check(`detect ${p.id} = pullbackEvents`, JSON.stringify(got) === JSON.stringify(want), `${got.length} events`);
    check(`detect ${p.id} short → none`, sig!.detect(bundle, p.params, "short").length === 0);
  }
  // A weekly-resampled bundle (bar-mode sweep) gives no signals — the weekly leg needs dailies.
  const wkIdx = inp.dates.map((_, i) => i).filter((i) => i % 5 === 4);
  const wb = { subject: "W", dates: wkIdx.map((i) => inp.dates[i]), closes: wkIdx.map((i) => inp.closes[i]), highs: wkIdx.map((i) => inp.highs[i]), lows: wkIdx.map((i) => inp.lows[i]), opens: wkIdx.map((i) => inp.closes[i]) };
  check("weekly bundle → no signals", sig!.detect(wb, sig!.paramPresets[0].params, "long").length === 0);
  // The relabelled decile-cell short preset kept its id and side (saved alerts unchanged).
  const cell = getCatalogSignal("tech.harsi_mtf_cell");
  const w10 = cell?.paramPresets.find((x) => x.id === "w10_d13");
  check("w10_d13 preset kept id + short side", !!w10 && w10.params.side === "short" && /short/.test(w10.label));
}

// 7. MTF Deciles Today: candles + current.pullback = the Universal RSI 14 rule, whatever the run's RSI.
{
  const inputs = [13, 14, 15, 16].map((s) => walk(1000, s, (i) => (i > 300 && i < 850 ? 0.0015 : 0)));
  // Plus one name cut 2 bars after an RSI 14 daily pullback flip (case 5's scenario) → a live setup.
  const hot = walk(800, 11, (i) => (i < 450 ? 0 : i < 700 ? 0.004 : i < 706 ? -0.03 : 0.012));
  const hs = harsiPullbackSeries(hot, PULLBACK_RSI_LENGTH);
  const at = pullbackEvents(hs, hs.own, PULLBACK_RULES.dflip).filter((i) => i > 700)[0];
  check("scenario has an RSI 14 daily pullback flip after the dip", at != null, at);
  if (at != null) inputs.push({ ...sliceInp(hot, at + 3), ticker: "HOT" });
  const sig = getCatalogSignal("tech.harsi_pullback")!;
  const p14 = (v: string) => sig.paramPresets.find((p) => p.params.variant === v && Number(p.params.rsiLength) === PULLBACK_RSI_LENGTH)!.params;
  for (const runOpts of [{}, { harsi: { rsiLength: 9 } }]) {
    const res = runHarsiDeciles(inputs, runOpts);
    const tag = JSON.stringify(runOpts);
    if (at != null) {
      const cur = res.current.find((c) => c.ticker === "HOT");
      check(`Today shows the live setup on the cut name ${tag}`, cur?.pullback?.variant === "dflip" && cur.pullback.barsAgo === 2, JSON.stringify(cur?.pullback));
    }
    let bad = 0, withSetup = 0;
    for (const inp of inputs) {
      const cur = res.current.find((c) => c.ticker === inp.ticker)!;
      const bundle = { subject: inp.ticker, dates: inp.dates, closes: inp.closes, highs: inp.highs, lows: inp.lows, opens: inp.closes };
      const cs = harsiCandleSeries(inp, chartsHarsiOpts(PULLBACK_RSI_LENGTH));
      const last = inp.dates.length - 1;
      let want: { variant: string; barsAgo: number } | null = null;
      for (const v of ["dflip", "wred"] as const) {
        const ev = sig.detect(bundle, p14(v), "long"); // the Universal Screener's own detector
        const a = ev.length ? ev[ev.length - 1] : -1;
        if (a >= 0 && last - a <= PULLBACK_FRESH_BARS && (!want || last - a < want.barsAgo)) want = { variant: v, barsAgo: last - a };
      }
      if (JSON.stringify(cur.pullback ?? null) !== JSON.stringify(want)) bad++;
      if (cur.dCol !== cs.dCol[last] || cur.wCol !== cs.wCol[last]) bad++;
      if (want) withSetup++;
    }
    check(`Today pullback + candles = Universal RSI 14 rule ${tag}`, bad === 0, `${withSetup} of ${inputs.length} with a fresh setup`);
  }
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
