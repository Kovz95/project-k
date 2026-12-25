// The connector's tools for the pages outside Research that compute in the browser (docs/mcp-full-app-plan.md B6).
// Each runs the page's own code in the screens' worker (server/alerts/pageRuns.ts) through a try, as ma_cross runs
// its optimizer: one at a time, nothing stored. tools.ts registers them with siteTools' try helper.
import { z } from "zod";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import type { Kit } from "./siteTools";
import type { Ctx } from "./tools";

export interface PageRunKit {
  /** A research run through a try (server/alerts/tryRun.ts), waited on as long as the call or job allows. */
  tryRun: (screenId: string, spec: unknown, fresh: boolean, ctx: Ctx) => Promise<Record<string, any>>;
}

const PRESET_IDS = JUDGE_PRESETS.map((p) => p.id) as [string, ...string[]];
const FREQS = ["hourly", "daily", "weekly", "monthly"] as const;
const LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
const PAIR_RANK_CAUTION = "A ranking of how each pair's chart stands, judged as asked: the site has not shown that any judge predicts returns.";

/** What Pair Rank's two tools take alike: the names, how pairs are judged, the bars and the scope. */
const PAIR_INPUTS = {
  tickers: z.array(z.string()).max(1000).optional(), list: z.string().max(120).optional(),
  preset: z.enum(PRESET_IDS).optional(),
  judges: z.array(z.object({
    id: z.string().min(1).max(40), weight: z.number().min(0).max(10).optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(),
    params: z.record(z.number()).optional(),
  }).strict()).min(1).max(12).optional(),
  basis: z.string().min(1).max(60).optional(), frequency: z.enum(FREQS).optional(),
  within: z.enum(LEVELS).optional(), min_group: z.number().int().min(2).max(50).optional(),
  aggregation: z.enum(["mean", "copeland", "bt"]).optional(), min_bars: z.number().int().min(20).max(5000).optional(),
  fresh: z.boolean().default(false),
};
interface PairArgs {
  tickers?: string[]; list?: string; preset?: string; judges?: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>;
  basis?: string; frequency?: (typeof FREQS)[number]; within?: (typeof LEVELS)[number]; min_group?: number; aggregation?: "mean" | "copeland" | "bt"; min_bars?: number; fresh: boolean;
}
/** The names asked for, the settings in the page's own names (server/alerts/pageRuns.ts PairRankAsk), and what to echo. */
async function pairAsk(k: Kit, a: PairArgs, ctx: Ctx, least: number) {
  if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
  if (a.preset && a.judges) throw new Error("give a preset or judges, one of the two");
  if (a.min_group && !a.within) throw new Error("min_group goes with within");
  const names = k.tickersOf(a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!, 100, ctx);
  if (names.length < least) throw new Error(least === 5 ? "Need at least 5 legs to validate." : "Pair Rank needs at least 3 names");
  // pages/PairRank.tsx: the page's settings (lib/pairRankSettings), its defaults where nothing was asked.
  const cfg = {
    ...(a.preset ? { presetId: a.preset } : {}), ...(a.judges ? { judges: a.judges } : {}),
    ...(a.basis ? { basis: a.basis } : {}), ...(a.frequency ? { freq: a.frequency } : {}), ...(a.aggregation ? { aggregation: a.aggregation } : {}),
    ...(a.min_bars ? { minBars: a.min_bars } : {}),
    ...(a.within ? { within: { level: a.within, minGroup: a.min_group ?? 2 } } : {}),
  };
  const asked = { names: names.length, ...(a.preset ? { preset: a.preset } : {}), ...(a.judges ? { judges: a.judges.length } : {}), ...(a.within ? { within: a.within } : {}) };
  return { names, cfg, asked };
}
const VALIDATE_CAUTION = "A walk-forward over past rebalance dates: each date's ranking from the bars up to it, held to the returns that followed. "
  + "The page lights |t| ≥ 2. Many judges and settings can be tried, so one that held before is one result among many: the site has not shown that any judge predicts returns.";

export function pageReadTools(k: Kit, runs: PageRunKit): void {
  const { tool, api, round, READ_ONLY } = k;
  const { tryRun } = runs;

  tool("pair_rank", {
    title: "Pair Rank",
    description: [
      "Pair Rank run on names by the page's own code: every pair is judged on the chart of one against the other, and the verdicts add up to a ranking 1…N. Nothing is saved.",
      `Judged by a \`preset\` (${JUDGE_PRESETS.map((p) => `${p.id}: ${p.label.toLowerCase()}`).join("; ")}; default ${JUDGE_PRESETS[0].id}), or \`judges\`, the page's built-in judges by id with weight, sign and settings (a wrong one is answered with the list).`,
      "relval reads P/FFO (FY1) unless `basis` names another multiple. `ladder` reads two or more bar sizes top-down; `within` ranks only pairs sharing a classification value, each group apart.",
      "Each row: place (in its group with `within`), score, pairs won, lost and too close, average margin, agreement with the order, best and worst pair. `calls`: the strongest decided pairs.",
      "`consistency`: 1 = no cycles (A over B over C over A). Names under `min_bars` bars are listed, not ranked; a name off the workbook has prices only and no group.",
      "If it answers `running`, call again with the same arguments (or start_job).",
    ].join(" "),
    inputSchema: {
      ...PAIR_INPUTS,
      ladder: z.array(z.enum(FREQS)).min(2).max(4).optional(), ladder_rule: z.enum(["ladder", "confluence", "stack"]).optional(),
      include_forming: z.boolean().optional(), calls: z.number().int().min(0).max(50).default(10),
    },
    annotations: { ...READ_ONLY, title: "Pair Rank" },
  }, (async (a: PairArgs & { ladder?: Array<(typeof FREQS)[number]>; ladder_rule?: "ladder" | "confluence" | "stack"; include_forming?: boolean; calls: number }, ctx: Ctx) => {
    if (a.ladder && a.frequency) throw new Error("a ladder reads its own bar sizes: give frequency or ladder, one of the two");
    if (a.ladder_rule && !a.ladder) throw new Error("ladder_rule goes with a ladder");
    // The page's own minimum: 3 names, or one group of 2 when within groups.
    const { names, cfg: base, asked } = await pairAsk(k, a, ctx, a.within ? 2 : 3);
    const cfg = { ...base, ...(a.include_forming ? { partial: true } : {}), ...(a.ladder ? { ladder: { rungs: a.ladder, rule: a.ladder_rule ?? "ladder" } } : {}) };
    const t = await tryRun("research-pair-rank", { legs: names, cfg, calls: a.calls }, a.fresh, ctx);
    if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call pair_rank again with the same arguments to read it (or start_job, which waits)" };
    const r = t.data as Record<string, any>;
    const within = !!r.settings?.within;
    return {
      asked, judged_by: r.presetLabel,
      judges: r.judges, settings: r.settings, last_bar: r.lastDate || null, data_to: t.dataDate, seconds: Math.round(t.ms / 1000),
      ranked: r.ranked, ...(r.rungCount ? { bar_sizes: r.rungCount } : {}),
      rows: (r.rows as Record<string, any>[]).map((x) => ({
        place: x.place, ticker: x.t, ...(within ? { group: x.group, group_size: x.groupSize, pooled_place: x.pooled } : {}),
        score: round(x.score, 4), won: x.wins, lost: x.losses, too_close: x.neutral, average_margin: round(x.margin, 4), agreement: round(x.agree, 3),
        best_pair: x.best, worst_pair: x.worst, ...(x.aligned !== undefined ? { bar_sizes_agreeing: round(x.aligned, 3) } : {}),
      })),
      ...(a.calls ? { strongest_calls: (r.calls as Record<string, any>[]).map((c) => ({ over: c.a, under: c.b, margin: round(c.s, 4) })) } : {}),
      ...(r.groups ? { groups: (r.groups as Record<string, any>[]).map((g) => ({ group: g.label, names: g.size, pairs: g.pairs, consistency: round(g.consistency, 3) })) } : { consistency: round(r.consistency, 3) }),
      decided_pairs: r.decidedPairs, too_close_pairs: r.neutralPairs,
      ...(r.dropped?.length ? { too_little_history: r.dropped } : {}),
      ...(r.leftOut && (r.leftOut.small.length || r.leftOut.unclassified.length) ? { left_out: { group_too_small: r.leftOut.small, no_group: r.leftOut.unclassified } } : {}),
      caution: PAIR_RANK_CAUTION,
    };
  }));

  tool("pair_rank_validate", {
    title: "Pair Rank: validate",
    description: [
      "Pair Rank's Validate tab run on names by the page's own code: on each past rebalance date (month-ends; week-ends on hourly bars) the names are ranked from the bars up to that date,",
      "and the ranking is held to the returns that followed. Nothing is saved. Takes pair_rank's settings (one bar size: no ladder) and `years` of dates (the page's default 5);",
      "`all_presets` validates every preset of the basis side by side, as the page's \"compare all presets\" does.",
      "Each judge set: its ranking's rank correlation with forward returns (mean IC, its t, the share of dates it was positive) and the top-minus-bottom quintile spread (per period, annualised, hit rate) at two horizons;",
      "the pair book (each pair's verdict, the order's implied one and their difference, held to the pair's return; the top 10 and 25 pairs); each member judge alone; and the fitted weights the page proposes with their out-of-sample IC.",
      "Forward returns are price returns, on a multiple basis too. If it answers `running`, call again with the same arguments (or start_job).",
    ].join(" "),
    // `ladder` only to refuse it: left out of the schema, it would be dropped and the run would validate daily bars.
    inputSchema: { ...PAIR_INPUTS, years: z.number().int().min(1).max(20).default(5), all_presets: z.boolean().default(false), ladder: z.array(z.enum(FREQS)).optional() },
    annotations: { ...READ_ONLY, title: "Pair Rank: validate" },
  }, (async (a: PairArgs & { years: number; all_presets: boolean; ladder?: string[] }, ctx: Ctx) => {
    if (a.ladder) throw new Error("the ladder's validation isn't in the connector yet: validate one bar size (frequency)");
    if (a.all_presets && (a.preset || a.judges)) throw new Error("all_presets validates every preset of the basis: leave preset and judges out");
    const { names, cfg, asked } = await pairAsk(k, a, ctx, 5);
    const t = await tryRun("research-pair-rank-validate", { legs: names, cfg, years: a.years, allPresets: a.all_presets }, a.fresh, ctx);
    if (t.status === "running") return { asked, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call pair_rank_validate again with the same arguments to read it (or start_job, which waits)" };
    const r = t.data as Record<string, any>;
    const ranking = (xs: Record<string, any>[]) => xs.map((m) => ({
      horizon: m.horizon, dates: m.periods, mean_ic: round(m.meanIc, 3), ic_t: round(m.icT, 3), ic_positive: round(m.hitRate, 3),
      spread_per_period: round(m.meanSpread, 3), spread_annual: round(m.annSpread, 3), spread_positive: round(m.spreadHit, 3),
    }));
    const stat = (x: Record<string, any>) => ({ mean: round(x.mean, 3), t: round(x.t, 3), t_nw: round(x.tNW, 3), positive: round(x.hit, 3), dates: x.periods });
    return {
      asked: { ...asked, years: r.years, ...(a.all_presets ? { all_presets: true } : {}) },
      judges: a.all_presets ? undefined : r.judges, settings: r.settings, data_to: t.dataDate, seconds: Math.round(t.ms / 1000),
      validated: r.validated, ...(r.dropped?.length ? { too_little_history: r.dropped } : {}),
      ...(r.groups ? { groups: r.groups.map((g: Record<string, any>) => ({ group: g.label, names: g.size })) } : {}),
      ...(r.leftOut && (r.leftOut.small.length || r.leftOut.unclassified.length) ? { left_out: { group_too_small: r.leftOut.small, no_group: r.leftOut.unclassified } } : {}),
      dates: r.dates, horizons: r.horizons,
      sets: (r.entries as Record<string, any>[]).map((e, i) => ({
        judged_by: e.label, preset: e.presetId, ...(i === r.best && r.entries.length > 1 ? { strongest: true } : {}), neutral_band: e.tau, confidence_floor: e.confMin, names: e.names,
        ranking: ranking(e.ranking),
        pair_book: {
          books: e.pairBook.topKs, most_pairs_a_name: e.pairBook.nameCap, decided_pairs_a_date: round(e.pairBook.meanDecided, 3), share_unexplained_by_order: round(e.pairBook.meanExcessShare, 3),
          horizons: (e.pairBook.horizons as Record<string, any>[]).map((h) => ({
            horizon: h.horizon,
            ic: Object.fromEntries(Object.entries(h.ic as Record<string, any>).map(([sig, x]) => [sig, stat(x)])),
            top: Object.fromEntries(Object.entries(h.top as Record<string, any[]>).map(([sig, xs]) => [sig, xs.map((x) => ({ pairs: x.k, ...stat(x), annual: round(x.ann, 3) }))])),
          })),
        },
        ...(e.members ? { members: (e.members as Record<string, any>[]).map((m) => ({ judge: m.label, ...(m.series ? { series: m.series } : {}), weight: m.weight, sign: m.sign, ranking: ranking(m.ranking) })) } : {}),
        ...(e.fit ? { fitted_weights: {
          proposal: (e.fit.members as string[]).map((id, j) => ({ judge: id, weight: round(e.fit.weights[j], 3), sign: e.fit.signs[j] })),
          out_of_sample_ic: round(e.fit.oosIc, 3), out_of_sample_t: round(e.fit.oosT, 3), out_of_sample_dates: e.fit.oosPeriods, in_sample_ic: round(e.fit.inIc, 3),
        } } : {}),
      })),
      caution: VALIDATE_CAUTION,
    };
  }));
}
