// Runs the Book's long ÷ short charts (lib/bookRatios, docs/long-short-candidates-plan.md §3.1). The tiles are scored
// in Pair Rank's worker, which starts the indicator engine there. If that worker can't start, the page scores them
// itself. The shape readings use this thread's engine (on in the browser's main thread).
import { createSweepPool, type SweepPool } from "./sweepPool";
import type { ChunkPayload, ChunkResult } from "./pairRank";
import {
  LEG_BARS, SPARK_BARS, callOf, bothCall, cellsOf, legLogIndex, legPayload, minBarsOk, ratioJudge, ratioPanel, scoreTile, shapeReads, sparkOf, tilePayload,
  type LegMember, type RatioCall, type RatioCell, type RatioJudge, type RatioLegInput, type RatioTf, type ShapeRead,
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

export async function runRatioGrid(input: RatioGridInput): Promise<RatioGridResult> {
  const judge = ratioJudge(input.judgeId);
  const panel = ratioPanel(input.legs, input.endDay);
  const priced = new Set(panel.labels.filter((_, i) => panel.series[i].some((v) => v === v)));
  const longs = input.longs.filter((m) => priced.has(m.label));
  const shorts = input.shorts.filter((m) => priced.has(m.label));
  const missing = [...input.longs, ...input.shorts].map((m) => m.label).filter((l) => !priced.has(l));
  const L = longs.map((m) => m.label), S = shorts.map((m) => m.label);
  const freqs: ("daily" | "weekly")[] = input.tf === "both" ? ["daily", "weekly"] : [input.tf];

  const tiles = await Promise.all(freqs.map(async (f) => {
    const p = tilePayload(panel, L, S, judge, f, input.today);
    return p ? score(p) : null;
  }));
  const byFreq = (f: "daily" | "weekly") => (freqs.indexOf(f) >= 0 ? tiles[freqs.indexOf(f)] : null);
  const cells = L.length && S.length ? cellsOf(L, S, judge, input.tf, byFreq("daily"), byFreq("weekly")) : [];

  const idx = new Map(panel.labels.map((l, i) => [l, i] as const));
  const sparks = cells.map((c) => sparkOf(panel.series[idx.get(c.long)!], panel.series[idx.get(c.short)!], panel.dates, SPARK_BARS).values);
  const shapes = shapeReads(sparks, SPARK_BARS);

  let leg: LegRatio | null = null;
  if (L.length && S.length) {
    const ll = legLogIndex(panel, longs), sl = legLogIndex(panel, shorts);
    const legTiles = await Promise.all(freqs.map((f) => score(legPayload(panel.dates, ll, sl, judge, f, input.today))));
    const reads = legTiles.map((r, k) => ({
      call: minBarsOk(r.bars[0], freqs[k]) ? callOf(r.s[0], r.conf[0], judge.tau, judge.confMin) : ("unclear" as RatioCall),
      s: r.s[0], conf: r.conf[0], why: r.whys[0] ?? "",
    }));
    const chart = sparkOf(ll, sl, panel.dates, LEG_BARS);
    const d = input.tf === "weekly" ? null : reads[0];
    const w = input.tf === "daily" ? null : reads[reads.length - 1];
    const main = (input.tf === "weekly" ? w : d)!;
    leg = {
      call: input.tf === "both" ? bothCall(d!.call, w!.call) : main.call,
      ...(input.tf === "both" ? { daily: d!.call, weekly: w!.call } : {}),
      s: main.s,
      conf: main.conf,
      why: input.tf === "both" ? `Daily:\n${d!.why}\nWeekly:\n${w!.why}` : main.why,
      dates: chart.dates,
      values: chart.values,
      shape: shapeReads([chart.values], LEG_BARS)[0],
    };
  }

  return { longs: L, shorts: S, missing, cells, sparks, shapes, leg, judge, tf: input.tf, lastDate: panel.dates[panel.dates.length - 1] ?? "" };
}
