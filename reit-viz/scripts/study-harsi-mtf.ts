// HARSI multi-timeframe study: which reading of HARSI predicts single-name
// returns, and which daily / weekly / monthly combinations work best.
//
// Run: npx tsx scripts/study-harsi-mtf.ts <prices.json> <market.json> <out.txt>
//   RSI=7 env → the HARSI optimizer / MTF Deciles defaults (default 14 = Charts).
//
// Uses the app's own engines: lib/harsi harsiCompute with the Charts HARSI
// settings (lib/indicatorRegistry harsiOptsFromParams: candle length = RSI
// length, no candle smoothing, Wilder RSI, stoch 14/3/3, scale ±80), and the
// Charts candle COLOUR = Heikin-Ashi candles of the HARSI RSI line
// (indicatorRegistry haCandlesOfLine, copied below — importing the registry
// pulls in lightweight-charts). The optimizer's "HA flip" (price Heikin-Ashi)
// is tested alongside as "price-HA colour".
//
// Timeframes: D = daily bars; W = ISO weeks; M = calendar months, built from
// the dividend-adjusted dailies (close = last, high = max, low = min). A W / M
// bar's value is known at the close of its LAST trading day and holds until
// the next bar completes; the unfinished final week / month is dropped.
// Every trading day is sampled; entry = the NEXT day's close; horizons 5 / 21
// / 63 / 126 trading days. Returns: excess vs the equal-weight universe (and
// absolute where noted).
// Stats: every number is a mean over a DAILY series (one value per day:
// that day's group mean, spread or IC), t = cluster-robust over calendar
// blocks of two horizons (lib/harsiDeciles.blockOf convention). Cells with
// fewer than 15 blocks are marked "~" (too few independent periods to trust t).
import fs from "fs";
import { harsiCompute } from "../client/src/lib/engine/charts";
import { isoWeekOf } from "../client/src/lib/completedWeeks";
import { ownHistoryDeciles, blockOf } from "../client/src/lib/harsiDeciles";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

const [, , PRICES = "prices.json", MARKET = "market.json", OUT = "harsi-mtf.txt"] = process.argv;
const RSI_LEN = Number(process.env.RSI ?? 14);
const OPTS = { candleLength: RSI_LEN, candleSmoothing: 1, rsiLength: RSI_LEN, rsiSmoothed: true, stochLength: 14, smoothK: 3, smoothD: 3, stochFit: 80 };
const HS = [5, 21, 63, 126];
const TFS = ["D", "W", "M"] as const;
type TF = (typeof TFS)[number];
const BURN: Record<TF, number> = { D: 252, W: 52, M: 24 };
const ROLL: Record<TF, number> = { D: 252, W: 104, M: 60 };
const START = "2011-01-01", SPLIT = "2021-01-01";
const MIN_BLOCKS = 15;

const t0 = Date.now();
const raw: Record<string, any> = JSON.parse(fs.readFileSync(PRICES, "utf8"));
const mkt: Record<string, any> = JSON.parse(fs.readFileSync(MARKET, "utf8"));

// ── axis + adjusted OHLC ──
const axisSet = new Set<string>();
for (const t of Object.values(raw)) for (const d of t.dates) axisSet.add(d);
const axis = [...axisSet].sort();
const N = axis.length;
const idxOf = new Map(axis.map((d, i) => [d, i]));
const LAST = axis[N - 1];

interface Series { close: (number | null)[]; high: (number | null)[]; low: (number | null)[] }
function adjSeries(t: any): Series {
  const close = new Array<number | null>(N).fill(null), high = new Array<number | null>(N).fill(null), low = new Array<number | null>(N).fill(null);
  for (let k = 0; k < t.dates.length; k++) {
    const c = t.c[k], a = t.a[k];
    if (!(c > 0) || !(a > 0)) continue;
    const i = idxOf.get(t.dates[k]);
    if (i == null) continue;
    const f = a / c;
    close[i] = a;
    high[i] = t.h[k] > 0 ? Math.max(t.h[k] * f, a) : a;
    low[i] = t.l[k] > 0 ? Math.min(t.l[k] * f, a) : a;
  }
  return { close, high, low };
}

// ── per-timeframe HARSI features, projected onto the daily axis ──
interface Feat {
  rsi: Float64Array;   // raw 0–100 HARSI RSI (NaN = none)
  col: Int8Array;      // HARSI candle colour: 1 green, 0 red, -1 none
  pcol: Int8Array;     // price Heikin-Ashi colour (optimizer "HA flip")
  flip: Int8Array;     // +1 green flip / -1 red flip, on the day the bar becomes known
  pflip: Int8Array;
  qExp: Int8Array;     // own-history quintile, expanding window (0–4, -1 none)
  dExp: Int8Array;     // own-history decile, expanding window (0–9, -1 none)
  qRoll: Int8Array;    // own-history quintile, rolling window
  band: Int8Array;     // fixed RSI band: <30,30-40,40-50,50-60,60-70,>=70 → 0..5
  qXs: Int8Array;      // cross-sectional quintile vs the other names that day
}
const newFeat = (): Feat => ({
  rsi: new Float64Array(N).fill(NaN), col: new Int8Array(N).fill(-1), pcol: new Int8Array(N).fill(-1),
  flip: new Int8Array(N), pflip: new Int8Array(N), qExp: new Int8Array(N).fill(-1), dExp: new Int8Array(N).fill(-1), qRoll: new Int8Array(N).fill(-1),
  band: new Int8Array(N).fill(-1), qXs: new Int8Array(N).fill(-1),
});

const keyOf = (tf: TF, d: string) => (tf === "D" ? d : tf === "W" ? isoWeekOf(d) : d.slice(0, 7));

function rollQuintile(v: (number | null)[], win: number): number[] {
  const out = new Array<number>(v.length).fill(-1);
  for (let k = 0; k < v.length; k++) {
    const x = v[k];
    if (x == null) continue;
    let below = 0, eq = 0, n = 0;
    for (let j = Math.max(0, k - win + 1); j <= k; j++) {
      const y = v[j];
      if (y == null) continue;
      n++;
      if (y < x) below++; else if (y === x) eq++;
    }
    if (n < win * 0.8) continue;
    const p = (below + eq / 2) / n;
    out[k] = Math.min(4, Math.floor(p * 5));
  }
  return out;
}

function features(s: Series, tf: TF): Feat {
  const F = newFeat();
  // bars of this timeframe from the present days
  const bc: number[] = [], bh: number[] = [], bl: number[] = [], lastI: number[] = [];
  let cur = "";
  for (let i = 0; i < N; i++) {
    const c = s.close[i];
    if (c == null) continue;
    const key = keyOf(tf, axis[i]);
    if (key !== cur || bc.length === 0) {
      cur = key; bc.push(c); bh.push(s.high[i]!); bl.push(s.low[i]!); lastI.push(i);
    } else {
      const k = bc.length - 1;
      bc[k] = c; if (s.high[i]! > bh[k]) bh[k] = s.high[i]!; if (s.low[i]! < bl[k]) bl[k] = s.low[i]!; lastI[k] = i;
    }
  }
  // the final W / M bar is unfinished when it runs to the end of the data
  if (tf !== "D" && bc.length && axis[lastI[lastI.length - 1]] === LAST) { bc.pop(); bh.pop(); bl.pop(); lastI.pop(); }
  const nb = bc.length;
  if (nb < RSI_LEN + 5) return F;
  const out = harsiCompute(bc, bh, bl, OPTS);
  const rsi: (number | null)[] = out.rsi.map((v) => (v == null || !Number.isFinite(v) ? null : v * (50 / OPTS.stochFit) + 50));
  // Charts candle colour: HA candles of the (centred) RSI line, open = prev value, close = value
  const col = new Array<number>(nb).fill(-1);
  let pO = NaN, pC = NaN, prevV = NaN;
  for (let k = 0; k < nb; k++) {
    const v = out.rsi[k];
    if (v == null || !Number.isFinite(v)) continue;
    if (!Number.isFinite(prevV)) { prevV = v; continue; }
    const o = prevV, c = v;
    const haC = (o + c) / 2; // (o + max + min + c) / 4
    const haO = Number.isFinite(pO) ? (pO + pC) / 2 : (o + c) / 2;
    col[k] = haC > haO ? 1 : haC < haO ? 0 : k > 0 ? col[k - 1] : -1;
    pO = haO; pC = haC; prevV = v;
  }
  const pcol = out.haClose.map((c, k) => {
    const o = out.haOpen[k];
    return c == null || o == null ? -1 : c > o ? 1 : c < o ? 0 : -1;
  });
  const dE = ownHistoryDeciles(rsi, BURN[tf]).map((d) => (d == null ? -1 : d));
  const qE = dE.map((d) => (d < 0 ? -1 : Math.floor(d / 2)));
  const qR = rollQuintile(rsi, ROLL[tf]);
  // project: bar k holds from lastI[k] until the next bar completes. WLAG=1 env
  // shows a W / M bar from the NEXT trading day instead (the app's
  // projectCompletedWeeks convention: no day of a week sees that week).
  const lag = tf === "D" ? 0 : Number(process.env.WLAG ?? 0);
  for (let k = 0; k < nb; k++) {
    const from = lastI[k] + lag, to = k + 1 < nb ? lastI[k + 1] + lag : (tf === "D" ? from + 1 : N);
    if (from >= N) continue;
    const r = rsi[k];
    const band = r == null ? -1 : r < 30 ? 0 : r < 40 ? 1 : r < 50 ? 2 : r < 60 ? 3 : r < 70 ? 4 : 5;
    for (let i = from; i < to && i < N; i++) {
      F.rsi[i] = r ?? NaN; F.col[i] = col[k]; F.pcol[i] = pcol[k]; F.qExp[i] = qE[k]; F.dExp[i] = dE[k]; F.qRoll[i] = qR[k]; F.band[i] = band;
    }
    if (k > 0) {
      if (col[k] === 1 && col[k - 1] === 0) F.flip[from] = 1; else if (col[k] === 0 && col[k - 1] === 1) F.flip[from] = -1;
      if (pcol[k] === 1 && pcol[k - 1] === 0) F.pflip[from] = 1; else if (pcol[k] === 0 && pcol[k - 1] === 1) F.pflip[from] = -1;
    }
  }
  return F;
}

// ── build the universe ──
const names = Object.keys(raw);
const T = names.length;
const S = names.map((t) => adjSeries(raw[t]));
const FT: Record<TF, Feat[]> = { D: [], W: [], M: [] };
for (const tf of TFS) FT[tf] = S.map((s) => features(s, tf));
// cross-sectional quintile of the RSI (≥ 10 names that day)
for (const tf of TFS) {
  for (let i = 0; i < N; i++) {
    const v: [number, number][] = [];
    for (let k = 0; k < T; k++) { const r = FT[tf][k].rsi[i]; if (Number.isFinite(r)) v.push([r, k]); }
    if (v.length < 10) continue;
    v.sort((a, b) => a[0] - b[0]);
    v.forEach(([, k], r) => { FT[tf][k].qXs[i] = Math.min(4, Math.floor((r / v.length) * 5)); });
  }
}
console.log(`${T} names · ${N} days ${axis[0]} → ${LAST} · RSI ${RSI_LEN} · features ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ── forward returns (entry = next day's close) ──
const fwd: Record<number, Float64Array[]> = {}, ex: Record<number, Float64Array[]> = {};
for (const h of HS) {
  fwd[h] = S.map((s) => {
    const r = new Float64Array(N).fill(NaN);
    for (let i = 0; i + 1 + h < N; i++) { const a = s.close[i + 1], b = s.close[i + 1 + h]; if (a != null && b != null) r[i] = b / a - 1; }
    return r;
  });
  ex[h] = S.map(() => new Float64Array(N).fill(NaN));
  for (let i = 0; i < N; i++) {
    let sum = 0, n = 0;
    for (let k = 0; k < T; k++) { const v = fwd[h][k][i]; if (Number.isFinite(v)) { sum += v; n++; } }
    if (n < 10) continue;
    const m = sum / n;
    for (let k = 0; k < T; k++) { const v = fwd[h][k][i]; if (Number.isFinite(v)) ex[h][k][i] = v - m; }
  }
}
const sampleDays: number[] = [];
for (let i = 0; i < N; i++) if (axis[i] >= START) sampleDays.push(i);

// ── stats ──
type Period = "ALL" | "PRE" | "POST";
const PERIODS: Period[] = ["ALL", "PRE", "POST"];
const inPeriod = (i: number, p: Period) => p === "ALL" || (p === "PRE" ? axis[i] < SPLIT : axis[i] >= SPLIT);
interface Daily { day: number[]; val: number[]; obs: number; pos: number }
interface Stat { mean: number; t: number; G: number; n: number; days: number; hit: number }

function clusterStat(d: Daily, h: number, p: Period): Stat {
  const day: number[] = [], val: number[] = [];
  for (let j = 0; j < d.day.length; j++) if (inPeriod(d.day[j], p)) { day.push(d.day[j]); val.push(d.val[j]); }
  const n = val.length;
  if (n < 5) return { mean: NaN, t: NaN, G: 0, n: 0, days: n, hit: NaN };
  const m = val.reduce((a, b) => a + b, 0) / n;
  const sums = new Map<number, number>();
  for (let j = 0; j < n; j++) { const b = blockOf(axis[day[j]], h); sums.set(b, (sums.get(b) ?? 0) + val[j] - m); }
  const G = sums.size;
  let V = 0; for (const s of sums.values()) V += s * s;
  const se = Math.sqrt((V / (n * n)) * (G / Math.max(1, G - 1)));
  let pos = 0; for (const v of val) if (v > 0) pos++;
  return { mean: m, t: se > 0 ? m / se : NaN, G, n: d.obs, days: n, hit: pos / n };
}

type Pred = (k: number, i: number) => boolean;
/** Daily mean of the (excess | absolute) h-day return over the names passing `pred`.
 *  With `elig`, the day's mean over the ELIGIBLE names (those that have the
 *  reading at all) is subtracted — so a group is compared with names that
 *  could have been in it, not with names still in their warm-up (recent
 *  listings carry no monthly percentile for years). */
function groupDaily(h: number, pred: Pred, abs = false, minNames = 1, elig?: Pred): Daily {
  const R = abs ? fwd[h] : ex[h];
  const d: Daily = { day: [], val: [], obs: 0, pos: 0 };
  for (const i of sampleDays) {
    let s = 0, n = 0, se = 0, ne = 0;
    for (let k = 0; k < T; k++) {
      const v = R[k][i]; if (!Number.isFinite(v)) continue;
      if (elig && elig(k, i)) { se += v; ne++; }
      if (pred(k, i)) { s += v; n++; if (v > 0) d.pos++; }
    }
    if (n >= minNames && (!elig || ne >= 10)) { d.day.push(i); d.val.push(s / n - (elig ? se / ne : 0)); d.obs += n; }
  }
  return d;
}
/** Timing: absolute h-day return of the names passing `pred`, minus the
 *  average eligible name-day's absolute return over the whole period (so the
 *  market's moves count — this asks "is now a good time to own it"). */
function timingRow(label: string, pred: Pred, elig: Pred, hs = HS) {
  const cells: string[] = [];
  let obs = 0;
  for (const h of hs) {
    const g = groupDaily(h, pred, true, 1);
    const base = groupDaily(h, elig, true, 10);
    obs = Math.max(obs, g.obs);
    for (const p of PERIODS) {
      let s = 0, n = 0;
      for (let j = 0; j < base.day.length; j++) if (inPeriod(base.day[j], p)) { s += base.val[j]; n++; }
      const mu = n ? s / n : 0;
      cells.push(cell(clusterStat({ ...g, val: g.val.map((v) => v - mu) }, h, p)));
    }
  }
  log(`${label.padEnd(34)}${cells.join(" ")}  n=${obs}`);
}
/** Daily spread: mean excess of names passing A minus names passing B (days with both). */
function spreadDaily(h: number, A: Pred, B: Pred, minNames = 1): Daily {
  const R = ex[h];
  const d: Daily = { day: [], val: [], obs: 0, pos: 0 };
  for (const i of sampleDays) {
    let sa = 0, na = 0, sb = 0, nb = 0;
    for (let k = 0; k < T; k++) {
      const v = R[k][i]; if (!Number.isFinite(v)) continue;
      if (A(k, i)) { sa += v; na++; }
      if (B(k, i)) { sb += v; nb++; }
    }
    if (na >= minNames && nb >= minNames) { d.day.push(i); d.val.push(sa / na - sb / nb); d.obs += na + nb; }
  }
  return d;
}
/** Daily Spearman rank IC of value(k,i) vs excess return. */
function icDaily(h: number, value: (k: number, i: number) => number): Daily {
  const d: Daily = { day: [], val: [], obs: 0, pos: 0 };
  const rank = (a: number[]) => { const o = a.map((v, j) => [v, j]).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); for (let j = 0; j < o.length;) { let e = j; while (e + 1 < o.length && o[e + 1][0] === o[j][0]) e++; for (let q = j; q <= e; q++) r[o[q][1]] = (j + e) / 2; j = e + 1; } return r; };
  for (const i of sampleDays) {
    const xs: number[] = [], ys: number[] = [];
    for (let k = 0; k < T; k++) { const y = ex[h][k][i], x = value(k, i); if (Number.isFinite(y) && Number.isFinite(x)) { xs.push(x); ys.push(y); } }
    if (xs.length < 10) continue;
    const rx = rank(xs), ry = rank(ys), n = xs.length, mx = (n - 1) / 2;
    let sxy = 0, sxx = 0, syy = 0;
    for (let j = 0; j < n; j++) { sxy += (rx[j] - mx) * (ry[j] - mx); sxx += (rx[j] - mx) ** 2; syy += (ry[j] - mx) ** 2; }
    if (sxx > 0 && syy > 0) { d.day.push(i); d.val.push(sxy / Math.sqrt(sxx * syy)); d.obs += n; }
  }
  return d;
}

// ── formatting ──
const lines: string[] = [];
const log = (s = "") => { lines.push(s); console.log(s); };
const cell = (s: Stat, scale = 1e4, dp = 0) => {
  if (!Number.isFinite(s.mean)) return "—".padStart(12);
  const flag = s.G < MIN_BLOCKS ? "~" : Math.abs(s.t) >= 2 ? "*" : " ";
  return `${(s.mean * scale).toFixed(dp).padStart(5)} (${s.t.toFixed(1).padStart(4)})${flag}`.padStart(12);
};
const hdrH = (hs: number[], ps: Period[]) => hs.flatMap((h) => ps.map((p) => `${h}d ${p}`.padStart(12))).join(" ");
function row(label: string, mk: (h: number) => Daily, hs = HS, ps = PERIODS, scale = 1e4, dp = 0, extra = "") {
  const cells: string[] = [];
  let obs = 0;
  for (const h of hs) { const d = mk(h); obs = Math.max(obs, d.obs); for (const p of ps) cells.push(cell(clusterStat(d, h, p), scale, dp)); }
  log(`${label.padEnd(34)}${cells.join(" ")}  ${extra || `n=${obs}`}`);
}

// shorthands
const F = (tf: TF) => FT[tf];
const isCol = (tf: TF, c: number): Pred => (k, i) => F(tf)[k].col[i] === c;
const isPcol = (tf: TF, c: number): Pred => (k, i) => F(tf)[k].pcol[i] === c;
const isFlip = (tf: TF, c: number): Pred => (k, i) => F(tf)[k].flip[i] === c;
const isPflip = (tf: TF, c: number): Pred => (k, i) => F(tf)[k].pflip[i] === c;
const q = (tf: TF, which: "qExp" | "qRoll" | "qXs", v: number): Pred => (k, i) => F(tf)[k][which][i] === v;
const bandIn = (tf: TF, lo: number, hi: number): Pred => (k, i) => { const b = F(tf)[k].band[i]; return b >= lo && b <= hi; };
const and = (...ps: Pred[]): Pred => (k, i) => ps.every((p) => p(k, i));
// eligibility: the name has this reading on that day
const hasCol = (...tfs: TF[]): Pred => (k, i) => tfs.every((tf) => F(tf)[k].col[i] !== -1);
const hasPcol = (tf: TF): Pred => (k, i) => F(tf)[k].pcol[i] !== -1;
const hasQ = (which: "qExp" | "qRoll" | "qXs", ...tfs: TF[]): Pred => (k, i) => tfs.every((tf) => F(tf)[k][which][i] !== -1);
const hasBand = (tf: TF): Pred => (k, i) => F(tf)[k].band[i] !== -1;

log(`HARSI multi-timeframe study — RSI ${RSI_LEN} (Charts HARSI settings), ${T} names, ${axis[0]} → ${LAST}`);
log(`Sample days ${START} →; PRE < ${SPLIT} ≤ POST. Cells: mean bp (t); * |t| ≥ 2; ~ fewer than ${MIN_BLOCKS} blocks (t unreliable).`);
log(`Returns are EXCESS vs the equal-weight universe unless marked abs. Positive spread = hot / green names beat cold / red ones.`);

// ── 1. Single readings, one timeframe at a time ──
for (const tf of TFS) {
  log();
  log(`== 1. Single readings — ${tf} ==   (spread = long group − short group, bp)`);
  log(`${"".padEnd(34)}${hdrH(HS, PERIODS)}`);
  row(`HARSI colour green − red`, (h) => spreadDaily(h, isCol(tf, 1), isCol(tf, 0), 3));
  row(`price-HA colour green − red`, (h) => spreadDaily(h, isPcol(tf, 1), isPcol(tf, 0), 3));
  row(`HARSI green flip (vs peers)`, (h) => groupDaily(h, isFlip(tf, 1), false, 1, hasCol(tf)));
  row(`HARSI red flip (vs peers)`, (h) => groupDaily(h, isFlip(tf, -1), false, 1, hasCol(tf)));
  row(`fresh green flip − still green`, (h) => spreadDaily(h, isFlip(tf, 1), and(isCol(tf, 1), (k, i) => F(tf)[k].flip[i] !== 1)));
  row(`price-HA green flip (vs peers)`, (h) => groupDaily(h, isPflip(tf, 1), false, 1, hasPcol(tf)));
  row(`price-HA red flip (vs peers)`, (h) => groupDaily(h, isPflip(tf, -1), false, 1, hasPcol(tf)));
  row(`own %ile expanding Q5 − Q1`, (h) => spreadDaily(h, q(tf, "qExp", 4), q(tf, "qExp", 0), 3));
  row(`own %ile rolling Q5 − Q1`, (h) => spreadDaily(h, q(tf, "qRoll", 4), q(tf, "qRoll", 0), 3));
  row(`peer %ile (vs names) Q5 − Q1`, (h) => spreadDaily(h, q(tf, "qXs", 4), q(tf, "qXs", 0), 3));
  row(`fixed RSI ≥60 − <40`, (h) => spreadDaily(h, bandIn(tf, 4, 5), bandIn(tf, 0, 1), 3));
  row(`rank IC of RSI level (×100)`, (h) => icDaily(h, (k, i) => F(tf)[k].rsi[i]), HS, PERIODS, 100, 1);
}

// ── 2. Profiles: is it monotonic, or U-shaped? ──
for (const tf of TFS) {
  log();
  log(`== 2. Profile — ${tf} == mean excess bp (t) per bucket`);
  const hs = tf === "D" ? [5, 21, 63] : [21, 63, 126];
  log(`${"".padEnd(34)}${hdrH(hs, PERIODS)}`);
  for (const [label, which] of [["own %ile expanding", "qExp"], ["peer %ile", "qXs"]] as const) {
    for (let b = 0; b < 5; b++) row(`${label} Q${b + 1}`, (h) => groupDaily(h, q(tf, which, b), false, 3, hasQ(which, tf)), hs);
  }
  const BL = ["<30", "30-40", "40-50", "50-60", "60-70", "≥70"];
  for (let b = 0; b < 6; b++) row(`fixed RSI ${BL[b]}`, (h) => groupDaily(h, bandIn(tf, b, b), false, 1, hasBand(tf)), hs);
  row(`colour green`, (h) => groupDaily(h, isCol(tf, 1), false, 3, hasCol(tf)), hs);
  row(`colour red`, (h) => groupDaily(h, isCol(tf, 0), false, 3, hasCol(tf)), hs);
}

// ── 3. Colour alignment across D / W / M ──
log();
log(`== 3. Colour alignment D/W/M (G = green, R = red) — mean EXCESS bp (t), then mean ABSOLUTE bp`);
const H3 = [21, 63, 126];
log(`${"".padEnd(34)}${hdrH(H3, PERIODS)}`);
for (const d of [1, 0]) for (const w of [1, 0]) for (const m of [1, 0]) {
  const lab = `D${d ? "G" : "R"} W${w ? "G" : "R"} M${m ? "G" : "R"}`;
  row(`${lab} excess`, (h) => groupDaily(h, and(isCol("D", d), isCol("W", w), isCol("M", m)), false, 1, hasCol("D", "W", "M")), H3);
}
for (const d of [1, 0]) for (const w of [1, 0]) for (const m of [1, 0]) {
  const lab = `D${d ? "G" : "R"} W${w ? "G" : "R"} M${m ? "G" : "R"}`;
  row(`${lab} absolute`, (h) => groupDaily(h, and(isCol("D", d), isCol("W", w), isCol("M", m)), true, 1), H3);
}
row(`all green − all red (spread)`, (h) => spreadDaily(h, and(isCol("D", 1), isCol("W", 1), isCol("M", 1)), and(isCol("D", 0), isCol("W", 0), isCol("M", 0)), 2), H3);
row(`W&M green: D red − D green`, (h) => spreadDaily(h, and(isCol("D", 0), isCol("W", 1), isCol("M", 1)), and(isCol("D", 1), isCol("W", 1), isCol("M", 1)), 2), H3);
row(`W green − W red (2-tf: W only)`, (h) => spreadDaily(h, isCol("W", 1), isCol("W", 0), 3), H3);
row(`W&M green − W&M red`, (h) => spreadDaily(h, and(isCol("W", 1), isCol("M", 1)), and(isCol("W", 0), isCol("M", 0)), 2), H3);

// ── 4. Flips in context ──
log();
log(`== 4. Flips in context — mean EXCESS bp (t) after the flip`);
const H4 = [5, 21, 63, 126];
log(`${"".padEnd(34)}${hdrH(H4, PERIODS)}`);
const eDW = hasCol("D", "W"), eWM = hasCol("W", "M");
row(`D green flip, W green`, (h) => groupDaily(h, and(isFlip("D", 1), isCol("W", 1)), false, 1, eDW), H4);
row(`D green flip, W red`, (h) => groupDaily(h, and(isFlip("D", 1), isCol("W", 0)), false, 1, eDW), H4);
row(`D red flip, W green`, (h) => groupDaily(h, and(isFlip("D", -1), isCol("W", 1)), false, 1, eDW), H4);
row(`D red flip, W red`, (h) => groupDaily(h, and(isFlip("D", -1), isCol("W", 0)), false, 1, eDW), H4);
row(`W green flip, M green`, (h) => groupDaily(h, and(isFlip("W", 1), isCol("M", 1)), false, 1, eWM), H4);
row(`W green flip, M red`, (h) => groupDaily(h, and(isFlip("W", 1), isCol("M", 0)), false, 1, eWM), H4);
row(`W red flip, M green`, (h) => groupDaily(h, and(isFlip("W", -1), isCol("M", 1)), false, 1, eWM), H4);
row(`W red flip, M red`, (h) => groupDaily(h, and(isFlip("W", -1), isCol("M", 0)), false, 1, eWM), H4);
row(`M green flip`, (h) => groupDaily(h, isFlip("M", 1), false, 1, hasCol("M")), H4);
row(`M red flip`, (h) => groupDaily(h, isFlip("M", -1), false, 1, hasCol("M")), H4);
const eWq = and(hasCol("W"), hasQ("qExp", "W"));
for (const [lab, lo, hi] of [["low (Q1–2)", 0, 1], ["mid (Q3)", 2, 2], ["high (Q4–5)", 3, 4]] as const) {
  row(`W green flip, W %ile ${lab}`, (h) => groupDaily(h, and(isFlip("W", 1), (k, i) => { const v = F("W")[k].qExp[i]; return v >= lo && v <= hi; }), false, 1, eWq), H4);
}
for (const [lab, lo, hi] of [["low (Q1–2)", 0, 1], ["mid (Q3)", 2, 2], ["high (Q4–5)", 3, 4]] as const) {
  row(`W red flip, W %ile ${lab}`, (h) => groupDaily(h, and(isFlip("W", -1), (k, i) => { const v = F("W")[k].qExp[i]; return v >= lo && v <= hi; }), false, 1, eWq), H4);
}
const eDWq = and(eDW, hasQ("qExp", "D"));
for (const [lab, lo, hi] of [["low (Q1–2)", 0, 1], ["high (Q4–5)", 3, 4]] as const) {
  row(`D green flip, W green, D %ile ${lab}`, (h) => groupDaily(h, and(isFlip("D", 1), isCol("W", 1), (k, i) => { const v = F("D")[k].qExp[i]; return v >= lo && v <= hi; }), false, 1, eDWq), H4);
}
// percentile cross-timeframe: weekly hot + daily cooled (pullback in a strong weekly)
const eWDq = hasQ("qExp", "W", "D");
row(`W %ile Q4–5 & D %ile Q1–2`, (h) => groupDaily(h, (k, i) => F("W")[k].qExp[i] >= 3 && F("D")[k].qExp[i] >= 0 && F("D")[k].qExp[i] <= 1, false, 1, eWDq), H4);
row(`W %ile Q4–5 & D %ile Q4–5`, (h) => groupDaily(h, (k, i) => F("W")[k].qExp[i] >= 3 && F("D")[k].qExp[i] >= 3, false, 1, eWDq), H4);
row(`W %ile Q1–2 & D %ile Q4–5`, (h) => groupDaily(h, (k, i) => F("W")[k].qExp[i] >= 0 && F("W")[k].qExp[i] <= 1 && F("D")[k].qExp[i] >= 3, false, 1, eWDq), H4);
row(`W %ile Q1–2 & D %ile Q1–2`, (h) => groupDaily(h, (k, i) => F("W")[k].qExp[i] >= 0 && F("W")[k].qExp[i] <= 1 && F("D")[k].qExp[i] >= 0 && F("D")[k].qExp[i] <= 1, false, 1, eWDq), H4);

// ── 5. Percentile grids ──
function grid(hiTf: TF, loTf: TF, h: number, p: Period) {
  log(`-- ${hiTf} own %ile (rows, Q1 = coldest) × ${loTf} own %ile (cols), ${h}d, ${p}: mean excess bp (t)`);
  log(`${"".padEnd(8)}${[1, 2, 3, 4, 5].map((b) => `${loTf}Q${b}`.padStart(12)).join(" ")}`);
  for (let a = 0; a < 5; a++) {
    const cells: string[] = [];
    for (let b = 0; b < 5; b++) cells.push(cell(clusterStat(groupDaily(h, and(q(hiTf, "qExp", a), q(loTf, "qExp", b)), false, 1, hasQ("qExp", hiTf, loTf)), h, p)));
    log(`${(hiTf + "Q" + (a + 1)).padEnd(8)}${cells.join(" ")}`);
  }
}
log();
log(`== 5. Percentile grids (own history, expanding) ==`);
for (const p of PERIODS) grid("W", "D", 21, p);
for (const p of PERIODS) grid("W", "D", 63, p);
for (const p of PERIODS) grid("M", "W", 63, p);
for (const p of PERIODS) grid("M", "W", 126, p);

// ── 6. Market timing: HARSI on VNQ itself (absolute VNQ returns) ──
log();
log(`== 6. Timing the REIT sector: HARSI on VNQ → VNQ's own forward return (absolute bp, t) ==`);
{
  const V = adjSeries(mkt.VNQ);
  const VF: Record<TF, Feat> = { D: features(V, "D"), W: features(V, "W"), M: features(V, "M") };
  const vf: Record<number, Float64Array> = {};
  for (const h of HS) { vf[h] = new Float64Array(N).fill(NaN); for (let i = 0; i + 1 + h < N; i++) { const a = V.close[i + 1], b = V.close[i + 1 + h]; if (a != null && b != null) vf[h][i] = b / a - 1; } }
  const tsDaily = (h: number, pred: (i: number) => boolean, demean = false): Daily => {
    const d: Daily = { day: [], val: [], obs: 0, pos: 0 };
    let mu = 0;
    if (demean) { let s = 0, n = 0; for (const i of sampleDays) { const v = vf[h][i]; if (Number.isFinite(v)) { s += v; n++; } } mu = s / n; }
    for (const i of sampleDays) { const v = vf[h][i]; if (Number.isFinite(v) && pred(i)) { d.day.push(i); d.val.push(v - mu); d.obs++; } }
    return d;
  };
  log(`${"".padEnd(34)}${hdrH(HS, PERIODS)}`);
  row(`VNQ all days (baseline)`, (h) => tsDaily(h, () => true), HS);
  for (const tf of TFS) {
    row(`VNQ ${tf} green`, (h) => tsDaily(h, (i) => VF[tf].col[i] === 1), HS);
    row(`VNQ ${tf} red`, (h) => tsDaily(h, (i) => VF[tf].col[i] === 0), HS);
    row(`VNQ ${tf} green flip − avg day`, (h) => tsDaily(h, (i) => VF[tf].flip[i] === 1, true), HS);
    row(`VNQ ${tf} red flip − avg day`, (h) => tsDaily(h, (i) => VF[tf].flip[i] === -1, true), HS);
    row(`VNQ ${tf} %ile Q1 − avg day`, (h) => tsDaily(h, (i) => VF[tf].qExp[i] === 0, true), HS);
    row(`VNQ ${tf} %ile Q5 − avg day`, (h) => tsDaily(h, (i) => VF[tf].qExp[i] === 4, true), HS);
  }
  row(`VNQ W&M green`, (h) => tsDaily(h, (i) => VF.W.col[i] === 1 && VF.M.col[i] === 1), HS);
  row(`VNQ W&M red`, (h) => tsDaily(h, (i) => VF.W.col[i] === 0 && VF.M.col[i] === 0), HS);
  // the same states tested against the average day (not against zero)
  row(`VNQ W green − avg day`, (h) => tsDaily(h, (i) => VF.W.col[i] === 1, true), HS);
  row(`VNQ W red − avg day`, (h) => tsDaily(h, (i) => VF.W.col[i] === 0, true), HS);
  row(`VNQ M red − avg day`, (h) => tsDaily(h, (i) => VF.M.col[i] === 0, true), HS);
  row(`VNQ W&M green − avg day`, (h) => tsDaily(h, (i) => VF.W.col[i] === 1 && VF.M.col[i] === 1, true), HS);
  row(`VNQ W&M red − avg day`, (h) => tsDaily(h, (i) => VF.W.col[i] === 0 && VF.M.col[i] === 0, true), HS);
  // share of days in each state and flip counts, for context
  const cnt = (tf: TF) => { let g = 0, r = 0, fg = 0, fr = 0; for (const i of sampleDays) { if (VF[tf].col[i] === 1) g++; else if (VF[tf].col[i] === 0) r++; if (VF[tf].flip[i] === 1) fg++; if (VF[tf].flip[i] === -1) fr++; } return `${tf}: green ${(100 * g / (g + r)).toFixed(0)}% of days, ${fg} green / ${fr} red flips`; };
  log(`VNQ ${TFS.map(cnt).join(" · ")}`);
}

// ── 7. Timing single names: absolute returns vs the average name-day ──
log();
log(`== 7. Timing single names — ABSOLUTE bp (t) above the average eligible name-day in that period ==`);
log(`${"".padEnd(34)}${hdrH(HS, PERIODS)}`);
for (const tf of TFS) {
  timingRow(`${tf} green`, isCol(tf, 1), hasCol(tf));
  timingRow(`${tf} red`, isCol(tf, 0), hasCol(tf));
  timingRow(`${tf} green flip`, isFlip(tf, 1), hasCol(tf));
  timingRow(`${tf} red flip`, isFlip(tf, -1), hasCol(tf));
  timingRow(`${tf} own %ile Q1`, q(tf, "qExp", 0), hasQ("qExp", tf));
  timingRow(`${tf} own %ile Q5`, q(tf, "qExp", 4), hasQ("qExp", tf));
}
timingRow(`W & M green`, and(isCol("W", 1), isCol("M", 1)), hasCol("W", "M"));
timingRow(`W & M red`, and(isCol("W", 0), isCol("M", 0)), hasCol("W", "M"));
timingRow(`W green flip, M green`, and(isFlip("W", 1), isCol("M", 1)), hasCol("W", "M"));
timingRow(`W green flip, M red`, and(isFlip("W", 1), isCol("M", 0)), hasCol("W", "M"));

// ── 8. When is a flip worth taking? Flip × percentile at the moment of the flip ──
// n = number of flips in the cell. "vs peers" = excess over names with the same
// readings available that day; "timing" = absolute vs the average name-day.
const HIGHER: Record<"D" | "W", TF> = { D: "W", W: "M" };
const inQ = (tf: TF, lo: number, hi: number): Pred => (k, i) => { const v = F(tf)[k].qExp[i]; return v >= lo && v <= hi; };
const inD = (tf: TF, lo: number, hi: number): Pred => (k, i) => { const v = F(tf)[k].dExp[i]; return v >= lo && v <= hi; };
for (const f of ["D", "W"] as const) {
  const H = HIGHER[f];
  const eF = and(hasCol(f), hasQ("qExp", f));
  const eFH = and(hasCol(f, H), hasQ("qExp", f, H));
  log();
  log(`== 8. When is a ${f} flip worth it? — mean EXCESS bp (t) after the flip, by percentile AT the flip ==`);
  log(`${"".padEnd(34)}${hdrH(HS, PERIODS)}`);
  for (let b = 0; b < 5; b++) row(`${f} green flip, ${f} %ile Q${b + 1}`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(f, b, b)), false, 1, eF));
  row(`${f} green flip, ${f} top decile`, (h) => groupDaily(h, and(isFlip(f, 1), inD(f, 9, 9)), false, 1, eF));
  row(`${f} green flip, ${f} bottom decile`, (h) => groupDaily(h, and(isFlip(f, 1), inD(f, 0, 0)), false, 1, eF));
  row(`flip adds? ${f}Q4–5 flip − all ${f}Q4–5`, (h) => spreadDaily(h, and(isFlip(f, 1), inQ(f, 3, 4)), inQ(f, 3, 4)));
  for (let b = 0; b < 5; b++) row(`${f} green flip, ${H} %ile Q${b + 1}`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(H, b, b)), false, 1, eFH));
  row(`${f} green flip, ${f}Q4–5 & ${H}Q4–5`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(f, 3, 4), inQ(H, 3, 4)), false, 1, eFH));
  row(`${f} green flip, ${f}Q4–5 & ${H} green`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(f, 3, 4), isCol(H, 1)), false, 1, eFH));
  row(`${f} green flip, ${f}Q1–2 & ${H}Q4–5`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(f, 0, 1), inQ(H, 3, 4)), false, 1, eFH));
  row(`${f} green flip, ${f}Q1–2 & ${H}Q1–2`, (h) => groupDaily(h, and(isFlip(f, 1), inQ(f, 0, 1), inQ(H, 0, 1)), false, 1, eFH));
  for (let b = 0; b < 5; b++) row(`${f} red flip, ${f} %ile Q${b + 1}`, (h) => groupDaily(h, and(isFlip(f, -1), inQ(f, b, b)), false, 1, eF));
  row(`${f} red flip, ${f}Q1–2 & ${H}Q1–2`, (h) => groupDaily(h, and(isFlip(f, -1), inQ(f, 0, 1), inQ(H, 0, 1)), false, 1, eFH));
  row(`${f} red flip, ${f}Q4–5 & ${H}Q4–5`, (h) => groupDaily(h, and(isFlip(f, -1), inQ(f, 3, 4), inQ(H, 3, 4)), false, 1, eFH));
  log(`-- timing (ABSOLUTE vs the average name-day)`);
  timingRow(`${f} green flip, ${f} %ile Q4–5`, and(isFlip(f, 1), inQ(f, 3, 4)), eF);
  timingRow(`${f} green flip, ${f} top decile`, and(isFlip(f, 1), inD(f, 9, 9)), eF);
  timingRow(`${f} green flip, ${f}Q4–5 & ${H}Q4–5`, and(isFlip(f, 1), inQ(f, 3, 4), inQ(H, 3, 4)), eFH);
  timingRow(`${f} green flip, ${f} %ile Q1–2`, and(isFlip(f, 1), inQ(f, 0, 1)), eF);
}

// flip frequency for the single names
for (const tf of TFS) {
  let fg = 0, g = 0, r = 0;
  for (let k = 0; k < T; k++) for (const i of sampleDays) { if (F(tf)[k].flip[i] === 1) fg++; const c = F(tf)[k].col[i]; if (c === 1) g++; else if (c === 0) r++; }
  log(`${tf}: ${(fg / T / ((sampleDays.length) / 252)).toFixed(1)} green flips per name per year; green ${(100 * g / (g + r)).toFixed(0)}% of name-days`);
}
log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
fs.writeFileSync(OUT, lines.join("\n") + "\n");
