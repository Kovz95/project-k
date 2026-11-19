// Setups monthly log (docs/pair-setups-log.md): a forward record of Pair Rank › Setups.
//
// After the close on each month-end the server (server/setupsLog) runs the Setups engine for
// a saved universe + settings and stores what it said — every pair's predicted edge and z,
// and the 1..N ranking — stamped with the time it was written and the engine version. Nothing
// is rewritten afterwards. This file is the pure part both sides share: the spec, the stored
// payload, the "which month-ends are due" rule, and the scoring of an entry against the prices
// that came after it.
//
// Scoring uses the model's own target (lib/pairSetupsRun): the leg's log return from the close
// of the FIRST bar after the month-end to the close h bars later, on dividend-adjusted closes:
//   spread = ln(A[e+h]/A[e]) − ln(B[e+h]/B[e]),  e = the bar after asOf.
// So an entry written on the month-end evening is written before its entry price exists. An
// entry written after that close (a missed night caught up later) is flagged late; one forced
// for a past date through the API is flagged back-filled and kept out of the record.
//
// Pure (no DOM / fetch) — tested by scripts/test-setups-log.ts.
import { SETUPS_DEFAULTS, type SetupsCfg } from "./pairSetups";
import { SETUPS_ENGINE_VERSION, nwT, type SetupsRunResult, type SetupsBarRow } from "./pairSetupsRun";
import { MA_TYPES, type MaType } from "./maEngine";
import { pairSideOf } from "./pairMaState";
import type { Aggregation } from "./pairRank";
import { lastNyseTradingDayOfMonth, nextNyseTradingDay } from "@shared/usMarketCalendar";

// ── spec ────────────────────────────────────────────────────────────────────

/** The Setups settings a log runs with (the tab's settings minus the view / horizon switches). */
export interface SetupsLogSettings { maDType: MaType; maDLen: number; maWType: MaType; maWLen: number; zMin: number; aggregation: Aggregation; market: boolean }
export const SETUPS_LOG_SETTINGS_DEFAULTS: SetupsLogSettings = {
  maDType: SETUPS_DEFAULTS.maDaily.type, maDLen: SETUPS_DEFAULTS.maDaily.len,
  maWType: SETUPS_DEFAULTS.maWeekly.type, maWLen: SETUPS_DEFAULTS.maWeekly.len,
  zMin: 1, aggregation: "mean", market: true,
};
export interface SetupsLogSpec { legs: string[]; settings: SetupsLogSettings }
export const SETUPS_LOG_MIN_LEGS = 3;
export const SETUPS_LOG_MAX_LEGS = 300;

/** Same bounds as the tab's normalizeSetupsSettings. */
export function normalizeSetupsLogSettings(s: any): SetupsLogSettings {
  const d = SETUPS_LOG_SETTINGS_DEFAULTS;
  if (!s || typeof s !== "object" || Array.isArray(s)) return d;
  const num = (v: any, lo: number, hi: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);
  const ma = (v: any, def: MaType): MaType => ((MA_TYPES as readonly string[]).includes(v) ? (v as MaType) : def);
  return {
    maDType: ma(s.maDType, d.maDType), maDLen: Math.round(num(s.maDLen, 5, 400, d.maDLen)),
    maWType: ma(s.maWType, d.maWType), maWLen: Math.round(num(s.maWLen, 4, 100, d.maWLen)),
    zMin: num(s.zMin, 0, 4, d.zMin),
    aggregation: s.aggregation === "mean" || s.aggregation === "copeland" || s.aggregation === "bt" ? s.aggregation : d.aggregation,
    market: typeof s.market === "boolean" ? s.market : d.market,
  };
}

/** A valid spec (legs trimmed, de-duplicated, sorted; 3..300 of them) or null. */
export function normalizeSetupsLogSpec(v: any): SetupsLogSpec | null {
  if (!v || typeof v !== "object" || !Array.isArray(v.legs)) return null;
  const legs = [...new Set((v.legs as unknown[]).filter((x) => typeof x === "string").map((x) => (x as string).trim()).filter((x) => x && x.length <= 40))].sort();
  if (legs.length < SETUPS_LOG_MIN_LEGS || legs.length > SETUPS_LOG_MAX_LEGS) return null;
  return { legs, settings: normalizeSetupsLogSettings(v.settings) };
}

export function setupsLogCfg(s: SetupsLogSettings): SetupsCfg {
  return { ...SETUPS_DEFAULTS, maDaily: { type: s.maDType, len: s.maDLen }, maWeekly: { type: s.maWType, len: s.maWLen } };
}

export function sameSetupsLogSpec(a: SetupsLogSpec, b: SetupsLogSpec): boolean {
  if (a.legs.length !== b.legs.length || a.legs.some((l, i) => l !== b.legs[i])) return false;
  const x = a.settings, y = b.settings;
  return x.maDType === y.maDType && x.maDLen === y.maDLen && x.maWType === y.maWType && x.maWLen === y.maWLen && x.zMin === y.zMin && x.aggregation === y.aggregation && x.market === y.market;
}

const AGG_LABEL: Record<Aggregation, string> = { mean: "mean verdict", copeland: "Copeland", bt: "Bradley–Terry" } as Record<Aggregation, string>;
export function describeSetupsLogSettings(s: SetupsLogSettings): string {
  return `${s.maDType} ${s.maDLen} d · ${s.maWType} ${s.maWLen} w · calls at |z| ≥ ${s.zMin} · ${AGG_LABEL[s.aggregation] ?? s.aggregation} ranking${s.market ? "" : " · market HARSI off"}`;
}

// ── stored payload ─────────────────────────────────────────────────────────

/** [i, j, edge bp, z] — signed toward leg i (positive = long i / short j), i < j. */
export type LogPair = [number, number, number, number];
export interface SetupsLogHorizon {
  h: number;
  /** Month-ends the model was fitted on (null = not enough history: no calls). */
  modelDates: number | null;
  /** True when every scored pair is kept; false = only calls (|z| ≥ zMin), strongest first, capped. */
  allPairs: boolean;
  pairs: LogPair[];
  /** The 1..N ranking: leg indices best first, and each leg's score. */
  order: number[];
  score: (number | null)[];
}
export interface SetupsLogPayload {
  asOf: string;
  engine: string;
  legs: string[];
  dropped: string[];
  cfg: SetupsCfg;
  zMin: number;
  aggregation: Aggregation;
  marketUsed: boolean;
  /** Each leg's raw (unadjusted) close on asOf — for reference; scoring reads adjusted closes. */
  close: (number | null)[];
  /** Each leg's % distance from the daily MA, and its own-history percentile (0..1), on asOf. */
  legDist: (number | null)[];
  legPct: (number | null)[];
  horizons: SetupsLogHorizon[];
  ms: number;
}
/** Up to this many pairs every pair is kept (71 names = 2,485); above it, calls only. */
export const SETUPS_LOG_ALL_PAIRS_MAX = 5000;
export const SETUPS_LOG_CALLS_MAX = 5000;

const fin = (v: number | null | undefined, dp: number): number | null => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** dp) / 10 ** dp);

/** What a log entry stores from one run (asOf = the month-end). */
export function compactSetupsResult(r: SetupsRunResult, bars: Record<string, SetupsBarRow>, aggregation: Aggregation): SetupsLogPayload {
  const close = r.legs.map((l) => {
    const row = bars[l];
    const k = row?.dates ? row.dates.lastIndexOf(r.asOf) : -1;
    return k >= 0 ? fin(row.closes?.[k], 4) : null;
  });
  return {
    asOf: r.asOf, engine: SETUPS_ENGINE_VERSION, legs: r.legs, dropped: r.dropped, cfg: r.cfg, zMin: r.zMin, aggregation, marketUsed: r.marketUsed,
    close, legDist: r.legDist.map((v) => fin(v, 4)), legPct: r.legPct.map((v) => fin(v, 4)),
    horizons: r.horizons.map((H) => {
      const all = H.calls.length <= SETUPS_LOG_ALL_PAIRS_MAX;
      const kept = all ? H.calls : H.calls.filter((c) => Math.abs(c.z) >= r.zMin).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, SETUPS_LOG_CALLS_MAX);
      return {
        h: H.h, modelDates: H.model ? H.model.nDates : null, allPairs: all,
        pairs: kept.map((c) => [c.i, c.j, c.edgeBp, c.z] as LogPair),
        order: H.order, score: H.score.map((v) => fin(v, 5)),
      };
    }),
    ms: r.ms,
  };
}

// ── due month-ends ─────────────────────────────────────────────────────────

/**
 * Month-ends to log: dates in `axis` (the market's trading days, sorted) on or after `startFrom`
 * and not in `logged`. A month-end is complete once the axis has moved into a new month, or —
 * the axis' last bar — when it is the month's last NYSE trading day and New York's clock has
 * passed 16:30 that day (so tonight's run logs it before the next session's close).
 */
export function dueMonthEnds(axis: string[], startFrom: string, logged: Set<string>, now: { date: string; mins: number }): string[] {
  const out: string[] = [];
  for (let i = 0; i < axis.length; i++) {
    const d = axis[i];
    if (d < startFrom || logged.has(d)) continue;
    const next = axis[i + 1];
    const complete = next != null
      ? next.slice(0, 7) !== d.slice(0, 7)
      : d === lastNyseTradingDayOfMonth(d) && (now.date > d || (now.date === d && now.mins >= 16 * 60 + 30));
    if (complete) out.push(d);
  }
  return out;
}

/** Written after the entry close (16:00 New York on the first trading day after the month-end)? */
export function isLateEntry(asOf: string, loggedAtNy: { date: string; mins: number }): boolean {
  const e = nextNyseTradingDay(asOf);
  return loggedAtNy.date > e || (loggedAtNy.date === e && loggedAtNy.mins >= 16 * 60);
}

// ── scoring ────────────────────────────────────────────────────────────────

export type SideKey = "bothAbove" | "splitLong" | "splitShort" | "bothBelow";
export const SIDE_KEYS: SideKey[] = ["bothAbove", "splitLong", "splitShort", "bothBelow"];
export const SIDE_LABEL: Record<SideKey, string> = { bothAbove: "Both above", splitLong: "Split, long leg above", splitShort: "Split, short leg above", bothBelow: "Both below" };
/** Side of a call from its long / short legs' distance to the daily MA. */
export function callSide(dLong: number | null | undefined, dShort: number | null | undefined): SideKey | null {
  const s = pairSideOf(dLong, dShort);
  return s === "split" ? ((dLong as number) > 0 ? "splitLong" : "splitShort") : s;
}

export interface Bucket { n: number; meanBp: number | null; hit: number | null }
export interface ScoredCall { long: number; short: number; z: number; edgeBp: number; spreadBp: number | null; side: SideKey | null }
export interface ScoredHorizon {
  h: number;
  /** pending = no entry close yet · open = fewer than h bars since it · closed = h bars done. */
  status: "pending" | "open" | "closed";
  elapsed: number;
  entryDate: string | null;
  /** Exit bar when closed; the latest bar (marked to market) when open. */
  markDate: string | null;
  /** Calls (|z| ≥ zMin): realized spread in the call's direction. */
  calls: Bucket;
  bySide: Record<SideKey, Bucket>;
  /** Ranking: top-fifth minus bottom-fifth return (demeaned), Spearman IC of score vs return. */
  rank: { n: number; topMinusBottomBp: number | null; ic: number | null };
  /** Pearson of predicted edge vs realized spread over every stored pair (null unless all pairs are stored). */
  pairIC: number | null;
  callRows: ScoredCall[];
  /** Each leg's log return entry → mark (null = no price). */
  legRet: (number | null)[];
}
export interface ScoredEntry { asOf: string; horizons: ScoredHorizon[] }

function ranks(x: number[]): number[] {
  const o = x.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const r = new Array(x.length);
  for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; }
  return r;
}
function corr(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 5) return null;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}
const bucket = (xs: number[]): Bucket => (xs.length
  ? { n: xs.length, meanBp: (xs.reduce((a, b) => a + b, 0) / xs.length) * 1e4, hit: xs.filter((v) => v > 0).length / xs.length }
  : { n: 0, meanBp: null, hit: null });

/** Score one entry against the bars available now (legs' dividend-adjusted closes). */
export function scoreSetupsLogEntry(p: SetupsLogPayload, bars: Record<string, SetupsBarRow>): ScoredEntry {
  // the engine's axis: the union of the legs' dates
  const axisSet = new Set<string>();
  for (const l of p.legs) for (const d of bars[l]?.dates ?? []) axisSet.add(d);
  const axis = [...axisSet].sort();
  const N = axis.length, idx = new Map(axis.map((d, i) => [d, i]));
  const lc = p.legs.map((l) => {
    const out = new Float64Array(N).fill(NaN), row = bars[l];
    if (!row?.dates) return out;
    const cl = row.closes ?? [], adj = row.adjCloses ?? cl;
    for (let k = 0; k < row.dates.length; k++) { const i = idx.get(row.dates[k]); if (i != null && cl[k] > 0 && adj[k] > 0) out[i] = Math.log(adj[k]); }
    return out;
  });
  let t = -1;
  for (let i = N - 1; i >= 0; i--) if (axis[i] <= p.asOf) { t = i; break; }
  const e = t + 1, last = N - 1;

  return {
    asOf: p.asOf,
    horizons: p.horizons.map((H): ScoredHorizon => {
      const emptySide = () => Object.fromEntries(SIDE_KEYS.map((k) => [k, bucket([])])) as Record<SideKey, Bucket>;
      const base = { h: H.h, calls: bucket([]), bySide: emptySide(), rank: { n: 0, topMinusBottomBp: null, ic: null }, pairIC: null, callRows: [] as ScoredCall[], legRet: p.legs.map(() => null) };
      if (t < 0 || e > last) return { ...base, status: "pending", elapsed: 0, entryDate: null, markDate: null };
      const x = Math.min(e + H.h, last);
      const status = e + H.h <= last ? "closed" : "open";
      const legRet = lc.map((c) => (Number.isFinite(c[x]) && Number.isFinite(c[e]) ? c[x] - c[e] : null));

      // pair calls
      const sy: number[] = [], side: Record<SideKey, number[]> = { bothAbove: [], splitLong: [], splitShort: [], bothBelow: [] };
      const callRows: ScoredCall[] = [];
      const eds: number[] = [], ys: number[] = [];
      for (const [i, j, edge, z] of H.pairs) {
        const ri = legRet[i], rj = legRet[j];
        const y = ri != null && rj != null ? ri - rj : null;
        if (y != null && H.allPairs) { eds.push(edge); ys.push(y); }
        if (Math.abs(z) < p.zMin) continue;
        const [long, short] = z >= 0 ? [i, j] : [j, i];
        const s = y == null ? null : z >= 0 ? y : -y;
        const sd = callSide(p.legDist[long], p.legDist[short]);
        callRows.push({ long, short, z: Math.abs(z), edgeBp: Math.abs(edge), spreadBp: s == null ? null : s * 1e4, side: sd });
        if (s != null) { sy.push(s); if (sd) side[sd].push(s); }
      }
      callRows.sort((a, b) => b.z - a.z);

      // ranking
      const live = H.order.filter((k) => H.score[k] != null && legRet[k] != null);
      let rank: ScoredHorizon["rank"] = { n: live.length, topMinusBottomBp: null, ic: null };
      if (live.length >= 10) {
        const r = live.map((k) => legRet[k] as number), m = r.reduce((a, b) => a + b, 0) / r.length;
        const q = Math.max(1, Math.floor(live.length / 5));
        const top = r.slice(0, q).reduce((a, v) => a + v - m, 0) / q, bot = r.slice(-q).reduce((a, v) => a + v - m, 0) / q;
        const sc = live.map((k) => H.score[k] as number);
        rank = { n: live.length, topMinusBottomBp: (top - bot) * 1e4, ic: corr(ranks(sc), ranks(r)) };
      }
      return {
        ...base, status, elapsed: x - e, entryDate: axis[e], markDate: axis[x],
        calls: bucket(sy), bySide: Object.fromEntries(SIDE_KEYS.map((k) => [k, bucket(side[k])])) as Record<SideKey, Bucket>,
        rank, pairIC: H.allPairs ? corr(eds, ys) : null, callRows, legRet,
      };
    }),
  };
}

// ── the forward record ─────────────────────────────────────────────────────

export interface RecordStat { n: number; mean: number | null; t: number | null; pctPos: number | null }
export interface SetupsLogRecord {
  h: number;
  /** Closed month-ends counted (back-filled entries excluded). */
  months: number;
  open: number;
  /** Per month: mean call spread (bp) · hit rate minus 50 % (pp) · ranking top − bottom (bp) · rank IC. */
  callSpread: RecordStat;
  callHit: RecordStat;
  topMinusBottom: RecordStat;
  rankIC: RecordStat;
  /** Every call of every counted month pooled. */
  pooled: Bucket;
  bySide: Record<SideKey, Bucket>;
  first: string | null;
  last: string | null;
}
const rstat = (x: number[], lag: number): RecordStat => (x.length
  ? { n: x.length, mean: x.reduce((a, b) => a + b, 0) / x.length, t: nwT(x, lag), pctPos: (x.filter((v) => v > 0).length / x.length) * 100 }
  : { n: 0, mean: null, t: null, pctPos: null });

/** The record at horizon h over closed, non-back-filled entries (t needs 6+ months; Newey-West, lag ⌈h/21⌉). */
export function setupsLogRecord(entries: Array<{ manual: boolean; scored: ScoredEntry }>, h: number): SetupsLogRecord {
  const lag = Math.max(1, Math.ceil(h / 21));
  const cs: number[] = [], ch: number[] = [], tmb: number[] = [], ic: number[] = [];
  const pooledS: number[] = [], sideS: Record<SideKey, number[]> = { bothAbove: [], splitLong: [], splitShort: [], bothBelow: [] };
  let months = 0, open = 0;
  let first: string | null = null, last: string | null = null;
  for (const en of [...entries].sort((a, b) => (a.scored.asOf < b.scored.asOf ? -1 : 1))) {
    if (en.manual) continue;
    const H = en.scored.horizons.find((x) => x.h === h);
    if (!H) continue;
    if (H.status !== "closed") { open++; continue; }
    months++;
    first ??= en.scored.asOf; last = en.scored.asOf;
    if (H.calls.n) { cs.push(H.calls.meanBp as number); ch.push(((H.calls.hit as number) - 0.5) * 100); }
    if (H.rank.topMinusBottomBp != null) tmb.push(H.rank.topMinusBottomBp);
    if (H.rank.ic != null) ic.push(H.rank.ic);
    for (const c of H.callRows) if (c.spreadBp != null) { pooledS.push(c.spreadBp / 1e4); if (c.side) sideS[c.side].push(c.spreadBp / 1e4); }
  }
  return {
    h, months, open,
    callSpread: rstat(cs, lag), callHit: rstat(ch, lag), topMinusBottom: rstat(tmb, lag), rankIC: rstat(ic, lag),
    pooled: bucket(pooledS), bySide: Object.fromEntries(SIDE_KEYS.map((k) => [k, bucket(sideS[k])])) as Record<SideKey, Bucket>,
    first, last,
  };
}

// ── API shapes (server/setupsLog) ──────────────────────────────────────────

export interface SetupsLogEntryMeta { id: number; asOf: string; loggedAt: string; late: boolean; manual: boolean; engine: string; legs: number; ms: number }
export interface SetupsLogInfo {
  id: number; name: string; spec: SetupsLogSpec; createdAt: string;
  /** First month-end this log covers (its start date, or the resume date after a pause). */
  startFrom: string;
  active: boolean; lastRunAt: string | null; lastStatus: string | null;
  entries: SetupsLogEntryMeta[];
}
export interface SetupsLogEntry extends SetupsLogEntryMeta { payload: SetupsLogPayload }
export interface SetupsLogState { running: boolean; nextScheduledAt: string | null; lastSummary: string | null; lastFinishedAt: string | null; nextMonthEnd: string }
