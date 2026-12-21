// HARSI MTF Deciles axes (docs/frequency-coverage-plan.md F3 #9): weekly × daily (default),
// monthly × daily and monthly × weekly. Coarse values are the last COMPLETED period (no
// lookahead), the default run is unchanged, and the nightly alert carries the axes.
//   npx tsx --tsconfig tsconfig.json scripts/test-harsi-axes.ts
import {
  harsiAxesSeries, harsiDailyWeekly, harsiCellSeries, runHarsiDeciles, HARSI_DECILE_DEFAULTS, type DecileTickerInput,
} from "../client/src/lib/harsiDeciles";
import { buildHarsiDecilesAlertSpec, harsiDecilesAlertLabel, normalizeHarsiDecilesAlert } from "../client/src/lib/harsiDecilesAlert";
import { engineOnNode } from "../server/engine";

// The HARSI RSI and the deciles' rank are the alert engine's (lib/engine/charts): start it before computing.
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const days = (n: number) => {
  const out: string[] = []; const d = new Date(Date.UTC(2010, 0, 4));
  while (out.length < n) { if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function walk(n: number, seed: number): DecileTickerInput {
  const r = rng(seed), dates = days(n), closes: number[] = [], highs: number[] = [], lows: number[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) { p *= Math.exp((r() - 0.5) * 0.03); closes.push(p); highs.push(p * (1 + r() * 0.01)); lows.push(p * (1 - r() * 0.01)); }
  return { ticker: `T${seed}`, dates, closes, highs, lows };
}
const sliceInp = (inp: DecileTickerInput, k: number): DecileTickerInput => ({ ...inp, dates: inp.dates.slice(0, k), closes: inp.closes.slice(0, k), highs: inp.highs.slice(0, k), lows: inp.lows.slice(0, k) });
const opts = HARSI_DECILE_DEFAULTS;
const inp = walk(2600, 11);

// 1. Default axes = the original weekly × daily series.
{
  const a = harsiAxesSeries(inp, opts, "wd"), b = harsiDailyWeekly(inp, opts);
  check("W×D axes = harsiDailyWeekly", JSON.stringify(a.w) === JSON.stringify(b.w) && JSON.stringify(a.d) === JSON.stringify(b.d));
}
// 2. Monthly rows step once a month, constant within a month, and change on a month's first day.
const md = harsiAxesSeries(inp, opts, "md");
{
  let bad = 0, changes = 0;
  for (let i = 1; i < inp.dates.length; i++) {
    const sameMonth = inp.dates[i].slice(0, 7) === inp.dates[i - 1].slice(0, 7);
    if (md.w[i] !== md.w[i - 1]) { changes++; if (sameMonth) bad++; }
  }
  const months = new Set(inp.dates.map((d) => d.slice(0, 7))).size;
  check("M×D rows: one value per month, switching on a month's first day", bad === 0 && changes > months * 0.8, { changes, months, bad });
  check("M×D columns = the daily RSI", JSON.stringify(md.d) === JSON.stringify(harsiDailyWeekly(inp, opts).d));
}
// 3. Monthly × weekly: columns step weekly (the last completed week).
{
  const mw = harsiAxesSeries(inp, opts, "mw");
  const wd = harsiAxesSeries(inp, opts, "wd");
  check("M×W columns = the completed-week RSI (W×D rows)", JSON.stringify(mw.d) === JSON.stringify(wd.w));
  check("M×W rows = the completed-month RSI", JSON.stringify(mw.w) === JSON.stringify(md.w));
}
// 4. No lookahead: values up to day k don't change when later days are appended.
{
  let worst = -1;
  for (const k of [1200, 1817, 2333]) {
    const part = harsiAxesSeries(sliceInp(inp, k), opts, "mw");
    const full = harsiAxesSeries(inp, opts, "mw");
    for (let i = 0; i < k; i++) if (part.w[i] !== full.w[i] || part.d[i] !== full.d[i]) { worst = i; break; }
    if (worst >= 0) break;
  }
  check("M×W: no value changes when later days arrive (completed periods only)", worst < 0, worst);
}
// 5. Runs on each axes: grids filled, result tagged, candles/pullback only on W×D.
{
  const names = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((s) => walk(2600, s));
  const r0 = runHarsiDeciles(names);
  const r1 = runHarsiDeciles(names, { axes: "md" });
  const r2 = runHarsiDeciles(names, { axes: "mw", weeklyMode: "live" });
  check("default run is W×D", r0.axes === "wd" && r0.current[0].dCol != null);
  check("M×D run tagged, grids filled, no candles / setups", r1.axes === "md" && r1.nObs > 1000 && r1.current.every((c) => c.dCol == null && c.wCol == null && c.pullback == null), { nObs: r1.nObs });
  check("M×W ignores live (W×D only)", r2.axes === "mw" && r2.weeklyMode === "completed");
  const n1 = r1.grids.own.all.cells[2].flat().reduce((a, c) => a + c.n, 0), n0 = r0.grids.own.all.cells[2].flat().reduce((a, c) => a + c.n, 0);
  check("M×D grid differs from W×D", JSON.stringify(r1.grids.own.all.rows[2].map((c) => c.n)) !== JSON.stringify(r0.grids.own.all.rows[2].map((c) => c.n)), { n0, n1 });
  const s = harsiCellSeries(names[0], { axes: "md" });
  check("harsiCellSeries(axes) = the run's per-name series", JSON.stringify(s.wRsi) === JSON.stringify(harsiAxesSeries(names[0], opts, "md").w));
}
// 6. Alert carries the axes; absent = W×D (old alerts unchanged).
{
  const old = normalizeHarsiDecilesAlert({ tickers: ["O"], mode: "own", cells: [{ w: 9, d: 0 }] });
  const mdA = normalizeHarsiDecilesAlert({ tickers: ["O"], mode: "own", cells: [{ w: 9, d: 0 }], axes: "md", weeklyMode: "live" });
  check("old alert spec has no axes", !("error" in old) && !("axes" in old));
  check("M×D alert keeps axes, drops live", !("error" in mdA) && mdA.axes === "md" && mdA.weeklyMode === "completed");
  check("labels / summary name the axes", !("error" in mdA) && harsiDecilesAlertLabel(mdA).includes("M×D") && !("error" in old) && harsiDecilesAlertLabel(old).includes("W×D"));
  const spec = buildHarsiDecilesAlertSpec({ tickers: ["O"], mode: "own", cells: [{ w: 9, d: 0 }], axes: "mw" });
  check("M×W summary reads monthly × weekly", !("error" in spec) && /monthly .*× weekly/.test(spec.summary), "error" in spec ? spec.error : spec.summary.slice(0, 120));
}

console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
