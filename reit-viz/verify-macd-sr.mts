// ChartPrime "MACD Support and Resistance MTF" port — engine checks (docs/macd-sr-mtf-plan.md P0).
// Pure-TS, no browser: run from reit-viz/ with
//   npx tsx --tsconfig tsconfig.json verify-macd-sr.mts
// 1. A NAIVE per-bar translation of the Pine script (`processTF` state machine
//    replayed bar by bar with Pine array semantics) must hold exactly the same
//    level set as the engine's `history` replay on EVERY bar of a random walk,
//    and the engine's `breaks` must equal the naive deletions.
// 2. Synthetic cases: MA seeding, crossover equality edge, 6-bar anchor, wick
//    vs close removal, maxLevels eviction, HTF activation after the bar closes,
//    as-of replay == truncated run, frequency inference.

import {
  computeMacdSr, computeMacdSrHtf, computeMacdSrMtf, macdCrosses, macdSrLevelsAt, macdSrRecentBreaks,
  inferBarFrequency, barDate, resampleToTf, tfIsHigher, normalizeMacdSrConfig, MACD_SR_DEFAULTS, type MacdSrConfig, type MacdSrLevel,
} from "@/lib/macdSrLevels";
import { computeEMA, computeSMA } from "@/lib/indicators";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
};

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function dates(n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(2020, 0, 1));
  while (out.length < n) { const dow = d.getUTCDay(); if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
function randomWalk(n: number, seed: number) {
  const rng = mulberry32(seed);
  const closes: number[] = [], highs: number[] = [], lows: number[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    p *= 1 + (rng() - 0.5) * 0.04;
    const h = p * (1 + rng() * 0.01), l = p * (1 - rng() * 0.01);
    closes.push(p); highs.push(h); lows.push(l);
  }
  return { closes, highs, lows };
}

// ── Naive Pine translation (oracle) ────────────────────────────────────────
// ta.ema / ta.sma / crossover / highest / lowest / highestbars written the way
// the script reads, then `processTF` executed per bar with a mutable array.
function pineSma(src: number[], len: number): number[] {
  return src.map((_, i) => {
    if (i < len - 1) return NaN;
    let s = 0;
    for (let k = 0; k < len; k++) { const v = src[i - k]; if (!Number.isFinite(v)) return NaN; s += v; }
    return s / len;
  });
}
function pineEma(src: number[], len: number): number[] {
  const a = 2 / (len + 1);
  const out: number[] = [];
  const s = pineSma(src, len);
  for (let i = 0; i < src.length; i++) {
    const prev = i > 0 ? out[i - 1] : NaN;
    out.push(!Number.isFinite(prev) ? s[i] : (Number.isFinite(src[i]) ? a * src[i] + (1 - a) * prev : NaN));
  }
  return out;
}
type NaiveLevel = { issupport: boolean; lvl: number; startTime: number; born: number };
function naive(bars: { closes: number[]; highs: number[]; lows: number[] }, cfg: MacdSrConfig) {
  const { closes, highs, lows } = bars;
  const maF = cfg.oscMa === "SMA" ? pineSma : pineEma;
  const maS = cfg.sigMa === "SMA" ? pineSma : pineEma;
  const m = closes.map((_, i) => maF(closes, cfg.fast)[i] - maF(closes, cfg.slow)[i]);
  const s = maS(m, cfg.signal);
  const arr: NaiveLevel[] = [];
  const perBar: NaiveLevel[][] = [];
  const deletions: { t: number; issupport: boolean; lvl: number }[] = [];
  for (let t = 0; t < closes.length; t++) {
    const up = t > 0 && m[t] > s[t] && m[t - 1] <= s[t - 1] && [m[t], s[t], m[t - 1], s[t - 1]].every(Number.isFinite);
    const dn = t > 0 && m[t] < s[t] && m[t - 1] >= s[t - 1] && [m[t], s[t], m[t - 1], s[t - 1]].every(Number.isFinite);
    // ta.highest(high, 6) / ta.highestbars → na until 6 bars exist
    const window = t >= cfg.swing - 1 ? Array.from({ length: cfg.swing }, (_, k) => t - k) : null;
    if (window && dn) {
      let best = window[0]; for (const k of window) if (highs[k] > highs[best]) best = k;
      arr.push({ issupport: false, lvl: highs[best], startTime: best, born: t });
    }
    if (window && up) {
      let best = window[0]; for (const k of window) if (lows[k] < lows[best]) best = k;
      arr.push({ issupport: true, lvl: lows[best], startTime: best, born: t });
    }
    while (arr.length > cfg.maxLevels) arr.shift();
    for (let i = arr.length - 1; i >= 0; i--) {
      const sr = arr[i];
      const broken = t > sr.startTime && (sr.issupport ? lows[t] < sr.lvl : highs[t] > sr.lvl);
      if (broken) { arr.splice(i, 1); deletions.push({ t, issupport: sr.issupport, lvl: sr.lvl }); }
    }
    perBar.push(arr.map((x) => ({ ...x })));
  }
  return { perBar, deletions, m, s };
}
const keyOf = (l: { side?: string; issupport?: boolean; price?: number; lvl?: number; anchorIdx?: number; startTime?: number }) =>
  `${l.side ? l.side === "support" : l.issupport}|${(l.price ?? l.lvl)!.toFixed(9)}|${l.anchorIdx ?? l.startTime}`;

// ── 1. Oracle parity on random walks ───────────────────────────────────────
for (const seed of [1, 7, 42]) {
  const bars = randomWalk(900, seed);
  const cfg = normalizeMacdSrConfig({ maxLevels: 5 });
  const eng = computeMacdSr(bars, cfg);
  const ref = naive(bars, cfg);
  let mism = -1;
  for (let t = 0; t < bars.closes.length && mism < 0; t++) {
    const a = macdSrLevelsAt(eng, t).map(keyOf).sort().join(";");
    const b = ref.perBar[t].map(keyOf).sort().join(";");
    if (a !== b) mism = t;
  }
  check(mism < 0, `seed ${seed}: engine replay == naive Pine state on every bar (${eng.history.length} levels created, ${eng.breaks.length} breaks)`, mism >= 0 ? `first mismatch at bar ${mism}` : "");
  const eb = eng.breaks.map((b) => `${b.idx}|${b.level.side === "support"}|${b.level.price.toFixed(9)}`).sort().join(";");
  const nb = ref.deletions.map((d) => `${d.t}|${d.issupport}|${d.lvl.toFixed(9)}`).sort().join(";");
  check(eb === nb, `seed ${seed}: engine breaks == naive deletions (${ref.deletions.length})`);
  const mOk = eng.macd.every((v, i) => (Number.isFinite(v) === Number.isFinite(ref.m[i])) && (!Number.isFinite(v) || Math.abs(v - ref.m[i]) < 1e-9));
  const sOk = eng.signal.every((v, i) => (Number.isFinite(v) === Number.isFinite(ref.s[i])) && (!Number.isFinite(v) || Math.abs(v - ref.s[i]) < 1e-9));
  check(mOk && sOk, `seed ${seed}: MACD + signal match the Pine ta.ema chain`);
  check(eng.breaks.length > 5 && eng.history.length > 20, `seed ${seed}: realistic activity`, `${eng.history.length} levels / ${eng.breaks.length} breaks`);
}
{
  // SMA/SMA variant too
  const bars = randomWalk(600, 99);
  const cfg = normalizeMacdSrConfig({ oscMa: "SMA", sigMa: "SMA", maxLevels: 20 });
  const eng = computeMacdSr(bars, cfg);
  const ref = naive(bars, cfg);
  const ok = ref.perBar.every((lv, t) => lv.map(keyOf).sort().join(";") === macdSrLevelsAt(eng, t).map(keyOf).sort().join(";"));
  check(ok, "SMA/SMA: engine replay == naive on every bar");
}

// ── 2. MA seeding matches the app's existing computeEMA / computeSMA ───────
{
  const bars = randomWalk(120, 3);
  const pts = bars.closes.map((v, i) => ({ time: String(i), value: v }));
  const cfg = normalizeMacdSrConfig({ fast: 12, slow: 26, signal: 9 });
  const { macd } = macdCrosses(bars.closes, cfg);
  const e12 = computeEMA(pts, 12), e26 = computeEMA(pts, 26);
  const m25 = e12.find((d) => d.time === "25")!.value - e26[0].value;
  check(Math.abs(macd[25] - m25) < 1e-9 && !Number.isFinite(macd[24]), "MACD first defined at bar slow−1 and equals computeEMA(12) − computeEMA(26)");
  const sm = computeSMA(pts, 10);
  const { macd: m2 } = macdCrosses(bars.closes, normalizeMacdSrConfig({ fast: 10, slow: 10, oscMa: "SMA" }));
  check(Math.abs(m2[50]) < 1e-12 && sm.length === 111, "SMA path wired (fast==slow SMA → MACD 0)");
}

// ── 3. Crossover equality edge ─────────────────────────────────────────────
{
  // Build closes so MACD touches the signal exactly then exceeds it: use the
  // engine on a constructed series where m == s on one bar (flat series → both
  // 0), then a jump.
  const closes = [...Array(60).fill(100), 101, 102, 103, 104, 105];
  const bars = { closes, highs: closes.map((c) => c + 0.5), lows: closes.map((c) => c - 0.5) };
  const out = computeMacdSr(bars);
  const firstUp = out.crosses.find((c) => c.dir === "up");
  check(!!firstUp && firstUp.idx === 60, "crossover fires when m moves from == s to > s (equality edge counts)", `idx ${firstUp?.idx}`);
  check(out.live.length === 1 && out.live[0].side === "support" && out.live[0].price === 99.5, "support level at lowest(low,6) after the up cross", `${out.live[0]?.price}`);
}

// ── 4. Anchor = bar of the swing extreme, most recent wins ties ────────────
{
  const closes = [...Array(60).fill(100), 99, 98, 97, 96, 95, 94, 93, 92];
  const highs = closes.map((c) => c + 0.5);
  const lows = closes.map((c) => c - 0.5);
  highs[62] = 120; // spike 5 bars before the first down cross candidate
  const out = computeMacdSr({ closes, highs, lows });
  const dn = out.crosses.find((c) => c.dir === "down")!;
  const res = out.history.find((l) => l.side === "resistance")!;
  check(dn.idx === 60, "down cross at the first bar below", `idx ${dn.idx}`);
  // window for bar 60 = bars 55..60 → spike at 62 NOT included; bar 60's high is 99.5, so the
  // highest is 100.5 shared by bars 55..59 and the most recent tie (59) is the anchor.
  check(res.price === 100.5 && res.anchorIdx === 59, "resistance = highest(high,6) with the most recent tie as anchor", `${res.price} @ ${res.anchorIdx}`);
}

// ── 5. Wick vs close removal ───────────────────────────────────────────────
{
  const closes = [...Array(60).fill(100), 101, 102, 103, 104, 105, 106, 106, 106, 106, 106];
  const highs = closes.map((c) => c + 0.5);
  const lows = closes.map((c) => c - 0.5);
  lows[66] = 99.0; // wick through the 99.5 support while the close stays above
  const wick = computeMacdSr({ closes, highs, lows }, { breakRule: "wick" });
  const close = computeMacdSr({ closes, highs, lows }, { breakRule: "close" });
  check(wick.breaks.length === 1 && wick.breaks[0].idx === 66 && wick.breaks[0].direction === "down", "wick rule: support removed by a low below it (close above)", JSON.stringify(wick.breaks.map((b) => b.idx)));
  check(close.breaks.length === 0 && close.live.length === 1, "close rule: the same wick does NOT remove the level");
  check(wick.history[0].endIdx === 66 && wick.history[0].endReason === "break", "history records endIdx/endReason");
  check(macdSrLevelsAt(wick, 65).length === 1 && macdSrLevelsAt(wick, 66).length === 0, "levelsAt: alive on 65, gone on the break bar 66");
  check(macdSrRecentBreaks(wick, closes.length - 1, 5).length === 1 && macdSrRecentBreaks(wick, closes.length - 1, 3).length === 0, "recentBreaks lookback window");
}

// ── 6. maxLevels eviction (no break event) ─────────────────────────────────
{
  const bars = randomWalk(600, 11);
  const out = computeMacdSr(bars, { maxLevels: 1 });
  const evicted = out.history.filter((l) => l.endReason === "evict");
  check(out.live.length <= 1 && evicted.length > 0, "maxLevels 1 → at most one live level, older ones evicted", `${evicted.length} evicted`);
  check(out.breaks.every((b) => b.level.endReason === "break"), "evictions never appear as breaks");
}

// ── 7. Higher timeframe: closed bars only ──────────────────────────────────
{
  const n = 800;
  const bars = randomWalk(n, 5);
  const ds = dates(n);
  const wk = computeMacdSrHtf(ds, bars, "weekly");
  const buckets = resampleToTf(ds, bars, "weekly");
  check(buckets.ranges.every((r, i) => i === 0 || r.first === buckets.ranges[i - 1].last + 1), "weekly buckets tile the chart bars");
  check(buckets.ranges.every((r) => r.last - r.first <= 4), "weekly bucket ≤ 5 trading days");
  // every HTF level activates on the first chart bar after its HTF bar's last bar
  const lastOf = new Map(buckets.ranges.map((r) => [r.last, r]));
  const okAct = wk.history.every((l) => lastOf.has(l.createdIdx - 1));
  check(wk.history.length > 0 && okAct, "weekly levels activate on the chart bar AFTER the week closes", `${wk.history.length} levels`);
  const firstOf = new Set(buckets.ranges.map((r) => r.first));
  check(wk.history.every((l) => firstOf.has(l.anchorIdx)), "weekly anchors sit on the first chart bar of the extreme's week");
  // the engine's weekly MACD equals a plain run on the weekly closes
  const plain = computeMacdSr({ highs: buckets.highs, lows: buckets.lows, closes: buckets.closes }, undefined, "weekly");
  check(plain.crosses.length === wk.crosses.length && plain.crosses.every((c, i) => c.dir === wk.crosses[i].dir), "weekly crosses == crosses of a plain run on weekly bars");
  // a cross on the last (open) week is not emitted
  const lastRange = buckets.ranges[buckets.ranges.length - 1];
  check(wk.history.every((l) => l.createdIdx <= n - 1) && !wk.history.some((l) => l.createdIdx > lastRange.last), "no level from the still-open last week");
  // removal tested on CHART bars: find a support broken on a bar that is not a week end
  const midWeekBreak = wk.breaks.some((b) => !lastOf.has(b.idx));
  check(midWeekBreak, "weekly levels are removed by intra-week chart bars (chart-TF wick test)");
  const mtf = computeMacdSrMtf(ds, bars, undefined, ["daily", "weekly", "monthly", "weekly"]);
  check(mtf.length === 2 && mtf[0].tf === "weekly" && mtf[1].tf === "monthly", "MTF on a daily chart skips Daily and dedupes", mtf.map((m) => m.tf).join(","));
  check(tfIsHigher("daily", "hourly") && !tfIsHigher("daily", "daily") && tfIsHigher("monthly", "weekly"), "tfIsHigher ordering");
}

// ── 8. As-of replay == truncated run ───────────────────────────────────────
{
  const bars = randomWalk(700, 21);
  const full = computeMacdSr(bars);
  let ok = true;
  for (const t of [120, 250, 399, 520, 699]) {
    const cut = computeMacdSr({ closes: bars.closes.slice(0, t + 1), highs: bars.highs.slice(0, t + 1), lows: bars.lows.slice(0, t + 1) });
    const a = macdSrLevelsAt(full, t).map(keyOf).sort().join(";");
    const b = cut.live.map(keyOf).sort().join(";");
    if (a !== b) ok = false;
  }
  check(ok, "as-of replay from history == live set of a run truncated at that bar");
}

// ── 9. Frequency inference + dates ─────────────────────────────────────────
{
  const ds = dates(60);
  check(inferBarFrequency(ds) === "daily", "inferBarFrequency daily");
  check(inferBarFrequency(ds.filter((_, i) => i % 5 === 0)) === "weekly", "inferBarFrequency weekly");
  check(inferBarFrequency(["2020-01-31", "2020-02-28", "2020-03-31", "2020-04-30"]) === "monthly", "inferBarFrequency monthly");
  check(inferBarFrequency(["1704067200", "1704070800", "1704074400"]) === "hourly", "inferBarFrequency hourly (epoch strings)");
  check(barDate("1704067200") === "2024-01-01" && barDate("2024-01-02") === "2024-01-02", "barDate epoch + date passthrough");
  const hourly = ["1704099600", "1704103200", "1704186000", "1704189600", "1704272400"]; // Jan 1 ×2, Jan 2 ×2, Jan 3
  const b = resampleToTf(hourly, { highs: [1, 3, 2, 5, 4], lows: [1, 0, 2, 1, 4], closes: [1, 3, 2, 5, 4] }, "daily");
  check(b.closes.join(",") === "3,5,4" && b.highs.join(",") === "3,5,4" && b.lows.join(",") === "0,1,4", "hourly → daily buckets by UTC date", JSON.stringify(b));
  check(normalizeMacdSrConfig({ fast: NaN, breakRule: "x" as any }).fast === 12 && normalizeMacdSrConfig(null).breakRule === MACD_SR_DEFAULTS.breakRule, "normalizeMacdSrConfig defaults");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
