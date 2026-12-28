// The nightly screens of the pages outside Research, built as each page's "Alert me" builds them
// (docs/mcp-full-app-plan.md, A3's last kinds): what the connector's page_screen tries and save_page_screen saves
// (server/mcp/pageScreens.ts).
//
// Each run takes what the connector was asked, reads the names the page would hold in scope from the page's own data,
// and calls the page's own builder (moved out of the component as it stood) for the spec its "Alert me" saves, with
// the state a saved screen reopens the page in. Nothing is screened here: the connector then tries the spec on the
// page's nightly kind (./tryRun.ts). The ids start "research-", so none can be saved as a screen.
import type { ResearchRun } from "./research";
import { rankingAsked } from "./pageRuns";

const upper = (t: unknown) => String(t ?? "").trim().toUpperCase();
/** The names asked for, once each, in the site's spelling (none: the page's whole scope). */
const askedNames = (spec: Record<string, any>): string[] => [...new Set<string>((Array.isArray(spec.tickers) ? spec.tickers : []).map(upper).filter(Boolean))];

/** What every run answers: the spec and the screen's name as the page's "Alert me" makes them, the page's state to
 *  reopen with (null: its "Alert me" passes none), the settings as read, and the names asked for that the page holds
 *  no row for. A screen the page would refuse to save answers `refused` with the page's own words. */
export type ScreenBuilt =
  | { spec: Record<string, unknown>; summary: string; name: string; config: Record<string, unknown> | null; asked: Record<string, unknown>; names: number; left_out?: string[] }
  | { refused: string };

// ── Ranking › Table (/ranking): the names the page ranks (a value for one metric or more, among the names given; none
// given = the whole workbook), the page's "Alert me" on them (lib/rankingTable rankingScreenSpec). Reopens with the
// metrics, their average, weights and signs; the page's scope is its own (typed names add to it, they don't narrow it).
const rankingScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [T, DS] = await Promise.all([import("@/lib/rankingTable"), import("@/lib/dataService")]);
  const { metrics, weights, dirs, template, avgDays } = await rankingAsked(spec);
  const rawRows = await DS.getMultiMetricForAllTickers(metrics, undefined, avgDays);
  const asked = askedNames(spec);
  const inScope = asked.length ? new Set(asked) : null;
  const base = rawRows.filter((r) => metrics.some((m) => r.values[m] !== null) && (!inScope || inScope.has(r.ticker)));
  const alert = T.rankingScreenSpec(base.map((r) => r.ticker), metrics, avgDays, weights, dirs);
  if ("error" in alert) return { refused: alert.error };
  const preset = T.AVG_PRESETS.some((p) => p.value === String(avgDays));
  return {
    spec: alert.spec, summary: alert.summary, name: T.rankingScreenName(metrics),
    config: { metrics, avgDays: preset ? String(avgDays) : "custom", ...(preset ? {} : { customDays: String(avgDays) }), metricWeights: weights, metricDirections: dirs },
    asked: { ...(template ? { template } : {}), metrics: metrics.map((m) => ({ metric: m, weight: weights[m] !== undefined ? weights[m] : 1, sign: dirs[m] === -1 ? "lower is better" : "higher is better" })), avg_days: avgDays },
    names: base.length, ...(inScope ? { left_out: asked.filter((t) => !base.some((r) => r.ticker === t)) } : {}),
  };
};

export const SCREEN_SPECS: Record<string, ResearchRun> = {
  "research-screen-ranking": rankingScreen,
};
