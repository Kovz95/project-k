// Does the leg rule ("both above the MA → long the more extended") translate to the ratio chart?
//   npx tsx scripts/study-ratio-vs-legs.ts <prices.json>   (docs/ma-extension-study-results.md, rev. 9)
// 1) Agreement: sign(distA − distB) vs sign(ratio A/B's distance from ITS OWN MA), every pair-day.
// 2) Forward spreads at month-ends (entry next close) for leg-based vs ratio-only rules, pre / post 2021.
import fs from "fs";
import { buildWeekAxis, prepareLeg, monthEnds, SETUPS_DEFAULTS, type LegBars } from "../client/src/lib/pairSetups";
import { computeMaByType } from "../client/src/lib/engine/charts";
import { weeklyBarsFromDaily, projectCompletedWeeks } from "../client/src/lib/completedWeeks";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

const cfg = SETUPS_DEFAULTS; // EMA 50 daily, EMA 20 weekly, 63-day return
const raw: Record<string, any> = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const tickers = Object.keys(raw).filter((t) => raw[t].dates.length > cfg.pctBurnIn + 60);
const axis = [...new Set(tickers.flatMap((t) => raw[t].dates as string[]))].sort();
const N = axis.length, idxOf = new Map(axis.map((d, i) => [d, i]));
const toLeg = (t: any): LegBars => {
  const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN);
  for (let k = 0; k < t.dates.length; k++) {
    const cc = t.c[k], a = t.a[k], i = idxOf.get(t.dates[k]);
    if (i == null || !(cc > 0) || !(a > 0)) continue;
    const f = a / cc;
    c[i] = a; h[i] = t.h[k] > 0 ? t.h[k] * f : a; l[i] = t.l[k] > 0 ? t.l[k] * f : a; o[i] = t.o?.[k] > 0 ? t.o[k] * f : a;
  }
  return { o, h, l, c };
};
const n = tickers.length, bars = tickers.map((t) => toLeg(raw[t]));
const weeks = buildWeekAxis(axis);
const prep = bars.map((b) => prepareLeg(axis, b, weeks, cfg));
const lc = bars.map((b) => Float64Array.from(b.c, (v) => (v > 0 ? Math.log(v) : NaN)));
const T = N - 1;
const me = monthEnds(axis), isMe = new Uint8Array(N); me.forEach((t) => (isMe[t] = 1));
const SPLIT = axis.findIndex((d) => d >= "2021-01-01");
const HS = [21, 63];

// ── agreement counters ──
type Agg = { n: number; agree: number; sxy: number; sx: number; sy: number; sxx: number; syy: number; gap: number[] };
const mk = (): Agg => ({ n: 0, agree: 0, sxy: 0, sx: 0, sy: 0, sxx: 0, syy: 0, gap: [] });
const AG: Record<string, Agg> = { all: mk(), bothAbove: mk(), bothBelow: mk(), split: mk(), weekly: mk() };
const add = (g: Agg, x: number, y: number, keepGap: boolean) => {
  g.n++; if (Math.sign(x) === Math.sign(y)) g.agree++;
  g.sx += x; g.sy += y; g.sxy += x * y; g.sxx += x * x; g.syy += y * y;
  if (keepGap && g.gap.length < 400000) g.gap.push(Math.abs(y - x));
};
// literal question: both legs above → is the ratio (arbitrary orientation A/B, A = lower index) above its MA?
let litN = 0, litUp = 0;

// ── rule returns: per month-end, per rule, sum of signed spreads and count ──
const RULES = [
  "L1 leg: both above → long the more extended",
  "R1 ratio: long the side the ratio is above its EMA50 for (any side)",
  "R1a   …only when both legs above",
  "R1b   …only when both legs below",
  "R1c   …only when one above / one below",
  "L2 leg: both above, long more extended AND 14-wk ratio trend its way",
  "R2 ratio: above its EMA50 AND 14-wk ROC > 0 (any side)",
  "R3 ratio: above its EMA20-week AND 14-wk ROC > 0 (any side)",
  "L3 leg: more extended AND ≥10 pp better 3-mo return (both above)",
  "R4 ratio: above its EMA50 AND 63-day ROC ≥ +10 % (any side)",
] as const;
const NR = RULES.length;
const M = me.length;
const sum = HS.map(() => new Float64Array(M * NR)), cnt = new Float64Array(M * NR);
const meIdx = new Map(me.map((t, i) => [t, i]));

for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
  // ratio series on common days
  const ix: number[] = [], R: number[] = [], ds: string[] = [];
  for (let i = 0; i < N; i++) { const x = bars[a].c[i], y = bars[b].c[i]; if (x > 0 && y > 0) { ix.push(i); R.push(x / y); ds.push(axis[i]); } }
  if (ix.length < 300) continue;
  const ema = computeMaByType(R, cfg.maDaily.len, cfg.maDaily.type);
  const wk = weeklyBarsFromDaily(ds, R, R, R);
  const emaW = projectCompletedWeeks(computeMaByType(wk.closes, cfg.maWeekly.len, cfg.maWeekly.type), wk);
  // 14-week ROC of the last completed week, projected to the following week's days
  const roc14w = projectCompletedWeeks(wk.closes.map((c, k) => (k >= 14 ? c / wk.closes[k - 14] - 1 : null)), wk);
  for (let k = 0; k < ix.length; k++) {
    const i = ix[k], m = ema[k];
    const dA = prep[a].distD[i], dB = prep[b].distD[i];
    if (m == null || !(m > 0) || !Number.isFinite(dA) || !Number.isFinite(dB) || dA === 0 || dB === 0) continue;
    const dR = (R[k] / m - 1) * 100, x = dA - dB;
    add(AG.all, x, dR, true);
    const side = dA > 0 && dB > 0 ? "bothAbove" : dA < 0 && dB < 0 ? "bothBelow" : "split";
    add(AG[side], x, dR, side === "bothAbove");
    if (side === "bothAbove") { litN++; if (dR > 0) litUp++; }
    const wA = prep[a].distW[i], wB = prep[b].distW[i], mw = emaW[k];
    const dRW = mw != null && mw > 0 ? (R[k] / mw - 1) * 100 : NaN;
    if (Number.isFinite(wA) && Number.isFinite(wB) && Number.isFinite(dRW) && wA !== wB) add(AG.weekly, wA - wB, dRW, false);

    // ── rules at month-ends ──
    const mi = meIdx.get(i);
    if (mi == null || i + 1 + 63 > T) continue;
    const roc = roc14w[k], rA = prep[a].ret[i], rB = prep[b].ret[i];
    const ext = Math.sign(x); // +1 = A more extended
    const rS = Math.sign(dR);
    const sig = new Array<number>(NR).fill(0);
    if (side === "bothAbove") sig[0] = ext;
    sig[1] = rS;
    if (side === "bothAbove") sig[2] = rS; else if (side === "bothBelow") sig[3] = rS; else sig[4] = rS;
    if (roc != null && roc !== 0) {
      const tr = Math.sign(roc);
      if (side === "bothAbove" && ext === tr) sig[5] = ext;
      if (rS === tr) sig[6] = rS;
      if (Number.isFinite(dRW) && Math.sign(dRW) === tr) sig[7] = tr;
    }
    if (side === "bothAbove" && Math.abs(x) >= cfg.gapPp && Number.isFinite(rA) && Number.isFinite(rB)) {
      const dRet = ext > 0 ? rA - rB : rB - rA;
      if (dRet >= 10) sig[8] = ext;
    }
    if (Number.isFinite(rA) && Number.isFinite(rB)) {
      const r63 = ((1 + rA / 100) / (1 + rB / 100) - 1) * 100; // = the ratio's own 63-day ROC
      if (rS > 0 && r63 >= 10) sig[9] = 1; else if (rS < 0 && r63 <= -100 * (1 - 1 / 1.1)) sig[9] = -1; // B/A ROC ≥ +10 %
    }
    HS.forEach((h, hi) => {
      const y = (lc[a][i + 1 + h] - lc[a][i + 1]) - (lc[b][i + 1 + h] - lc[b][i + 1]);
      if (!Number.isFinite(y)) return;
      for (let r = 0; r < NR; r++) if (sig[r]) { sum[hi][mi * NR + r] += sig[r] * y; if (hi === 0) cnt[mi * NR + r]++; }
    });
  }
}

const pct = (x: number) => (100 * x).toFixed(1) + "%";
const corr = (g: Agg) => { const mx = g.sx / g.n, my = g.sy / g.n; return (g.sxy / g.n - mx * my) / Math.sqrt((g.sxx / g.n - mx * mx) * (g.syy / g.n - my * my)); };
const med = (v: number[]) => { const s = [...v].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
console.log("AGREEMENT  sign(distA − distB) vs sign(ratio's distance from its own MA)  [EMA 50 daily; weekly = EMA 20-week]");
for (const [k, g] of Object.entries(AG)) console.log(`  ${k.padEnd(10)} n=${g.n.toLocaleString().padStart(11)}  agree ${pct(g.agree / g.n)}  corr ${corr(g).toFixed(3)}${g.gap.length ? `  median |gap| ${med(g.gap).toFixed(2)} pp` : ""}`);
console.log(`LITERAL  both legs above their EMA50 → ratio A/B (A = either leg) above its EMA50: ${pct(litUp / litN)} of ${litN.toLocaleString()} pair-days`);

// Newey-West t of a per-date series
const nwT = (v: number[], lag: number) => {
  const n2 = v.length; if (n2 < 12) return NaN;
  const m = v.reduce((p, q) => p + q, 0) / n2, e = v.map((x) => x - m);
  let s = e.reduce((p, q) => p + q * q, 0) / n2;
  for (let L = 1; L <= lag; L++) { let c = 0; for (let i = L; i < n2; i++) c += e[i] * e[i - L]; s += 2 * (1 - L / (lag + 1)) * (c / n2); }
  return m / Math.sqrt(s / n2);
};
console.log("\nRULES  mean signed pair spread per month-end (bp), long leg − short leg, entry next close; t = Newey-West");
console.log("  " + "rule".padEnd(70) + HS.map((h) => `${h}d ≤2020        ${h}d 2021→      `).join("") + " avg pairs");
for (let r = 0; r < NR; r++) {
  let line = "  " + RULES[r].padEnd(70); let pairs = 0, nd = 0;
  HS.forEach((h, hi) => {
    for (const per of [0, 1]) {
      const v: number[] = [];
      for (let mi = 0; mi < M; mi++) {
        const t = me[mi]; if ((t < SPLIT) !== (per === 0)) continue;
        const c = cnt[mi * NR + r]; if (c < 20) continue;
        v.push((sum[hi][mi * NR + r] / c) * 1e4);
        if (hi === 0) { pairs += c; nd++; }
      }
      const m = v.reduce((p, q) => p + q, 0) / v.length;
      line += `${(m >= 0 ? "+" : "") + m.toFixed(0)} (t ${nwT(v, Math.ceil(h / 21)).toFixed(1)})`.padEnd(16);
    }
  });
  console.log(line + " " + Math.round(pairs / nd));
}
