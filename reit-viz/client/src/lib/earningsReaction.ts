// Earnings reaction engine — "how has this name moved after a print like this
// one?" (docs/earnings-reaction-plan.md §2). Pure functions over a daily
// series + the name's earnings prints; one loader that assembles the inputs.
//
// Reaction bar rule (the correctness item the Study family's Earnings
// condition gets wrong for after-close reporters): BMO → the report date's
// bar, AMC → the next trading bar, unknown timing → the ticker's majority of
// known timings, else the bar of {D, D+1} with the larger |close-to-close
// move| (flagged "inferred").
//
// Returns are close-to-close on ADJUSTED closes (prior close → reaction close,
// reaction close → +h); the open gap uses raw open vs. raw prior close so old
// prints aren't skewed by the adjustment factor.

import { computeHorizonStats, type HorizonStats } from "@/lib/eventStudy";
import { fetchDailyAnySymbol } from "@/lib/mtfData";
import { getTickerEvents } from "@/lib/dataService";
import { API_BASE } from "@/lib/queryClient";
import { fetchMetricSeries, type MetricSeriesPoint } from "@/lib/fetchMetricSeries";
import { detectFyRolls, fyRollsFromDates, type RollInfo } from "@/lib/attribution";

export const EARNINGS_HORIZONS = [1, 3, 5, 7, 10, 14, 20, 30, 60] as const;

// ── Surprise ─────────────────────────────────────────────────────────────────
// The Bloomberg / FactSet workbooks carry CONSENSUS (FY1 / FY2 for many
// metrics) but no reported quarterly actuals, so the workbook-based surprise
// is the Street's revision across the print: the FY1 consensus for the chosen
// metric `bars` trading days after the reaction bar vs. the bar before it,
// chain-linked across the fiscal-year roll (a Q4 print rolls FY1 to the next
// year the same day — the comparison is always the same fiscal year, so the
// FY1→FY2 growth spread never reads as a "raise"). "fmp" keeps FMP's GAAP EPS
// actual-vs-estimate beat as the basis.
export type SurpriseBasis = "revision" | "fmp";
export const SURPRISE_BARS = [1, 3, 5, 10] as const;
export interface SurpriseMetricDef { key: string; label: string; fy1: string; fy2: string }
/** Every consensus pair the workbooks carry (a name without the series → null surprise). */
export const SURPRISE_METRICS: SurpriseMetricDef[] = [
  { key: "auto", label: "Company default (FFO for REITs, else EPS)", fy1: "EPS FY1 (Default)", fy2: "EPS (Default)" },
  { key: "FFO", label: "FFO / share", fy1: "FFO FY1", fy2: "FFO FY2" },
  { key: "AFFO", label: "AFFO / share", fy1: "AFFO FY1", fy2: "AFFO FY2" },
  { key: "EPS", label: "EPS", fy1: "EPS FY1", fy2: "EPS FY2" },
  { key: "EPRA", label: "EPRA EPS", fy1: "EPRA Earnings per share (consensus FY1)", fy2: "EPRA Earnings per share (consensus FY2)" },
  { key: "Sales", label: "Revenue", fy1: "Sales FY1", fy2: "Sales FY2" },
  { key: "EBITDA", label: "EBITDA", fy1: "EBITDA FY1", fy2: "EBITDA FY2" },
  { key: "OpInc", label: "Operating income", fy1: "Operating Income (consensus FY1)", fy2: "Operating Income (consensus FY2)" },
  { key: "FCF", label: "Free cash flow", fy1: "Free cash flow (consensus FY1)", fy2: "Free cash flow (consensus FY2)" },
  { key: "DPS", label: "Dividend / share", fy1: "Dividend per share (consensus FY1)", fy2: "Dividend per share (consensus FY2)" },
  { key: "NAV", label: "NAV / share", fy1: "NAV per share (consensus FY1)", fy2: "NAV per share (consensus FY2)" },
  { key: "BV", label: "Book value", fy1: "Book value (consensus FY1)", fy2: "Book value (consensus FY2)" },
];
export interface SurpriseConfig { basis: SurpriseBasis; metric: string; bars: number }
export const DEFAULT_SURPRISE: SurpriseConfig = { basis: "revision", metric: "FFO", bars: 3 };
export const surpriseMetricDef = (key: string): SurpriseMetricDef | undefined => SURPRISE_METRICS.find((m) => m.key === key);
/** Cache / spec key of a surprise config. */
export const surpriseKey = (c?: SurpriseConfig | null): string => {
  const s = { ...DEFAULT_SURPRISE, ...(c ?? {}) };
  return s.basis === "fmp" ? "fmp" : `rev|${s.metric}|${s.bars}`;
};
/** Short label for table headers / alert text. */
export function surpriseLabel(c?: SurpriseConfig | null): string {
  const s = { ...DEFAULT_SURPRISE, ...(c ?? {}) };
  if (s.basis === "fmp") return "EPS beat (FMP)";
  const d = surpriseMetricDef(s.metric);
  return `${d ? (d.key === "auto" ? "Default" : d.label) : s.metric} FY1 revision +${s.bars}d`;
}
export const RUNUP_WINDOWS = [5, 10, 20] as const;
export type RunUpBars = (typeof RUNUP_WINDOWS)[number];
export type ReportTiming = "bmo" | "amc" | "unknown";

export interface EarningsHistoryRow {
  date: string;
  time: "bmo" | "amc" | "" | null;
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
}

export interface PrintEvent {
  ticker: string;
  reportDate: string;
  timing: ReportTiming;
  /** Timing came from the majority / larger-move fallback, not the feed. */
  timingInferred: boolean;
  reactionIdx: number;
  reactionDate: string;
  /** Prior close → reaction close, %. */
  reactionRet: number;
  /** Prior close → reaction open, % (null without opens). */
  gapRet: number | null;
  /** close[r-1] vs close[r-1-k], % — the run-up INTO the print. */
  runUp: Record<RunUpBars, number | null>;
  /** Reaction close → close[r+h], % (null when the series ends first). */
  fwd: Record<number, number | null>;
  /** Cumulative % path from the reaction close, day 0..maxH (NaN past the end). */
  path: number[];
  epsSurprisePct: number | null;
  revSurprisePct: number | null;
  epsActual: number | null;
  epsEstimated: number | null;
  /** Surprise on the configured basis (SurpriseConfig), %; null when unknown. */
  surprisePct: number | null;
  /** Revision basis: bars after the reaction bar actually measured (< the
   *  config when the consensus series ends first — a print a day or two old). */
  surpriseBars: number | null;
  /** Revision basis: the consensus before / after (roll-adjusted). */
  surprisePre: number | null;
  surprisePost: number | null;
}

export interface PrintInputs {
  ticker: string;
  dates: string[];
  /** Adjusted closes (returns). */
  closes: number[];
  /** Raw closes + opens (gap); optional. */
  rawCloses?: number[];
  opens?: number[];
  prints: Array<{ date: string; time: "bmo" | "amc" | "" | null; epsActual?: number | null; epsEstimated?: number | null; revenueActual?: number | null; revenueEstimated?: number | null }>;
  horizons?: readonly number[];
  /** Roll-adjusted FY1 consensus aligned to `dates` (null = no value that
   *  day) + how many bars after the reaction bar to measure the revision. */
  consensus?: { values: Array<number | null>; bars: number } | null;
  /** Which basis fills `surprisePct` (default: revision when `consensus` is given, else FMP). */
  surpriseBasis?: SurpriseBasis;
}

export interface MatchFilter {
  /** Reaction-day return band, % (inclusive). */
  reaction?: { lo: number; hi: number } | null;
  runUp?: { bars: RunUpBars; lo: number; hi: number } | null;
  /** Drift after the print measured at `bars` (uses fwd[bars]). */
  drift?: { bars: number; lo: number; hi: number } | null;
  surprise?: "any" | "beat" | "miss";
  /** With a surprise sign: only prints whose |surprise| ≥ this many % (default 0). */
  surpriseMin?: number;
  /** Keep prints within the last N years (0/undefined = all). */
  years?: number;
  /** Exclude this print (the one being analysed). */
  excludeDate?: string;
  /** Only prints whose fwd[primary] is known (i.e. with enough history after). */
  requireHorizon?: number;
}

export interface PrintSummary {
  n: number;
  stats: HorizonStats[];
  /** Same horizons over every print of the name(s) — "is this print special?". */
  baselinePrints: HorizonStats[];
  /** Same horizons over every bar — "is this different from any day?". */
  baselineAllDays: HorizonStats[];
  avgPath: Array<{ day: number; cumret: number; n: number }>;
  horizons: number[];
}

export type Verdict = "follow" | "fade" | "noise";

/** ISO date from "YYYY-MM-DD" or "M/D/YYYY". */
export function normalizeEventDate(d: string): string | null {
  if (!d) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

function firstBarAtOrAfter(dates: string[], d: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < d) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Reaction bar for a print; null when it falls outside the series. */
export function reactionBarIndex(date: string, timing: "bmo" | "amc", dates: string[]): number | null {
  const i = firstBarAtOrAfter(dates, date);
  if (i >= dates.length) return null;
  if (timing === "bmo") return i;
  // AMC: the next trading bar after the report date (if the report date is a
  // non-trading day, the first bar after it already IS the reaction bar).
  const j = dates[i] === date ? i + 1 : i;
  return j < dates.length ? j : null;
}

const pct = (a: number, b: number) => (b > 0 && a > 0 ? (a / b - 1) * 100 : NaN);

/** Every print as a PrintEvent (sorted by date; prints without a reaction bar
 *  or a prior bar are dropped). */
export function buildPrintEvents(input: PrintInputs): PrintEvent[] {
  const horizons = [...(input.horizons ?? EARNINGS_HORIZONS)];
  const maxH = Math.max(...horizons);
  const { dates, closes } = input;
  const n = dates.length;
  const rawCloses = input.rawCloses && input.rawCloses.length === n ? input.rawCloses : null;
  const opens = input.opens && input.opens.length === n ? input.opens : null;
  // Majority timing among known rows (fallback for unknown ones).
  let bmo = 0, amc = 0;
  for (const p of input.prints) { if (p.time === "bmo") bmo++; else if (p.time === "amc") amc++; }
  const majority: "bmo" | "amc" | null = bmo === 0 && amc === 0 ? null : amc >= bmo ? "amc" : "bmo";
  const out: PrintEvent[] = [];
  const seen = new Set<number>();
  const sorted = [...input.prints].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const p of sorted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
    let timing: ReportTiming = p.time === "bmo" || p.time === "amc" ? p.time : "unknown";
    let inferred = false;
    let r: number | null;
    if (timing !== "unknown") r = reactionBarIndex(p.date, timing, dates);
    else if (majority) { r = reactionBarIndex(p.date, majority, dates); timing = majority; inferred = true; }
    else {
      const a = reactionBarIndex(p.date, "bmo", dates), b = reactionBarIndex(p.date, "amc", dates);
      const mv = (i: number | null) => (i != null && i >= 1 ? Math.abs(pct(closes[i], closes[i - 1])) : -1);
      r = mv(b) > mv(a) ? b : a;
      timing = r === b && b !== a ? "amc" : "bmo";
      inferred = true;
    }
    if (r == null || r < 1 || seen.has(r)) continue;
    const reactionRet = pct(closes[r], closes[r - 1]);
    if (!Number.isFinite(reactionRet)) continue;
    seen.add(r);
    const gapRet = opens ? pct(opens[r], (rawCloses ?? closes)[r - 1]) : NaN;
    const runUp = {} as Record<RunUpBars, number | null>;
    for (const k of RUNUP_WINDOWS) { const v = r - 1 - k >= 0 ? pct(closes[r - 1], closes[r - 1 - k]) : NaN; runUp[k] = Number.isFinite(v) ? v : null; }
    const fwd: Record<number, number | null> = {};
    for (const h of horizons) { const v = r + h < n ? pct(closes[r + h], closes[r]) : NaN; fwd[h] = Number.isFinite(v) ? v : null; }
    const path: number[] = [];
    for (let d = 0; d <= maxH; d++) path.push(r + d < n ? pct(closes[r + d], closes[r]) : NaN);
    const sp = (act: number | null | undefined, est: number | null | undefined) =>
      act != null && est != null && Number.isFinite(act) && Number.isFinite(est) && est !== 0 ? ((act - est) / Math.abs(est)) * 100 : null;
    const epsSurprisePct = sp(p.epsActual, p.epsEstimated);
    // Street revision: consensus on the bar before the reaction bar → the bar
    // `bars` after it (or the last bar the series has, flagged by surpriseBars).
    let surprisePct: number | null = null, surpriseBars: number | null = null, surprisePre: number | null = null, surprisePost: number | null = null;
    const basis: SurpriseBasis = input.surpriseBasis ?? (input.consensus ? "revision" : "fmp");
    if (basis === "fmp") surprisePct = epsSurprisePct;
    else if (input.consensus && input.consensus.values.length === n) {
      const cv = input.consensus.values;
      const pre = cv[r - 1];
      let j = Math.min(n - 1, r - 1 + Math.max(1, input.consensus.bars));
      while (j >= r && cv[j] == null) j--;
      const post = j >= r ? cv[j] : null;
      if (pre != null && post != null && Number.isFinite(pre) && Number.isFinite(post) && Math.abs(pre) > 1e-9) {
        surprisePct = ((post - pre) / Math.abs(pre)) * 100; surpriseBars = j - (r - 1); surprisePre = pre; surprisePost = post;
      }
    }
    out.push({
      ticker: input.ticker, reportDate: p.date, timing, timingInferred: inferred, reactionIdx: r, reactionDate: dates[r],
      reactionRet, gapRet: Number.isFinite(gapRet) ? gapRet : null, runUp, fwd, path,
      epsSurprisePct, revSurprisePct: sp(p.revenueActual, p.revenueEstimated),
      epsActual: p.epsActual ?? null, epsEstimated: p.epsEstimated ?? null,
      surprisePct, surpriseBars, surprisePre, surprisePost,
    });
  }
  return out;
}

export function matchPrints(events: PrintEvent[], f: MatchFilter): PrintEvent[] {
  const cutoff = f.years && f.years > 0 ? `${new Date().getUTCFullYear() - f.years}-01-01` : null;
  return events.filter((e) => {
    if (f.excludeDate && e.reportDate === f.excludeDate) return false;
    if (cutoff && e.reportDate < cutoff) return false;
    if (f.requireHorizon != null && e.fwd[f.requireHorizon] == null) return false;
    if (f.reaction && !(e.reactionRet >= f.reaction.lo && e.reactionRet <= f.reaction.hi)) return false;
    if (f.runUp) { const v = e.runUp[f.runUp.bars]; if (v == null || v < f.runUp.lo || v > f.runUp.hi) return false; }
    if (f.drift) { const v = e.fwd[f.drift.bars]; if (v == null || v < f.drift.lo || v > f.drift.hi) return false; }
    if (f.surprise && f.surprise !== "any") {
      const s = e.surprisePct;
      if (s == null || !Number.isFinite(s)) return false;
      if (f.surprise === "beat" ? s <= 0 : s >= 0) return false;
      if (Math.abs(s) < Math.max(0, f.surpriseMin ?? 0)) return false;
    }
    return true;
  });
}

/** Horizon stats + average path over a set of prints (any tickers — pooling
 *  is just concatenation). `allPrints` is the print baseline; `allDays`
 *  (optional, single name) the every-bar baseline. */
export function summarizePrints(
  matched: PrintEvent[],
  allPrints: PrintEvent[],
  horizons: readonly number[] = EARNINGS_HORIZONS,
  allDays?: { closes: number[] } | null,
): PrintSummary {
  const hs = [...horizons];
  const col = (evs: PrintEvent[], h: number) => evs.map((e) => e.fwd[h]).filter((v): v is number => v != null && Number.isFinite(v));
  const stats = hs.map((h) => computeHorizonStats(col(matched, h), h));
  const baselinePrints = hs.map((h) => computeHorizonStats(col(allPrints, h), h));
  let baselineAllDays: HorizonStats[];
  if (allDays && allDays.closes.length) {
    const c = allDays.closes;
    baselineAllDays = hs.map((h) => {
      const arr: number[] = [];
      for (let i = 0; i + h < c.length; i++) { const v = pct(c[i + h], c[i]); if (Number.isFinite(v)) arr.push(v); }
      return computeHorizonStats(arr, h);
    });
  } else baselineAllDays = hs.map((h) => computeHorizonStats([], h));
  const maxH = Math.max(...hs);
  const avgPath: PrintSummary["avgPath"] = [];
  for (let d = 0; d <= maxH; d++) {
    let sum = 0, cnt = 0;
    for (const e of matched) { const v = e.path[d]; if (v != null && Number.isFinite(v)) { sum += v; cnt++; } }
    avgPath.push({ day: d, cumret: cnt ? sum / cnt : 0, n: cnt });
  }
  return { n: matched.length, stats, baselinePrints, baselineAllDays, avgPath, horizons: hs };
}

/** Follow = history continued the reaction's direction at the horizon
 *  (median same sign as the reaction, ≥ 1 pp, hit rate ≥ 60% that way);
 *  Fade = it reversed; Noise = n < minN or neither. */
export function verdictFor(reactionRet: number, s: HorizonStats | undefined, minN = 10): Verdict {
  if (!s || s.count < minN || !Number.isFinite(s.median)) return "noise";
  const dirUp = reactionRet > 0;
  const cont = dirUp ? s.median >= 1 && s.pUp >= 0.6 : s.median <= -1 && s.pUp <= 0.4;
  const rev = dirUp ? s.median <= -1 && s.pUp <= 0.4 : s.median >= 1 && s.pUp >= 0.6;
  return cont ? "follow" : rev ? "fade" : "noise";
}

export const VERDICT_LABEL: Record<Verdict, string> = { follow: "Follow", fade: "Fade", noise: "Noise" };

/** Default band around a reaction: ±`band` pp, never crossing zero when the
 *  reaction is at least `band` away from it (so "−4%" keeps "down" prints). */
export function reactionBand(reactionRet: number, band = 2): { lo: number; hi: number } {
  let lo = reactionRet - band, hi = reactionRet + band;
  if (reactionRet <= -band) hi = Math.min(hi, 0);
  if (reactionRet >= band) lo = Math.max(lo, 0);
  return { lo, hi };
}

// ── Loading ──────────────────────────────────────────────────────────────────

const histCache = new Map<string, Promise<EarningsHistoryRow[]>>();

/** FMP-backed history (dates + timing + surprise); [] without the key. */
export function fetchEarningsHistory(ticker: string): Promise<EarningsHistoryRow[]> {
  const key = ticker.toUpperCase();
  let p = histCache.get(key);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/earnings-history/${encodeURIComponent(key)}`);
        if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return [];
        const j = await res.json();
        return Array.isArray(j?.rows) ? (j.rows as EarningsHistoryRow[]) : [];
      } catch { return []; }
    })();
    histCache.set(key, p);
  }
  return p;
}

/** Roll-adjusted FY1 consensus for a metric (chain-linked across the
 *  fiscal-year roll so the same fiscal year is compared on both sides of a
 *  Q4 print). [] when the name lacks the series. Cached per ticker × metric. */
const consCache = new Map<string, Promise<MetricSeriesPoint[]>>();
let wbLastP: Promise<string | null> | null = null;
/** Last date the workbook itself covers. Past it the price axis is Yahoo-
 *  extended and every estimate series is CARRIED at its last workbook value
 *  (server/priceExtension.ts), so consensus there is unknown, not unchanged. */
export function workbookLastDate(): Promise<string | null> {
  if (!wbLastP) {
    wbLastP = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/data/status`);
        if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return null;
        const j = await res.json();
        return typeof j?.workbookLastDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.workbookLastDate) ? j.workbookLastDate : null;
      } catch { return null; }
    })();
  }
  return wbLastP;
}
export function loadConsensusSeries(ticker: string, def: SurpriseMetricDef, knownRolls?: string[]): Promise<MetricSeriesPoint[]> {
  const key = `${ticker.toUpperCase()}|${def.key}`;
  let p = consCache.get(key);
  if (!p) {
    p = (async () => {
      const [s1, s2, wbLast] = await Promise.all([
        fetchMetricSeries(ticker, def.fy1).catch(() => [] as MetricSeriesPoint[]),
        fetchMetricSeries(ticker, def.fy2).catch(() => [] as MetricSeriesPoint[]),
        workbookLastDate(),
      ]);
      const fy1 = s1.filter((x) => Number.isFinite(x.value) && (!wbLast || x.time.slice(0, 10) <= wbLast)).sort((a, b) => (a.time < b.time ? -1 : 1));
      if (fy1.length < 2) return [];
      let info: RollInfo | null = null;
      if (s2.length >= 2) {
        try { info = knownRolls && knownRolls.length ? fyRollsFromDates(fy1, s2, "FY1", knownRolls) : detectFyRolls(fy1, s2, "FY1"); } catch { info = null; }
      }
      if (!info || !info.dates.length) return fy1;
      // Factor per FY1 date, forward-filled (E_adj = E × factor; latest values untouched).
      const keys = [...info.factor.keys()].sort();
      let k = 0, cur = keys.length ? info.factor.get(keys[0])! : 1;
      return fy1.map((pt) => {
        while (k < keys.length && keys[k] <= pt.time) { cur = info!.factor.get(keys[k])!; k++; }
        return { time: pt.time, value: pt.value * cur };
      });
    })();
    consCache.set(key, p);
  }
  return p;
}

/** Consensus onto the price axis: the latest value at/before each date,
 *  carried over gaps of at most 7 calendar days and NEVER past the series'
 *  last point (the Yahoo-extended tail past the workbook upload has no
 *  consensus — carrying it would read as "no revision" instead of "unknown"). */
export function alignConsensus(dates: string[], series: MetricSeriesPoint[]): Array<number | null> {
  const out: Array<number | null> = new Array(dates.length).fill(null);
  if (!series.length) return out;
  const lastTime = series[series.length - 1].time.slice(0, 10);
  let j = 0;
  for (let i = 0; i < dates.length; i++) {
    if (dates[i] > lastTime) break;
    while (j + 1 < series.length && series[j + 1].time <= dates[i]) j++;
    const pt = series[j];
    if (pt.time > dates[i]) continue;
    const age = (Date.parse(dates[i]) - Date.parse(pt.time.slice(0, 10))) / 86400000;
    if (age <= 7) out[i] = pt.value;
  }
  return out;
}

export interface LoadedPrints {
  ticker: string;
  dates: string[];
  closes: number[];
  events: PrintEvent[];
  /** Latest print on/before the series end (the one the Playbook opens on). */
  lastPrintDate: string | null;
  /** First known print after the series end (the next scheduled report), if any. */
  nextPrintDate: string | null;
  source: { workbookDates: number; fmpRows: number; timed: number };
  /** The surprise basis the events carry + whether the consensus series existed. */
  surprise: SurpriseConfig & { available: boolean; /** last date the consensus series is known (the workbook date) */ consensusTo: string | null };
}

/** Workbook earnings dates (authoritative for existence) + FMP rows (timing +
 *  GAAP EPS surprise; adds prints the workbook doesn't have yet), onto the
 *  name's daily series, with the configured surprise basis (default: FFO FY1
 *  Street revision +3d from the workbook consensus). `asOf` cuts the series
 *  after that day. */
export async function loadPrintEvents(ticker: string, opts?: { asOf?: string; horizons?: readonly number[]; surprise?: SurpriseConfig | null }): Promise<LoadedPrints | null> {
  const t = ticker.toUpperCase();
  const sc: SurpriseConfig = { ...DEFAULT_SURPRISE, ...(opts?.surprise ?? {}) };
  const sDef = sc.basis === "revision" ? surpriseMetricDef(sc.metric) : undefined;
  const [daily, ev, fmp] = await Promise.all([
    fetchDailyAnySymbol(t).catch(() => null),
    getTickerEvents(t).catch(() => ({} as Record<string, any>)),
    fetchEarningsHistory(t),
  ]);
  const knownRolls: string[] = Array.isArray((ev as any)?.fy_roll) ? (ev as any).fy_roll.filter((d: any) => typeof d === "string") : [];
  const consSeries = sDef ? await loadConsensusSeries(t, sDef, knownRolls).catch(() => [] as MetricSeriesPoint[]) : [];
  if (!daily || !daily.dates.length) return null;
  let n = daily.dates.length;
  if (opts?.asOf) while (n > 0 && daily.dates[n - 1] > opts.asOf) n--;
  if (n < 30) return null;
  const dates = daily.dates.slice(0, n);
  const adj = daily.adjCloses.length === daily.dates.length ? daily.adjCloses : daily.closes;
  const closes = adj.slice(0, n);
  const wb: string[] = ((ev as any)?.earnings ?? []).map((d: any) => normalizeEventDate(String(d))).filter((d: string | null): d is string => !!d).sort();
  // Print list. FMP rows (when the feed answers) are authoritative for which
  // dates are prints inside their range — a FactSet-mode workbook "earnings"
  // row can carry other corporate events too; workbook dates only add prints
  // BEFORE FMP's earliest row. Without FMP, workbook dates stand, de-duplicated
  // so two dates within 21 calendar days count once (prints are ~90 days apart).
  const fmpRows = fmp.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const prints: PrintInputs["prints"] = [];
  let timed = 0;
  if (fmpRows.length >= 4) {
    const earliest = fmpRows[0].date;
    for (const d of wb) if (d < shift(earliest, -2)) prints.push({ date: d, time: null });
    for (const r of fmpRows) {
      prints.push({ date: r.date, time: r.time, epsActual: r.epsActual, epsEstimated: r.epsEstimated, revenueActual: r.revenueActual, revenueEstimated: r.revenueEstimated });
      if (r.time === "bmo" || r.time === "amc") timed++;
    }
  } else {
    let last = "";
    for (const d of wb) {
      if (last && d < shift(last, 21)) continue;
      prints.push({ date: d, time: null });
      last = d;
    }
    for (const r of fmpRows) {
      const k = prints.find((p) => Math.abs(new Date(p.date).getTime() - new Date(r.date).getTime()) <= 2 * 86400000);
      const row = k ?? { date: r.date, time: null };
      if (!k) prints.push(row);
      row.time = r.time; row.epsActual = r.epsActual; row.epsEstimated = r.epsEstimated; row.revenueActual = r.revenueActual; row.revenueEstimated = r.revenueEstimated;
      if (r.time === "bmo" || r.time === "amc") timed++;
    }
  }
  const asOfCut = opts?.asOf ?? "9999-12-31";
  const printsInRange = prints.filter((p) => p.date <= asOfCut);
  const consensus = sc.basis === "revision" && consSeries.length ? { values: alignConsensus(dates, consSeries), bars: sc.bars } : null;
  const events = buildPrintEvents({ ticker: t, dates, closes, rawCloses: daily.closes.slice(0, n), opens: daily.opens.slice(0, n), prints: printsInRange, horizons: opts?.horizons, consensus, surpriseBasis: sc.basis });
  const seriesEnd = dates[dates.length - 1];
  const past = printsInRange.map((p) => p.date).filter((d) => d <= seriesEnd).sort();
  const future = prints.map((p) => p.date).filter((d) => d > seriesEnd).sort();
  return { ticker: t, dates, closes, events, lastPrintDate: past.length ? past[past.length - 1] : null, nextPrintDate: future[0] ?? null, source: { workbookDates: wb.length, fmpRows: fmp.length, timed }, surprise: { ...sc, available: sc.basis === "fmp" ? fmp.length > 0 : consSeries.length > 0, consensusTo: consSeries.length ? consSeries[consSeries.length - 1].time.slice(0, 10) : null } };
}

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
