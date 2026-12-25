// The connector's tools for the pages outside Research that compute in the browser (docs/mcp-full-app-plan.md B6).
// Each runs the page's own code in the screens' worker (server/alerts/pageRuns.ts) through a try, as ma_cross runs
// its optimizer: one at a time, nothing stored. tools.ts registers them with siteTools' try helper.
import { z } from "zod";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import { CORR_MODES, CORR_SAMPLES, DISLOC_DEFAULTS, DISLOC_MODES, MATRIX_DEFAULTS, PAIRWISE_DEFAULTS } from "@/lib/correlationRuns";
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

  // ── Correlation (/correlation): its Pairwise, Matrix and Dislocations tabs (server/alerts/pageRuns.ts) ──
  const SPEC = z.string().min(1).max(120).describe("TICKER (its close), TICKER:metric, or MACRO:id");
  const okSpec = (x: string) => /^MACRO:/i.test(x) || k.okTicker(x.split(":")[0]);
  const specsOf = (xs: string[], max: number, ctx: Ctx) => {
    const out = [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
    const bad = out.filter((x) => !okSpec(x));
    if (bad.length) throw new Error(`not a series: ${bad.slice(0, 5).join(", ")}`);
    const cap = ctx?.big ? max * 10 : max;
    if (out.length > cap) throw new Error(ctx?.big ? `at most ${cap} series a job (got ${out.length})` : `at most ${max} series a call (got ${out.length}): use start_job for up to ${max * 10}`);
    return out;
  };
  const running = (name: string, t: Record<string, any>) => ({ running: true, seconds_so_far: Math.round(t.ms / 1000), note: `still running, and it carries on: call ${name} again with the same arguments to read it (or start_job, which waits)` });

  tool("pair_correlation", {
    title: "Correlation: a pair",
    description: [
      "Correlation's Pairwise tab on two series, by the page's own code: their correlation (Pearson and Spearman), R², beta and alpha, adjusted for autocorrelation (effective N, t, p),",
      "the rolling correlation over `window` bars (its last value, range, where the last sits in its own history, month-ends), the rolling beta, which lead or lag correlates most,",
      "each leg's autocorrelation, whether each is stationary and whether the pair is cointegrated. A leg is TICKER (its close), TICKER:metric or MACRO:id.",
      `Modes: ${CORR_MODES.join(", ")} (default ${PAIRWISE_DEFAULTS.mode}). \`sample\` limits the statistics to the last years (rolling lines use all history).`,
      "`lag` correlates A now with B that many bars before. `timeframes` adds the page's TF Divergence: the same window on hourly, daily, weekly and monthly bars.",
    ].join(" "),
    inputSchema: {
      a: SPEC, b: SPEC, mode: z.enum(CORR_MODES as [string, ...string[]]).optional(), window: z.number().int().min(5).max(2520).optional(),
      frequency: z.enum(["hourly", "daily", "weekly", "monthly", "quarterly"]).optional(), lag: z.number().int().min(-500).max(500).optional(),
      sample: z.enum(CORR_SAMPLES.map((x) => x.key) as [string, ...string[]]).optional(), extra_window: z.number().int().min(5).max(2520).optional(),
      timeframes: z.boolean().default(false), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Correlation: a pair" },
  }, (async (a: { a: string; b: string; mode?: string; window?: number; frequency?: string; lag?: number; sample?: string; extra_window?: number; timeframes: boolean; fresh: boolean }, ctx: Ctx) => {
    const [x, y] = specsOf([a.a, a.b], 2, ctx);
    if (!y) throw new Error("give two different series");
    const t = await tryRun("research-correlation-pair", { a: x, b: y, mode: a.mode, window: a.window, freq: a.frequency, lag: a.lag, sample: a.sample, extraWindow: a.extra_window, timeframes: a.timeframes }, a.fresh, ctx);
    if (t.status === "running") return running("pair_correlation", t);
    return { ...(t.data as Record<string, unknown>), data_to: t.dataDate };
  }));

  tool("correlation_matrix", {
    title: "Correlation: a group's matrix",
    description: [
      "Correlation's Matrix tab on a group, by the page's own code: every pair's correlation over the lookback, the most and least correlated pairs, each name's average correlation with the rest,",
      "and the page's hierarchical clusters with HRP weights (inverse-risk weights down the cluster tree, vols on the matrix's bars). Give `series` (TICKER, TICKER:metric, MACRO:id) or a saved `list` with a `metric`.",
      `\`window\` is in trading days (default ${MATRIX_DEFAULTS.window}); weekly and monthly bars count it in their own bars. Up to 40 names the whole matrix is in the answer.`,
      "A group over 80 names, weekly or monthly bars, or names off the workbook go the page's group-run way (its numbers say which: `path`).",
    ].join(" "),
    inputSchema: {
      series: z.array(SPEC).max(3000).optional(), list: z.string().max(120).optional(), metric: z.string().min(1).max(60).optional(),
      mode: z.enum(CORR_MODES as [string, ...string[]]).optional(), window: z.number().int().min(20).max(5000).optional(),
      frequency: z.enum(["daily", "weekly", "monthly"]).optional(), lag: z.number().int().min(-250).max(250).optional(),
      clusters: z.number().int().min(2).max(20).optional(), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Correlation: a group's matrix" },
  }, (async (a: { series?: string[]; list?: string; metric?: string; mode?: string; window?: number; frequency?: string; lag?: number; clusters?: number; fresh: boolean }, ctx: Ctx) => {
    if (!!a.list === !!a.series?.length) throw new Error("give series or a saved list, one of the two");
    if (a.metric && !a.list) throw new Error("metric goes with a list: write a series as TICKER:metric");
    const specs = specsOf(a.list ? (await k.basket(api, a.list)).tickers.map((x) => `${x}:${a.metric ?? MATRIX_DEFAULTS.metric}`) : a.series!, 300, ctx);
    if (specs.length < 2) throw new Error("a matrix needs two series or more");
    const t = await tryRun("research-correlation-matrix", { specs, mode: a.mode, window: a.window, freq: a.frequency, lag: a.lag, clusters: a.clusters }, a.fresh, ctx);
    if (t.status === "running") return running("correlation_matrix", t);
    return { ...(t.data as Record<string, unknown>), data_to: t.dataDate };
  }));

  tool("dislocation_scan", {
    title: "Correlation: dislocations",
    description: [
      "Correlation's Dislocations tab on a group, by the page's own code: pairs whose correlation has come apart from its own normal, ranked.",
      `Modes: crossTF (one timeframe out of line with the others), breakdown, spreadZ (the price spread stretched while correlation holds), recoupling, and idio (a name drifting from its subindustry peers). Default ${DISLOC_DEFAULTS.mode}.`,
      "Each pair: its kind, the worst and anchor timeframes and the z gap, each timeframe's correlation now against its mean (z, percentile), the spread's z and half-life, who moved, and the page's suggestion.",
      `\`window\` in bars (default ${DISLOC_DEFAULTS.window}), \`z\`, \`anchor\` and \`min_baseline\` as the tab's fields; \`base\` weekly for breakdown, spreadZ and recoupling.`,
      "Past 8,000 pairs or with names off the workbook it runs the page's group way. Names off the workbook carry no subindustry here, so idio leaves them out.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      mode: z.enum(DISLOC_MODES as [string, ...string[]]).optional(), window: z.number().int().min(20).max(500).optional(),
      z: z.number().min(0.5).max(10).optional(), anchor: z.number().min(0.1).max(10).optional(), min_baseline: z.number().min(0).max(0.9).optional(),
      base: z.enum(["daily", "weekly"]).optional(), top: z.number().int().min(1).max(100).default(25), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Correlation: dislocations" },
  }, (async (a: { tickers?: string[]; list?: string; mode?: string; window?: number; z?: number; anchor?: number; min_baseline?: number; base?: "daily" | "weekly"; top: number; fresh: boolean }, ctx: Ctx) => {
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const names = k.tickersOf(a.list ? (await k.basket(api, a.list)).tickers : a.tickers!, 300, ctx);
    if (names.length < 2) throw new Error("Need at least 2 tickers in scope.");
    const book = new Map((await k.workbook(api)).map((m: Record<string, any>) => [k.upper(m.ticker), m]));
    const spec = {
      names: names.map((x) => ({ ticker: x, inWorkbook: book.has(x), subindustry: book.get(x)?.subindustry })),
      mode: a.mode, window: a.window, zTh: a.z, anchorTh: a.anchor, minBase: a.min_baseline, base: a.base, top: a.top,
    };
    const t = await tryRun("research-correlation-dislocation", spec, a.fresh, ctx);
    if (t.status === "running") return running("dislocation_scan", t);
    return { ...(t.data as Record<string, unknown>), data_to: t.dataDate };
  }));

  // ── Analogs (/analogs): past stretches most like a name's now, and what followed (server/alerts/pageRuns.ts) ──
  const CONDITION = z.object({
    measure: z.string().min(1).max(40).describe("the page's measure id: rsi, madist, macro, metric…; an unknown one is refused with the list and each one's settings"),
    params: z.record(z.union([z.number(), z.string()])).optional().describe("its settings, e.g. { period: 14 }; tf 'W' or 'M' reads it on weekly or monthly bars"),
    mode: z.enum(["near", "nearPct", "percentile", "decile", "range", "exact", "state"]).optional().describe("how a past bar matches today's reading (default: the measure's)"),
    width: z.number().min(0).max(1000).optional().describe("± for near, ±% for nearPct, ± percentile points for percentile"),
    lo: z.number().optional(), hi: z.number().optional(), direction: z.enum(["any", "rising", "falling"]).optional(),
  }).strict();
  tool("analogs", {
    title: "Analogs: past moments like now",
    description: [
      "The Analogs page on a name (or a pair's ratio), by the page's own code: every past bar whose readings matched today's on each condition, grouped into episodes,",
      "and what followed at each horizon (median, mean, quartiles, share up, worst drop and best rise inside the window, against an ordinary day, t),",
      "with the page's luck test (random dates that did at least as well, then adjusted for everything tested) and its one-line reading.",
      "Default conditions: RSI(14) and the % distance from the 200-bar moving average, each near today's. Default split: the 10-year yield rising or falling over 3 months (regime: false turns it off).",
      "`as_of` pretends it is that day (nothing later is read). `outcome` measures what followed on a metric's change instead of price; `benchmark` makes returns relative.",
      `Fewer than 10 episodes is too few to lean on. Hourly isn't on the page.`,
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(40), pair_with: z.string().max(40).optional(), frequency: z.enum(["daily", "weekly", "monthly"]).default("daily"),
      as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), benchmark: z.string().max(40).optional(), conditions: z.array(CONDITION).min(1).max(8).optional(),
      regime: z.union([z.literal(false), z.object({ series: z.string().min(1).max(40), mode: z.enum(["direction", "history", "level"]).default("direction"), months: z.number().int().min(1).max(24).default(3), level: z.number().default(0) }).strict()]).optional(),
      outcome: z.string().max(80).optional(), outcome_change: z.enum(["pct", "level"]).optional(), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Analogs: past moments like now" },
  }, (async (a: { ticker: string; pair_with?: string; frequency: string; as_of?: string; benchmark?: string; conditions?: unknown[]; regime?: false | Record<string, unknown>; outcome?: string; outcome_change?: string; fresh: boolean }, ctx: Ctx) => {
    for (const t of [a.ticker, a.pair_with, a.benchmark]) if (t && !k.okTicker(t)) throw new Error(`not a ticker: ${t}`);
    if (a.pair_with && (a.benchmark || a.outcome)) throw new Error("a pair is read on its own ratio: leave benchmark and outcome out");
    if (a.benchmark && a.outcome) throw new Error("benchmark is for price returns: leave it out with an outcome metric");
    const spec = {
      ticker: k.upper(a.ticker), pairB: a.pair_with ? k.upper(a.pair_with) : undefined, freq: a.frequency, asOf: a.as_of, bench: a.benchmark ? k.upper(a.benchmark) : undefined,
      conditions: a.conditions, regime: a.regime === false ? null : a.regime, outcome: a.outcome, outcomeChange: a.outcome_change,
    };
    const t = await tryRun("research-analogs", spec, a.fresh, ctx);
    if (t.status === "running") return running("analogs", t);
    return { ...(t.data as Record<string, unknown>), data_to: t.dataDate };
  }));
}
