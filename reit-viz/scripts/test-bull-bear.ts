// Golden tests for lib/bullBearMultiple (docs/bull-bear-multiple-plan.md, phase B0).
// Run: npx tsx scripts/test-bull-bear.ts
import {
  DEFAULT_BB_SETTINGS, rollingPercentile, theilSen, anchorOwn, anchorRates, anchorGrowth, prepareTicker,
  peerPremiumSeries, resolvePeers, blendAnchors, buildContext, bullBearAt, calibrate, impliedMove, ntmEstimate, SKEW_MIN_DOWN, widenBear, fitBearWiden, walkForward,
  type BBTickerInput, type BBMeta, type BBSettings, type RateSeries, type Anchor,
} from "../client/src/lib/bullBearMultiple";
import { percentileRank } from "../client/src/lib/valuationContext";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol || (Number.isNaN(a) && Number.isNaN(b));
const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x));

// Seeded RNG (mulberry32) + Box–Muller.
function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = () => { const x = Math.max(1e-12, u()); return Math.sqrt(-2 * Math.log(x)) * Math.cos(2 * Math.PI * u()); };
  return { u, n };
}

/** Business-day calendar from 2005-01-03. */
function calendar(n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(2005, 0, 3));
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function walkInput(ticker: string, dates: string[], seed: number, opts: { m0?: number; vol?: number; growth?: number; rate?: Float64Array; beta?: number } = {}): BBTickerInput {
  const r = rng(seed);
  const vol = opts.vol ?? 0.012;
  let lm = Math.log(opts.m0 ?? 15);
  const raw: number[] = [], close: number[] = [], growth: number[] = [];
  for (let i = 0; i < dates.length; i++) {
    if (i > 0) {
      lm += vol * r.n();
      if (opts.rate && opts.beta !== undefined) lm += opts.beta * (opts.rate[i] - opts.rate[i - 1]);
    }
    raw.push(Math.exp(lm));
    close.push(Math.exp(lm) * 2);
    growth.push(opts.growth ?? 0.04);
  }
  return { ticker, dates, close, raw, ntm: raw.slice(), growth };
}

function rateWalk(dates: string[], seed: number): RateSeries & { arr: Float64Array } {
  const r = rng(seed);
  let v = 3;
  const arr = new Float64Array(dates.length);
  for (let i = 0; i < dates.length; i++) { if (i > 0) v += 0.06 * r.n(); arr[i] = v; }
  return { dates, values: Array.from(arr), arr };
}

const S: BBSettings = { ...DEFAULT_BB_SETTINGS };

// ── 1. Rolling percentile = brute-force valuationContext percentile ──────────
console.log("1. rollingPercentile matches percentileRank over the trailing window");
{
  const r = rng(7);
  const v = Array.from({ length: 400 }, (_, i) => (i === 50 ? NaN : Math.round(r.n() * 20) / 4)); // ties + a gap
  const W = 120, minB = 30;
  const got = rollingPercentile(v, W, minB);
  let worst = 0, checked = 0, nanOk = true;
  for (let i = 0; i < v.length; i++) {
    const win = v.slice(Math.max(0, i - W + 1), i + 1).filter(Number.isFinite);
    if (!Number.isFinite(v[i]) || win.length < minB) { if (Number.isFinite(got[i])) nanOk = false; continue; }
    worst = Math.max(worst, Math.abs(got[i] - percentileRank(v[i], win)));
    checked++;
  }
  check(worst < 1e-9 && checked > 300, `max |diff| ${f(worst, 12)} over ${checked} bars (ties + NaN gap)`);
  check(nanOk, "NaN until minBars and on NaN bars");
}

// ── 2. Theil–Sen on a hand-computed fixture ──────────────────────────────────
console.log("2. Theil–Sen");
{
  const fit = theilSen([0, 1, 2, 3], [0, 1, 2, 10])!;
  const b = (1 + 10 / 3) / 2;               // pairwise slopes 1,1,1,3.33,4.5,8 → median
  const a = (-(2 * b - 2) + 0) / 2;         // median of {0, 1−b, 2−2b, 10−3b} = (0 + 1−b)/2 … see below
  const ints = [0, 1 - b, 2 - 2 * b, 10 - 3 * b].sort((x, y) => x - y);
  const aExp = (ints[1] + ints[2]) / 2;
  check(near(fit.b, b), `slope ${f(fit.b)} = ${f(b)}`);
  check(near(fit.a, aExp), `intercept ${f(fit.a)} = ${f(aExp)}`);
  void a;
  const lin = theilSen([1, 2, 3, 4, 5], [3, 5, 7, 9, 11])!;
  check(near(lin.b, 2) && near(lin.a, 1) && near(lin.r2, 1), "exact line: b 2, a 1, R² 1");
  check(theilSen([1, 1, 1], [1, 2, 3]) === null, "no x dispersion → null");
}

// ── 3. Anchor A calibration on random walks ≈ 20 / 60 / 20 ───────────────────
console.log("3. random-walk calibration of anchor A (and the blend) ≈ 20/60/20");
{
  const dates = calendar(4200);
  const inputs = Array.from({ length: 24 }, (_, k) => walkInput(`RW${k}`, dates, 100 + k));
  const ctx = buildContext(inputs, [], null, S);
  const cal = calibrate(ctx, { every: 21 });
  const st = cal.byKey.own;
  const pb = st.below / st.n, pi = st.inside / st.n, pa = st.above / st.n;
  console.log(`     own: n ${st.n}, below ${f(pb * 100, 1)}% · inside ${f(pi * 100, 1)}% · above ${f(pa * 100, 1)}%  (~${cal.indep.toFixed(0)} indep.)`);
  check(st.n > 1000, "enough scored observations");
  check(Math.abs(pb - 0.2) < 0.06 && Math.abs(pa - 0.2) < 0.06 && Math.abs(pi - 0.6) < 0.08, "within tolerance of 20/60/20");
  check(cal.byKey.blend.n === st.n, "blend = own when it is the only ok anchor");
  check(cal.byKey.peer.n === 0 && cal.byKey.growth.n === 0 && cal.byKey.rates.n === 0, "no peers / growth / rates → those anchors unscored");
}

// ── 4. No lookahead: truncating at D leaves the row unchanged ────────────────
console.log("4. point-in-time: a row as of D is identical when the data stops at D");
{
  const dates = calendar(3600);
  const rate = rateWalk(dates, 9);
  const metas: BBMeta[] = [];
  const inputs: BBTickerInput[] = [];
  for (let k = 0; k < 12; k++) {
    const g = 0.01 + 0.006 * k;
    const inp = walkInput(`N${k}`, dates, 300 + k, { m0: 10 + k * 1.5, growth: g, rate: rate.arr, beta: -0.08 });
    // time-varying growth so the cross-section changes over time
    inp.growth = inp.growth.map((x, i) => x + 0.01 * Math.sin(i / 200 + k));
    inputs.push(inp);
    metas.push({ ticker: `N${k}`, subindustry: k < 5 ? "A" : "B", industry: "IND", industryGroup: "IG", sector: "RE" });
  }
  const D = dates[3000];
  const full = bullBearAt(buildContext(inputs, metas, rate, S), "N3", D)!;
  const cut = (x: BBTickerInput): BBTickerInput => { const n = x.dates.indexOf(D) + 1; return { ...x, dates: x.dates.slice(0, n), close: x.close.slice(0, n), raw: x.raw.slice(0, n), ntm: x.ntm.slice(0, n), growth: x.growth.slice(0, n) }; };
  const rateCut = { dates: rate.dates.slice(0, 3001), values: rate.values.slice(0, 3001) };
  const trunc = bullBearAt(buildContext(inputs.map(cut), metas, rateCut, S), "N3", D)!;
  const keys = ["own", "peer", "growth", "rates"] as const;
  let same = near(full.bear, trunc.bear) && near(full.bull, trunc.bull) && near(full.mid, trunc.mid) && near(full.pct, trunc.pct);
  for (const k of keys) {
    const a = full.anchors[k], b = trunc.anchors[k];
    const eq = near(a.bear, b.bear) && near(a.bull, b.bull) && near(a.mid, b.mid) && a.ok === b.ok && a.n === b.n;
    check(eq, `anchor ${k} identical (bear ${f(a.bear, 3)} / bull ${f(a.bull, 3)}, ok ${a.ok}) — ${a.note}`);
    same = same && eq;
  }
  check(same, "blend identical");
  check(full.anchors.peer.ok && full.anchors.rates.ok && full.anchors.own.ok, "own / peer / rates usable on this fixture");
  check(full.peerLevel === "industry" && full.peers.length === 11, `peers stepped up subindustry (4 < 5) → industry (${full.peers.length})`);
}

// ── 5. Roll adjustment: anchor A reads ntm changes, not raw steps ────────────
console.log("5. FY-roll steps in the RAW series do not move anchor A (it reads ntm)");
{
  const dates = calendar(3000);
  const smooth = walkInput("R", dates, 55);
  // Raw = smooth with a −5% step every February (the roll), history rescaled so today matches.
  const stepped = smooth.raw.slice();
  let cum = 1;
  for (let i = dates.length - 1; i > 0; i--) {
    stepped[i] = smooth.raw[i] * cum;
    if (dates[i].slice(5, 7) === "02" && dates[i - 1].slice(5, 7) === "01") cum /= 0.95; // earlier history 5% higher per roll
  }
  stepped[0] = smooth.raw[0] * cum;
  const d = dates.length - 1;
  const SA = { ...S, pctBand: 200 }; // every start day: isolates the roll effect from percentile matching
  const good = anchorOwn(prepareTicker({ ...smooth, raw: stepped, ntm: smooth.raw }, null, SA), d, SA);
  const ref = anchorOwn(prepareTicker(smooth, null, SA), d, SA);
  check(near(good.bear, ref.bear) && near(good.bull, ref.bull), `ntm = smooth → same as the roll-free series (bear ${f(good.bear, 3)})`);
  const bad = anchorOwn(prepareTicker({ ...smooth, raw: stepped, ntm: stepped }, null, SA), d, SA);
  check(bad.bear < ref.bear * 0.97, `unadjusted steps would bias the bear lower (${f(bad.bear, 3)} vs ${f(ref.bear, 3)})`);
}

// ── 5b. NTM estimate: continuous across rolls, flat multiple stays flat ──────
console.log("5b. ntmEstimate: no roll step, no growth drift");
{
  const dates = calendar(2600);
  const rolls = [...new Set(dates.filter((d, i) => i > 0 && d.slice(5, 7) === "02" && dates[i - 1].slice(5, 7) === "01"))];
  // Fiscal year = calendar year, reported (rolled) in February; true FFO grows 6%/yr.
  const E = (y: number) => 4 * 1.06 ** (y - 2005);
  const fyOf = (d: string) => { const y = +d.slice(0, 4); return rolls.some((r) => r.slice(0, 4) === d.slice(0, 4) && d >= r) ? y : y - 1; };
  const fy1 = dates.map((d) => E(fyOf(d) + 1));
  const fy2 = dates.map((d) => E(fyOf(d) + 2));
  const est = ntmEstimate(dates, fy1, fy2, rolls)!;
  let worstJump = 0;
  for (const r of rolls) { const i = dates.indexOf(r); worstJump = Math.max(worstJump, Math.abs(est[i] / est[i - 1] - 1)); }
  check(worstJump < 0.002, `largest day-on-day NTM move at a roll ${f(worstJump * 100, 3)}% (FY1 itself jumps 6%)`);
  check(near(est[dates.indexOf(rolls[2])], fy1[dates.indexOf(rolls[2])]), "on a roll day NTM = FY1");
  check(ntmEstimate(dates, fy1, fy2, []) === null, "no roll dates → null");
  // Price = 15 × NTM (a constant NTM multiple) + noise: the FY1 multiple saw-tooths, NTM stays put.
  const r = rng(3);
  const close = est.map((e) => 15 * e * Math.exp(0.01 * r.n()));
  const raw = close.map((c, i) => c / fy1[i]);
  const ntm = close.map((c, i) => c / est[i]);
  const d = dates.length - 1;
  const SA = { ...S, pctBand: 200 };
  const own = anchorOwn(prepareTicker({ ticker: "N", dates, close, raw, ntm, growth: dates.map(() => 0.06) }, null, SA), d, SA);
  check(Math.abs(own.mid / raw[d] - 1) < 0.01, `flat NTM multiple → mid ≈ today (${f((own.mid / raw[d] - 1) * 100, 2)}%)`);
  // The chain-linked series (what lib/attribution applyRollAdjust gives) drifts with growth and would push the mid up ~6%.
  const chain = close.map((c, i) => c / (fy1[i] * 1.06 ** ((d - i) / 252)));
  const drift = anchorOwn(prepareTicker({ ticker: "C", dates, close, raw, ntm: chain, growth: dates.map(() => 0.06) }, null, SA), d, SA);
  check(drift.mid / raw[d] - 1 > 0.04, `chain-linked series would drift the mid up (${f((drift.mid / raw[d] - 1) * 100, 1)}%) — why NTM`);
}

// ── 6. Growth anchor: ok only for a positive, explanatory slope ─────────────
console.log("6. growth anchor ok / not ok");
{
  const dates = calendar(30);
  const mk = (sign: number) => {
    const ps = Array.from({ length: 10 }, (_, k) => {
      const g = 0.01 * k;
      const m = Math.exp(Math.log(14) + sign * 8 * g + 0.05 * Math.sin(k * 2.3));
      return prepareTicker({ ticker: `G${k}`, dates, close: dates.map(() => m * 2), raw: dates.map(() => m), ntm: dates.map(() => m), growth: dates.map(() => g) }, null, S);
    });
    return anchorGrowth(ps[4], dates.length - 1, [{ level: "test", group: ps }], S);
  };
  const pos = mk(+1), neg = mk(-1);
  check(pos.ok && (pos.extra!.b as number) > 0 && (pos.extra!.r2 as number) > 0.5, `positive slope → ok (b ${f(pos.extra!.b as number, 2)}, R² ${f(pos.extra!.r2 as number, 2)}, n ${pos.n})`);
  check(pos.bear < pos.mid && pos.mid < pos.bull, "bear < fitted < bull");
  check(!neg.ok && /higher growth/.test(neg.note), `negative slope → not ok ("${neg.note.split(" — ")[1]}")`);
  const few = anchorGrowth(prepareTicker({ ticker: "X", dates, close: dates.map(() => 20), raw: dates.map(() => 10), ntm: dates.map(() => 10), growth: dates.map(() => 0.03) }, null, S), dates.length - 1, [], S);
  check(!few.ok && few.n === 0 && Number.isNaN(few.bear), "fewer than minFit names → empty");
  // Ladder: a narrow rung of 3 names is skipped for the wider rung; stale names (no bar near the date) don't count.
  const ps = Array.from({ length: 10 }, (_, k) => {
    const g = 0.01 * k, m = Math.exp(Math.log(14) + 8 * g + 0.05 * Math.sin(k * 2.3));
    const dd = k === 9 ? dates.slice(0, 5) : dates; // G9 stopped reporting
    return prepareTicker({ ticker: `G${k}`, dates: dd, close: dd.map(() => m * 2), raw: dd.map(() => m), ntm: dd.map(() => m), growth: dd.map(() => g) }, null, S);
  });
  const lad = anchorGrowth(ps[4], dates.length - 1, [{ level: "narrow", group: ps.slice(0, 3) }, { level: "wide", group: ps }], { ...S, minFit: 8 });
  check(lad.ok && lad.n === 8 && lad.extra!.level === "wide", `ladder → wide rung, 8 live names (stale G9 + self excluded): n ${lad.n} @ ${lad.extra!.level}`);
}

// ── 7. Rates anchor sign handling ────────────────────────────────────────────
console.log("7. rates anchor: β < 0 used, β > 0 flagged");
{
  const dates = calendar(3000);
  const rate = rateWalk(dates, 77);
  const neg = walkInput("RN", dates, 78, { vol: 0.006, rate: rate.arr, beta: -0.12 });
  const pos = walkInput("RP", dates, 79, { vol: 0.006, rate: rate.arr, beta: +0.12 });
  const d = dates.length - 1;
  const an = anchorRates(prepareTicker(neg, rate, S), d, S);
  const ap = anchorRates(prepareTicker(pos, rate, S), d, S);
  check(an.ok && Math.abs((an.extra!.beta as number) + 0.12) < 0.04, `β ${f(an.extra!.beta as number, 3)} ≈ −0.12 → ok; ${an.note}`);
  check(!ap.ok && (ap.extra!.beta as number) > 0, `β ${f(ap.extra!.beta as number, 3)} > 0 → not ok`);
  check(an.bear < an.mid && an.mid < an.bull && ap.bear < ap.mid && ap.mid < ap.bull, "bear < m0 < bull either way");
  const fixed = anchorRates(prepareTicker(neg, rate, S), d, { ...S, rateShock: 50 });
  check(near(fixed.extra!.shockBp as number, 50) && near(fixed.extra!.rateUp as number, neg.raw[d] * Math.exp((fixed.extra!.beta as number) * 0.5)), "fixed ±50bp shock (rate leg)");
  check(an.bear < (an.extra!.rateUp as number) && an.bull > (an.extra!.rateDown as number), "residual swing widens the range beyond the rate leg alone");
}

// ── 8. Blend, Skew, prices ───────────────────────────────────────────────────
console.log("8. blend ignores ok=false; Skew and prices follow impliedMove");
{
  const A = (key: Anchor["key"], bear: number, mid: number, bull: number, ok: boolean): Anchor => ({ key, bear, mid, bull, ok, n: 1, note: "" });
  const b = blendAnchors([A("own", 12, 15, 18, true), A("peer", 13, 16, 20, true), A("growth", 2, 3, 4, false), A("rates", 14, 15, 17, true)], 15, S);
  check(b.nOk === 3 && near(b.bear, 13) && near(b.mid, 15) && near(b.bull, 18), "median of the 3 ok anchors: 13 / 15 / 18");
  check(near(b.spread, 1 / 15) && !b.disagree, `spread ${f(b.spread)} (no disagree)`);
  const wide = blendAnchors([A("own", 10, 12, 14, true), A("peer", 15, 18, 21, true)], 15, S);
  check(wide.disagree, "mids 12 vs 18 on 15 → disagree");
  check(near(impliedMove(15, 18), 20) && near(impliedMove(15, 12), -20), "impliedMove ±20%");
  // End-to-end on a small context.
  const dates = calendar(2600);
  const inp = walkInput("E", dates, 5);
  const row = bullBearAt(buildContext([inp], [], null, S), "E")!;
  check(near(row.up, impliedMove(row.m0, row.bull)) && near(row.down, impliedMove(row.m0, row.bear)), "row up / down");
  check(near(row.bearPrice, row.bear * row.close / row.m0) && near(row.est, row.close / row.m0), "prices = multiple × (close ÷ m0)");
  check(near(row.skew, row.up / Math.max(-row.down, SKEW_MIN_DOWN)), `skew ${f(row.skew, 2)} (downside floored at ${SKEW_MIN_DOWN}%)`);
}

// ── 9. Peer premium: exclude self, small-group guard ─────────────────────────
console.log("9. peer premium series");
{
  const dates = calendar(5);
  const mk = (t: string, v: number[]): BBTickerInput => ({ ticker: t, dates, close: v.map((x) => x * 2), raw: v, ntm: v, growth: v.map(() => NaN) });
  const subj = mk("S", [20, 20, 20, 20, 20]);
  const p1 = mk("P1", [10, 10, 10, 10, 10]);
  const p2 = mk("P2", [12, NaN, 12, 12, 12]);
  const pp = peerPremiumSeries(subj, [subj, p1, p2]);
  check(near(pp.peerMed[0], 11), "median of P1, P2 = 11 (self excluded)");
  check(Number.isNaN(pp.peerMed[1]), "2 peers → needs 2 contributors; one missing → NaN");
  check(near(pp.prem[0], Math.log(20 / 11)), "premium = ln(20/11)");
  const one = peerPremiumSeries(subj, [p1]);
  check(near(one.peerMed[1], 10), "1 peer → 1 contributor is enough");
}

// ── 10. Peer resolution steps up the taxonomy ────────────────────────────────
console.log("10. resolvePeers");
{
  const metas = new Map<string, BBMeta>([
    ["A", { ticker: "A", subindustry: "Towers", industry: "Spec", sector: "RE" }],
    ["B", { ticker: "B", subindustry: "Towers", industry: "Spec", sector: "RE" }],
    ["C", { ticker: "C", subindustry: "DC", industry: "Spec", sector: "RE" }],
    ["D", { ticker: "D", subindustry: "DC", industry: "Spec", sector: "RE" }],
    ["E", { ticker: "E", subindustry: "Office", industry: "Office", sector: "RE" }],
  ]);
  const all = new Set(metas.keys());
  const r1 = resolvePeers("A", metas, all, "subindustry", 1);
  check(r1.level === "subindustry" && r1.peers.join() === "B", "enough at subindustry → B");
  const r3 = resolvePeers("A", metas, all, "subindustry", 3);
  check(r3.level === "industry" && r3.peers.join() === "B,C,D", "step up to industry → B,C,D");
  const r9 = resolvePeers("A", metas, all, "subindustry", 9);
  check(r9.level === "sector" && r9.peers.length === 4, "never enough → widest level reached");
  check(resolvePeers("A", metas, new Set(["A", "C"]), "subindustry", 1).peers.join() === "C", "only names with data count");
}

console.log("11. bear widening");
{
  check(near(widenBear(20, 18, 1.5), 20 * Math.exp(1.5 * Math.log(0.9))), "×1.5 in log space: 18 on 20 → 20·0.9^1.5");
  check(widenBear(20, 22, 1.5) === 22 && widenBear(20, 18, 1) === 18, "bear above today / k = 1 unchanged");
  const dates = calendar(2600);
  const inp = walkInput("W", dates, 5);
  const r1 = bullBearAt(buildContext([inp], [], null, S), "W")!;
  const r2 = bullBearAt(buildContext([inp], [], null, { ...S, bearWiden: 1.5 }), "W")!;
  check(r2.bearRaw === r1.bear && r2.bear < r1.bear && r2.down < r1.down && near(r2.bearPrice, r2.bear * r2.est), `×1.5: bear ${f(r1.bear, 2)} → ${f(r2.bear, 2)}, down ${f(r1.down, 1)}% → ${f(r2.down, 1)}%`);
  check(r2.bull === r1.bull && r2.mid === r1.mid, "bull / mid untouched");
  // Fit: outcomes log-normal with σ 0.2; the bear sits at exp(−0.1) (too mild for q20 = exp(−0.168)).
  let a = 3; const u = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const nrm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, u()))) * Math.cos(2 * Math.PI * u());
  const pairs: [number, number][] = Array.from({ length: 4000 }, () => [Math.exp(0.2 * nrm()), Math.exp(-0.1)]);
  const k = fitBearWiden(pairs, 0.2)!;
  check(Math.abs(k - 1.68) < 0.1, `fitted k ${k} ≈ 0.168 / 0.1 = 1.68`);
  const below = pairs.filter(([r, br]) => r < Math.pow(br, k)).length / pairs.length;
  check(Math.abs(below - 0.2) < 0.02, `with k, ${f(below * 100, 1)}% fall below (target 20%)`);
  check(fitBearWiden(pairs.slice(0, 10), 0.2) === null, "too few pairs → null");
  // Walk-forward reports a fitted factor on random walks (anchor A was a bit narrow there).
  const rw = Array.from({ length: 12 }, (_, k2) => walkInput(`RW${k2}`, calendar(4200), 500 + k2));
  const wf = walkForward(buildContext(rw, [], null, S), { every: 42 });
  check(wf.fittedBearWiden !== null && wf.fittedBearWiden >= 0.8 && wf.fittedBearWiden <= 2, `random-walk fitted bear widening ×${wf.fittedBearWiden}`);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
