// Golden tests for lib/pairMaState.ts (the "legs vs MA" strip on the pair ratio charts).
//   npx tsx scripts/test-pair-ma-state.ts <prices.json>
// prices.json = the study price file ({ TICKER: { dates, o, h, l, c, a } }, adjusted close in `a`).
import fs from "fs";
import { pairMaState, PAIR_MA_DEFAULT, PAIR_MA_BURN_IN } from "../client/src/lib/pairMaState";
import { buildWeekAxis, prepareLeg, SETUPS_DEFAULTS, type LegBars } from "../client/src/lib/pairSetups";
import { isoWeekOf } from "../client/src/lib/completedWeeks";

// Needs the study data files (not in the repo): skip cleanly so a full test run stays readable.
if (!([process.argv[2]]).every((f) => f && fs.existsSync(f))) { console.log("SKIP: needs the study data files — npx tsx scripts/test-pair-ma-state.ts <prices.json>"); process.exit(0); }
const raw: Record<string, any> = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const tickers = Object.keys(raw).filter((t) => raw[t].dates.length > 600).sort();
const series = (t: string) => raw[t].dates.map((d: string, k: number) => ({ time: d, value: raw[t].a[k] })).filter((p: any) => p.value > 0);
let fails = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`${ok ? "OK  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`); if (!ok) fails++; };
const near = (x: number, y: number, tol: number) => Math.abs(x - y) <= tol;

// ── 1. independent recomputation (hand-rolled EMA 50, brute-force percentile) ──
function manual(vals: number[]) {
  const L = 50, k = 2 / (L + 1), dist: number[] = new Array(vals.length).fill(NaN);
  let s = 0; for (let i = 0; i < L; i++) s += vals[i]; s /= L; dist[L - 1] = (vals[L - 1] / s - 1) * 100;
  for (let i = L; i < vals.length; i++) { s = vals[i] * k + s * (1 - k); dist[i] = (vals[i] / s - 1) * 100; }
  const fin = dist.filter(Number.isFinite), x = fin[fin.length - 1];
  const below = fin.filter((v) => v < x).length, eq = fin.filter((v) => v === x).length;
  return { dist: x, pct: fin.length >= PAIR_MA_BURN_IN ? (below + eq / 2) / fin.length : NaN };
}
{
  const [A, B] = ["ESS", "MAA"].every((t) => tickers.includes(t)) ? ["ESS", "MAA"] : [tickers[0], tickers[1]];
  const a = series(A), b = series(B);
  const st = pairMaState(a, b, PAIR_MA_DEFAULT);
  const bSet = new Set(b.map((p: any) => p.time));
  const common = a.filter((p: any) => bSet.has(p.time)).map((p: any) => p.time);
  const at = common[common.length - 1];
  const upTo = (s: any[]) => s.filter((p) => p.time <= at).map((p) => p.value);
  const ma = manual(upTo(a)), mb = manual(upTo(b));
  const bMap = new Map(b.map((p: any) => [p.time, p.value]));
  const mr = manual(a.filter((p: any) => bMap.has(p.time)).map((p: any) => p.value / (bMap.get(p.time) as number)));
  check(`${A} distance = hand-rolled EMA 50`, near(st.a!.dist, ma.dist, 1e-9), `${st.a!.dist.toFixed(4)} vs ${ma.dist.toFixed(4)}`);
  check(`${A} percentile = brute force`, near(st.a!.pct, ma.pct, 1e-12), `${st.a!.pct.toFixed(4)} vs ${ma.pct.toFixed(4)} (Q${st.a!.quintile})`);
  check(`${B} distance / percentile = hand-rolled`, near(st.b!.dist, mb.dist, 1e-9) && near(st.b!.pct, mb.pct, 1e-12), `${st.b!.dist.toFixed(3)} / ${st.b!.pct.toFixed(4)}`);
  check(`${A}/${B} ratio distance / percentile = hand-rolled`, near(st.ratio!.dist, mr.dist, 1e-9) && near(st.ratio!.pct, mr.pct, 1e-12), `${st.ratio!.dist.toFixed(3)} / ${st.ratio!.pct.toFixed(4)}`);
  check("quintile = floor(pct × 5) + 1", st.a!.quintile === Math.min(4, Math.floor(ma.pct * 5)) + 1);
  // 14 completed weeks: last close of each ISO week, the current (possibly partial) week excluded
  const rt = common, rv = rt.map((d: string) => (a.find((p: any) => p.time === d)!.value) / (bMap.get(d) as number));
  const wkLast = new Map<string, number>(); const order: string[] = [];
  rt.forEach((d: string, i: number) => { const w = isoWeekOf(d); if (!wkLast.has(w)) order.push(w); wkLast.set(w, rv[i]); });
  const completed = order.slice(0, -1); // the last date's own week is not completed
  const c = completed.map((w) => wkLast.get(w)!);
  const roc = (c[c.length - 1] / c[c.length - 1 - 14] - 1) * 100;
  check("14-week ratio change = last 14 completed ISO weeks", near(st.roc14w!, roc, 1e-9), `${st.roc14w!.toFixed(3)} vs ${roc.toFixed(3)}`);
}

// ── 2. same numbers as the Setups engine (prepareLeg distD / pctD at EMA 50) ──
{
  const axis = [...new Set(tickers.flatMap((t) => raw[t].dates as string[]))].sort();
  const idx = new Map(axis.map((d, i) => [d, i]));
  const weeks = buildWeekAxis(axis);
  let n = 0, worstD = 0, worstP = 0;
  for (const t of tickers.slice(0, 20)) {
    const N = axis.length, c = new Float64Array(N).fill(NaN);
    raw[t].dates.forEach((d: string, k: number) => { if (raw[t].a[k] > 0) c[idx.get(d)!] = raw[t].a[k]; });
    const L: LegBars = { o: c, h: c, l: c, c };
    const pr = prepareLeg(axis, L, weeks, SETUPS_DEFAULTS);
    const s = series(t), last = s[s.length - 1].time, i = idx.get(last)!;
    const st = pairMaState(s, s, PAIR_MA_DEFAULT); // a leg against itself: a = b
    worstD = Math.max(worstD, Math.abs(st.a!.dist - pr.distD[i]));
    worstP = Math.max(worstP, Math.abs(st.a!.pct - pr.pctD[i]));
    n++;
  }
  check(`leg distance + percentile = Setups engine (prepareLeg), ${n} names`, worstD < 1e-9 && worstP < 1e-12, `worst |Δdist| ${worstD.toExponential(1)}, |Δpct| ${worstP.toExponential(1)}`);
}

// ── 3. ratio vs legs: sign(ratio distance) = sign(distA − distB), every pair at its last date ──
{
  const S = tickers.map(series);
  let n = 0, agree = 0, sides = { bothAbove: 0, bothBelow: 0, split: 0 } as Record<string, number>, swapOk = 0, swapN = 0;
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const st = pairMaState(S[i], S[j]);
    if (!st.a || !st.b || !st.ratio) continue;
    n++; if (Math.sign(st.ratio.dist) === Math.sign(st.a.dist - st.b.dist)) agree++;
    if (st.side) sides[st.side]++;
    if (j === i + 1) {
      const sw = pairMaState(S[j], S[i]);
      swapN++;
      // The MA is taken on the ratio PRICE (what the ratio chart's MA overlay shows), so B/A vs its MA is not an
      // exact mirror of A/B (EMA(B/A) ≠ 1 / EMA(A/B) — a Jensen gap that grows with the ratio's volatility; MAC/MPT
      // +48.7 % vs −41.2 %). The SIGN flips unless the ratio sits right on its MA.
      const signOk = Math.abs(st.ratio.dist) < 0.25 || Math.sign(sw.ratio!.dist) === -Math.sign(st.ratio.dist);
      if (sw.a!.dist === st.b.dist && sw.b!.dist === st.a.dist && sw.side === st.side && signOk) swapOk++;
    }
  }
  check(`ratio above its MA ⇔ A more extended (last date, ${n} pairs)`, agree / n > 0.95, `${(100 * agree / n).toFixed(1)}% agree · sides ${JSON.stringify(sides)}`);
  check(`swapping the legs swaps leg states, keeps the side, flips the ratio's side of its MA (${swapN} pairs)`, swapOk === swapN, `${swapOk}/${swapN}`);
}

// ── 4. edge cases ──
{
  const a = series(tickers[0]), b = series(tickers[1]);
  const bShort = b.slice(0, b.length - 30); // B stops 30 bars early → read everything at B's last date
  const st = pairMaState(a, bShort);
  check("state read at the last COMMON date (a leg with later data is cut there)", st.a!.date === bShort[bShort.length - 1].time && st.ratio!.date === st.a!.date, st.a!.date);
  const tiny = pairMaState(a.slice(0, 30), b.slice(0, 30));
  check("too little history → no MA state, no crash", !tiny.a && !tiny.b && !tiny.ratio && tiny.side === null);
  const young = pairMaState(a.slice(0, 200), a.slice(0, 200));
  check("MA but < 1 year of distances → percentile n/a (quintile 0)", !!young.a && !Number.isFinite(young.a.pct) && young.a.quintile === 0);
  check("empty / missing input → empty state", pairMaState(undefined, b).n === 0 && pairMaState([], []).ratio === null);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL OK");
process.exit(fails ? 1 : 0);
