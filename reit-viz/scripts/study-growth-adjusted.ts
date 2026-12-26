// Does growth-adjusted valuation predict REIT returns? (docs/frequency-coverage-plan.md Part B V5)
//
// Input: a folder of /api/batch-trailing dumps (display units) for close, FFO FY1, FFO FY2,
// FY1 FFO Growth and Dividend Yield — e.g. from prod:
//   curl -X POST -H "Content-Type: application/json" -d '{"metric":"close","trailingDays":5000}' \
//        https://<host>/api/batch-trailing -o bt_close.json      (one file per metric, spaces → _)
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/study-growth-adjusted.ts <dir>
//
// Method: month-end rebalances 2011+; each name's signals are point-in-time (only data up to the
// rebalance day). Outcome = forward total return (price + dividend-yield carry) over 3M / 6M,
// minus the equal-weight average of the names with a reading that day. Per signal and month: the
// Spearman rank IC between "cheapness" (signals oriented so higher = cheaper) and the excess return,
// and the top-minus-bottom-quintile spread. Mean IC with a t-stat on non-overlapping blocks of h months.
import fs from "fs";
import path from "path";
import { ntmRows, growthFitZ, growthCondPct, PEG_MIN_GROWTH, FIT_WINDOW, FIT_MIN, type NtmRow } from "../shared/growthAdjusted";

const DIR = process.argv[2];
if (!DIR) { console.error("usage: study-growth-adjusted.ts <dir>"); process.exit(1); }
type Batch = Record<string, { values: (number | null)[]; dates: string[] }>;
const load = (m: string): Batch => JSON.parse(fs.readFileSync(path.join(DIR, `bt_${m.replace(/ /g, "_")}.json`), "utf8")).data ?? {};
const close = load("close"), f1 = load("FFO FY1"), f2 = load("FFO FY2"), g1 = load("FY1 FFO Growth"), dy = load("Dividend Yield");

// Global axis = union of every name's dates.
const axis = [...new Set(Object.values(close).flatMap((s) => s.dates))].sort();
const at = new Map(axis.map((d, i) => [d, i] as const));
const pairs = (b: Batch, t: string, scale = 1): [number, number][] => {
  const s = b[t]; if (!s) return [];
  const out: [number, number][] = [];
  s.dates.forEach((d, k) => { const v = s.values[k]; const i = at.get(d); if (v != null && Number.isFinite(v) && i != null) out.push([i, v / scale]); });
  return out;
};

// Per name: NTM rows + point-in-time signals keyed by axis index.
type Sig = Map<number, number>;
const SIGNALS = ["P/FFO NTM own %ile (plain)", "P/FFO NTM own z (plain)", "PEG own %ile", "Yield+growth own %ile", "Own growth-fit z (V2)", "%ile at similar growth (V3)", "PEG level (cross-section)", "Yield+growth level (cross-section)",
  "control: P/FFO NTM level", "control: FFO yield NTM level", "control: NTM growth level"] as const;
type SigName = typeof SIGNALS[number];
// Orientation: +1 = higher reading is CHEAPER; −1 = lower reading is cheaper.
const ORIENT: Record<SigName, 1 | -1> = {
  "P/FFO NTM own %ile (plain)": -1, "P/FFO NTM own z (plain)": -1, "PEG own %ile": -1, "Yield+growth own %ile": 1,
  "Own growth-fit z (V2)": -1, "%ile at similar growth (V3)": -1, "PEG level (cross-section)": -1, "Yield+growth level (cross-section)": 1,
  "control: P/FFO NTM level": -1, "control: FFO yield NTM level": 1, "control: NTM growth level": 1,
};

/** Rolling own-history percentile (strictly below ÷ (n−1) × 100) and z over the last FIT_WINDOW rows. */
function rollingPctZ(idx: number[], vals: number[]): { pct: Sig; z: Sig } {
  const pct: Sig = new Map(), z: Sig = new Map();
  for (let k = FIT_MIN - 1; k < vals.length; k++) {
    const from = Math.max(0, k - FIT_WINDOW + 1);
    let below = 0, s = 0, ss = 0, n = 0;
    for (let j = from; j <= k; j++) { const v = vals[j]; if (v < vals[k]) below++; s += v; ss += v * v; n++; }
    pct.set(idx[k], (below / (n - 1)) * 100);
    const m = s / n, sd = Math.sqrt(Math.max(0, ss / n - m * m));
    if (sd > 0) z.set(idx[k], (vals[k] - m) / sd);
  }
  return { pct, z };
}

const sig: Record<SigName, Map<string, Sig>> = Object.fromEntries(SIGNALS.map((s) => [s, new Map()])) as any;
const px = new Map<string, Map<number, number>>(), yld = new Map<string, Map<number, number>>();
for (const t of Object.keys(close)) {
  const get = (name: string) => (name === "close" ? pairs(close, t) : name === "FFO FY1" ? pairs(f1, t) : name === "FFO FY2" ? pairs(f2, t) : name === "FY1 FFO Growth" ? pairs(g1, t, 100) : undefined);
  px.set(t, new Map(pairs(close, t)));
  yld.set(t, new Map(pairs(dy, t, 100)));
  const rows: NtmRow[] | undefined = ntmRows("FFO", get);
  if (!rows || rows.length < FIT_MIN) continue;
  const idx = rows.map((r) => r.i);
  const lnPE = rows.map((r) => Math.log(r.px / r.est));
  const pz = rollingPctZ(idx, lnPE);
  sig["P/FFO NTM own %ile (plain)"].set(t, pz.pct);
  sig["P/FFO NTM own z (plain)"].set(t, pz.z);
  const pegRows = rows.filter((r) => r.g >= PEG_MIN_GROWTH);
  const peg = pegRows.map((r) => r.px / r.est / (r.g * 100));
  sig["PEG own %ile"].set(t, rollingPctZ(pegRows.map((r) => r.i), peg).pct);
  sig["PEG level (cross-section)"].set(t, new Map(pegRows.map((r, k) => [r.i, peg[k]])));
  const yg = rows.map((r) => r.est / r.px + r.g);
  sig["Yield+growth own %ile"].set(t, rollingPctZ(idx, yg).pct);
  sig["Yield+growth level (cross-section)"].set(t, new Map(rows.map((r, k) => [r.i, yg[k]])));
  sig["Own growth-fit z (V2)"].set(t, new Map(growthFitZ(rows)));
  sig["control: P/FFO NTM level"].set(t, new Map(rows.map((r) => [r.i, r.px / r.est])));
  sig["control: FFO yield NTM level"].set(t, new Map(rows.map((r) => [r.i, r.est / r.px])));
  sig["control: NTM growth level"].set(t, new Map(rows.map((r) => [r.i, r.g])));
  sig["%ile at similar growth (V3)"].set(t, new Map(growthCondPct(rows)));
}

// Month-end rebalance indices from 2011.
const ends: number[] = [];
for (let i = 0; i < axis.length - 1; i++) if (axis[i] >= "2011-01-01" && axis[i].slice(0, 7) !== axis[i + 1].slice(0, 7)) ends.push(i);
const fwdTR = (t: string, i: number, h: number): number | null => {
  const p = px.get(t)!; const a = p.get(i), b = p.get(i + h);
  if (!(a! > 0) || !(b! > 0)) return null;
  const y = yld.get(t)!.get(i);
  return b! / a! - 1 + (y != null && Number.isFinite(y) ? y * (h / 252) : 0);
};
const rank = (v: number[]) => { const o = v.map((x, k) => [x, k] as const).sort((a, b) => a[0] - b[0]); const r = new Array(v.length); o.forEach(([, k], j) => (r[k] = j)); return r as number[]; };
const spearman = (a: number[], b: number[]) => { const ra = rank(a), rb = rank(b); const n = a.length; const ma = (n - 1) / 2; let num = 0, da = 0, db = 0; for (let k = 0; k < n; k++) { num += (ra[k] - ma) * (rb[k] - ma); da += (ra[k] - ma) ** 2; db += (rb[k] - ma) ** 2; } return num / Math.sqrt(da * db); };

const HS = [63, 126];
const out: string[] = [];
const line = (s = "") => { out.push(s); console.log(s); };
line(`Universe ${Object.keys(close).length} names · NTM rows for ${sig["P/FFO NTM own z (plain)"].size} · ${ends.length} month-ends ${axis[ends[0]]} → ${axis[ends[ends.length - 1]]}`);
line("");
line("Signal | h | period | months | mean IC | t (blocks) | top−bottom quintile excess / period");
line("---|---|---|---|---|---|---");
for (const s of SIGNALS) {
  for (const h of HS) {
    for (const [label, lo, hi] of [["ALL", "2011", "2099"], ["PRE 2011–20", "2011", "2021"], ["POST 2021+", "2021", "2099"]] as const) {
      const ics: { d: string; ic: number }[] = []; const spreads: number[] = [];
      for (const e of ends) {
        const d = axis[e]; if (d < lo || d >= hi || e + h >= axis.length) continue;
        const xs: number[] = [], ys: number[] = [];
        const rets: { t: string; r: number }[] = [];
        for (const [t, m] of sig[s]) { const v = m.get(e); if (v == null || !Number.isFinite(v)) continue; const r = fwdTR(t, e, h); if (r == null) continue; rets.push({ t, r }); xs.push(ORIENT[s] * v); }
        if (rets.length < 15) continue;
        const mean = rets.reduce((a, b) => a + b.r, 0) / rets.length;
        for (const q of rets) ys.push(q.r - mean);
        ics.push({ d, ic: spearman(xs, ys) });
        const order = xs.map((x, k) => [x, ys[k]] as const).sort((a, b) => a[0] - b[0]); const q = Math.max(1, Math.floor(order.length / 5));
        const bot = order.slice(0, q).reduce((a, b) => a + b[1], 0) / q, top = order.slice(-q).reduce((a, b) => a + b[1], 0) / q;
        spreads.push(top - bot);
      }
      if (ics.length < 12) continue;
      // t on non-overlapping blocks of h/21 months (mean IC per block)
      const blk = Math.max(1, Math.round(h / 21)); const bm: number[] = [];
      for (let k = 0; k + blk <= ics.length; k += blk) bm.push(ics.slice(k, k + blk).reduce((a, b) => a + b.ic, 0) / blk);
      const m = ics.reduce((a, b) => a + b.ic, 0) / ics.length;
      const mb = bm.reduce((a, b) => a + b, 0) / bm.length, sd = Math.sqrt(bm.reduce((a, b) => a + (b - mb) ** 2, 0) / Math.max(1, bm.length - 1));
      const t = sd > 0 ? mb / (sd / Math.sqrt(bm.length)) : 0;
      const sp = spreads.reduce((a, b) => a + b, 0) / spreads.length;
      line(`${s} | ${h === 63 ? "3M" : "6M"} | ${label} | ${ics.length} | ${m >= 0 ? "+" : ""}${m.toFixed(3)} | ${t >= 0 ? "+" : ""}${t.toFixed(2)}${bm.length < 15 ? " ~" : ""} | ${sp >= 0 ? "+" : ""}${(sp * 100).toFixed(2)}%`);
    }
  }
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], out.join("\n"));
