// Optimizer frequency fixes (docs/frequency-coverage-plan.md F1-B / F2-a).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-optimizer-freq.ts
import { buildBacktestResult } from "../client/src/lib/backtestResult";
import { rocWarmup } from "../client/src/lib/rocSweep";
import { rsiWarmup } from "../client/src/lib/rsiRegimeSweep";
import { inferBarMode } from "../client/src/components/EvaluatorPanel";
import { runMomentumSweep } from "../client/src/lib/momentumSweep";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

// A weekday axis and a geometric path (every bar +0.1%), so a horizon of k bars returns
// exactly 1.001^k − 1 and the bar count each horizon used can be read back off the return.
const days: string[] = [];
for (const d = new Date("2010-01-04T00:00:00Z"); days.length < 3000; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10));
const geo = (n: number) => Array.from({ length: n }, (_, i) => 100 * 1.001 ** i);
const barsUsed = (ret: number | null | undefined) => (ret == null ? null : Math.round(Math.log(1 + ret / 100) / Math.log(1.001)));
const horizonBarsOf = (r: ReturnType<typeof buildBacktestResult>) =>
  Object.fromEntries(r.rows.map((row) => [row.horizon, row.count ? barsUsed(row.avgReturn) : null])); // no samples = blank

async function main() {
  // ── Kernel: horizons are calendar time on coarse bars ──
  const p = geo(400), sig = [10];
  const d = horizonBarsOf(buildBacktestResult(p, days.slice(0, 400), sig, "long", 0.05, 0, undefined, "3M"));
  const w = horizonBarsOf(buildBacktestResult(p, days.slice(0, 400), sig, "long", 0.05, 0, undefined, "3M", "weekly"));
  const m = horizonBarsOf(buildBacktestResult(p, days.slice(0, 400), sig, "long", 0.05, 0, undefined, "3M", "monthly"));
  check("daily kernel unchanged (1W 5 · 1M 21 · 1Y 252 bars)", d["1W"] === 5 && d["1M"] === 21 && d["1Y"] === 252, d);
  check("weekly kernel: 1W 1 · 2W 2 · 1M 4 · 3M 13 · 6M 25 · 1Y 50 bars", w["1W"] === 1 && w["2W"] === 2 && w["1M"] === 4 && w["3M"] === 13 && w["6M"] === 25 && w["1Y"] === 50, w);
  check("monthly kernel: no 1W/2W rows · 1M 1 · 3M 3 · 6M 6 · 1Y 12 bars", !("1W" in m) && !("2W" in m) && m["1M"] === 1 && m["3M"] === 3 && m["6M"] === 6 && m["1Y"] === 12, m);

  // ── Warm-ups count the bars the signals run on ──
  check("ROC warm-up: daily 14+126, weekly 14+26, monthly 14+6, W/D 14·5+126",
    rocWarmup(14, "daily", "daily") === 140 && rocWarmup(14, "weekly", "weekly") === 40 && rocWarmup(14, "monthly", "monthly") === 20 && rocWarmup(14, "weekly_on_daily", "daily") === 196,
    [rocWarmup(14, "daily", "daily"), rocWarmup(14, "weekly", "weekly"), rocWarmup(14, "monthly", "monthly"), rocWarmup(14, "weekly_on_daily", "daily")]);
  check("RSI warm-up: daily 14+126, weekly 14+26, monthly 14+6 (was 14+126 monthly bars = 11y)",
    rsiWarmup(14, "daily", "daily") === 140 && rsiWarmup(14, "weekly", "weekly") === 40 && rsiWarmup(14, "monthly", "monthly") === 20,
    [rsiWarmup(14, "daily", "daily"), rsiWarmup(14, "weekly", "weekly"), rsiWarmup(14, "monthly", "monthly")]);

  // ── Hit Conditions infers the bar size from the dates ──
  const wk = weeklyDownsample({ dates: days, closes: geo(days.length) }, "weekly").dates;
  const mo = weeklyDownsample({ dates: days, closes: geo(days.length) }, "monthly").dates;
  check("inferBarMode: daily / weekly / monthly", inferBarMode(days) === "daily" && inferBarMode(wk) === "weekly" && inferBarMode(mo) === "monthly",
    [inferBarMode(days), inferBarMode(wk), inferBarMode(mo)]);

  // ── Momentum monthly grid scores each signal at its month-end DAILY close ──
  // Flat at 100 for the first 200 days, then a noisy trend. A monthly signal can only fire after
  // ~13 months (day ≥ 273), so correctly-mapped entries never sit in the flat stretch; the old
  // bug passed the MONTHLY index (13…140) straight into the daily prices → many exact-0% 1M returns.
  let s = 17;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let px = 100;
  const closes = days.map((_, i) => (i < 200 ? 100 : (px *= 1 + (rnd() - 0.47) * 0.03)));
  const resampledData = weeklyDownsample({ dates: days, closes, adjCloses: closes }, "monthly");
  const res = await runMomentumSweep({
    closes, effectivePrices: resampledData.closes, weeklyAgg: null, resampledData, actualFreq: "monthly", fKey: "monthly",
    hasRevisions: false, revValues: [], selectedRevMetric: "", momThreshold: 0.25, revThreshold: 0.02,
    returnMode: "target", bandMin: 0, bandMax: 0, targetReturn: 0.05, minHold: 0,
  } as any);
  const profiles = (res?.configs ?? []).flatMap((c) => c.categories.flatMap((cat) => cat.profiles ?? []));
  const zeros = profiles.filter((pr) => pr.returns["1M"] === 0).length;
  check("momentum monthly: signals scored on daily month-end closes (no flat-stretch entries)", profiles.length > 20 && zeros === 0, { profiles: profiles.length, exactZero1M: zeros });

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
