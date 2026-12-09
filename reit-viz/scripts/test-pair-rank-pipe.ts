// Golden tests for the Pair Rank Judge Builder (docs/pair-rank-judge-builder-plan.md):
// B0 pure indicator lines (lib/indicatorCompute) and B1 the pipe kernel (lib/pairRankPipe).
// Run: npx tsx scripts/test-pair-rank-pipe.ts
import { computeCatalog, computeLines, computeIndicator, NON_CAUSAL_INDICATORS, lineToBars } from "../client/src/lib/indicatorCompute";
import { ALL_REGISTRY_INDICATORS } from "../client/src/lib/indicatorRegistry";
import {
  makePipeJudge, pipeJudgesFor, pipeSpec, pipeJudgeId, detectPipeParity, legPipeLine, legPipeKey, STARTER_JUDGES,
  normalizePipe, previewPipe, type IndicatorPipe,
} from "../client/src/lib/pairRankPipe";
import { scorePairsAtDates, selfCheckAntisymmetry, scoreSeries, pairCount, monthEndIndices, type JudgeSpec } from "../client/src/lib/pairRank";
import { catalogJudges, CATALOG_JUDGE_PREFIX } from "../client/src/lib/pairRankCatalog";
import { overlayChainToPipe } from "../client/src/lib/pairRankChartsHandoff";

let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log("  ok   " + msg);
  else { failures++; console.log("  FAIL " + msg); }
}
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r: () => number) { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function walk(n: number, seed: number, vol = 0.01, drift = 0): Float64Array {
  const r = rng(seed); const x = new Float64Array(n);
  for (let i = 1; i < n; i++) x[i] = x[i - 1] + drift + vol * gauss(r);
  return x;
}
function ohlc(n: number, seed: number) {
  const r = rng(seed); const out: { time: string; open: number; high: number; low: number; close: number }[] = []; let px = 100; const d0 = Date.UTC(2016, 0, 4);
  for (let i = 0, day = 0; i < n; day++) {
    const dt = new Date(d0 + day * 864e5); if ([0, 6].includes(dt.getUTCDay())) continue;
    const o = px; px = Math.max(1, px * (1 + (r() - 0.5) * 0.03));
    out.push({ time: dt.toISOString().slice(0, 10), open: o, high: Math.max(o, px) * (1 + r() * 0.01), low: Math.min(o, px) * (1 - r() * 0.01), close: px }); i++;
  }
  return out;
}

console.log("B0.1 catalog covers the Charts registry");
const cat = computeCatalog();
const catIds = new Set(cat.map((c) => c.id));
const markerOnly = ALL_REGISTRY_INDICATORS.filter((d) => !catIds.has(d.id)).map((d) => d.id);
check(markerOnly.every((id) => ["cusumcp", "tdseq", "tdcombo", "indresplegs", "bases", "majorlvls"].includes(id)), `only marker-drawing indicators are missing (${markerOnly.join(", ") || "none"})`);
check(["rsi", "macd", "stoch", "roc", "ma", "bb", "atr"].every((id) => catIds.has(id)), "built-ins RSI/MACD/Stoch/ROC/MA/BB/ATR present");
check(cat.length >= 59, `catalog has ${cat.length} indicators`);
for (const d of ALL_REGISTRY_INDICATORS) if (d.outputs && catIds.has(d.id)) {
  const ci = computeIndicator(d.id)!;
  if (JSON.stringify(ci.outputs.map((o) => o.key)) !== JSON.stringify(d.outputs.map((o) => o.key))) check(false, `${d.id} output keys match the def`);
}
check(true, "declared output keys match the registry defs");

console.log("B0.2 every indicator yields its lines on real OHLC");
const bars = ohlc(800, 7);
const empty = cat.filter((c) => { const L = computeLines(c.id, bars); return !Object.values(L).some((a) => a.length > 0); }).map((c) => c.id);
check(empty.length === 0, `no indicator is empty (${empty.join(", ") || "—"})`);
const adx = computeLines("adx", bars, { period: 14 });
check(["plus", "minus", "adx"].every((k) => (adx[k]?.length ?? 0) > 700), "ADX publishes +DI / −DI / ADX like Charts");
const harsi = computeLines("harsi", lineToBars(adx.adx));
check((harsi.rsi?.length ?? 0) > 600, "HARSI runs on the ADX line (indicator on indicator)");

console.log("B0.3 causality: value at t is unchanged by later bars (except the listed ones)");
for (const c of cat) {
  if (NON_CAUSAL_INDICATORS.has(c.id)) continue;
  const full = computeLines(c.id, bars);
  let worst = 0, miss = 0;
  for (const cut of [420, 690, 799]) {
    const pre = computeLines(c.id, bars.slice(0, cut)); const t = bars[cut - 1].time;
    for (const k of Object.keys(full)) {
      const fv = full[k].find((p) => p.time === t)?.value, pv = pre[k]?.find((p) => p.time === t)?.value;
      if (fv === undefined && pv === undefined) continue;
      if (fv === undefined || pv === undefined) { miss++; continue; }
      worst = Math.max(worst, Math.abs(fv - pv) / (Math.abs(fv) + 1e-6));
    }
  }
  if (worst > 1e-9 || miss) check(false, `${c.id} causal (worst ${worst.toExponential(2)}, missing ${miss})`);
}
check(true, "all non-listed indicators are causal");

console.log("B1.1 parity detection");
const P = (steps: IndicatorPipe["steps"], rule: IndicatorPipe["rule"], extra: Partial<IndicatorPipe> = {}): IndicatorPipe => ({ source: { metric: null, mode: "ratio" }, steps, use: "vote", rule, ...extra });
check(detectPipeParity(P([{ ind: "rsi" }], { kind: "level", mid: 50, scale: 50 })).lean === "directional", "RSI level 50 on the ratio is directional");
check(detectPipeParity(P([{ ind: "adx", line: "adx" }], { kind: "level", mid: 25, scale: 25 })).lean === "strength", "ADX is strength-only");
check(detectPipeParity(P([{ ind: "adx", line: "adx" }, { ind: "rsi" }], { kind: "level", mid: 50, scale: 50 })).lean === "strength", "RSI of ADX is strength-only");
check(detectPipeParity(P([{ ind: "harsi", line: "rsi" }], { kind: "level", mid: 0, scale: 50 })).lean === "directional", "HARSI on the ratio is directional");
check(detectPipeParity(P([{ ind: "pctrank", params: { window: 252 } }], { kind: "zone", lo: 20, hi: 80 })).lean === "directional", "percentile 80/20 zone is directional");
check(detectPipeParity(P([{ ind: "macd" }], { kind: "lines", a: "macd", b: "signal", win: 126 })).lean === "directional", "MACD vs signal is directional");
check(detectPipeParity({ source: { metric: null, mode: "spread" }, steps: [{ ind: "adx", line: "adx" }], use: "vote", rule: { kind: "level", mid: 25, scale: 25 } }).vote === "even", "ADX on a spread is exactly even");

console.log("B1.2 enforced antisymmetry: every starter + a spread of pipes, through the composite");
const zoo: Array<{ name: string; pipe: IndicatorPipe; sign: 1 | -1 }> = [
  ...STARTER_JUDGES.map((s) => ({ name: s.label, pipe: s.pipe, sign: s.sign })),
  { name: "z of CCI", pipe: P([{ ind: "cci" }, { ind: "zscore" }], { kind: "level", mid: 0, scale: 2 }), sign: 1 },
  { name: "cross 70/30 RSI", pipe: P([{ ind: "rsi" }], { kind: "cross", lo: 30, hi: 70, tau: 5 }), sign: -1 },
  { name: "slope of Kalman", pipe: P([{ ind: "kalman" }], { kind: "slope", len: 10 }), sign: 1 },
  { name: "pctile of Hurst (even, enforced 0)", pipe: P([{ ind: "hurst" }], { kind: "pctile", win: 252, lo: 0, hi: 100 }), sign: 1 },
  { name: "RSI on spread", pipe: { source: { metric: "P/FFO", mode: "spread" }, steps: [{ ind: "rsi" }], use: "vote", rule: { kind: "level", mid: 50, scale: 50 } }, sign: 1 },
];
for (const z of zoo) {
  const spec = pipeSpec(z.pipe, { sign: z.sign });
  const extra = pipeJudgesFor([spec]);
  const r = selfCheckAntisymmetry([spec], undefined, extra, 6, 520);
  check(r.maxS < 1e-9 && r.maxConf < 1e-9, `${z.name}: antisymmetric (|s+s'| ${r.maxS.toExponential(1)}, |Δconf| ${r.maxConf.toExponential(1)})`);
}
{
  // The user's composite: percentile 80/20 fade + RSI-of-ADX gate + HARSI-of-ADX × direction.
  const specs: JudgeSpec[] = [
    pipeSpec(STARTER_JUDGES[0].pipe, { sign: -1 }),
    pipeSpec(STARTER_JUDGES[1].pipe),
    pipeSpec({ ...STARTER_JUDGES[2].pipe, use: "direction", direction: { kind: "mom", len: 63 } }),
    { id: "mom", weight: 0.5, sign: 1 },
  ];
  const extra = pipeJudgesFor(specs);
  const r = selfCheckAntisymmetry(specs, { rule: "vote", minAgree: 0, voteTau: 0.1 }, extra, 6, 520);
  check(r.maxS < 1e-9 && r.maxConf < 1e-9, `user's 3-judge composite + momentum under vote: antisymmetric (${r.maxS.toExponential(1)})`);
  const res = scoreSeries(walk(600, 3, 0.01, 0.002), specs, extra);
  check(Number.isFinite(res.s) && res.parts.length === 4 && res.parts[1] === 0, "composite scores; the gate leaves a 0 part");
  check(/RSI 14 of ADX \/ DMI 14/.test(res.why), "why names the chain (RSI 14 of ADX / DMI 14)");
}

console.log("B1.3 an even line cannot vote — enforced vote is 0; as a gate it scales");
{
  const evenVote = makePipeJudge(P([{ ind: "adx", line: "adx" }, { ind: "rsi" }], { kind: "level", mid: 50, scale: 50 }));
  const x = walk(600, 11, 0.01, 0.003);
  const ev = evenVote.score(x, {});
  check(Math.abs(ev.s) < 0.15 && /can't pick a leg/.test(ev.why), `RSI-of-ADX as a voter: enforced vote ≈ 0 (${ev.s.toFixed(3)}) and flagged`);
  const gate = makePipeJudge(STARTER_JUDGES[1].pipe);
  const g = gate.score(x, {});
  check(gate.kind === "gate" && g.conf >= 0 && g.conf <= 1, `RSI-of-ADX as a gate: g = ${g.conf.toFixed(2)} ∈ [0,1]`);
  const dir = makePipeJudge(STARTER_JUDGES[3].pipe);
  const d1 = dir.score(x, {}).s, d2 = dir.score(Float64Array.from(x, (v) => -v), {}).s;
  check(Math.abs(d1 + d2) < 1e-12, `RSI-of-ADX × (+DI vs −DI): odd (${d1.toFixed(3)} vs ${d2.toFixed(3)})`);
}

console.log("B1.4 scoreAt (one pass) equals score on each prefix");
for (const z of zoo.filter((q) => q.pipe.source.mode !== "legs")) {
  const j = makePipeJudge(z.pipe);
  if (!j.scoreAt) { check(!j.causal, `${z.name}: no fast path only when non-causal`); continue; }
  const x = walk(700, 21, 0.01, 0.001);
  const ts = [300, 411, 555, 699];
  const fast = j.scoreAt(x, ts);
  const slow = ts.map((t) => j.score(x.subarray(0, t + 1), {}));
  const worst = Math.max(...fast.map((f, q) => Math.max(Math.abs(f.s - slow[q].s), Math.abs(f.conf - slow[q].conf))));
  check(worst < 1e-12, `${z.name}: scoreAt ≡ score(prefix) (worst ${worst.toExponential(1)})`);
}

console.log("B1.5 walk-forward fast path ≡ per-date path");
{
  const n = 7, T = 760;
  const dates: string[] = []; const d0 = Date.UTC(2020, 0, 1);
  for (let day = 0; dates.length < T; day++) { const dt = new Date(d0 + day * 864e5); if (![0, 6].includes(dt.getUTCDay())) dates.push(dt.toISOString().slice(0, 10)); }
  const series = Array.from({ length: n }, (_, k) => { const w = walk(T, 100 + k, 0.012, (k - 3) * 0.0004); if (k === 2) for (let t = 0; t < 40; t++) w[t] = NaN; return w; });
  const panel = Array.from({ length: n }, (_, k) => Float64Array.from(walk(T, 300 + k, 0.3)));
  const specs: JudgeSpec[] = [
    pipeSpec(STARTER_JUDGES[0].pipe, { sign: -1 }),
    pipeSpec(STARTER_JUDGES[1].pipe),
    pipeSpec({ source: { metric: "M", mode: "spread" }, steps: [{ ind: "rsi" }], use: "vote", rule: { kind: "level", mid: 50, scale: 50 } }),
    { id: "zRev", weight: 1, sign: 1 },
  ];
  const extra = pipeJudgesFor(specs);
  const endIdxs = monthEndIndices(dates).filter((e) => e > 300).map((e) => e + 1);
  const base = { dates, series, specs, n, minBars: 200, freq: "daily" as const, endIdxs, panels: { M: panel }, keepParts: true };
  const fast = scorePairsAtDates(base, extra);
  const slow = scorePairsAtDates({ ...base, noFastPath: true }, extra);
  let worst = 0;
  for (let d = 0; d < endIdxs.length; d++) for (let p = 0; p < pairCount(n); p++) {
    worst = Math.max(worst, Math.abs(fast.s[d][p] - slow.s[d][p]), Math.abs(fast.conf[d][p] - slow.conf[d][p]));
    for (let k = 0; k < specs.length; k++) worst = Math.max(worst, Math.abs(fast.parts![d][p * specs.length + k] - slow.parts![d][p * specs.length + k]));
  }
  check(worst === 0, `fast path identical over ${endIdxs.length} dates × ${pairCount(n)} pairs (worst ${worst})`);
  check(fast.s.some((a) => a.some((v) => v !== 0)), "fast path produced verdicts");
}

console.log("B1.6 per-leg pipes");
{
  const pipe: IndicatorPipe = { source: { metric: null, mode: "legs", ohlc: true }, steps: [{ ind: "adx", line: "adx" }], use: "vote", rule: { kind: "level", mid: 0, scale: 20 } };
  const line = legPipeLine(bars, pipe);
  const direct = computeLines("adx", bars).adx;
  check(line.length === direct.length && line.every((p, i) => p.value === direct[i].value), "per-leg line = ADX on the leg's real OHLC");
  const wk = legPipeLine(bars, { ...pipe, steps: [{ ind: "rsi", freq: "weekly" }] });
  check(wk.length > 600 && wk[wk.length - 1].time === bars[bars.length - 1].time, "weekly step is forward-filled onto the daily dates");
  const lastWeekVals = new Set(wk.slice(-3).map((p) => p.value));
  check(lastWeekVals.size <= 2, "weekly values hold flat within a week");
  check(legPipeKey(pipe) === legPipeKey({ ...pipe, rule: { kind: "z", win: 100, zMax: 2 } }), "per-leg panel key ignores the rule");
  check(legPipeKey(pipe) !== legPipeKey({ ...pipe, steps: [{ ind: "adx", params: { period: 20 }, line: "adx" }] }), "…but changes with the params");
  const spec = pipeSpec(pipe);
  check(spec.series?.mode === "spread" && spec.series.metric === legPipeKey(pipe), "per-leg spec scores the A − B spread of the leg panel");
}

console.log("B1.7 ids");
{
  const a = P([{ ind: "rsi" }], { kind: "level", mid: 50, scale: 50 });
  const b = P([{ ind: "rsi", params: { period: 14 } }], { kind: "level", mid: 50, scale: 50 });
  check(pipeJudgeId(a) === pipeJudgeId(b), "explicit default params give the same id");
  check(pipeJudgeId(a) !== pipeJudgeId(P([{ ind: "rsi", params: { period: 9 } }], { kind: "level", mid: 50, scale: 50 })), "a param change gives a new id");
  check(pipeJudgeId({ ...a, name: "My RSI" }) === pipeJudgeId(a), "the name doesn't change the id");
  check(normalizePipe(a).steps[0].line === "rsi", "normalised step carries its line");
}

console.log("§3.6 Charts chain → builder pipe");
{
  const ind: any = {
    registry: { adx: { enabled: true, params: { period: 20 } } },
    indicatorOverlays: [
      { id: "o1", source: "adx", sourceLine: "adx", type: "rsi", period: 9 },
      { id: "o2", source: "ovl:o1", type: "reg:zscore", period: 0, params: { window: 50 } },
    ],
  };
  const r = overlayChainToPipe("o2", ind);
  const st = r.pipe?.steps ?? [];
  check(st.length === 3 && st[0].ind === "adx" && st[0].line === "adx" && st[1].ind === "rsi" && st[1].params?.period === 9 && st[2].ind === "zscore" && st[2].params?.window === 50,
    `ADX → RSI 9 → Z 50 maps step for step (${st.map((s) => `${s.ind}${s.line ? "·" + s.line : ""}`).join(" → ")})`);
  const ma = overlayChainToPipe("m1", { indicatorOverlays: [{ id: "m1", source: "rsi", type: "ema", period: 10 }] } as any);
  check(ma.pipe?.steps[1]?.ind === "ma" && ma.pipe.steps[1].params?.maType === 1, "an EMA overlay maps to MA (type EMA)");
  check(!overlayChainToPipe("x", { indicatorOverlays: [{ id: "x", source: "obv", type: "rsi", period: 14 }] } as any).pipe, "a chain on an unsupported base is refused with a reason");
  // The numbers: the pipe's step lines equal the same chain computed directly.
  const x = walk(700, 77, 0.012, 0.001);
  const pv = previewPipe(x, { source: { metric: null, mode: "ratio" }, steps: [{ ind: "adx", params: { period: 14 }, line: "adx" }, { ind: "rsi", params: { period: 14 } }], use: "vote", rule: { kind: "level", mid: 50, scale: 50 } });
  const ratioBars = Array.from(x, (v, i) => ({ time: `t${String(i).padStart(5, "0")}`, open: Math.exp(v), high: Math.exp(v), low: Math.exp(v), close: Math.exp(v) }));
  const adxLine = computeLines("adx", ratioBars, { period: 14 }).adx;
  const rsiOfAdx = computeLines("rsi", lineToBars(adxLine), { period: 14 }).rsi;
  const lastPv = [...pv.steps[1].line].reverse().find((v) => Number.isFinite(v));
  check(Math.abs((lastPv ?? NaN) - rsiOfAdx[rsiOfAdx.length - 1].value) < 1e-9, `RSI-of-ADX on the ratio matches the direct chain (${lastPv?.toFixed(4)} vs ${rsiOfAdx[rsiOfAdx.length - 1].value.toFixed(4)})`);
}

console.log("§3.4 screener-signal judges take params");
{
  const cj = catalogJudges();
  const id = CATALOG_JUDGE_PREFIX + "tech.pctile_extreme";
  const def = cj[id];
  check(!!def && def.defaults.window === 63 && def.defaults.lo === 20 && def.defaults.hi === 80, "Percentile-rank extreme exposes window / lo / hi (63, 20/80)");
  const x = walk(800, 5, 0.012, 0.0015);
  const a = def.score(x, { ...def.defaults });
  const b = def.score(x, { ...def.defaults, window: 20, lo: 45, hi: 55 });
  check(a.why !== b.why || a.s !== b.s, "changing the params changes the reading");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
