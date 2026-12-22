// Runs the Book's long ÷ short charts (lib/bookRatios, docs/long-short-candidates-plan.md §3.1). The tiles are scored
// in Pair Rank's worker, which starts the indicator engine there. If that worker can't start, the page scores them
// itself. The shape readings use this thread's engine (on in the browser's main thread).
import { createSweepPool, type SweepPool } from "./sweepPool";
import { pairIndexOf, type ChunkPayload, type ChunkResult } from "./pairRank";
import { fetchHarsi, gridCharts, harsiTile } from "./harsiSetupClient";
import {
  LEG_BARS, SPARK_BARS, callOf, bothCall, cellsOf, judgeTf, legLogIndex, legPayload, minBarsOk, ratioJudge, ratioPanel, scoreTile, shapeReads, sparkOf, tilePayload,
  wholeCells, wholePayload, wholeRank, wholeSizes, findPayload, findRows, rankFind,
  type FindRow, type FindSide, type LegMember, type RatioCall, type RatioCell, type RatioJudge, type RatioLegInput, type RatioPanel, type RatioTf, type ShapeRead,
  type WholeCell, type WholeMember, type WholeRank, type WholeSizes,
} from "./bookRatios";

let pool: SweepPool | null = null;
function scorers(): SweepPool {
  return (pool ??= createSweepPool(() => new Worker(new URL("../workers/pairRank.worker.ts", import.meta.url), { type: "module" }), 1));
}
async function score(payload: ChunkPayload): Promise<ChunkResult> {
  const r = await scorers().run<ChunkResult>({ type: "run", payload }, async () => scoreTile(payload));
  if (!r) throw new Error("The ratio charts returned nothing");
  return r;
}

export interface RatioGridInput {
  /** Every book name's prices. */
  legs: RatioLegInput[];
  /** Each side in book order, with its weight for the leg chart. */
  longs: LegMember[];
  shorts: LegMember[];
  /** As-of view: every series cut at this day. */
  endDay?: number;
  judgeId: string;
  tf: RatioTf;
  /** YYYY-MM-DD: whether the newest week is finished is judged against it (the as-of date, else today). */
  today: string;
}

export interface LegRatio {
  call: RatioCall;
  daily?: RatioCall;
  weekly?: RatioCall;
  s: number;
  conf: number;
  why: string;
  /** The last year of long leg ÷ short leg, rebased to 1. */
  dates: string[];
  values: Float64Array;
  shape: ShapeRead;
}

export interface RatioGridResult {
  /** The names with prices, in book order (the grid's rows and columns). */
  longs: string[];
  shorts: string[];
  /** Book names with no prices on the axis. */
  missing: string[];
  /** Row-major longs × shorts. */
  cells: RatioCell[];
  /** Per cell: the last SPARK_BARS bars of long ÷ short, rebased to 1, and their shape. */
  sparks: Float64Array[];
  shapes: ShapeRead[];
  leg: LegRatio | null;
  judge: RatioJudge;
  tf: RatioTf;
  /** The newest bar on the axis. */
  lastDate: string;
}

/** Your HARSI pullback's tile for these charts (numerator, denominator), from the server, cut at the as-of day. */
async function harsiFor(charts: [string, string][], endDay: number | undefined, today: string, opts?: Parameters<typeof fetchHarsi>[2]): Promise<ChunkResult | null> {
  if (!charts.length) return null;
  const answers = await fetchHarsi(charts, endDay !== undefined ? today : undefined, opts);
  return answers ? harsiTile(charts, answers) : null;
}

export async function runRatioGrid(input: RatioGridInput): Promise<RatioGridResult> {
  const judge = ratioJudge(input.judgeId);
  input = { ...input, tf: judgeTf(judge, input.tf) };
  const panel = ratioPanel(input.legs, input.endDay);
  const priced = new Set(panel.labels.filter((_, i) => panel.series[i].some((v) => v === v)));
  const longs = input.longs.filter((m) => priced.has(m.label));
  const shorts = input.shorts.filter((m) => priced.has(m.label));
  const missing = [...input.longs, ...input.shorts].map((m) => m.label).filter((l) => !priced.has(l));
  const L = longs.map((m) => m.label), S = shorts.map((m) => m.label);
  const freqs: ("daily" | "weekly")[] = input.tf === "both" ? ["daily", "weekly"] : [input.tf];

  const tiles = judge.kind === "harsi"
    ? [await harsiFor(gridCharts(L, S), input.endDay, input.today)]
    : await Promise.all(freqs.map(async (f) => {
      const p = tilePayload(panel, L, S, judge, f, input.today);
      return p ? score(p) : null;
    }));
  const byFreq = (f: "daily" | "weekly") => (freqs.indexOf(f) >= 0 ? tiles[freqs.indexOf(f)] : null);
  const cells = L.length && S.length ? cellsOf(L, S, judge, input.tf, byFreq("daily"), byFreq("weekly")) : [];

  const idx = new Map(panel.labels.map((l, i) => [l, i] as const));
  const sparks = cells.map((c) => sparkOf(panel.series[idx.get(c.long)!], panel.series[idx.get(c.short)!], panel.dates, SPARK_BARS).values);
  const shapes = shapeReads(sparks, SPARK_BARS);

  const leg = L.length && S.length ? await legRatio(panel, longs, shorts, judge, input.tf, input.today) : null;

  return { longs: L, shorts: S, missing, cells, sparks, shapes, leg, judge, tf: input.tf, lastDate: panel.dates[panel.dates.length - 1] ?? "" };
}

/** The long leg ÷ the short leg, scored like a cell, with its last year as a chart. */
async function legRatio(panel: RatioPanel, longs: LegMember[], shorts: LegMember[], judge: RatioJudge, tf: RatioTf, today: string): Promise<LegRatio> {
  const freqs: ("daily" | "weekly")[] = tf === "both" ? ["daily", "weekly"] : [tf];
  const ll = legLogIndex(panel, longs), sl = legLogIndex(panel, shorts);
  if (judge.kind === "harsi") {
    // The legs together are an index of closes: no candles for a HARSI, so the leg chart is drawn but not judged.
    const chart = sparkOf(ll, sl, panel.dates, LEG_BARS);
    return {
      call: "unclear", s: 0, conf: 0,
      why: "Your HARSI pullback is read on each pair's own candles. The legs together are an index of closes with no highs or lows, so this chart isn't judged by it.",
      dates: chart.dates, values: chart.values, shape: shapeReads([chart.values], LEG_BARS)[0],
    };
  }
  const legTiles = await Promise.all(freqs.map((f) => score(legPayload(panel.dates, ll, sl, judge, f, today))));
  const reads = legTiles.map((r, k) => ({
    call: minBarsOk(r.bars[0], freqs[k]) ? callOf(r.s[0], r.conf[0], judge.tau, judge.confMin) : ("unclear" as RatioCall),
    s: r.s[0], conf: r.conf[0], why: r.whys[0] ?? "",
  }));
  const chart = sparkOf(ll, sl, panel.dates, LEG_BARS);
  const d = tf === "weekly" ? null : reads[0];
  const w = tf === "daily" ? null : reads[reads.length - 1];
  const main = (tf === "weekly" ? w : d)!;
  return {
    call: tf === "both" ? bothCall(d!.call, w!.call) : main.call,
    ...(tf === "both" ? { daily: d!.call, weekly: w!.call } : {}),
    s: main.s,
    conf: main.conf,
    why: tf === "both" ? `Daily:\n${d!.why}\nWeekly:\n${w!.why}` : main.why,
    dates: chart.dates,
    values: chart.values,
    shape: shapeReads([chart.values], LEG_BARS)[0],
  };
}

// ── The whole book against itself (plan §12) ─────────────────────────────────────────────────────────────────────

export interface WholeInput {
  legs: RatioLegInput[];
  /** Every book name in book order (longs, then shorts), with its side and size. */
  members: WholeMember[];
  /** Weights for the leg chart (the matrix's Equal / By size). */
  weightOf: (t: string) => number;
  endDay?: number;
  judgeId: string;
  tf: RatioTf;
  today: string;
}

export interface WholeResult {
  /** The priced names, in book order (the cells' index order). */
  members: WholeMember[];
  missing: string[];
  /** n × n, row-major, null on the diagonal: row ÷ column. */
  cells: Array<WholeCell | null>;
  sparks: Array<Float64Array | null>;
  shapes: Array<ShapeRead | null>;
  /** Daily Ranks' order (place 1 first), on `rankTf`: daily, unless the charts are weekly only. */
  rank: WholeRank[];
  rankTf: "daily" | "weekly";
  unranked: string[];
  /** Daily Ranks' sizes on the Book's totals; null unless every ranked name has a size. */
  sizes: WholeSizes | null;
  leg: LegRatio | null;
  judge: RatioJudge;
  tf: RatioTf;
  lastDate: string;
}

export async function runWholeBook(input: WholeInput): Promise<WholeResult> {
  const judge = ratioJudge(input.judgeId);
  input = { ...input, tf: judgeTf(judge, input.tf) };
  const panel = ratioPanel(input.legs, input.endDay);
  const priced = new Set(panel.labels.filter((_, i) => panel.series[i].some((v) => v === v)));
  const members = input.members.filter((m) => priced.has(m.label));
  const missing = input.members.map((m) => m.label).filter((l) => !priced.has(l));
  const names = members.map((m) => m.label);
  const n = names.length;
  const freqs: ("daily" | "weekly")[] = input.tf === "both" ? ["daily", "weekly"] : [input.tf];
  const tiles = judge.kind === "harsi"
    ? [n >= 2 ? await harsiFor(wholeCharts(names), input.endDay, input.today) : null]
    : await Promise.all(freqs.map(async (f) => {
      const p = wholePayload(panel, names, judge, f, input.today);
      return p ? score(p) : null;
    }));
  const byFreq = (f: "daily" | "weekly") => (freqs.indexOf(f) >= 0 ? tiles[freqs.indexOf(f)] : null);
  const cells = n >= 2 ? wholeCells(members, judge, input.tf, byFreq("daily"), byFreq("weekly")) : [];

  const idx = new Map(panel.labels.map((l, i) => [l, i] as const));
  const sparks: Array<Float64Array | null> = cells.map((c) => (c ? sparkOf(panel.series[idx.get(c.a)!], panel.series[idx.get(c.b)!], panel.dates, SPARK_BARS).values : null));
  const drawn = sparks.map((x, k) => ({ x, k })).filter((y): y is { x: Float64Array; k: number } => y.x !== null);
  const reads = shapeReads(drawn.map((y) => y.x), SPARK_BARS);
  const shapes: Array<ShapeRead | null> = sparks.map(() => null);
  drawn.forEach((y, q) => { shapes[y.k] = reads[q]; });

  const rankTf: "daily" | "weekly" = input.tf === "weekly" ? "weekly" : "daily";
  const rankTile = byFreq(rankTf);
  const ranked = rankTile && n >= 2 ? wholeRank(members, rankTile, judge, rankTf) : { rows: [], unranked: names };
  const sizes = wholeSizes(ranked.rows, members, judge.tau);

  const longs = members.filter((m) => m.side === "long").map((m) => ({ label: m.label, weight: input.weightOf(m.label) }));
  const shorts = members.filter((m) => m.side === "short").map((m) => ({ label: m.label, weight: input.weightOf(m.label) }));
  const leg = longs.length && shorts.length ? await legRatio(panel, longs, shorts, judge, input.tf, input.today) : null;

  return { members, missing, cells, sparks, shapes, rank: ranked.rows, rankTf, unranked: ranked.unranked, sizes, leg, judge, tf: input.tf, lastDate: panel.dates[panel.dates.length - 1] ?? "" };
}

/** Every pair of `names` once, in Pair Rank's canonical order (pairIndexOf: the lower index over the higher). */
export function wholeCharts(names: readonly string[]): [string, string][] {
  const n = names.length;
  const out: [string, string][] = new Array((n * (n - 1)) / 2);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out[pairIndexOf(n, i, j)] = [names[i], names[j]];
  return out;
}

// ── The finder (plan §3.2, F2) ───────────────────────────────────────────────────────────────────────────────────

/** Candidates per tile: small enough to show progress and spread over the workers, large enough that the other leg's
 *  lines are read few times. */
export const FIND_BLOCK = 48;

let findPool: SweepPool | null = null;
function finders(): SweepPool {
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
  return (findPool ??= createSweepPool(() => new Worker(new URL("../workers/pairRank.worker.ts", import.meta.url), { type: "module" }), Math.max(1, Math.min(3, cores - 1))));
}

export interface FindInput {
  /** Prices for the other leg and every candidate. */
  legs: RatioLegInput[];
  side: FindSide;
  /** The other leg, in book order: your longs for a new short, your shorts for a new long. */
  others: string[];
  cands: string[];
  endDay?: number;
  judgeId: string;
  tf: RatioTf;
  pass: number;
  today: string;
  /** Candidates per tile (FIND_BLOCK). */
  block?: number;
  /** Stop between blocks (a newer run started). */
  isCancelled?: () => boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface FindResult {
  side: FindSide;
  /** The other leg's names with prices (the strip's charts), in book order. */
  others: string[];
  othersMissing: string[];
  /** Ranked: passing first (lib/bookRatios rankFind). */
  rows: FindRow[];
  /** Candidates with no prices on the axis. */
  missing: string[];
  /** The axis the charts are drawn from (sparks are cut from it on demand). */
  panel: RatioPanel;
  judge: RatioJudge;
  tf: RatioTf;
  pass: number;
  lastDate: string;
}

/** Null when cancelled. */
export async function runFind(input: FindInput): Promise<FindResult | null> {
  const judge = ratioJudge(input.judgeId);
  input = { ...input, tf: judgeTf(judge, input.tf) };
  const panel = ratioPanel(input.legs, input.endDay);
  const priced = new Set(panel.labels.filter((_, i) => panel.series[i].some((v) => v === v)));
  const others = input.others.filter((t) => priced.has(t));
  const othersMissing = input.others.filter((t) => !priced.has(t));
  const otherSet = new Set(others);
  const cands = input.cands.filter((t, i, a) => priced.has(t) && !otherSet.has(t) && a.indexOf(t) === i);
  const missing = input.cands.filter((t) => !priced.has(t));
  const freqs: ("daily" | "weekly")[] = input.tf === "both" ? ["daily", "weekly"] : [input.tf];
  const blocks: string[][] = [];
  const size = Math.max(1, input.block ?? FIND_BLOCK);
  for (let i = 0; i < cands.length; i += size) blocks.push(cands.slice(i, i + size));
  if (judge.kind === "harsi") {
    // One ask of the server for every chart: each name's bars are read once.
    const longs = input.side === "short" ? others : cands, shorts = input.side === "short" ? cands : others;
    input.onProgress?.(0, cands.length);
    const tile = others.length && cands.length
      ? await harsiFor(gridCharts(longs, shorts), input.endDay, input.today, {
        isCancelled: input.isCancelled,
        onProgress: (done, total) => input.onProgress?.(Math.round((done / Math.max(1, total)) * cands.length), cands.length),
      })
      : null;
    if (input.isCancelled?.() || (others.length && cands.length && !tile)) return null;
    const rows = others.length ? rankFind(findRows(input.side, others, cands, judge, "daily", tile, null, input.pass)) : [];
    return { side: input.side, others, othersMissing, rows, missing, panel, judge, tf: input.tf, pass: input.pass, lastDate: panel.dates[panel.dates.length - 1] ?? "" };
  }
  const out: FindRow[][] = new Array(blocks.length);
  const pool = finders();
  let next = 0, done = 0;
  input.onProgress?.(0, cands.length);
  const lane = async () => {
    while (next < blocks.length) {
      if (input.isCancelled?.()) return;
      const b = next++;
      const block = blocks[b];
      const tiles = await Promise.all(freqs.map(async (f) => {
        const p = findPayload(panel, input.side, others, block, judge, f, input.today);
        if (!p) return null;
        const r = await pool.run<ChunkResult>({ type: "run", payload: p }, async () => scoreTile(p));
        if (!r) throw new Error("The finder's charts returned nothing");
        return r;
      }));
      const byFreq = (f: "daily" | "weekly") => (freqs.indexOf(f) >= 0 ? tiles[freqs.indexOf(f)] : null);
      out[b] = findRows(input.side, others, block, judge, input.tf, byFreq("daily"), byFreq("weekly"), input.pass);
      done += block.length;
      input.onProgress?.(done, cands.length);
    }
  };
  if (others.length) await Promise.all(Array.from({ length: Math.max(1, pool.size) }, lane));
  if (input.isCancelled?.()) return null;
  const rows = others.length ? rankFind(out.flat()) : [];
  return {
    side: input.side, others, othersMissing, rows, missing, panel, judge, tf: input.tf, pass: input.pass,
    lastDate: panel.dates[panel.dates.length - 1] ?? "",
  };
}

/** A finder row's small charts: each ratio's last SPARK_BARS bars (the side's way up), and their shape. */
export function findSparks(res: FindResult, row: FindRow, withShape = false): { other: string; spark: Float64Array; shape: ShapeRead | null }[] {
  const idx = new Map(res.panel.labels.map((l, i) => [l, i] as const));
  const sparks = row.cells.map((c) => {
    const [a, b] = res.side === "short" ? [c.other, row.t] : [row.t, c.other];
    return sparkOf(res.panel.series[idx.get(a)!], res.panel.series[idx.get(b)!], res.panel.dates, SPARK_BARS).values;
  });
  const shapes = withShape ? shapeReads(sparks, SPARK_BARS) : null;
  return row.cells.map((c, k) => ({ other: c.other, spark: sparks[k], shape: shapes ? shapes[k] : null }));
}
