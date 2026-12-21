// Regression checks for the MA Slope + Auto Trendline calculation fixes
// (docs/plain-english-headers-plan.md §4b #4, #5, #15):
//   MA Slope (lib/maSlopeSweep.evalConfig)
//     a. "t" is the t of the EDGE, signed to the trade side (short with
//        below-normal returns → positive t), not the raw mean vs 0.
//     b. With holdout on, % up / Avg return come from the same (train) window
//        as Edge, t and Score.
//     c. "Events (trade side)" = the n Score's shrink and the min-event bar use.
//   Auto Trendline (lib/autoTrendlineEngine.atlRowsFromBars)
//     a. Avg / median return are signed to the trade (short: −raw).
//     b. Horizons are DAILY trading days in every timeframe (headers say so).
//     c. nUsed[h] = crosses with a full forward window = the stats' sample.
// Run: npx tsx scripts/test-logic-fixes-maslope-autotrend.ts
import { evalConfig, statsAt, tStatOf } from "../client/src/lib/maSlopeSweep";
import { defaultMaSlopeParams } from "../client/src/lib/maSlope";
import type { SlopeSeriesData } from "../client/src/lib/maSlopeData";
import { atlRowsFromBars, normalizeAtlRow, signalsUsed, atlHeader, atlHelp, atlColumns, HORIZONS, ALL_CROSS_KINDS, type BacktestRow } from "../client/src/lib/autoTrendlineEngine";
import { computeFractalCrosses } from "../client/src/lib/fractalTrendlines";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { msHelp } from "../client/src/lib/maSlopeColumns";
import { engineOnNode } from "../server/engine";

// The Auto-Trendline backtest's crosses are the engine's (one-indicator-library step 8 part 2 batch C).
await engineOnNode();

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number, b: number, tol = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

// Synthetic business-day calendar + price path.
function mkSeries(n: number, seed: number, f: (i: number, rnd: () => number) => number) {
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  const dates: string[] = []; const closes: number[] = [];
  let d = Date.UTC(2005, 0, 3); let p = 100;
  while (dates.length < n) {
    const wd = new Date(d).getUTCDay();
    if (wd !== 0 && wd !== 6) { p *= Math.exp(f(dates.length, rnd)); dates.push(new Date(d).toISOString().slice(0, 10)); closes.push(p); }
    d += 86400000;
  }
  return { dates, closes, highs: closes.map((c) => c * 1.004), lows: closes.map((c) => c * 0.996) };
}

// ── MA Slope ────────────────────────────────────────────────────────────────
{
  // Cyclical path with a downward drift: down flips precede falls.
  const bars = mkSeries(3000, 5, (i, r) => -0.0002 + 0.012 * Math.cos(i / 40) / 40 * 3 + r() * 0.02);
  const data: SlopeSeriesData = { freq: "daily", keys: bars.dates, closes: bars.closes, highs: bars.highs, lows: bars.lows, dailyDates: bars.dates };
  const H = 21;
  const configs = [10, 20, 30, 50, 80].flatMap((p) => (["EMA", "SMA"] as const).map((t) => defaultMaSlopeParams(t, p)));

  // (a) t is edge-t, signed to the side — full window so it can be checked exactly.
  let downRows = 0, oldSignWrong = 0, exact = 0, total = 0, signOk = 0;
  for (const p of configs) {
    const ev = evalConfig(data, p, H, 5, 0);
    const s = statsAt(ev.side === "up" ? ev.upStudy : ev.downStudy, H);
    if (!s || !Number.isFinite(ev.tStat)) continue;
    total++;
    if (near(ev.tStat, ev.edge / (s.std / Math.sqrt(s.count)))) exact++;
    if (sgn(ev.tStat) === sgn(ev.edge)) signOk++;
    if (ev.side === "down") { downRows++; if (sgn(tStatOf(s)) !== sgn(ev.tStat)) oldSignWrong++; }
    // (b)/(c) without holdout: rank stats = whole-history study at H.
    if (!(ev.rankWindow === "full" && ev.rankN === s.count && near(ev.rankPUp, s.pUp) && near(ev.rankMean, s.mean))) {
      check(`full-window rank stats match the side study (${p.maType}${p.period})`, false, `${ev.rankN} vs ${s.count}`);
    }
  }
  check("MA Slope t = edge ÷ (std/√n) on every config", total > 0 && exact === total, `${exact}/${total}`);
  check("MA Slope t has the sign of the (trade-signed) edge", total > 0 && signOk === total, `${signOk}/${total}`);
  check("synthetic set has SHORT↓ rows", downRows > 0, `${downRows} down rows`);
  check("old raw-mean t had the opposite sign on some SHORT↓ rows (bug reproduced)", oldSignWrong > 0, `${oldSignWrong}/${downRows}`);

  // Hand-built SHORT case: below-normal returns after down flips → positive t.
  {
    const ev = configs.map((p) => evalConfig(data, p, H, 5, 0)).find((e) => e.side === "down" && e.edge > 0 && Number.isFinite(e.tStat));
    check("a SHORT↓ with a positive edge gets a positive t", !!ev && ev.tStat > 0, ev ? `edge ${ev.edge.toFixed(2)} t ${ev.tStat.toFixed(2)}` : "none");
  }

  // (b)/(c) with holdout: every stat shares the train window.
  let hoRows = 0, sameN = 0, scoreOk = 0, differsFromFull = 0, nDiffersFromFullCount = 0;
  for (const p of configs) {
    const ev = evalConfig(data, p, H, 5, 0.3);
    if (!ev.holdout) continue;
    hoRows++;
    if (ev.rankWindow === "train" && ev.rankN === ev.holdout.trainN) sameN++;
    const expScore = !ev.insufficient && Number.isFinite(ev.edge) ? ev.edge * Math.sqrt(Math.min(ev.rankN, 40) / 40) : NaN;
    if ((Number.isNaN(expScore) && Number.isNaN(ev.score)) || near(ev.score, expScore)) scoreOk++;
    const full = statsAt(ev.side === "up" ? ev.upStudy : ev.downStudy, H);
    if (full && !near(full.mean, ev.rankMean)) differsFromFull++;
    if (ev.rankN !== (ev.side === "up" ? ev.nUp : ev.nDown)) nDiffersFromFullCount++;
    if (ev.insufficient !== ev.rankN < 5) check(`min-event bar uses rankN (${p.maType}${p.period})`, false);
  }
  check("holdout: rankWindow=train and rankN = train n on every config", hoRows > 0 && sameN === hoRows, `${sameN}/${hoRows}`);
  check("holdout: Score shrink uses the displayed Events n", hoRows > 0 && scoreOk === hoRows, `${scoreOk}/${hoRows}`);
  check("holdout: Avg return now differs from the whole-history value (train window)", differsFromFull > 0, `${differsFromFull}/${hoRows}`);
  check("holdout: Events n differs from the whole-history flip count", nDiffersFromFullCount > 0, `${nDiffersFromFullCount}/${hoRows}`);

  // Hovers name the window and the signed t.
  const hTrain = msHelp("mean", { h: "1M", holdout: true });
  const hFull = msHelp("hit", { h: "1M", holdout: false });
  const hT = msHelp("t", { h: "1M", holdout: false });
  check("MA Slope Avg return hover names the train window when holdout is on", /Train window only/.test(hTrain.does ?? ""), hTrain.does);
  check("MA Slope % up hover names the whole history when holdout is off", /Whole history/.test(hFull.does ?? ""), hFull.does);
  check("MA Slope t hover says signed to the trade side", /signed to the trade side/.test(hT.does ?? "") && !/Not signed/.test(hT.read ?? ""), hT.does);
}

// ── Auto Trendline ──────────────────────────────────────────────────────────
{
  const bars = mkSeries(2600, 9, (i, r) => 0.0001 + r() * 0.03);
  const st = { minBars: 100, nValues: [5, 10], minSignals: 1, enabledKinds: [...ALL_CROSS_KINDS], timeframe: "daily", scopeMode: "single", inputSelection: {} };
  const res = atlRowsFromBars({ ticker: "SYN" }, bars, st);
  const rows: BacktestRow[] = "rows" in res ? res.rows : [];
  check("Auto Trendline produced long and short rows", rows.some((r) => r.direction === "long") && rows.some((r) => r.direction === "short"), `${rows.length} rows`);

  // Recompute raw stats from the crosses directly.
  const candles = bars.closes.map((c, i) => ({ high: bars.highs[i], low: bars.lows[i], close: c }));
  let signedOk = 0, nOk = 0, checked = 0, shortsGood = 0, openWindow = 0;
  for (const r of rows) {
    const cr = computeFractalCrosses(candles, r.n).filter((c) => c.kind === r.kind);
    if (cr.length !== r.count) { check(`count = all crosses (${r.n} ${r.kind})`, false, `${r.count} vs ${cr.length}`); continue; }
    for (const h of HORIZONS) {
      const rets = cr.map((c) => c.barIdx + h.days < bars.closes.length ? bars.closes[c.barIdx + h.days] / bars.closes[c.barIdx] - 1 : null).filter((x): x is number => x != null);
      if (!rets.length) continue;
      checked++;
      const raw = rets.reduce((a, b) => a + b, 0) / rets.length;
      const want = r.direction === "short" ? -raw : raw;
      if (near(r.avgReturn[h.label], want)) signedOk++;
      if (r.nUsed[h.label] === rets.length) nOk++;
      if (r.nUsed[h.label] < r.count) openWindow++;
      // A short whose price fell is a good outcome: positive avg when hit > 50%-ish and raw < 0.
      if (r.direction === "short" && raw < 0 && r.avgReturn[h.label] > 0) shortsGood++;
    }
  }
  check("Auto Trendline avg return is trade-signed (short = −raw)", checked > 0 && signedOk === checked, `${signedOk}/${checked}`);
  check("short rows where price fell show a POSITIVE avg", shortsGood > 0, `${shortsGood}`);
  check("nUsed[h] = crosses with a full forward window", checked > 0 && nOk === checked, `${nOk}/${checked}`);
  check("some recent crosses are excluded from the stats (nUsed < count)", openWindow > 0, `${openWindow}`);
  {
    const r = rows.find((x) => x.nUsed["6M"] < x.count);
    const col = atlColumns("6M").find((c) => c.key === "count")!;
    check("Signals column (filter/sort value) is the stats' sample at the primary horizon", !!r && col.get(r) === r.nUsed["6M"] && signalsUsed(r, "6M") === r.nUsed["6M"], r ? `${r.nUsed["6M"]} / ${r.count}` : "none");
  }

  // (b) weekly detection: horizons are daily trading days after the weekly bar's last daily close.
  const wk = atlRowsFromBars({ ticker: "SYN" }, bars, { ...st, timeframe: "weekly", nValues: [3] });
  const wRows: BacktestRow[] = "rows" in wk ? wk.rows : [];
  const ds = weeklyDownsample({ dates: bars.dates, closes: bars.closes, adjCloses: bars.closes, highs: bars.highs, lows: bars.lows }, "weekly");
  const wc = ds.closes.map((c: number, i: number) => ({ high: ds.highs[i] ?? c, low: ds.lows[i] ?? c, close: c }));
  let wOk = 0, wN = 0;
  for (const r of wRows) {
    const cr = computeFractalCrosses(wc, r.n).filter((c) => c.kind === r.kind);
    const rets = cr.map((c) => { const di = ds.dailyIndexMap[c.barIdx]; return di + 21 < bars.closes.length ? bars.closes[di + 21] / bars.closes[di] - 1 : null; }).filter((x): x is number => x != null);
    if (!rets.length) continue;
    wN++;
    const raw = rets.reduce((a, b) => a + b, 0) / rets.length;
    if (near(r.avgReturn["1M"], r.direction === "short" ? -raw : raw) && r.nUsed["1M"] === rets.length) wOk++;
  }
  check("weekly mode: 1M = 21 DAILY trading days after the weekly close", wN > 0 && wOk === wN, `${wOk}/${wN}`);
  check("headers say trading days", /\(21d\)/.test(atlHeader("hitRate", "1M")) && /\(21d\)/.test(atlHeader("avgReturn", "1M")) && /^1M \(21d\)/.test(atlHeader("horizon_1M", "1M")),
    `${atlHeader("hitRate", "1M")} | ${atlHeader("avgReturn", "1M")} | ${atlHeader("horizon_1M", "1M")}`);
  check("avg hover says signed to the trade, horizons in trading days", /signed to the trade/.test(atlHelp("avgReturn", "1M").does ?? "") && /trading days/.test(atlHelp("avgReturn", "1M").note ?? ""));
  check("persisted horizon keys unchanged", HORIZONS.map((h) => h.label).join(",") === "1W,2W,1M,2M,3M,6M" && atlColumns("1M").some((c) => c.key === "horizon_1M"));

  // Legacy persisted rows (raw returns, no nUsed) are normalized on load.
  const legacy = { ticker: "X", name: "X", n: 5, kind: "cross_below_lower", direction: "short", count: 7, hitRate: { "1M": 0.6 }, avgReturn: { "1M": -0.02 }, medReturn: { "1M": -0.01 }, lastSignalBarIdx: 1, lastSignalDate: "", barsSinceLast: 0 } as unknown as BacktestRow;
  const norm = normalizeAtlRow(legacy);
  check("legacy short row: avg flipped to trade-signed, nUsed falls back to count", near(norm.avgReturn["1M"], 0.02) && near(norm.medReturn["1M"], 0.01) && norm.nUsed["1M"] === 7);
  check("fresh rows pass through normalizeAtlRow untouched", rows.length > 0 && normalizeAtlRow(rows[0]) === rows[0]);
}

console.log(fails ? `\n${fails} FAILED` : "\nall ok");
process.exit(fails ? 1 : 0);
