// Seasonal Rank — rank a scope at a date, and walk it forward with placebos
// (docs/seasonal-rank-plan.md S2/S3). Pure (no DOM, no dataService): runs in
// workers/seasonalRank.worker.ts and as the page's inline fallback.
import {
  buildReturnTable, excessTables, forecastAt, forecastSeries, calendarPlacebo, randomWalkBars, dailyVol, calendarOnly,
  minedScoreAt, yearAxis, type ReturnTable, type SRBar, type SROpts, type SRStats, type SRChange,
} from "@shared/seasonalRank";
import { SEASONAL_SCAN_DEFAULTS, type SeasonalScanOpts } from "@shared/seasonalScan";
import { horizonBars, type BarMode } from "@shared/barMode";
/** Validate horizons are daily-denominated (21 = 1M); on weekly / monthly bars they step in bars. */
const barHorizons = (hs: number[], bar?: BarMode) => (bar && bar !== "daily" ? hs.map((h) => Math.max(1, horizonBars(h, bar))) : hs);
import { runRankValidate, rebalanceIndices, DEFAULT_RV_CFG, type RankPanel, type RankValidateResult } from "@/lib/rankValidate";

export interface SRInput {
  names: string[];
  bars: SRBar[][];
  /** Peer group per name (−1 = none). With `peers` off, ignored. */
  groups: number[];
  opts: SROpts;
  /** Score the return minus the peer mean (default) or the raw return. */
  peers: boolean;
  minPeers: number;
  /** Subtract each year's average span return (seasonality without drift). Default on. */
  calendarOnly: boolean;
  /** How a span's change is measured (docs/metric-expansion-plan.md §3.3). Omitted =
   *  % change of closes (price; Rank Matrix / Pair Matrix never set it). Level mode is
   *  used by the tables, the random-walk null (additive walk, σ of daily differences),
   *  the mined windows and the Validate outcome alike. */
  change?: SRChange;
}

export interface SRRow {
  name: string;
  /** Own-return forecast (with the years used) — the number Seasonal Patterns shows. */
  raw: SRStats;
  /** The score basis: the return minus peers and / or minus the year's average span
   *  (calendar only), per the input — equals `raw` when both are off. */
  adj: SRStats;
  /** The ranking score (adj.score); null without enough years / peers. */
  score: number | null;
  /** Bars loaded / first date — for the years column tooltip. */
  bars: number;
  first: string;
}

export interface SRRankResult { asOf: string; rows: SRRow[]; firstYear: number; lastYear: number; horizonDays: number; peers: boolean; calendarOnly: boolean }

/** The score basis for a set of own-return tables: minus peers, then minus each year's average span. */
export function scoreTablesOf(raw: ReturnTable[], input: Pick<SRInput, "peers" | "groups" | "minPeers" | "calendarOnly">): ReturnTable[] {
  const ex = input.peers ? excessTables(raw, input.groups, input.minPeers) : raw;
  return input.calendarOnly ? ex.map(calendarOnly) : ex;
}

function tablesFor(input: SRInput): { raw: ReturnTable[]; adj: ReturnTable[]; firstYear: number; lastYear: number } {
  const ax = yearAxis(input.bars);
  const raw = input.bars.map((b) => buildReturnTable(b, input.opts.horizonDays, ax, input.change, input.opts.bar));
  return { raw, adj: scoreTablesOf(raw, input), ...ax };
}

/** Latest date in the scope. */
export function latestDate(bars: SRBar[][]): string {
  let d = ""; for (const b of bars) { const x = b[b.length - 1]?.date ?? ""; if (x > d) d = x; } return d;
}

export function rankSeasonal(input: SRInput, asOfIn?: string): SRRankResult {
  const asOf = asOfIn || latestDate(input.bars);
  const { raw, adj, firstYear, lastYear } = tablesFor(input);
  const rows: SRRow[] = input.names.map((name, i) => {
    const r = forecastAt(raw[i], asOf, input.opts, true);
    const a = forecastAt(adj[i], asOf, input.opts, true);
    return { name, raw: r, adj: a, score: a.score, bars: input.bars[i].length, first: input.bars[i][0]?.date ?? "" };
  });
  return { asOf, rows, firstYear, lastYear, horizonDays: input.opts.horizonDays, peers: input.peers, calendarOnly: input.calendarOnly };
}

/** Scores at several dates with the tables built once (Rank Matrix Validate). Each
 *  date's forecast uses prior years only (forecastAt), so it is point-in-time. */
export function rankSeasonalMany(input: SRInput, asOfs: string[]): Array<{ asOf: string; scores: Array<number | null> }> {
  const { adj } = tablesFor(input);
  return asOfs.map((asOf) => ({ asOf, scores: input.names.map((_, i) => { const s = forecastAt(adj[i], asOf, input.opts, false).score; return s != null && Number.isFinite(s) ? s : null; }) }));
}

// ── Validate ────────────────────────────────────────────────────────────────
export interface SRValidateCfg {
  years: number;
  every: number;
  horizons: number[];
  nBuckets: number;
  /** Group-demean forward returns (within-group test) — same ids as input.groups. */
  withinGroups: boolean;
  placebo: boolean;
  randomWalk: boolean;
  mined: boolean;
  scan?: SeasonalScanOpts;
}
export const SR_VALIDATE_DEFAULTS: SRValidateCfg = { years: 8, every: 1, horizons: [21, 63], nBuckets: 5, withinGroups: false, placebo: true, randomWalk: true, mined: false };

export interface SRValidateResult {
  real: RankValidateResult;
  placebo?: RankValidateResult;
  randomWalk?: RankValidateResult;
  minedOOS?: RankValidateResult;
  minedIS?: RankValidateResult;
  names: number;
  ms: number;
}

function unionDates(bars: SRBar[][]): string[] {
  const s = new Set<string>(); for (const b of bars) for (const x of b) s.add(x.date);
  return [...s].sort();
}
function alignClose(bars: SRBar[], idx: Map<string, number>, T: number): Float64Array {
  const out = new Float64Array(T).fill(NaN); for (const b of bars) { const i = idx.get(b.date); if (i !== undefined) out[i] = b.close; } return out;
}

/** One walk-forward of the score built from these tables (on these closes). */
function validateTables(names: string[], bars: SRBar[][], tables: ReturnTable[], opts: SROpts, cfg: SRValidateCfg, groups: number[] | undefined, change?: SRChange): RankValidateResult {
  const dates = unionDates(bars); const T = dates.length;
  const idx = new Map(dates.map((d, i) => [d, i]));
  const closes = bars.map((b) => alignClose(b, idx, T));
  const values = tables.map((t, i) => {
    const own = bars[i].map((b) => b.date);
    const s = forecastSeries(t, own, opts, "score");
    const row = new Float64Array(T).fill(NaN);
    own.forEach((d, k) => { row[idx.get(d)!] = s[k]; });
    return row;
  });
  const panel: RankPanel = { tickers: names, dates, closes, metrics: ["Seasonal score"], values: [values], ...fwdLevelOf(change) };
  return runRankValidate(panel, { ...DEFAULT_RV_CFG, weights: [1], dirs: [1], alpha: 1, every: cfg.every, years: cfg.years, nBuckets: cfg.nBuckets, horizons: barHorizons(cfg.horizons, opts.bar), minNames: 5, ...(groups ? { groups } : {}) });
}
/** The Validate outcome follows the change definition: level mode scores forward level changes. */
const fwdLevelOf = (change?: SRChange): { fwdLevel?: number } => (change?.mode === "level" ? { fwdLevel: change.scale } : {});

export function validateSeasonal(input: SRInput, cfg: SRValidateCfg, onStage?: (stage: string) => void): SRValidateResult {
  const t0 = Date.now();
  const groupsFor = cfg.withinGroups ? input.groups : undefined;
  const scoreTables = (raw: ReturnTable[]) => scoreTablesOf(raw, input);
  onStage?.("real");
  const { raw } = tablesFor(input);
  const ch = input.change;
  const real = validateTables(input.names, input.bars, scoreTables(raw), input.opts, cfg, groupsFor, ch);
  const out: SRValidateResult = { real, names: input.names.length, ms: 0 };
  if (cfg.placebo) {
    onStage?.("calendar placebo");
    out.placebo = validateTables(input.names, input.bars, scoreTables(raw.map((t, i) => calendarPlacebo(t, 1000 + i))), input.opts, cfg, groupsFor, ch);
  }
  if (cfg.randomWalk) {
    onStage?.("random walks");
    const rw = input.bars.map((b, i) => randomWalkBars(b.map((x) => x.date), dailyVol(b, ch), 5000 + i, ch));
    const ax = yearAxis(rw);
    out.randomWalk = validateTables(input.names, rw, scoreTables(rw.map((b) => buildReturnTable(b, input.opts.horizonDays, ax, ch, input.opts.bar))), input.opts, cfg, groupsFor, ch);
  }
  if (cfg.mined) {
    // The scan's live windows as a score, rebuilt at each rebalance date: out of
    // sample (only spans finished before the date) vs in sample (every year).
    const scan = cfg.scan ?? SEASONAL_SCAN_DEFAULTS;
    const dates = unionDates(input.bars); const T = dates.length;
    const idx = new Map(dates.map((d, i) => [d, i]));
    const closes = input.bars.map((b) => alignClose(b, idx, T));
    const ends = rebalanceIndices(dates, cfg.every, cfg.years, 0, Math.min(...cfg.horizons));
    for (const oos of [true, false]) {
      onStage?.(oos ? "mined windows (out of sample)" : "mined windows (in sample)");
      const values = input.bars.map((b) => {
        const row = new Float64Array(T).fill(NaN);
        for (const e of ends) { const s = minedScoreAt(b, dates[e], scan, oos, ch); if (s !== null) row[e] = s; }
        return row;
      });
      const panel: RankPanel = { tickers: input.names, dates, closes, metrics: ["Mined window score"], values: [values], ...fwdLevelOf(ch) };
      const res = runRankValidate(panel, { ...DEFAULT_RV_CFG, weights: [1], dirs: [1], alpha: 1, every: cfg.every, years: cfg.years, nBuckets: cfg.nBuckets, horizons: barHorizons(cfg.horizons, input.opts.bar), minNames: 5, ...(groupsFor ? { groups: groupsFor } : {}) });
      if (oos) out.minedOOS = res; else out.minedIS = res;
    }
  }
  out.ms = Date.now() - t0;
  return out;
}

/** Serialisable bars for postMessage (dates + Float64Array closes). */
export interface PackedBars { dates: string[]; closes: Float64Array }
export const packBars = (b: SRBar[]): PackedBars => ({ dates: b.map((x) => x.date), closes: Float64Array.from(b, (x) => x.close) });
export const unpackBars = (p: PackedBars): SRBar[] => p.dates.map((date, i) => ({ date, close: p.closes[i] }));
