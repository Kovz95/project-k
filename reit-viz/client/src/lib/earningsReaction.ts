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

export const EARNINGS_HORIZONS = [1, 3, 5, 7, 10, 14, 20, 30, 60] as const;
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
}

export interface MatchFilter {
  /** Reaction-day return band, % (inclusive). */
  reaction?: { lo: number; hi: number } | null;
  runUp?: { bars: RunUpBars; lo: number; hi: number } | null;
  /** Drift after the print measured at `bars` (uses fwd[bars]). */
  drift?: { bars: number; lo: number; hi: number } | null;
  surprise?: "any" | "beat" | "miss";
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
    out.push({
      ticker: input.ticker, reportDate: p.date, timing, timingInferred: inferred, reactionIdx: r, reactionDate: dates[r],
      reactionRet, gapRet: Number.isFinite(gapRet) ? gapRet : null, runUp, fwd, path,
      epsSurprisePct: sp(p.epsActual, p.epsEstimated), revSurprisePct: sp(p.revenueActual, p.revenueEstimated),
      epsActual: p.epsActual ?? null, epsEstimated: p.epsEstimated ?? null,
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
      const s = e.epsSurprisePct;
      if (s == null) return false;
      if (f.surprise === "beat" ? s < 0 : s >= 0) return false;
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
}

/** Workbook earnings dates (authoritative for existence) + FMP rows (timing +
 *  surprise; adds prints the workbook doesn't have yet), onto the name's
 *  daily series. `asOf` cuts the series after that day. */
export async function loadPrintEvents(ticker: string, opts?: { asOf?: string; horizons?: readonly number[] }): Promise<LoadedPrints | null> {
  const t = ticker.toUpperCase();
  const [daily, ev, fmp] = await Promise.all([
    fetchDailyAnySymbol(t).catch(() => null),
    getTickerEvents(t).catch(() => ({} as Record<string, any>)),
    fetchEarningsHistory(t),
  ]);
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
  const events = buildPrintEvents({ ticker: t, dates, closes, rawCloses: daily.closes.slice(0, n), opens: daily.opens.slice(0, n), prints: printsInRange, horizons: opts?.horizons });
  const seriesEnd = dates[dates.length - 1];
  const past = printsInRange.map((p) => p.date).filter((d) => d <= seriesEnd).sort();
  const future = prints.map((p) => p.date).filter((d) => d > seriesEnd).sort();
  return { ticker: t, dates, closes, events, lastPrintDate: past.length ? past[past.length - 1] : null, nextPrintDate: future[0] ?? null, source: { workbookDates: wb.length, fmpRows: fmp.length, timed } };
}

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
