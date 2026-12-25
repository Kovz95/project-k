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
      tickers: z.array(z.string()).max(1000).optional(), list: z.string().max(120).optional(),
      preset: z.enum(PRESET_IDS).optional(),
      judges: z.array(z.object({
        id: z.string().min(1).max(40), weight: z.number().min(0).max(10).optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(),
        params: z.record(z.number()).optional(),
      }).strict()).min(1).max(12).optional(),
      basis: z.string().min(1).max(60).optional(), frequency: z.enum(FREQS).optional(),
      ladder: z.array(z.enum(FREQS)).min(2).max(4).optional(), ladder_rule: z.enum(["ladder", "confluence", "stack"]).optional(),
      within: z.enum(LEVELS).optional(), min_group: z.number().int().min(2).max(50).optional(),
      aggregation: z.enum(["mean", "copeland", "bt"]).optional(), min_bars: z.number().int().min(20).max(5000).optional(),
      include_forming: z.boolean().optional(), calls: z.number().int().min(0).max(50).default(10), fresh: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Pair Rank" },
  }, (async (a: {
    tickers?: string[]; list?: string; preset?: string; judges?: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>;
    basis?: string; frequency?: (typeof FREQS)[number]; ladder?: Array<(typeof FREQS)[number]>; ladder_rule?: "ladder" | "confluence" | "stack";
    within?: (typeof LEVELS)[number]; min_group?: number; aggregation?: "mean" | "copeland" | "bt"; min_bars?: number; include_forming?: boolean; calls: number; fresh: boolean;
  }, ctx: Ctx) => {
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    if (a.preset && a.judges) throw new Error("give a preset or judges, one of the two");
    if (a.ladder && a.frequency) throw new Error("a ladder reads its own bar sizes: give frequency or ladder, one of the two");
    if (a.ladder_rule && !a.ladder) throw new Error("ladder_rule goes with a ladder");
    if (a.min_group && !a.within) throw new Error("min_group goes with within");
    const names = k.tickersOf(a.list ? (await k.basket(api, a.list)).tickers : a.tickers!, 100, ctx);
    // The page's own minimum: 3 names, or one group of 2 when within groups.
    if (names.length < (a.within ? 2 : 3)) throw new Error(a.within ? "Pair Rank needs a group of at least 2 names" : "Pair Rank needs at least 3 names");
    // pages/PairRank.tsx: the page's settings (lib/pairRankSettings), its defaults where nothing was asked.
    const cfg = {
      ...(a.preset ? { presetId: a.preset } : {}), ...(a.judges ? { judges: a.judges } : {}),
      ...(a.basis ? { basis: a.basis } : {}), ...(a.frequency ? { freq: a.frequency } : {}), ...(a.aggregation ? { aggregation: a.aggregation } : {}),
      ...(a.min_bars ? { minBars: a.min_bars } : {}), ...(a.include_forming ? { partial: true } : {}),
      ...(a.ladder ? { ladder: { rungs: a.ladder, rule: a.ladder_rule ?? "ladder" } } : {}),
      ...(a.within ? { within: { level: a.within, minGroup: a.min_group ?? 2 } } : {}),
    };
    const t = await tryRun("research-pair-rank", { legs: names, cfg, calls: a.calls }, a.fresh, ctx);
    const asked = { names: names.length, ...(a.preset ? { preset: a.preset } : {}), ...(a.judges ? { judges: a.judges.length } : {}), ...(a.within ? { within: a.within } : {}) };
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
}
