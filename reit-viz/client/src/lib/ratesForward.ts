// Rates Forward's maths and load (pages/RatesForward.tsx), moved as they stood so the connector's run
// (server/alerts/pageRuns.ts, research-rates-forward) reads what the page shows: the Treasury curve's forward path
// (bootstrapped from the spot tenors) today, 30 and 90 days back, the cuts it prices, the 10-year split into
// expectations and term premium, the 2s10s, and the convexity score now and over the last 10 years. Each of the page's
// readings is one function here (its useMemo's body); `ratesForwardReadings` gives them all, as the page computes them.
import { fetchFredSeries } from "@/lib/macroStatic";

// ── Constants ─────────────────────────────────────────────────────────────────

export const TENORS = [
  { id: "DGS1MO", years: 1 / 12, label: "1M" },
  { id: "DGS3MO", years: 0.25, label: "3M" },
  { id: "DGS6MO", years: 0.5, label: "6M" },
  { id: "DGS1", years: 1, label: "1Y" },
  { id: "DGS2", years: 2, label: "2Y" },
  { id: "DGS3", years: 3, label: "3Y" },
  { id: "DGS5", years: 5, label: "5Y" },
  { id: "DGS7", years: 7, label: "7Y" },
  { id: "DGS10", years: 10, label: "10Y" },
];

export const BASIS_POINTS_PER_CUT = 25;
export const FORWARD_APPROX_MULTIPLIER = 1.45;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface RateSeries { time: string; value: number }

export interface CurvePoint { years: number; forward: number; spot: number }

export interface ForwardScenarios {
  today: { date: string; curve: CurvePoint[] };
  d30: { date: string; curve: CurvePoint[] };
  d90: { date: string; curve: CurvePoint[] };
}

export interface TenorRate { tenor: { id: string; years: number; label: string }; rate: number }

export interface ConvexityComponent { label: string; score: number; reason: string }
export interface ConvexityScore {
  score: number;
  regime: string;
  components: ConvexityComponent[];
}

export interface ScoreStats {
  min: number; max: number; p25: number; p50: number; p75: number;
  today: number; percentile: number; points: number; startDate: string;
}

export interface CutImplied {
  cuts24: number;
  cuts12: number | null;
  drop24bp: number;
  drop12bp: number | null;
}

// ── Utility functions ─────────────────────────────────────────────────────────

export const fmtRate = (v: number | null | undefined, dp = 2) =>
  v == null || !isFinite(v) ? "—" : `${v.toFixed(dp)}%`;

export function lookupRate(series: RateSeries[], date: string): number | null {
  if (!series.length) return null;
  let lo = 0, hi = series.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].time <= date) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return idx >= 0 ? series[idx].value : null;
}

export function latestPoint(series: RateSeries[]): { value: number; time: string } | null {
  if (!series.length) return null;
  const last = series[series.length - 1];
  return { value: last.value, time: last.time };
}

export function subtractDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function change30d(series: RateSeries[], approx = true): number | null {
  if (!series.length) return null;
  const last = series[series.length - 1];
  const lookbackDate = subtractDays(last.time, Math.round((approx ? FORWARD_APPROX_MULTIPLIER : 1) * 30));
  const prev = lookupRate(series, lookbackDate);
  return prev == null ? null : last.value - prev;
}

export function getSpotRates(allSeries: Record<string, RateSeries[]>, date: string): TenorRate[] {
  return TENORS.map(t => ({
    tenor: t,
    rate: lookupRate(allSeries[t.id] ?? [], date) ?? NaN,
  })).filter(t => isFinite(t.rate));
}

export function bootstrapForwardCurve(spots: Array<{ years: number; rate: number }>, horizons: number[]): CurvePoint[] {
  if (spots.length < 2) return [];
  const sorted = [...spots].sort((a, b) => a.years - b.years);
  const maxYears = sorted[sorted.length - 1].years;
  const interp = (y: number) => {
    if (y <= sorted[0].years) return sorted[0].rate;
    if (y >= maxYears) return sorted[sorted.length - 1].rate;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i], b = sorted[i + 1];
      if (y >= a.years && y <= b.years) return a.rate + (b.rate - a.rate) * (y - a.years) / (b.years - a.years);
    }
    return sorted[sorted.length - 1].rate;
  };
  const halfYears = Math.max(2, Math.round(maxYears / 0.5));
  const nodes: number[] = [];
  for (let i = 1; i <= halfYears; i++) nodes.push(i * 0.5);
  const dfs: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const y = nodes[i];
    const g = interp(y) / 100;
    if (y <= 1 + 1e-9) { dfs.push(1 / (1 + g * y)); continue; }
    let sumDf = 0;
    for (let j = 0; j < i; j++) sumDf += dfs[j];
    const denom = 1 + g * 0.5;
    if (denom === 0) { dfs.push(dfs[i - 1] ?? 1); continue; }
    const df = (1 - g * 0.5 * sumDf) / denom;
    dfs.push(df > 1e-9 ? df : 1e-9);
  }
  const zeroCurve = dfs.map((df, i) => -Math.log(df) / nodes[i] * 100);
  const forwardFn = (y: number): number => {
    if (y < nodes[0]) {
      const g = interp(Math.max(y, 1 / 12)) / 100;
      const t = Math.max(y, 1 / 12);
      const df2 = 1 / (1 + g * t);
      return -Math.log(df2) / t * 100;
    }
    if (y >= nodes[nodes.length - 1]) return zeroCurve[zeroCurve.length - 1];
    for (let i = 0; i < nodes.length - 1; i++) {
      if (y >= nodes[i] && y <= nodes[i + 1]) {
        return zeroCurve[i] + (zeroCurve[i + 1] - zeroCurve[i]) * (y - nodes[i]) / (nodes[i + 1] - nodes[i]);
      }
    }
    return zeroCurve[zeroCurve.length - 1];
  };
  const dh = 1 / 12;
  return horizons.map(y => {
    const z = forwardFn(y);
    const zPlus = forwardFn(y + dh);
    const zMinus = forwardFn(Math.max(0.01, y - dh));
    const slope = (zPlus - zMinus) / (2 * dh);
    return { years: y, forward: z + y * slope, spot: z };
  });
}

export function computeConvexityScore(opts: {
  fwdCurve: CurvePoint[];
  spot3m: number | null;
  twoYearChange30d: number | null;
  termPremium: number | null;
  termPremiumChange30d: number | null;
  twoTenSpread: number | null;
  twoTenChange30d: number | null;
}): ConvexityScore {
  const { fwdCurve, spot3m, twoYearChange30d, termPremium, termPremiumChange30d, twoTenSpread, twoTenChange30d } = opts;
  let forwardScore = 0, forwardReason = "—";
  if (spot3m != null && fwdCurve.length) {
    const fwd12 = fwdCurve.find(p => Math.abs(p.years - 1) < 0.05)?.forward;
    const fwd24 = fwdCurve.find(p => Math.abs(p.years - 2) < 0.05)?.forward ?? fwd12 ?? null;
    if (fwd24 != null) {
      const cutsImplied = (spot3m - fwd24) * 100;
      forwardScore = Math.max(-100, Math.min(100, cutsImplied * 0.75));
      const cutsCount = cutsImplied / BASIS_POINTS_PER_CUT;
      forwardReason = `${cutsCount >= 0 ? "+" : ""}${cutsCount.toFixed(1)} cuts priced by 24m`;
    }
  }
  let dirScore = 0, dirReason = "—";
  if (twoYearChange30d != null) {
    dirScore = Math.max(-100, Math.min(100, -twoYearChange30d * 200));
    dirReason = `${twoYearChange30d >= 0 ? "+" : ""}${(twoYearChange30d * 100).toFixed(0)}bp over 30d`;
  }
  let tpScore = 0, tpReason = "—";
  if (termPremium != null && termPremiumChange30d != null) {
    const changeComponent = Math.max(-50, Math.min(60, termPremiumChange30d * 300));
    const levelComponent = Math.max(-30, Math.min(40, (termPremium - 0.5) * 80));
    tpScore = Math.max(-100, Math.min(100, changeComponent + levelComponent));
    tpReason = `TP ${fmtRate(termPremium)} (${termPremiumChange30d >= 0 ? "+" : ""}${(termPremiumChange30d * 100).toFixed(0)}bp 30d)`;
  }
  let slopeScore = 0, slopeReason = "—";
  if (twoTenSpread != null && twoTenChange30d != null) {
    const changeC = Math.max(-60, Math.min(60, twoTenChange30d * 300));
    const levelC = Math.max(-40, Math.min(40, twoTenSpread * 60));
    slopeScore = Math.max(-100, Math.min(100, changeC + levelC));
    slopeReason = `2s10s ${fmtRate(twoTenSpread)} (${twoTenChange30d >= 0 ? "+" : ""}${(twoTenChange30d * 100).toFixed(0)}bp 30d)`;
  }
  const composite = (forwardScore + dirScore + tpScore + slopeScore) / 4;
  const regime = composite >= 50 ? "Convexity Activated"
    : composite >= 20 ? "Convexity Building"
    : composite >= -20 ? "Mixed / Neutral"
    : composite >= -50 ? "Rates Risk-On"
    : "Convexity Suppressed";
  return {
    score: composite,
    regime,
    components: [
      { label: "Forward Path", score: forwardScore, reason: forwardReason },
      { label: "2Y Direction", score: dirScore, reason: dirReason },
      { label: "Term Premium", score: tpScore, reason: tpReason },
      { label: "2s10s Slope", score: slopeScore, reason: slopeReason },
    ],
  };
}

export interface RatesForwardData {
  allSeries: Record<string, RateSeries[]>;
  tpSeries: RateSeries[];
  expSeries: RateSeries[];
  fittedSeries: RateSeries[];
  vnqSeries: RateSeries[];
  twoTenSpread: RateSeries[];
}
export type ScoreFreq = "daily" | "weekly" | "monthly";

/** The page's load: each tenor, the 2- and 10-year, the 10-year's term premium, expectations and fitted yield
 *  (THREEFYTP10, THREEFY10, THREEFF10), VNQ, and the 2s10s spread on the days both have. */
export async function loadRatesForward(): Promise<RatesForwardData> {
  const [spotSeries, dgs2, dgs10, tp, exp, fitted, vnq] = await Promise.all([
    Promise.all(TENORS.map(t => fetchFredSeries(t.id))),
    fetchFredSeries("DGS2"),
    fetchFredSeries("DGS10"),
    fetchFredSeries("THREEFYTP10"),
    fetchFredSeries("THREEFY10"),
    fetchFredSeries("THREEFF10"),
    fetchFredSeries("VNQ").catch(() => [] as RateSeries[]),
  ]);
  const byId: Record<string, RateSeries[]> = {};
  TENORS.forEach((t, i) => { byId[t.id] = spotSeries[i]; });
  byId["DGS2"] = dgs2; byId["DGS10"] = dgs10;
  const dgs2Map = new Map(dgs2.map(p => [p.time, p.value]));
  const spread = dgs10.filter(p => dgs2Map.has(p.time)).map(p => ({
    time: p.time,
    value: +(p.value - dgs2Map.get(p.time)!).toFixed(4),
  }));
  return { allSeries: byId, tpSeries: tp, expSeries: exp, fittedSeries: fitted, vnqSeries: vnq, twoTenSpread: spread };
}

/** The newest day any tenor has. */
export function latestDateOf(allSeries: Record<string, RateSeries[]>): string | null {
  const dates: string[] = [];
  for (const series of Object.values(allSeries)) if (series?.length) dates.push(series[series.length - 1].time);
  return dates.length ? dates.sort()[dates.length - 1] : null;
}
/** The forward curve today, 30 and 90 days back. */
export function forwardScenariosOf(allSeries: Record<string, RateSeries[]>, latestDate: string | null): ForwardScenarios | null {
  if (!latestDate) return null;
  const horizons = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 7, 10];
  const buildCurve = (date: string) => {
    const spots = getSpotRates(allSeries, date).map(t => ({ years: t.tenor.years, rate: t.rate }));
    return bootstrapForwardCurve(spots, horizons);
  };
  return {
    today: { date: latestDate, curve: buildCurve(latestDate) },
    d30: { date: subtractDays(latestDate, 30), curve: buildCurve(subtractDays(latestDate, 30)) },
    d90: { date: subtractDays(latestDate, 90), curve: buildCurve(subtractDays(latestDate, 90)) },
  };
}
export function spot3mOf(allSeries: Record<string, RateSeries[]>): number | null {
  const s = allSeries["DGS3MO"];
  return s?.length ? s[s.length - 1].value : null;
}
/** The 2-year now and its 30- and 90-day change. */
export function twoYearInfoOf(allSeries: Record<string, RateSeries[]>) {
  const s = allSeries["DGS2"];
  if (!s?.length) return null;
  const last = s[s.length - 1];
  return { latest: last.value, time: last.time, d30: change30d(s), d90: (() => {
    const p = lookupRate(s, subtractDays(last.time, Math.round(FORWARD_APPROX_MULTIPLIER * 90)));
    return p == null ? null : last.value - p;
  })() };
}
/** The 10-year and its parts now: term premium, expectations, the fitted yield, and the 30-day changes. */
export function tenDecompInfoOf(tpSeries: RateSeries[], expSeries: RateSeries[], fittedSeries: RateSeries[], allSeries: Record<string, RateSeries[]>) {
  const tp = latestPoint(tpSeries);
  const exp = latestPoint(expSeries);
  const fitted = latestPoint(fittedSeries);
  const dgs10 = allSeries["DGS10"];
  const ten = dgs10?.length ? { value: dgs10[dgs10.length - 1].value, time: dgs10[dgs10.length - 1].time } : null;
  return { tp, exp, fitted, ten, tp30: change30d(tpSeries), exp30: change30d(expSeries) };
}
/** The 2s10s now and its 30- and 90-day change. */
export function twoTenInfoOf(twoTenSpread: RateSeries[]) {
  const last = latestPoint(twoTenSpread);
  if (!last) return null;
  return { latest: last.value, time: last.time, d30: change30d(twoTenSpread), d90: (() => {
    const p = lookupRate(twoTenSpread, subtractDays(last.time, Math.round(FORWARD_APPROX_MULTIPLIER * 90)));
    return p == null ? null : last.value - p;
  })() };
}
/** The convexity score now. */
export function convexityNowOf(forwardScenarios: ForwardScenarios | null, spot3m: number | null, twoYearInfo: ReturnType<typeof twoYearInfoOf>, tenDecompInfo: ReturnType<typeof tenDecompInfoOf>, twoTenInfo: ReturnType<typeof twoTenInfoOf>): ConvexityScore {
  return computeConvexityScore({
    fwdCurve: forwardScenarios?.today.curve ?? [],
    spot3m,
    twoYearChange30d: twoYearInfo?.d30 ?? null,
    termPremium: tenDecompInfo.tp?.value ?? null,
    termPremiumChange30d: tenDecompInfo.tp30,
    twoTenSpread: twoTenInfo?.latest ?? null,
    twoTenChange30d: twoTenInfo?.d30 ?? null,
  });
}
/** The score over the last 10 years, a day, the last day of each week or of each month. */
export function scoreHistoryOf(allSeries: Record<string, RateSeries[]>, expSeries: RateSeries[], tpSeries: RateSeries[], twoTenSpread: RateSeries[], scoreFreq: ScoreFreq): RateSeries[] {
  const dgs2 = allSeries["DGS2"] ?? [];
  const dgs3mo = allSeries["DGS3MO"] ?? [];
  if (!dgs2.length || !dgs3mo.length || !expSeries.length || !tpSeries.length || !twoTenSpread.length) return [];
  const dgs3moMap = new Map(dgs3mo.map(p => [p.time, p.value]));
  const tpMap = new Map(tpSeries.map(p => [p.time, p.value]));
  const ttMap = new Map(twoTenSpread.map(p => [p.time, p.value]));
  const horizons = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 7, 10];
  const cutoff = subtractDays(dgs2[dgs2.length - 1].time, 365 * 10);
  const inRange = dgs2.filter(p => p.time >= cutoff);
  const isoWeekKey = (t: string): string => {
    const d = new Date(t + "T00:00:00Z");
    const day = (d.getUTCDay() + 6) % 7; // Mon=0
    d.setUTCDate(d.getUTCDate() - day);
    return d.toISOString().slice(0, 10);
  };
  const periodKey = (t: string) => (scoreFreq === "monthly" ? t.slice(0, 7) : isoWeekKey(t));
  const sampled = scoreFreq === "daily"
    ? inRange
    : inRange.filter((p, i) => {
        const next = inRange[i + 1];
        return !next || periodKey(next.time) !== periodKey(p.time);
      });
  const results: RateSeries[] = [];
  for (const pt of sampled) {
    const d = pt.time;
    const sp3m = dgs3moMap.get(d);
    const tp = tpMap.get(d);
    const tt = ttMap.get(d);
    if (sp3m == null || tp == null || tt == null) continue;
    const spotRates = getSpotRates(allSeries, d);
    if (spotRates.length < 4) continue;
    const curve = bootstrapForwardCurve(spotRates.map(s => ({ years: s.tenor.years, rate: s.rate })), horizons);
    const prev30 = subtractDays(d, 30);
    const dgs2Prev = lookupRate(dgs2, prev30);
    const tpPrev = lookupRate(tpSeries, prev30);
    const ttPrev = lookupRate(twoTenSpread, prev30);
    const score = computeConvexityScore({
      fwdCurve: curve, spot3m: sp3m,
      twoYearChange30d: dgs2Prev == null ? null : pt.value - dgs2Prev,
      termPremium: tp,
      termPremiumChange30d: tpPrev == null ? null : tp - tpPrev,
      twoTenSpread: tt,
      twoTenChange30d: ttPrev == null ? null : tt - ttPrev,
    });
    results.push({ time: d, value: +score.score.toFixed(1) });
  }
  return results;
}
/** Where today's score stands in that history. */
export function scoreStatsOf(scoreHistory: RateSeries[]): ScoreStats | null {
  if (!scoreHistory.length) return null;
  const vals = scoreHistory.map(p => p.value);
  const sorted = [...vals].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const today = vals[vals.length - 1];
  const pctRank = vals.filter(v => v < today).length / vals.length * 100;
  return { min: sorted[0], max: sorted[sorted.length - 1], p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), today, percentile: pctRank, points: vals.length, startDate: scoreHistory[0].time };
}
/** The cuts the forward curve prices over 12 and 24 months, from the 3-month bill. */
export function cutImpliedOf(forwardScenarios: ForwardScenarios | null, spot3m: number | null): CutImplied | null {
  if (!forwardScenarios || spot3m == null) return null;
  const fwd24 = forwardScenarios.today.curve.find(p => Math.abs(p.years - 2) < 0.05)?.forward;
  if (fwd24 == null) return null;
  const fwd12 = forwardScenarios.today.curve.find(p => Math.abs(p.years - 1) < 0.05)?.forward ?? null;
  const drop24 = (spot3m - fwd24) * 100;
  const drop12 = fwd12 != null ? (spot3m - fwd12) * 100 : null;
  return { cuts24: drop24 / BASIS_POINTS_PER_CUT, cuts12: drop12 != null ? drop12 / BASIS_POINTS_PER_CUT : null, drop24bp: drop24, drop12bp: drop12 };
}

/** Every reading the page shows, as it computes them. */
export function ratesForwardReadings(d: RatesForwardData, scoreFreq: ScoreFreq) {
  const { allSeries, tpSeries, expSeries, fittedSeries, twoTenSpread } = d;
  const latestDate = latestDateOf(allSeries);
  const forwardScenarios = forwardScenariosOf(allSeries, latestDate);
  const spot3m = spot3mOf(allSeries);
  const twoYearInfo = twoYearInfoOf(allSeries);
  const tenDecompInfo = tenDecompInfoOf(tpSeries, expSeries, fittedSeries, allSeries);
  const twoTenInfo = twoTenInfoOf(twoTenSpread);
  const convexityScore = convexityNowOf(forwardScenarios, spot3m, twoYearInfo, tenDecompInfo, twoTenInfo);
  const scoreHistory = scoreHistoryOf(allSeries, expSeries, tpSeries, twoTenSpread, scoreFreq);
  const scoreStats = scoreStatsOf(scoreHistory);
  const cutImplied = cutImpliedOf(forwardScenarios, spot3m);
  return { latestDate, forwardScenarios, spot3m, twoYearInfo, tenDecompInfo, twoTenInfo, convexityScore, scoreHistory, scoreStats, cutImplied };
}
