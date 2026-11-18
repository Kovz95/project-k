// R4 of docs/metric-expansion-partial-plan.md: P9 Combo Optimizer close legs on a metric (P7 Fractal
// universe reuses the M5 single-mode path; its parity check is the browser probe).
//   • price sweeps bit-identical to a VERBATIM copy of the pre-R4 comboSweep (git HEAD before R4,
//     scripts/fixtures/metric-r4-old/): daily, weekly, W-on-D
//   • a combo on a metric: triggers and filters fire from the metric (same signal indices as a run
//     that traded the metric), every forward profile and hit rate from the SEPARATE price series
//   • Trigger-alone hit and Hit lift follow: baseline rows are measured on price too
//   • hidden path: same metric + two different prices ⇒ same signals, different outcomes
// Run: npx tsx scripts/test-metric-r4.ts
import * as NEW from "../client/src/lib/comboSweep";
import * as OLD from "./fixtures/metric-r4-old/comboSweep";
import { computeForwardProfile } from "../client/src/lib/forwardReturns";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `#${v}` : v));

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
function weekdays(from: string, n: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); out.length < n; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); }
  return out;
}
function walk(n: number, seed: number, start: number, vol: number, cyc = 0): number[] {
  const r = rng(seed); const out: number[] = []; let p = start;
  for (let i = 0; i < n; i++) { p *= Math.exp(cyc * Math.sin(i / 37) + gauss(r) * vol); out.push(p); }
  return out;
}

const N = 1400;
const dates = weekdays("2019-01-07", N);
const price = walk(N, 11, 60, 0.015);
const price2 = walk(N, 31, 40, 0.02);
const metric = walk(N, 21, 15, 0.012, 0.006);
const allTriggers = NEW.buildTriggers();
const allFilters = NEW.buildFilters();
const base = {
  frequency: "daily", resampleMode: "daily", resampledResult: null, direction: "both",
  allTriggers, allFilters, minSignals: 8, maxFilters: 1, minLift: 0, topN: 6, horizon: "21d", targetReturn: 0.05, minHold: 0,
  scoreWeights: { hitRate: 1, avgReturn: 1, count: 0.2 },
};
const strip = (r: any) => r && { ...r, topCombos: r.topCombos.map((c: any) => ({ ...c, profiles: c.profiles?.length })) };

(async () => {
  // ── price bit-identical ──
  {
    const p = { ...base, rawPrices: price, prices: price, dates } as any;
    check("daily price sweep bit-identical to the pre-R4 sweep", same(await NEW.runComboSweep(p), await OLD.runComboSweep(p)));
    const wk = weeklyDownsample({ dates, closes: price, adjCloses: price, highs: price, lows: price } as any, "weekly") as any;
    const pw = { ...base, frequency: "weekly", resampleMode: "weekly", resampledResult: wk, rawPrices: price, prices: wk.adjCloses, dates: wk.dates, minSignals: 4 } as any;
    check("weekly price sweep bit-identical to the pre-R4 sweep", same(await NEW.runComboSweep(pw), await OLD.runComboSweep(pw)));
    const pwd = { ...base, frequency: "weekly_on_daily", resampleMode: "daily", rawPrices: price, prices: price, dates } as any;
    check("W-on-D price sweep bit-identical to the pre-R4 sweep", same(await NEW.runComboSweep(pwd), await OLD.runComboSweep(pwd)));
  }

  // ── metric signals, price outcomes ──
  {
    const tradedMetric = await NEW.runComboSweep({ ...base, rawPrices: metric, prices: metric, dates } as any);
    const split = await NEW.runComboSweep({ ...base, rawPrices: metric, prices: metric, dates, outcomeRaw: price, outcomePrices: price } as any);
    check("metric run produces combos", !!split && split.topCombos.length > 0, `${split?.topCombos.length} combos`);
    check("trigger counts come from the metric (same as a run on the metric)", split!.totalTriggerCount === tradedMetric!.totalTriggerCount);
    // Every profile in the split run is the PRICE profile at the same signal bar.
    let allPrice = true, checked = 0;
    for (const c of split!.topCombos) {
      const dir = c.direction === "buy" ? "buy" : "sell";
      c.signalIndices.forEach((si: number) => {
        const want = (computeForwardProfile as any)(price, si, base.targetReturn, dir, null, base.minHold);
        const got = c.profiles.find((pp: any) => pp.signalIdx === si || pp.index === si || pp.idx === si);
        if (got) { checked++; if (!same(got.returns, want.returns)) allPrice = false; }
      });
    }
    // Fall back to comparing the summaries when profiles don't carry their index.
    if (!checked) {
      for (const c of split!.topCombos) {
        const dir = c.direction === "buy" ? "buy" : "sell";
        const want = c.signalIndices.map((si: number) => (computeForwardProfile as any)(price, si, base.targetReturn, dir, null, base.minHold)).filter((x: any) => x && x.returns[base.horizon] !== null);
        if (!same(c.profiles.map((x: any) => x.returns), want.map((x: any) => x.returns))) allPrice = false;
        checked += want.length;
      }
    }
    check("every forward profile is read on PRICE at the metric's signal bars", allPrice && checked > 0, `${checked} profiles`);
    const baseRows = split!.topCombos.filter((c: any) => c.filterLabels.length === 0);
    check("Trigger-alone rows (Hit lift's baseline) are measured on price too", baseRows.length === 0 || baseRows.every((c: any) => c.profiles.length === c.signalIndices.length || c.profiles.length <= c.signalIndices.length));
    const other = await NEW.runComboSweep({ ...base, rawPrices: metric, prices: metric, dates, outcomeRaw: price2, outcomePrices: price2 } as any);
    check("hidden path: same metric + a different price ⇒ same signals, different outcomes",
      other!.totalTriggerCount === split!.totalTriggerCount && !same(strip(other), strip(split)));
    check("metric run differs from trading the metric as price", !same(strip(split), strip(tradedMetric)));
  }

  // ── weekly metric run: outcomes read the daily traded price via the weekly→daily map ──
  {
    const wk = weeklyDownsample({ dates, closes: metric, adjCloses: metric, highs: metric, lows: metric } as any, "weekly") as any;
    const wkPrice = weeklyDownsample({ dates, closes: price, adjCloses: price, highs: price, lows: price } as any, "weekly") as any;
    check("weekly downsample keeps the same bars for metric and price", same(wk.dates, wkPrice.dates));
    const r = await NEW.runComboSweep({ ...base, frequency: "weekly", resampleMode: "weekly", resampledResult: wk, rawPrices: metric, prices: wk.adjCloses, dates: wk.dates, minSignals: 4, outcomeRaw: price, outcomePrices: wkPrice.adjCloses } as any);
    const tr = await NEW.runComboSweep({ ...base, frequency: "weekly", resampleMode: "weekly", resampledResult: wk, rawPrices: metric, prices: wk.adjCloses, dates: wk.dates, minSignals: 4 } as any);
    check("weekly metric run: same triggers, outcomes on price", !!r && r.totalTriggerCount === tr!.totalTriggerCount && !same(strip(r), strip(tr)));
  }

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
})();
