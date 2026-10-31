// Golden tests for the fundamental-drivers kernel (lib/fundamentalDrivers;
// docs/fundamental-drivers-plan.md Phase 1 / 3): synthetic prints where one
// KPI drives the reaction and another is noise — the driver ranks first with
// t ≫ 2, the slope per 1σ is recovered, the hit rate is high; pooling across
// tickers with different KPI scales recovers the same slope; a print without
// a KPI point is skipped (n differs per row); the partial r of a KPI that
// is collinear with the headline surprise collapses toward 0.
// Run: npx tsx scripts/test-fundamental-drivers.ts
import {
  computeDrivers, tickerRowsFor, ols, hitRate, partialCorrelation, driverMeasureUnit, DRIVER_MEASURES, DRIVER_HORIZONS,
  type DriverInputs, type DriverTickerInputs, type DriverPrint, type DriverHorizon,
} from "../client/src/lib/fundamentalDrivers";

let failures = 0;
const check = (c: boolean, m: string, d?: unknown) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m + (d === undefined ? "" : " — " + JSON.stringify(d))); } };

// deterministic LCG so the "noise" is the same every run
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = () => { const u = Math.max(1e-9, rnd()), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

const horizons = (v: number): Record<DriverHorizon, number | null> => ({ react: v, gap: v / 2, d5: v * 1.1, d20: null, d60: null });

/** n quarterly prints of a company whose reaction = beta·z(x_occ) + noise; revenue YoY is pure noise; the headline street
 *  surprise is `collinear` × z(x_occ) + noise. `scale` stretches the occupancy readings (different companies, different σ). */
function synthTicker(ticker: string, n: number, beta: number, scale: number, collinear: number, opts: { dropEvery?: number; benchmark?: boolean } = {}): DriverTickerInputs {
  const prints: DriverPrint[] = [];
  for (let i = 0; i < n; i++) {
    const z = gauss();
    const y = beta * z + 0.6 * gauss();
    const yr = 2019 + Math.floor(i / 4), q = (i % 4) + 1;
    const reportDate = `${yr}-${String(q * 3 - 1).padStart(2, "0")}-15`;
    const x: DriverPrint["x"] = {
      revenue: { yoy: 5 + 3 * gauss(), level: 1000 + 50 * gauss() },
      ffo_ps: { yoy: 4 + 2 * gauss(), street: collinear * z + 0.5 * gauss() },
    };
    if (!(opts.dropEvery && i % opts.dropEvery === 1)) x.occupancy = { yoy: 95 * 0 + scale * z, level: 92 + scale * z };
    const yy = horizons(y);
    prints.push({ reportDate, reactionDate: reportDate, period: `${q}Q${String(yr).slice(2)}`, y: yy, yExcess: opts.benchmark ? horizons(y - 0.3) : { react: null, gap: null, d5: null, d20: null, d60: null }, x });
  }
  return {
    ticker, headline: "ffo_ps",
    concepts: { revenue: { id: "revenue", label: "Revenue", group: "Income statement" }, ffo_ps: { id: "ffo_ps", label: "FFO per share", group: "Per share" }, occupancy: { id: "occupancy", label: "Occupancy", group: "Operating" } },
    prints,
  };
}

console.log("1. statistics helpers");
{
  const f = ols([1, 2, 3, 4, 5], [2.1, 3.9, 6.2, 7.8, 10.1]);
  check(!!f && Math.abs(f.b - 2) < 0.05 && Math.abs(f.a) < 0.2 && f.r2 > 0.99 && (f.t ?? 0) > 20, "OLS recovers slope 2 / intercept 0 with a huge t on a near-perfect line", f);
  check(ols([1, 1, 1], [1, 2, 3]) === null && ols([1, 2], [1, 2]) === null, "constant x or n < 3 → null");
  check(hitRate([1, 2, 3, 4, 5, 6], [-1, -1, -1, 1, 1, 1]) === 1 && hitRate([1, 2, 3, 4, 5, 6], [1, 1, 1, -1, -1, -1]) === 0, "hit rate: above-median x ↔ positive y");
  check(hitRate([1, 2, 3], [0, 0, 0]) === null, "all-zero y → no hit rate");
  const c = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const xCol = c.map((v) => 2 * v + 0.01), yC = c.map((v) => v * 1.5 + 0.02);
  check(Math.abs(partialCorrelation(xCol, yC, c)!) < 0.5, "a KPI collinear with the control keeps little partial correlation", partialCorrelation(xCol, yC, c));
  check(partialCorrelation([1, 2, 3], [1, 2, 3], [1, 2, 3]) === null, "partial r needs ≥ 8 observations");
  check(driverMeasureUnit("occupancy", "yoy") === "pts" && driverMeasureUnit("revenue", "yoy") === "%" && driverMeasureUnit("revenue", "accel") === "pts" && driverMeasureUnit("ffo_ps", "street") === "% vs Street" && driverMeasureUnit("revenue", "level") === "$m", "measure units");
  check(DRIVER_MEASURES.length === 5 && DRIVER_HORIZONS.length === 5, "vocabulary sizes");
}

console.log("2. ticker view — the driver ranks first");
{
  const T = synthTicker("AAA", 28, 1.2, 1.0, 0);
  const res = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "yoy", horizon: "react", control: true });
  const top = res.rows[0];
  check(top.concept === "occupancy" && top.measure === "yoy", "occupancy YoY is the top row", res.rows.map((r) => [r.concept, r.measure, r.t?.toFixed(2)]));
  check((top.t ?? 0) > 4 && top.n === 28 && !top.thin, "…with t > 4 over 28 prints", { t: top.t, n: top.n });
  check(Math.abs((top.slope ?? 0) - 1.2) < 0.35, "…slope per 1σ ≈ β = 1.2", top.slope);
  check((top.hit ?? 0) >= 0.7, "…hit rate ≥ 70 %", top.hit);
  const sdX = (() => { const xs = top.obs.map((o) => o.x); const m = xs.reduce((s, v) => s + v, 0) / xs.length; return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1)); })();
  check(top.latest != null && top.latest.period === "4Q25" && top.latest.implied != null && Math.abs(top.latest.implied - ((top.intercept ?? 0) + (top.slope! / sdX) * top.latest.x)) < 1e-9, "latest print = the last print (4Q25) with the fitted reaction a + b·x (slope is per 1σ)", top.latest);
  const rev = res.rows.find((r) => r.concept === "revenue");
  check(!!rev && Math.abs(rev.t ?? 0) < 2.5, "revenue YoY (noise) is not significant", rev?.t);
  check(res.rows.every((r) => r.n >= 6) && res.expectedFalse === res.rows.length * 0.05 && res.prints === 28 && res.firstPrint === "2019-02-15", "row gating / header stats", { n: res.rows.length, exp: res.expectedFalse });
  check(res.rows.every((r) => r.obs.length === r.n && r.ticker === "AAA" && r.names === 1), "every row carries its observations");
  // the control is the headline street surprise: here uncorrelated with the reaction, so partial r ≈ r for the driver
  check(top.partialR != null && Math.abs(top.partialR - (top.r ?? 0)) < 0.15, "uncorrelated control: partial r ≈ r", { r: top.r, pr: top.partialR });
  const streetRows = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "street", control: true }).rows;
  check(streetRows.length === 1 && streetRows[0].concept === "ffo_ps" && streetRows[0].partialR === null, "the headline's own vs-Street row never shows a partial r (it IS the control)", streetRows.map((r) => [r.concept, r.partialR]));
  const best = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "best" }).rows;
  check(best.length === 3 && new Set(best.map((r) => r.concept)).size === 3 && best[0].concept === "occupancy", "'best' keeps one row per concept, the strongest measure", best.map((r) => [r.concept, r.measure]));
  const d5 = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "yoy", horizon: "d5" }).rows[0];
  check(d5.concept === "occupancy" && Math.abs((d5.slope ?? 0) / (top.slope ?? 1) - 1.1) < 0.05, "+5d horizon reads the chained reaction (1.1× here)", d5.slope);
  const off = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "yoy", control: false }).rows[0];
  check(off.partialR === null, "control off → no partial r");
}

console.log("3. collinear headline + missing prints");
{
  const T = synthTicker("BBB", 24, 1.0, 1.0, 1.5, { dropEvery: 3 });
  const res = computeDrivers({ tickers: [T], benchmark: null, skipped: [] }, { measure: "yoy", control: true });
  const occ = res.rows.find((r) => r.concept === "occupancy")!;
  check(occ.n === 16 && res.rows.find((r) => r.concept === "revenue")!.n === 24, "a print without an occupancy point is skipped for occupancy only (16 vs 24)", { occ: occ.n });
  check(occ.partialR != null && Math.abs(occ.partialR) < Math.abs(occ.r ?? 0) - 0.2, "a KPI that moves with the headline surprise loses most of its partial r", { r: occ.r, pr: occ.partialR });
  const tiny = computeDrivers({ tickers: [synthTicker("CCC", 5, 1, 1, 0)], benchmark: null, skipped: [] }, { measure: "yoy", minN: 6 }).rows;
  check(tiny.length === 0, "fewer prints than minN → no rows");
  const thin = computeDrivers({ tickers: [synthTicker("DDD", 8, 1, 1, 0)], benchmark: null, skipped: [] }, { measure: "yoy", minN: 6 }).rows;
  check(thin.length > 0 && thin.every((r) => r.thin), "8 prints → rows tagged thin");
}

console.log("4. pooled view — within-ticker z");
{
  const A = synthTicker("AAA", 20, 1.0, 1.0, 0), B = synthTicker("BBB", 20, 1.0, 5.0, 0), C = synthTicker("CCC", 20, 1.0, 0.2, 0);
  const inputs: DriverInputs = { tickers: [A, B, C], benchmark: null, skipped: [] };
  const res = computeDrivers(inputs, { measure: "yoy", pooled: true });
  const occ = res.rows.find((r) => r.concept === "occupancy")!;
  check(res.rows[0].concept === "occupancy" && occ.names === 3 && occ.n === 60 && occ.ticker === null, "pooled occupancy row: 3 names, 60 prints", { names: occ.names, n: occ.n });
  check(Math.abs((occ.slope ?? 0) - 1.0) < 0.3 && (occ.t ?? 0) > 5, "…slope per 1σ ≈ 1 despite 25× different KPI scales (within-ticker z)", { slope: occ.slope, t: occ.t });
  check(occ.obs.every((o) => Math.abs(o.z) < 4) && occ.partialR === null, "observations carry the z; no partial r in the pooled view");
  const sub = tickerRowsFor(inputs, "occupancy", "yoy");
  check(sub.length === 3 && sub.reduce((s, r) => s + r.n, 0) === occ.n && sub.every((r) => Math.abs((r.slope ?? 0) - 1) < 0.5), "per-ticker sub-rows sum to the pooled n and each recovers the slope", sub.map((r) => [r.ticker, r.n, r.slope?.toFixed(2)]));
  // a ticker with < 3 prints of the concept drops out of the pool
  const few = { ...synthTicker("EEE", 2, 1, 1, 0) };
  const res2 = computeDrivers({ tickers: [A, few], benchmark: null, skipped: [] }, { measure: "yoy", pooled: true });
  check(res2.rows.find((r) => r.concept === "occupancy")!.names === 1, "a name with < 3 prints does not join the pool");
  // excess reaction
  const F = synthTicker("FFF", 20, 1, 1, 0, { benchmark: true });
  const ex = computeDrivers({ tickers: [F], benchmark: "SPY", skipped: [] }, { measure: "yoy", excess: true }).rows[0];
  const raw = computeDrivers({ tickers: [F], benchmark: "SPY", skipped: [] }, { measure: "yoy", excess: false }).rows[0];
  check(ex.concept === "occupancy" && Math.abs((ex.intercept ?? 0) - (raw.intercept ?? 0) + 0.3) < 1e-6 && Math.abs((ex.slope ?? 0) - (raw.slope ?? 0)) < 1e-9, "excess reaction shifts the intercept by the benchmark's move, not the slope", { ex: ex.intercept, raw: raw.intercept });
  const noEx = computeDrivers({ tickers: [A], benchmark: null, skipped: [] }, { measure: "yoy", excess: true }).rows;
  check(noEx.length === 0, "excess requested without a benchmark → no observations");
}

console.log(failures ? `${failures} FAILURE(S)` : "all fundamental-driver tests passed");
process.exit(failures ? 1 : 0);
