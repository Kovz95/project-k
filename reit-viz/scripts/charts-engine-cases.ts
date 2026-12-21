// Every function Charts draws with through lib/engine/charts, at its usual settings and others (one-indicator-library-
// plan.md step 3). scripts/engine-charts.test.ts holds each call's lines on the parity fixture's bars to the numbers it
// gave when it last matched Charts' TypeScript (step 8 deleted the TypeScript, 2026-12-21).
import * as C from "@/lib/engine/charts";
import { candleMaOptions, MA_TYPES } from "@/lib/maEngine";
import type { OhlcBar } from "@/lib/indicators";
import type { TDMarker } from "@/lib/quantIndicators";
import { normalizeMacdSrConfig, type MacdSrConfig, type MacdSrOut } from "@/lib/macdSrLevels";
import type { HarsiAlertOptions } from "@/lib/harsiAlert";
import type { ResponseAnalogParams } from "@/lib/responseAnalog";
import type { TrendFrame } from "@/lib/trendTemplate";
import { computeBasesMtf as basesMtf } from "@/lib/bases";

export type Pt = { time: unknown; value: number };
export type Lines = Record<string, Pt[]>;
export interface ChartsCase {
  /** The call, as Charts makes it. */
  name: string;
  /** The catalog entry it draws (shared/indicatorCatalog.json). */
  entry: string;
  /** Reads the bars' highs, lows or volume, so a line's closes alone (o=h=l=c) aren't the same input. */
  candles?: true;
  run: (bars: OhlcBar[]) => Lines;
}

const pts = (bars: OhlcBar[]) => bars.map((b) => ({ time: b.time, value: b.close }));
const series = (bars: OhlcBar[], v: (number | null)[]): Pt[] =>
  bars.flatMap((b, i) => (v[i] != null && Number.isFinite(v[i]) ? [{ time: b.time, value: v[i] as number }] : []));

const maEntry: Record<string, string> = { SMA: "sma", EMA: "ema", WMA: "wma", HMA: "hma", DEMA: "dema", TEMA: "tema", KAMA: "kama", FRAMA: "frama", T3: "t3", ALMA: "alma", LSMA: "lsma", SLSMA: "slsma" };

const RESPONSE_DEFAULT: ResponseAnalogParams = { history: 500, reversal: 0, tol: 0.2, minAnalogs: 3 };
const RESPONSE_LINES = ["pctile", "ratio", "pricePct", "legMove", "legBars", "legDir", "analogs"] as const;

export const CHARTS_CASES: ChartsCase[] = [
  ...[5, 20, 50].flatMap((p) => [
    { name: `computeSMA(closes, ${p})`, entry: "sma", run: (b: OhlcBar[]) => ({ line: C.computeSMA(pts(b), p) }) },
    { name: `computeEMA(closes, ${p})`, entry: "ema", run: (b: OhlcBar[]) => ({ line: C.computeEMA(pts(b), p) }) },
    { name: `computeHMA(closes, ${p})`, entry: "hma", run: (b: OhlcBar[]) => ({ line: C.computeHMA(pts(b), p) }) },
  ]),
  ...MA_TYPES.flatMap((t) => [9, 21, 50].flatMap((p) => [
    { name: `computeMaByType(closes, ${p}, ${t})`, entry: maEntry[t], run: (b: OhlcBar[]) => ({ line: series(b, C.computeMaByType(b.map((x) => x.close), p, t)) }) },
    ...(t === "FRAMA" || t === "T3"
      ? [{ name: `computeMaByType(closes, ${p}, ${t}, candleMaOptions)`, entry: maEntry[t], candles: true as const,
          run: (b: OhlcBar[]) => ({ line: series(b, C.computeMaByType(b.map((x) => x.close), p, t, candleMaOptions(b.map((x) => x.high), b.map((x) => x.low)))) }) }]
      : []),
  ])),
  ...[14, 7, 2].map((p) => ({ name: `computeRSI(closes, ${p})`, entry: "rsi", run: (b: OhlcBar[]) => ({ line: C.computeRSI(pts(b), p) }) })),
  ...([[12, 26, 9], [8, 21, 5]] as const).map(([f, s, g]) => ({ name: `computeMACD(closes, ${f}, ${s}, ${g})`, entry: "macd", run: (b: OhlcBar[]) => C.computeMACD(pts(b), f, s, g) })),
  ...[12, 1, 25].map((p) => ({ name: `computeROC(closes, ${p})`, entry: "roc", run: (b: OhlcBar[]) => ({ line: C.computeROC(pts(b), p) }) })),
  ...([[14, 3], [5, 1]] as const).map(([k, d]) => ({ name: `computeStochastic(closes, ${k}, ${d})`, entry: "stoch", run: (b: OhlcBar[]) => C.computeStochastic(pts(b), k, d) })),
  ...([[14, 3, 3], [5, 3, 1], [9, 5, 2]] as const).map(([k, d, s]) => ({ name: `computeSlowStochastic(bars, ${k}, ${d}, ${s})`, entry: "stoch", candles: true as const, run: (b: OhlcBar[]) => C.computeSlowStochastic(b, k, d, s) })),
  ...([[14, 3], [9, 5]] as const).map(([k, d]) => ({ name: `stochLines(bars, ${k}, ${d})`, entry: "stoch", candles: true as const, run: (b: OhlcBar[]) => C.stochLines(b, k, d) })),
  ...[14, 7].map((p) => ({ name: `computeADX(bars, ${p})`, entry: "adx", candles: true as const, run: (b: OhlcBar[]) => C.computeADX(b, p) })),
  ...[20, 9].map((p) => ({ name: `computeCCI(bars, ${p})`, entry: "cci", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeCCI(b, p) }) })),
  ...[14, 30].map((p) => ({ name: `computeWilliamsR(bars, ${p})`, entry: "willr", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeWilliamsR(b, p) }) })),
  ...MA_TYPES.flatMap((t) => [0, 1].map((abs) => ({
    name: `computeMADistance(bars, 50, ${t}, ${abs})`, entry: "ma_distance", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeMADistance(b, 50, t, abs) }),
  }))),
  ...[{ s: "returns", l: 6, w: 63 }, { s: "returns", l: 1, w: 30 }, { s: "rsi", l: 6, w: 63 }, { s: "rsiChange", l: 2, w: 40 }].map(({ s, l, w }) => ({
    name: `computeRollingAutocorr(bars, ${s}, ${l}, ${w}, 14)`, entry: "autocorr", run: (b: OhlcBar[]) => ({ line: C.computeRollingAutocorr(b, s as any, l, w, 14) }),
  })),
  ...[13, 8].map((p) => ({ name: `computeDeMarker(bars, ${p})`, entry: "td_demarker", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeDeMarker(b, p) }) })),
  ...([[5, 0], [5, 1], [8, 1]] as const).map(([p, f]) => ({ name: `computeTDREI(bars, ${p}, ${f})`, entry: "td_rei", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeTDREI(b, p, f) }) })),
  ...[14, 21].map((p) => ({ name: `computeVortex(bars, ${p})`, entry: "vortex", candles: true as const, run: (b: OhlcBar[]) => C.computeVortex(b, p) })),
  ...[14, 30].map((p) => ({ name: `computeChoppiness(bars, ${p})`, entry: "choppiness", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeChoppiness(b, p) }) })),
  ...[28, 12].map((p) => ({ name: `computeVHF(bars, ${p})`, entry: "vhf", run: (b: OhlcBar[]) => ({ line: C.computeVHF(b, p) }) })),
  ...([[20, 2], [10, 1.5]] as const).map(([p, m]) => ({ name: `computeBollingerBands(closes, ${p}, ${m})`, entry: "bollinger", run: (b: OhlcBar[]) => C.computeBollingerBands(pts(b), p, m) })),
  ...[20, 50].map((p) => ({ name: `computeRollingMeanBands(closes, ${p})`, entry: "bollinger", run: (b: OhlcBar[]) => {
    const r = C.computeRollingMeanBands(pts(b), p);
    return { mean: r.mean, ...Object.fromEntries(r.bands.map((x) => [`band${x.mult}`, x.data])) };
  } })),
  ...[14, 5].map((p) => ({ name: `computeATR(closes, ${p})`, entry: "atr", run: (b: OhlcBar[]) => ({ line: C.computeATR(pts(b), p) }) })),
  ...[14, 5].map((p) => ({ name: `computeATRFromOHLC(bars, ${p})`, entry: "atr", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.computeATRFromOHLC(b, p) }) })),
  ...([[20, 2, 10], [10, 1.5, 14]] as const).map(([p, m, a]) => ({ name: `computeKeltner(bars, ${p}, ${m}, ${a})`, entry: "keltner", candles: true as const, run: (b: OhlcBar[]) => C.computeKeltner(b, p, m, a) })),
  ...[20, 55].map((p) => ({ name: `computeDonchian(bars, ${p})`, entry: "donchian", candles: true as const, run: (b: OhlcBar[]) => C.computeDonchian(b, p) })),
  ...([[20, 2], [10, 1.5]] as const).flatMap(([p, m]) => [
    { name: `computeBollingerPctB(bars, ${p}, ${m})`, entry: "bb_pctb", run: (b: OhlcBar[]) => ({ line: C.computeBollingerPctB(b, p, m) }) },
    { name: `computeBollingerBandwidth(bars, ${p}, ${m})`, entry: "bb_width", run: (b: OhlcBar[]) => ({ line: C.computeBollingerBandwidth(b, p, m) }) },
  ]),
  ...([[21, 252], [63, 252], [20, 52], [12, 12]] as const).map(([w, y]) => ({ name: `computeRealizedVol(bars, ${w}, ${y})`, entry: "hist_vol", run: (b: OhlcBar[]) => ({ line: C.computeRealizedVol(b, w, y) }) })),
  ...[252, 63].map((w) => ({ name: `computeRollingDrawdown(bars, ${w})`, entry: "drawdown", run: (b: OhlcBar[]) => ({ line: C.computeRollingDrawdown(b, w) }) })),
  ...[63, 20].flatMap((w) => [
    { name: `computeRollingZScore(bars, ${w})`, entry: "zscore", run: (b: OhlcBar[]) => ({ line: C.computeRollingZScore(b, w) }) },
    { name: `rollingZScoreOfSeries(closes, ${w})`, entry: "zscore", run: (b: OhlcBar[]) => ({ line: C.rollingZScoreOfSeries(pts(b), w) }) },
    { name: `computeRobustZScore(bars, ${w})`, entry: "robust_zscore", run: (b: OhlcBar[]) => ({ line: C.computeRobustZScore(b, w) }) },
    { name: `computeMinMaxNorm(bars, ${w})`, entry: "minmax", run: (b: OhlcBar[]) => ({ line: C.computeMinMaxNorm(b, w) }) },
    { name: `computeIqrPosition(bars, ${w})`, entry: "iqr_pos", run: (b: OhlcBar[]) => ({ line: C.computeIqrPosition(b, w) }) },
    { name: `computeRegResidual(bars, ${w})`, entry: "reg_resid", run: (b: OhlcBar[]) => ({ line: C.computeRegResidual(b, w) }) },
    { name: `computeRollingSkew(bars, ${w})`, entry: "skew", run: (b: OhlcBar[]) => ({ line: C.computeRollingSkew(b, w) }) },
    { name: `computeRollingKurtosis(bars, ${w})`, entry: "kurtosis", run: (b: OhlcBar[]) => ({ line: C.computeRollingKurtosis(b, w) }) },
    { name: `computeRegSlope(bars, ${w})`, entry: "reg_slope", run: (b: OhlcBar[]) => C.computeRegSlope(b, w) },
  ]),
  ...[252, 63].flatMap((w) => [
    { name: `computeRollingPercentile(bars, ${w})`, entry: "percent_rank", run: (b: OhlcBar[]) => ({ line: C.computeRollingPercentile(b, w) }) },
    { name: `rollingPercentileOfSeries(closes, ${w})`, entry: "percent_rank", run: (b: OhlcBar[]) => ({ line: C.rollingPercentileOfSeries(pts(b), w) }) },
  ]),
  ...([[63, 5], [20, 10]] as const).map(([w, c]) => ({ name: `computeWinsorizedZScore(bars, ${w}, ${c})`, entry: "winsor_zscore", run: (b: OhlcBar[]) => ({ line: C.computeWinsorizedZScore(b, w, c) }) })),
  ...[0.4, 1, 0.7, 0.1].map((d) => ({ name: `computeFracDiff(bars, ${d})`, entry: "frac_diff", run: (b: OhlcBar[]) => ({ line: C.computeFracDiff(b, d) }) })),
  ...([[63, 8], [20, 5]] as const).map(([w, n]) => ({ name: `computeRollingEntropy(bars, ${w}, ${n})`, entry: "entropy", run: (b: OhlcBar[]) => ({ line: C.computeRollingEntropy(b, w, n) }) })),
  ...([[63, 20], [26, 10]] as const).map(([w, p]) => ({ name: `computePersistence(bars, ${w}, ${p})`, entry: "persistence", run: (b: OhlcBar[]) => ({ line: C.computePersistence(b, w, p) }) })),
  ...([[63, 90, 10], [20, 75, 25]] as const).map(([w, h, l]) => ({ name: `computePctileDispersion(bars, ${w}, ${h}, ${l})`, entry: "pctl_disp", run: (b: OhlcBar[]) => ({ line: C.computePctileDispersion(b, w, h, l) }) })),
  ...([[63, 10], [26, 4]] as const).map(([w, l]) => ({ name: `computeRankRoc(bars, ${w}, ${l})`, entry: "rank_roc", run: (b: OhlcBar[]) => ({ line: C.computeRankRoc(b, w, l) }) })),
  ...[126, 40].map((w) => ({ name: `computeHalfLife(bars, ${w})`, entry: "half_life", run: (b: OhlcBar[]) => ({ line: C.computeHalfLife(b, w) }) })),
  ...[252, 60].map((w) => ({ name: `computeHurst(bars, ${w})`, entry: "hurst", run: (b: OhlcBar[]) => ({ line: C.computeHurst(b, w) }) })),
  ...[20, 10].map((p) => ({ name: `computeEfficiencyRatio(bars, ${p})`, entry: "eff_ratio", run: (b: OhlcBar[]) => ({ line: C.computeEfficiencyRatio(b, p) }) })),
  ...[1, 0].map((t) => ({ name: `computeTDST(bars, ${t})`, entry: "tdst", candles: true as const, run: (b: OhlcBar[]) => C.computeTDST(b, t) })),
  { name: "obvLine(bars)", entry: "obv", candles: true, run: (b) => ({ line: C.obvLine(b).line }) },
  ...[20, 10].map((p) => ({ name: `vwapLine(bars, ${p})`, entry: "vwap", candles: true as const, run: (b: OhlcBar[]) => ({ line: C.vwapLine(b, p).line }) })),
  // Step 3 part 2, batch A: the drawings with more than a plain line.
  ...[14, 25, 2].map((p) => ({ name: `computeAroon(bars, ${p})`, entry: "aroon", candles: true as const, run: (b: OhlcBar[]) => C.computeAroon(b, p) })),
  ...([[10, 3], [7, 2], [20, 1.5]] as const).map(([p, m]) => ({ name: `computeSupertrend(bars, ${p}, ${m})`, entry: "supertrend", candles: true as const, run: (b: OhlcBar[]) => sided(C.computeSupertrend(b, p, m)) })),
  ...([[0.02, 0.2], [0.03, 0.3], [0.01, 0.1]] as const).map(([a, m]) => ({ name: `computePSAR(bars, ${a}, ${m})`, entry: "psar", candles: true as const, run: (b: OhlcBar[]) => sided(C.computePSAR(b, a, m)) })),
  ...([[9, 26, 52, 26], [7, 22, 44, 22]] as const).map(([c, k, s, d]) => ({
    name: `computeIchimoku(bars, ${c}, ${k}, ${s}, ${d})`, entry: "ichimoku", candles: true as const,
    run: (b: OhlcBar[]) => { const r = C.computeIchimoku(b, c, k, s, d); return { conversion: r.conversion, base: r.base, leadA: r.leadA, leadB: r.leadB, lagging: r.lagging }; },
  })),
  ...([[20, 2, 1.5], [14, 2, 1], [30, 2.5, 2]] as const).map(([l, bb, kc]) => ({
    name: `computeTTMSqueeze(bars, ${l}, ${bb}, ${kc})`, entry: "ttm_squeeze", candles: true as const,
    run: (b: OhlcBar[]) => { const r = C.computeTTMSqueeze(b, l, bb, kc); return { mom: r.mom, on: r.mom.map((m, i) => ({ time: m.time, value: r.sqzOn[i] ? 1 : 0 })) }; },
  })),
  ...([
    [252, 80, 50, 20, "linear", undefined],
    [63, 90, 50, 10, "nearest", undefined],
    [126, 80, 50, 20, "linear", { srcType: "SMA", srcLen: 5, outType: "EMA", outLen: 3 }],
    [63, 75, 40, 25, "linear", { srcType: "EMA", srcLen: 10, outType: "WMA", outLen: 4 }],
    [63, 80, 50, 20, "nearest", { srcType: "RMA", srcLen: 5, outType: "SMA", outLen: 5 }],
    [63, 80, 50, 20, "linear", { srcType: "WMA", srcLen: 6, outType: "None", outLen: 3 }],
    [63, 80, 50, 20, "linear", { srcType: "HMA", srcLen: 5, outType: "None", outLen: 3 }],
    [63, 80, 50, 20, "linear", { srcType: "HMA", srcLen: 8, outType: "None", outLen: 3 }],
  ] as const).map(([w, h, m, l, meth, sm]) => ({
    name: `computePercentRankBands(bars, ${w}, ${h}, ${m}, ${l}, ${meth}${sm ? `, ${sm.srcType} ${sm.srcLen} / ${sm.outType} ${sm.outLen}` : ""})`, entry: "pctl_bands",
    run: (b: OhlcBar[]) => ({ ...C.computePercentRankBands(b, w, h, m, l, meth, sm) }) as Lines,
  })),
  ...([[1, 63], [6, 63], [5, 20]] as const).map(([l, w]) => ({ name: `rollingAutocorrOfSeries(closes, ${l}, ${w})`, entry: "autocorr", run: (b: OhlcBar[]) => ({ line: C.rollingAutocorrOfSeries(pts(b), l, w) }) })),
  // The MiniChart's OBV of a line, from its first value: the engine's starts at the first bar's volume (1 here), as Charts'
  // own OBV and TA-Lib's do, where the MiniChart's started at 0; the line is the same, one higher.
  { name: "computeOBV(closes), from its first value", entry: "obv", run: (b) => ({ line: fromFirst(C.computeOBV(pts(b))) }) },
  { name: "computeVWAP(closes)", entry: "anchored_vwap", run: (b) => ({ line: C.computeVWAP(pts(b)) }) },
  // Step 4: the research pages' arrays, each under the name and shape of the copy it replaced (lib/rsi, maEngine's
  // series, gap analysis' ATR, the oscillators' Stochastic and EWO, the Z-Score Optimizer's band position).
  ...[14, 2].map((p) => ({ name: `wilderRSI(closes, ${p})`, entry: "rsi", run: (b: OhlcBar[]) => ({ line: series(b, C.wilderRSI(b.map((x) => x.close), p)) }) })),
  ...([["smaSeries", "sma"], ["emaSeries", "ema"], ["wmaSeries", "wma"], ["hmaSeries", "hma"], ["demaSeries", "dema"], ["temaSeries", "tema"], ["kamaSeries", "kama"], ["lsmaSeries", "lsma"], ["slsmaSeries", "slsma"]] as const)
    .flatMap(([fn, entry]) => [9, 21].map((p) => ({ name: `${fn}(closes, ${p})`, entry, run: (b: OhlcBar[]) => ({ line: series(b, (C[fn] as (v: number[], n: number) => (number | null)[])(b.map((x) => x.close), p)) }) }))),
  { name: "t3Series(closes, 9)", entry: "t3", run: (b) => ({ line: series(b, C.t3Series(b.map((x) => x.close), 9)) }) },
  { name: "almaSeries(closes, 21, 0.85, 6)", entry: "alma", run: (b) => ({ line: series(b, C.almaSeries(b.map((x) => x.close), 21, 0.85, 6)) }) },
  { name: "framaSeries(highs, lows, 16)", entry: "frama", candles: true, run: (b) => ({ line: series(b, C.framaSeries(b.map((x) => x.high), b.map((x) => x.low), 16)) }) },
  ...[14, 5].map((p) => ({ name: `atrSeries(highs, lows, closes, ${p})`, entry: "atr", candles: true as const, run: (b: OhlcBar[]) => ({ line: series(b, C.atrSeries(b.map((x) => x.high), b.map((x) => x.low), b.map((x) => x.close), p)) }) })),
  ...([[14, 3, 1], [14, 3, 3], [5, 3, 2]] as const).map(([k, d, sl]) => ({
    name: `stochSeries(highs, lows, closes, ${k}, ${d}, ${sl})`, entry: "stoch", candles: true as const,
    run: (b: OhlcBar[]) => { const r = C.stochSeries(b.map((x) => x.high), b.map((x) => x.low), b.map((x) => x.close), k, d, sl); return { k: series(b, r.k), d: series(b, r.d) }; },
  })),
  ...([[5, 35], [3, 10]] as const).map(([f, sl]) => ({ name: `ewoSeries(highs, lows, ${f}, ${sl})`, entry: "ewo", candles: true as const, run: (b: OhlcBar[]) => ({ line: series(b, C.ewoSeries(b.map((x) => x.high), b.map((x) => x.low), f, sl)) }) })),
  ...([[63, 80, 20], [21, 90, 10]] as const).map(([w, hi, lo]) => ({ name: `computePctBandPosition(bars, ${w}, ${hi}, ${lo})`, entry: "pctl_bands", run: (b: OhlcBar[]) => ({ line: C.computePctBandPosition(b, w, hi, lo) }) })),
  // Batch B: TD's marks, MACD S/R's levels and oscillator, MA Slope.
  ...([[0, 0, 0, 0], [0, 0, 0, 1], [0, 1, 0, 0], [1, 0, 0, 1], [0, 0, 1, 0], [1, 0, 1, 0]] as const).map(([so, ag, co, de]) => ({
    name: `computeTDSequential(bars, ${so}, ${ag}, ${co}, ${de})`, entry: co ? "td_combo" : "td_sequential", candles: true as const,
    run: (b: OhlcBar[]) => tdLines(C.computeTDSequential(b, so, ag, co, de)),
  })),
  ...([
    {},
    { fast: 8, slow: 21, signal: 5, maxLevels: 5 },
    { breakRule: "close", maxLevels: 8 },
    { oscMa: "SMA", sigMa: "SMA", maxLevels: 10 },
    { swing: 3, maxLevels: 3 },
  ] as Partial<MacdSrConfig>[]).flatMap((cfg) => [
    { name: `computeMacdSr(bars, ${JSON.stringify(cfg)})`, entry: "macd_sr", candles: true as const, run: (b: OhlcBar[]) => srLines(b, C.computeMacdSr(srOf(b), cfg), "") },
    { name: `computeMacdSrMtf(bars, ${JSON.stringify(cfg)}, weekly + monthly)`, entry: "macd_sr", candles: true as const,
      run: (b: OhlcBar[]) => Object.assign({}, ...C.computeMacdSrMtf(b.map((x) => x.time), srOf(b), cfg, ["weekly", "monthly"]).map((o) => srLines(b, o, `${o.tf} `))) },
  ]),
  ...([{}, { fast: 5, slow: 35, signal: 5, oscMa: "SMA" }] as Partial<MacdSrConfig>[]).map((cfg) => ({
    name: `macdCrosses(closes, ${JSON.stringify(cfg)})`, entry: "macd_sr",
    run: (b: OhlcBar[]) => {
      const r = C.macdCrosses(b.map((x) => x.close), normalizeMacdSrConfig(cfg));
      return { macd: series(b, r.macd), signal: series(b, r.signal), cross: r.crosses.map((x) => ({ time: b[x.idx].time, value: x.dir === "up" ? 1 : -1 })) };
    },
  })),
  ...MA_TYPES.flatMap((t) => ([[50, 3], [20, 1]] as const).map(([p, l]) => ({
    name: `computeMaSlope(bars, ${t}, ${p}, ${l})`, entry: "ma_slope_curve", ...(t === "FRAMA" ? { candles: true as const } : {}),
    run: (b: OhlcBar[]) => ({ line: C.computeMaSlope(b, t, p, l) }),
  }))),
  // Batch C: Charts' HARSI (its RSI, Wilder's or simple, %K and %D), the alert version's candles, lines and flips,
  // Indicator Response on each input with its past legs, and the Trend Template on each frame.
  ...[
    { rsiLength: 14 },
    { rsiLength: 9, candleSmoothing: 3, rsiSmoothed: false, stochLength: 10, smoothK: 5, smoothD: 4, stochFit: 50 },
    { rsiLength: 21, stochLength: 21, smoothK: 1, smoothD: 1 },
    { rsiLength: 7, rsiSmoothed: false, stochLength: 30 },
  ].map((o) => ({
    name: `harsiCompute(closes, highs, lows, ${JSON.stringify(o)})`, entry: "harsi_charts", candles: true as const,
    run: (b: OhlcBar[]) => {
      const r = C.harsiCompute(b.map((x) => x.close), b.map((x) => x.high), b.map((x) => x.low), { candleLength: o.rsiLength, ...o });
      return { rsi: series(b, r.rsi), k: series(b, r.stochK), d: series(b, r.stochD) };
    },
  })),
  ...([
    { period: 14, smoothing: 1, maPeriod: 9, maType: "EMA" }, { period: 7, smoothing: 3, maPeriod: 20, maType: "SMA" },
    { period: 14, smoothing: 0, maPeriod: 16, maType: "HMA" }, { period: 10, smoothing: 2, maPeriod: 10, maType: "WMA" },
    { period: 21, smoothing: 1, maPeriod: 14, maType: "RMA" },
  ] as HarsiAlertOptions[]).map((o) => ({
    name: `harsiAlert(bars, ${JSON.stringify(o)})`, entry: "harsi_alert", candles: true as const,
    run: (b: OhlcBar[]) => {
      const h = C.harsiAlert(b, o);
      return Object.fromEntries((["open", "high", "low", "close", "rsi", "ma", "flip"] as const).map((k) => [k, series(b, h[k])]));
    },
  })),
  ...[0, 1, 2, 3, 4, 5, 6].flatMap((source) => ([[14, RESPONSE_DEFAULT], ...(source === 0 || source === 5 ? [[9, { history: 250, reversal: 0, tol: 0.3, minAnalogs: 5 }]] : [])] as [number, ResponseAnalogParams][]).map(([period, p]) => ({
    name: `responseAnalogLine(bars, ${source}, ${period}, ${JSON.stringify(p)}, *)`, entry: "ind_response", ...(source >= 1 && source <= 5 ? { candles: true as const } : {}),
    run: (b: OhlcBar[]) => Object.fromEntries(RESPONSE_LINES.map((k) => [k, series(b, C.responseAnalogLine(b, source, period, p, k))])),
  }))),
  ...[[0, 14], [1, 14], [5, 20]].flatMap(([source, period]) => [0, 120].map((ago) => ({
    name: `responseAnalogDetailOnBars(bars, ${source}, ${period}, ${JSON.stringify(RESPONSE_DEFAULT)}, ${ago} bars ago)`, entry: "ind_response", ...(source ? { candles: true as const } : {}),
    run: (b: OhlcBar[]) => legLines(b, C.responseAnalogDetailOnBars(b, source, period, RESPONSE_DEFAULT, b.length - 1 - ago)),
  }))),
  ...(["daily", "weekly", "monthly"] as TrendFrame[]).flatMap((frame) => [
    { aboveLowPct: 30, withinHighPct: 25, rsMin: 70, slopeMonths: 1 },
    { aboveLowPct: 25, withinHighPct: 15, rsMin: 70, slopeMonths: 2 },
  ].flatMap((p) => [true, false].map((hl) => ({
    name: `trendTemplateHistory(${hl ? "bars" : "closes"}, ${frame}, ${JSON.stringify(p)})`, entry: "trend_template", ...(hl ? { candles: true as const } : {}),
    run: (b: OhlcBar[]) => ({ count: series(b, C.trendTemplateHistory(b.map((x) => ({ time: String(x.time), close: x.close, ...(hl ? { high: x.high, low: x.low } : {}) })), frame, p)) }),
  })))),
  // Charts' own tools (step 8 part 2): stored while their TypeScript gave the same numbers.
  ...toolCases(),
  ...levelToolCases(),
  ...trendlineToolCases(),
];

/** Batch C: Fractal Trendlines and Trendlines v2, read as lines: a pivot, cross or break a point at its bar, a line's
 *  numbers at its older pivot's bar. */
function trendlineToolCases(): ChartsCase[] {
  const d = C;
  const put = (L: Lines, key: string, time: unknown, v: number | null | undefined) => (L[key] ??= []).push({ time, value: v == null ? -1 : v });
  const fbars = (b: OhlcBar[]) => b.map((x) => ({ time: String(x.time), high: x.high, low: x.low }));
  return [
    ...([[10, false], [5, false], [3, false], [10, true], [20, true]] as const).map(([n, mid]) => ({
      name: `computeFractalTrendlines(bars, ${n}${mid ? ", the middle bar's date" : ""})`, entry: "auto_trendlines", candles: true as const,
      run: (b: OhlcBar[]) => {
        const L: Lines = {};
        const fr = d.computeFractalTrendlines(fbars(b), n, mid ? String(b[b.length >> 1].time) : undefined);
        for (const p of fr.pivotHighs) put(L, "pivotHigh", p.time, p.value);
        for (const p of fr.pivotLows) put(L, "pivotLow", p.time, p.value);
        for (const l of [fr.resistance, fr.support]) {
          if (!l) continue;
          for (const [k, p] of l.points.entries()) put(L, `${l.kind} ${k}`, p.time, p.value);
          put(L, `${l.kind} slope`, l.pivots[0].time, l.slopePerBar);
        }
        if (fr.asOfTime) put(L, "asOf", fr.asOfTime, 1);
        return L;
      },
    })),
    ...[10, 4].map((n) => ({
      name: `fractalLineSeries(bars, ${n}, resistance and support)`, entry: "auto_trendlines", candles: true as const,
      run: (b: OhlcBar[]) => ({ resistance: series(b, d.fractalLineSeries(fbars(b), n, "resistance")), support: series(b, d.fractalLineSeries(fbars(b), n, "support")) }),
    })),
    ...[10, 8, 3].map((n) => ({
      name: `computeFractalCrosses(bars, ${n})`, entry: "auto_trendlines", candles: true as const,
      run: (b: OhlcBar[]) => {
        const L: Lines = {};
        for (const c of d.computeFractalCrosses(b, n)) put(L, c.kind, b[c.barIdx].time, c.price);
        return L;
      },
    })),
    ...([{}, { pivotPeriod: 5, pivotCount: 6, maxLines: 5 }, { pivotPeriod: 8, tolPct: 0.01 }, { pivotPeriod: 3, pivotCount: 2, maxLines: 1 }] as const).flatMap((cfg) => [true, false].map((hl) => ({
      name: `computeTvTrendlines(${hl ? "bars" : "closes"}, ${JSON.stringify(cfg)})`, entry: "trendlines_v2", ...(hl ? { candles: true as const } : {}),
      run: (b: OhlcBar[]) => {
        const L: Lines = {};
        const closes = b.map((x) => x.close);
        const tv = d.computeTvTrendlines(hl ? { closes, highs: b.map((x) => x.high), lows: b.map((x) => x.low) } : { closes }, cfg);
        for (const i of tv.pivotHighs) put(L, "pivotHigh", b[i].time, 1);
        for (const i of tv.pivotLows) put(L, "pivotLow", b[i].time, 1);
        const line = (key: string, time: unknown, l: import("@/lib/tvTrendlines").TvLine) => {
          for (const k of ["i1", "i2", "price1", "price2", "slope", "drawnAt"] as const) put(L, `${key} ${l.kind} ${k}`, time, l[k]);
        };
        for (const x of tv.breaks) line(`break ${x.direction}`, b[x.idx].time, x.line);
        for (const l of tv.lines) line("line", b[l.i1].time, l);
        return L;
      },
    }))),
  ];
}

/** Batch B: Fibonacci, Bases and Major Levels, read as lines: each reading a point at its bar (or a base's first bar). */
function levelToolCases(): ChartsCase[] {
  const d = C;
  const ohlc = (b: OhlcBar[]) => ({ dates: b.map((x) => String(x.time)), highs: b.map((x) => x.high), lows: b.map((x) => x.low), closes: b.map((x) => x.close) });
  const every = (b: OhlcBar[], k: number) => b.map((_, i) => i).filter((i) => i % k === k - 1 || i === b.length - 1);
  const put = (L: Lines, key: string, time: unknown, v: number | null | undefined) => (L[key] ??= []).push({ time, value: v == null ? -1 : v });
  const basesLines = (b: OhlcBar[], out: { bases: (import("@/lib/bases").PriceBase & { tf?: string })[]; events?: import("@/lib/bases").BaseEvent[] }) => {
    const L: Lines = {};
    for (const x of out.bases) {
      const t = b[x.startIdx].time;
      for (const k of ["startIdx", "endIdx", "confirmedIdx", "top", "bottom", "bars", "heightPct", "tightness", "failedBreaks"] as const) put(L, k, t, x[k]);
      put(L, "status", t, x.status === "open" ? 0 : x.status === "up" ? 1 : 2);
      put(L, "breakIdx", t, x.breakIdx);
      if (x.tf) put(L, "tf", t, ["hourly", "daily", "weekly", "monthly"].indexOf(x.tf));
    }
    for (const e of out.events ?? []) {
      const t = b[e.idx].time;
      put(L, "event", t, ["confirmed", "up", "down", "failed"].indexOf(e.kind));
      put(L, "eventStart", t, e.startIdx);
      put(L, "eventTop", t, e.top);
      put(L, "eventBottom", t, e.bottom);
    }
    return L;
  };
  return [
    ...[252, 60, 20].map((look) => ({
      name: `fibLevelsAt(bars, ${look}, every 10th bar)`, entry: "fib_levels", candles: true as const,
      run: (b: OhlcBar[]) => {
        const L: Lines = {};
        for (const [m, r] of d.fibLevelsAt(ohlc(b), look, every(b, 10))) {
          const t = b[m].time;
          put(L, "high", t, r.swing.swingHigh);
          put(L, "low", t, r.swing.swingLow);
          put(L, "highIdx", t, r.swing.highIdx);
          put(L, "lowIdx", t, r.swing.lowIdx);
          put(L, "up", t, r.swing.direction === "up" ? 1 : 0);
          put(L, "nearest", t, r.nearest);
          for (const l of r.levels) put(L, `${l.kind} ${l.ratio}`, t, l.price);
        }
        return L;
      },
    })),
    ...([{ minBars: 126 }, { minBars: 52 }, { minBars: 24, maxTightness: 0.6, maxHeightPct: 25 }, { minBars: 10, maxTightness: 0.37 }] as const).map((cfg) => ({
      name: `computeBases(closes, ${JSON.stringify(cfg)})`, entry: "bases",
      run: (b: OhlcBar[]) => basesLines(b, d.computeBases(b.map((x) => x.close), cfg)),
    })),
    ...([["daily", "weekly", "monthly"], ["weekly", "monthly"]] as const).map((tfs) => ({
      name: `computeBasesMtf(times, closes, ${tfs.join("+")}, minBars 60/26/12)`, entry: "bases",
      run: (b: OhlcBar[]) => basesLines(b, { bases: basesMtf(b.map((x) => String(x.time)), b.map((x) => x.close), [...tfs], { minBars: { daily: 60, weekly: 26, monthly: 12 } }) }),
    })),
    ...([{}, { minTurns: 1 }, { minTurns: 3, years: 2 }, { swingAtr: 3 }] as const).map((cfg) => ({
      name: `majorReadsAt(majorSeries(bars, ${JSON.stringify(cfg)}), every 20th bar)`, entry: "major_levels", candles: true as const,
      run: (b: OhlcBar[]) => {
        const L: Lines = {};
        const s = d.majorSeries({ times: b.map((x) => String(x.time)), highs: b.map((x) => x.high), lows: b.map((x) => x.low), closes: b.map((x) => x.close) }, cfg);
        const ms = every(b, 20);
        d.majorReadsAt(s, ms).forEach((r, k) => {
          if (!r) return;
          const t = b[ms[k]].time;
          put(L, "atr", t, r.atr);
          put(L, "support", t, r.support?.price);
          put(L, "resistance", t, r.resistance?.price);
          put(L, "supportAtr", t, r.support?.distAtr);
          put(L, "upDown", t, r.upDown);
          put(L, "levels", t, r.levels.length);
          for (const l of r.levels) {
            put(L, "price", t, l.price);
            put(L, "turns", t, l.turns.length);
            put(L, "firstTurn", t, l.turns[0]);
            put(L, "sources", t, l.sources.reduce((code, x, j) => code + (["turns", "recordHigh", "recordLow", "yearHigh", "yearLow", "baseTop", "baseBottom"].indexOf(x) + 1) * 8 ** j, 0));
          }
        });
        return L;
      },
    })),
  ];
}

function toolCases(): ChartsCase[] {
  const d = C;
  const tp = (b: OhlcBar[]) => b.map((x) => ({ time: String(x.time), value: x.close }));
  return [
    ...([[60, 2], [20, 1.5], [200, 3]] as const).map(([w, band]) => ({
      name: `computeKalmanTrend(closes, ${w}, ${band})`, entry: "kalman_charts",
      run: (b: OhlcBar[]) => d.computeKalmanTrend(tp(b), w, band) as unknown as Lines,
    })),
    ...([[0.5, 5, 100], [1, 3, 50], [0.3, 8, 200]] as const).map(([k, h, hl]) => ({
      name: `computeCusumChangePoints(closes, ${k}, ${h}, ${hl})`, entry: "cusum",
      run: (b: OhlcBar[]) => {
        const out: Lines = { meanUp: [], meanDown: [], volUp: [], volDown: [] };
        for (const cp of d.computeCusumChangePoints(tp(b), k, h, hl)) out[cp.kind].push({ time: cp.time, value: 1 });
        return out;
      },
    })),
    ...([undefined, { type: "SMA", period: 10 }, { type: "EMA", period: 10 }, { type: "WMA", period: 5 }, { type: "EMA", period: 1 }] as const).map((s) => ({
      name: `computeHeikinAshi(closes${s ? `, ${s.type} ${s.period}` : ""})`, entry: "heikin_ashi",
      run: (b: OhlcBar[]) => {
        const out: Lines = { open: [], high: [], low: [], close: [] };
        for (const c of d.computeHeikinAshi(pts(b), s ? { ...s } : undefined)) {
          out.open.push({ time: c.time, value: c.open });
          out.high.push({ time: c.time, value: c.high });
          out.low.push({ time: c.time, value: c.low });
          out.close.push({ time: c.time, value: c.close });
        }
        return out;
      },
    })),
    ...[252, 60, 1].map((m) => ({
      name: `ownHistoryDeciles(closes, ${m})`, entry: "harsi_mtf",
      run: (b: OhlcBar[]) => ({ decile: series(b, d.ownHistoryDeciles(b.map((x, i) => (i % 41 === 7 ? null : x.close)), m)) }),
    })),
  ];
}

/** Indicator Response's past legs as lines: the leg in progress (its direction at its pivot; its percentile, indicator
 *  move and price % at the bar) and each analog, keyed by its start: its length, its sample's distance, its indicator
 *  move and its price % to the sample and to its end. */
function legLines(b: OhlcBar[], d: ReturnType<typeof C.responseAnalogDetailOnBars>): Lines {
  if (!d) return {};
  const at = (i: number) => b[i].time;
  const L: Lines = { dir: [{ time: at(d.legStart), value: d.dir }] };
  const put = (k: string, time: unknown, v: number | null) => v != null && Number.isFinite(v) && (L[k] ??= []).push({ time, value: v });
  put("pctile", at(d.bar), d.pctile);
  put("move", at(d.bar), d.move);
  put("pricePct", at(d.bar), d.pricePct);
  for (const a of d.analogs) {
    put("length", at(a.start), a.end - a.start);
    put("sample", at(a.start), a.sample - a.start);
    put("indMove", at(a.start), a.indMove);
    put("respPct", at(a.start), a.respPct);
    put("fullPct", at(a.start), a.fullPct);
  }
  return L;
}

/** TD's marks as lines: each setup count (+ buy, − sell), whether each setup mark is perfected, each countdown count. */
function tdLines(m: TDMarker[]): Lines {
  const setups = m.filter((x) => x.phase === "setup"), counts = m.filter((x) => x.phase === "countdown");
  const signed = (x: TDMarker) => (x.side === "buy" ? x.count : -x.count);
  return {
    setup: setups.map((x) => ({ time: x.time, value: signed(x) })),
    perfected: setups.map((x) => ({ time: x.time, value: x.perfected ? 1 : 0 })),
    countdown: counts.map((x) => ({ time: x.time, value: signed(x) })),
  };
}

const srOf = (b: OhlcBar[]) => ({ highs: b.map((x) => x.high), lows: b.map((x) => x.low), closes: b.map((x) => x.close) });

/** A MACD S/R set as lines, each level keyed by the bar it was set on (one a bar): its price (S or R), how many bars
 *  back its anchor is, how many bars it stood (−1 still standing) and why it ended; the standing ones' order; each bar's
 *  breaks and the first listed; the MACD and signal (on the set's own bars) and the crosses. */
function srLines(b: OhlcBar[], o: MacdSrOut, prefix: string): Lines {
  const at = (i: number) => b[i].time;
  const ownBar = (j: number) => (o.htfBars ? o.htfBars[j].last : j);
  const L: Lines = {};
  const put = (k: string, time: unknown, value: number) => (L[prefix + k] ??= []).push({ time, value });
  o.history.forEach((l) => {
    put(l.side === "support" ? "S" : "R", at(l.createdIdx), l.price);
    put("anchor", at(l.createdIdx), l.createdIdx - l.anchorIdx);
    put("end", at(l.createdIdx), l.endIdx == null ? -1 : l.endIdx - l.createdIdx);
    put("why", at(l.createdIdx), l.endReason === "break" ? 1 : l.endReason === "evict" ? 2 : 0);
  });
  o.live.forEach((l, k) => put("live", at(l.createdIdx), k));
  const perBar = new Map<number, number[]>();
  o.breaks.forEach((x) => perBar.set(x.idx, [...(perBar.get(x.idx) ?? []), x.level.price]));
  for (const [i, prices] of perBar) {
    put("breaks", at(i), prices.length);
    put("break1", at(i), prices[0]);
  }
  o.macd.forEach((v, j) => Number.isFinite(v) && put("macd", at(ownBar(j)), v));
  o.signal.forEach((v, j) => Number.isFinite(v) && put("signal", at(ownBar(j)), v));
  o.crosses.forEach((x) => put("cross", at(x.idx), x.dir === "up" ? 1 : -1));
  return L;
}

/** A line whose points each carry a side, as two lines: the values, and the side (+1 / −1). */
function sided(p: { time: string; value: number; trend: number }[]): Lines {
  return { line: p.map((x) => ({ time: x.time, value: x.value })), trend: p.map((x) => ({ time: x.time, value: x.trend })) };
}
/** A line less its first value. */
function fromFirst(p: Pt[]): Pt[] {
  return p.length ? p.map((x) => ({ time: x.time, value: x.value - p[0].value })) : p;
}
