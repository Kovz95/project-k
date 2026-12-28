// Pair Rank's settings as the connector takes them: its run and Validate (./pageTools.ts) and its nightly screen
// (./pageScreens.ts) read them here, in the page's own names (server/alerts/pageRuns.ts PairRankAsk).
import { z } from "zod";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import { CLASS_LEVELS } from "./settingDoc";
import { pairComposite, type Kit } from "./siteTools";

const PRESET_IDS = JUDGE_PRESETS.map((p) => p.id) as [string, ...string[]];
export const PAIR_FREQS = ["hourly", "daily", "weekly", "monthly"] as const;
export const PAIR_RANK_CAUTION = "A ranking of how each pair's chart stands, judged as asked: the site has not shown that any judge predicts returns.";

/** How pairs are judged, the bars and the scope: what Pair Rank's runs and its screen take alike (the names aside). */
export const PAIR_RANK_INPUTS = {
  preset: z.enum(PRESET_IDS).optional(),
  judges: z.array(z.object({
    id: z.string().min(1).max(40), weight: z.number().min(0).max(10).optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(),
    params: z.record(z.number()).optional(),
  }).strict()).min(1).max(12).optional(),
  composite: z.string().min(1).max(120).optional().describe("a composite saved on Pair Rank (save_pair_composite), by name or id: its judges and how they combine"),
  basis: z.string().min(1).max(60).optional(), frequency: z.enum(PAIR_FREQS).optional(),
  within: z.enum(CLASS_LEVELS).optional(), min_group: z.number().int().min(2).max(50).optional(),
  aggregation: z.enum(["mean", "copeland", "bt"]).optional(), min_bars: z.number().int().min(20).max(5000).optional(),
};
/** The page's ladder (one verdict a bar size, combined top-down) and its forming bar: the run's and the screen's. */
export const PAIR_RANK_LADDER = {
  ladder: z.array(z.enum(PAIR_FREQS)).min(2).max(4).optional(), ladder_rule: z.enum(["ladder", "confluence", "stack"]).optional(),
  include_forming: z.boolean().optional(),
};
export interface PairRankArgs {
  preset?: string; judges?: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>; composite?: string;
  basis?: string; frequency?: (typeof PAIR_FREQS)[number]; within?: (typeof CLASS_LEVELS)[number]; min_group?: number; aggregation?: "mean" | "copeland" | "bt"; min_bars?: number;
}
export interface PairRankLadderArgs { ladder?: Array<(typeof PAIR_FREQS)[number]>; ladder_rule?: "ladder" | "confluence" | "stack"; include_forming?: boolean }

/** What can be refused before anything is read. */
export function pairRankChecks(a: PairRankArgs): void {
  if ([a.preset, a.judges, a.composite].filter(Boolean).length > 1) throw new Error("give a preset, judges or a composite, one of them");
  if (a.min_group && !a.within) throw new Error("min_group goes with within");
}
export function pairRankLadderChecks(a: PairRankLadderArgs & { frequency?: string }): void {
  if (a.ladder && a.frequency) throw new Error("a ladder reads its own bar sizes: give frequency or ladder, one of the two");
  if (a.ladder_rule && !a.ladder) throw new Error("ladder_rule goes with a ladder");
}

/** The settings in the page's own names (PairRankAsk), and what to echo: pages/PairRank.tsx's settings
 *  (lib/pairRankSettings), its defaults where nothing was asked; a saved composite as the page's Load sets it. */
export async function pairRankCfg(k: Kit, a: PairRankArgs & PairRankLadderArgs) {
  const composite = a.composite ? await pairComposite(k, a.composite) : null;
  const cfg = {
    ...(a.preset ? { presetId: a.preset } : {}), ...(a.judges ? { judges: a.judges } : {}),
    ...(composite ? { composite: { specs: composite.specs, ...(composite.combine ? { combine: composite.combine } : {}) } } : {}),
    ...(a.basis ? { basis: a.basis } : {}), ...(a.frequency ? { freq: a.frequency } : {}), ...(a.aggregation ? { aggregation: a.aggregation } : {}),
    ...(a.min_bars ? { minBars: a.min_bars } : {}),
    ...(a.within ? { within: { level: a.within, minGroup: a.min_group ?? 2 } } : {}),
  };
  const asked = { ...(a.preset ? { preset: a.preset } : {}), ...(a.judges ? { judges: a.judges.length } : {}), ...(composite ? { composite: composite.name } : {}), ...(a.within ? { within: a.within } : {}) };
  return { cfg, asked };
}
/** The ladder and forming bar onto the settings, as the run puts them. */
export const withLadder = <T extends Record<string, unknown>>(cfg: T, a: PairRankLadderArgs) => ({
  ...cfg, ...(a.include_forming ? { partial: true } : {}), ...(a.ladder ? { ladder: { rungs: a.ladder, rule: a.ladder_rule ?? "ladder" } } : {}),
});
