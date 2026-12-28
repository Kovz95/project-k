// The connector's second batch of tools (docs/mcp-connector.md §4): ranks and signals, fundamentals and events, the
// Book and the saved lists, and what manages alerts and nightly scans. Like tools.ts, each one asks this server's own
// API (a route, or one of the alert section's actions) and answers a small table: nothing here reads a data file,
// scores a list or computes an indicator. buildTools (tools.ts) hands over its helpers as a Kit and registers these:
// the read ones for every connection, the ones that change something only with WRITE_SCOPE.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isAutoListId, normalizePair, type ListPair } from "@shared/lists";
import { monthNumber, weekNumber } from "@shared/periodBars";
import { MAIN_HORIZONS, verdictHorizon } from "@shared/signalStats";
import { auditSkipReason } from "@shared/auditSkip";
import { isHourlyTimeframe } from "@/stock-alerts/viz/once-a-day/once-a-day";
import { cellValue, DASHBOARD_EDGE_DAYS, MIN_STOCK_FIRES, NAME_BREAKDOWN_MIN, STOCK_SORTS, breakdownEnough, statAt, stockRowsView, stockSortDesc, thinStocks } from "@/stock-alerts/viz/signals/signalViews";
import type { BreakdownRow, DashboardSignals, LastSignal, StockRow } from "../stockAlerts/vizActions/signal-actions";
import { queueBreakdown, tasksFor } from "@/stock-alerts/app/scheduler/_components/queueView";
import { analogConditionOf, analogRows, enoughAnalogs, legDirection } from "@/stock-alerts/app/scanner/_components/responseAnalogRows";
import type { ResponseAnalogsData } from "../stockAlerts/actions/scanner-actions";
import type { QueueTaskData } from "../stockAlerts/actions/scheduler-actions";
import type { DatabaseStatsData } from "../stockAlerts/actions/price-database-actions";
import { computePeerDelta } from "@/lib/computePeerDelta";
import {
  BOOK_KEY_LABEL, basketIdOfKey, basketKey, callsOutside, isBookKey, mirroredRanking, normalizeBlob, orderWithFirst, reconciledOrder, tiesOf, withCallNote,
  withoutCalls, withPin, withTie, workingOf,
} from "@/lib/rankingsModel";
import { analyzeConviction } from "@/lib/convictionGraph";
import { DEFAULT_COMBINE, getJudge, type CombineCfg } from "@/lib/pairRank";
import { JUDGE_PRESETS } from "@/lib/pairRankPresets";
import { askedJudges, compositeEntry, compositeJudging, offeredComposites, withComposite, withoutComposite, type SavedComposite } from "@/lib/pairRankComposites";
import type { JudgeAsk, SavedJudge } from "@/lib/pairRankJudgeBuild";
import type { IndicatorPipe } from "@/lib/pairRankPipe";
import { normalizeRunsBlob } from "@/lib/vsModels";
import { planeBacktest, PLANE_BT_Q, type PlaneBacktestData } from "@/lib/planeBacktest";
import {
  appendLog, bookChanges, bookSnapshotId, bookSnapshotOf, bookViewOf, diffBook, normalizeLog, normalizeSnapshots, seedLog, sortSnapshots,
  type BookLogEntry, type BookSnapshot, type BookView, type BookViewing, type HistBook, type HistPosition,
} from "@/lib/bookHistory";
import { TAG_KEY_RE, isSystemTagColumn, tagKeyIndex, tagKeysBy } from "@/lib/tickerTagsCore";
import { TREND_TEMPLATE_DEFAULTS, type TrendFrame, type TrendTemplateParams } from "@/lib/trendTemplate";
import { getMaLines, MA_KEYS } from "@/lib/maLines";
import { PRICE_METRIC } from "@/lib/chartViewLayout";
import { BUILT_IN_VIEW_LABELS, chartViewToSave } from "@/lib/chartViews";
import { savedWorkspaces, workspaceShown, type WorkspaceRow } from "./workspaces";
import { groupArgOf, groupLevelsAsked, groupWordsRead, wallKind, type GroupPool, type WallGroupAsk } from "./wallTools";
import { deserializeClassFilters, serializeClassFilters } from "@/lib/classFilterCore";
import { DAILY_METHODS, GROUP_LEVEL_LABEL, MAX_NAMES, MIN_NAMES, judgingOf, type DailyGroup, type DailyJudging, type DailySetupSpec, type GroupLevel } from "@/lib/dailyRank";
import type { GroupMember } from "@/lib/dailyGroup";
import { builtDailyGroup, dailyBasketNames, dailyGroupFit, dailyGroupLabel, dailyInGroups } from "@/lib/dailySetupChecks";
import { pairTemplateKind } from "./corrTemplates";
import { universalScreenKind } from "./universalScreens";
import { SAVED_CHART_DEFAULTS, SAVED_CHART_FREQUENCIES, SAVED_CHART_HA_SMOOTH, SAVED_CHART_TYPES, type SavedChartSpec } from "@/lib/savedChartDefaults";
import type { BuiltSavedChart } from "@/lib/savedChart";
import { parsePairTicker } from "@/lib/pairSymbol";
import { chartLink, encodeScanView, scanViewLink, SCAN_VIEW_MAX_CHARS } from "@/lib/chartLinks";
import { paneConditions, scanChartSpec, SCAN_CHART_TF_ENUM, SCAN_CHART_TF_NAME } from "@/stock-alerts/viz/scan-charts";
import { ratioCandlesAt } from "@/lib/ratioCandles";
import { AFTER_H, AFTER_LABEL, DRIVERS, MIN_EPISODES, REGIME_PRESETS, driverOf, normalizeSpec as normalizeRegimeSpec, specLabel, stateNames, type DriverId, type RankValidateResult, type RegimeCourse, type RegimeSpec, type SensAxes, type SensCell } from "@shared/macroRegimes";
import { courseCounts } from "@/lib/courseColumns";
import { courseStats, seasonalYearStats, summarizeSeasonalPaths, type SeasonalPaths } from "@shared/seasonalScan";
import type { CourseCell, CourseStat } from "@shared/seasonalCourse";
import { dayLabel, fifthDays, pathCourseCounts, pathShapeName, pathShapeSentence, pathTypicalWorst, yearWorked } from "@/lib/seasonalPathWords";
import { verdictFor as courseVerdict } from "@/lib/courseStudyWords";
import { SEASONAL_POOL, SEASONAL_SETTINGS_DEFAULTS } from "@/lib/seasonalSettings";
import { groupRows } from "./perfGroup";
import { ADV_WINDOW, ADV_WINDOWS, capacityOf, capacityRowClass, sanitizeConfig, tierThresholds } from "@/lib/liquidityCapacity";
import { buildLiquidityPairs, PAIR_LEVELS, pairOptsOf, sanitizePairCfg, type PairLeg } from "@/lib/liquidityPairs";
import { computeClassTaxonomy } from "@/lib/classTaxonomy";
import { revisionCellKey, revisionsByCell, type Revision } from "@/lib/fundamentalRevisions";
import { ABOVE_LINE, BELOW_LINE, bandHalfWidth, confBandOf, fitLabel, groupFitLabel, groupFitsOf, loessOf, outliersOf, overallFitOf, REGRESSION_LEVEL_OPTIONS, residualsOf, transformPoints } from "@/lib/scatterFit";
import { sensIsOne, sensLuck, sensThin, sensValue, validateVerdict } from "@/lib/regimeChecks";
import { Timeframe } from "../stockAlerts/gen/price/v1/price";
import { decisionLabel, drawnOnLabel, lasting, unitsLabel, workbookPriceNames, type WorkbookPricesAnswer } from "@/lib/workbookPricesView";
import { STALE_DAYS, daysAgo, formatBytes, isStale } from "@/lib/uploadsView";
import { AHEAD, apart, historyRows, recordLines, testLines, verdictWord, type Line as RecordLine } from "@/lib/dailyRanksViews";
import { listProof, proofOf, sizingSentence, testSentence } from "@/lib/dailyRanksWords";
import { ACT, ADV_WINDOW as SIZES_ADV, heldOf, noVolText, offText, sideLimitText, sideWord, sizeBalanceOf, sizeLinesOf, sizePlanOf, sizesAdv, sizeSummaryOf, sizeTiltsOf, skippedText, todayRowsOf, UNSIZED_TEXT, VOLUME_FAILED_TEXT } from "@/lib/dailySizesView";
import { DEFAULT_SIZES, movesTogether, normalizeSizes } from "@/lib/dailySizing";
import { bookSides } from "@/lib/bookPositions";
import type { DailyLatest } from "@/lib/dailyRanksApi";
import type { AdvEntry, AdvMap } from "@/lib/workbookAdv";
import { JUDGE_AFTER, type DailyRecord, type DailyTest } from "@/lib/dailyRankRecord";
import { READING_LABEL, readingOf } from "@/lib/dailyRankReading";
import { sortRowsBy } from "@/lib/tableSortRows";
import { YC_DEFAULTS, YC_FREQS, YC_WINDOWS } from "@/lib/ycChoices";
import type { YcDashboard } from "@/pages/yieldcorr/shared";
import type { Api, ApiAnswer, Bars, Ctx, OwnHistory, ToolDef, ToolDeps } from "./tools";
import { inboxChannelEdit, inboxRouteEdit, type ChannelEdit, type RouteEdit } from "./inboxChannels";
import { SCANNER_OPENS, scannerPresetOf } from "@/stock-alerts/lib/scanner-preset";
import { presetsWithout } from "@/lib/pagePresetList";
import type { SavedMtfSetup } from "@/stock-alerts/lib/mtf-setup-types";
import { TEMPLATE_PAGES, storedTemplates, templateId, templatePrefPath } from "./pageTemplateKeys";
import { MATRIX_LISTS_KEY, matrixListsWithout } from "@/lib/matrixLists";
import { storedMatrixLists } from "./matrixLists";
import type { SavedPreset, ScannerTimeframe } from "@/stock-alerts/lib/store/scanner";
import { applyStockDatabaseFilters, type AssetTypeFilter, type StockDatabaseFiltersState } from "@/stock-alerts/app/database/stock/_components/types";
import type { FullStockMetadataRow } from "../stockAlerts/actions/stock-database-actions";
import { pickedLists } from "@/stock-alerts/viz/lists/lists-model";
import { RULE_TAB_KINDS, TIMEFRAME_OPTIONS } from "@/stock-alerts/app/inbox/channels/_components/channelText";
import type { InboxRuleKind } from "../stockAlerts/actions/inbox-actions";

/** What tools.ts lends: its `tool` (which registers one) and the helpers its own tools use. */
/** How many conditions a stored Stock Screener preset holds (GET /api/screener-presets keeps them as JSON), or null
 *  where it doesn't read as a list. */
export const presetConditionCount = (x: { conditions?: unknown }): number | null => {
  try { const c = typeof x.conditions === "string" ? JSON.parse(x.conditions) : x.conditions; return Array.isArray(c) ? c.length : null; } catch { return null; }
};

export interface Kit {
  tool: (name: string, config: ToolDef["config"], fn: ToolDef["fn"], writes?: boolean) => void;
  d: ToolDeps;
  api: Api;
  sa: <T>(api: Api, module: string, fn: string, args: unknown[], ctx?: Ctx) => Promise<T>;
  need: (a: ApiAnswer, what: string) => any;
  round: (v: number | null | undefined, sig?: number) => number | null;
  upper: (t: string) => string;
  okTicker: (t: string) => boolean;
  seg: (t: string) => string;
  tickersOf: (list: string[], max: number, ctx?: Ctx) => string[];
  alertSymbols: (api: Api, tickers: string[], ctx?: Ctx) => Promise<{ symbol: Map<string, string>; unmatched: string[] }>;
  workbook: (api: Api) => Promise<{ ticker: string; name?: string; metrics?: string[] }[]>;
  basket: (api: Api, name: string) => Promise<{ name: string; tickers: string[] }>;
  trailing: (api: Api, metric: string, days: number) => Promise<Record<string, { current: number | null; values: number[]; dates: string[] }>>;
  ownHistory: (values: number[], current: number) => OwnHistory | null;
  cheaperWhen: (metric: string) => "lower" | "higher" | null;
  seriesNote: (metric: string) => string | null;
  chartUrl: (d: ToolDeps, ticker: string) => { chart?: string };
  /** A name's bars on a timeframe, as price_bars and indicator_readings read them (tools.ts barsOn): throws for a name
   *  the site has no prices for. */
  barsOn: (ticker: string, timeframe: "hourly" | "daily" | "weekly" | "monthly") => Promise<{ bars: Bars; forming: boolean }>;
  READ_ONLY: Record<string, unknown>;
  /** How long a job's call to the site may take (tools.ts JOB_CALL_MS). */
  JOB_CALL_MS: number;
  TF: z.ZodEnum<["hourly", "daily", "weekly", "monthly"]>;
  SCAN_TF: Record<"hourly" | "daily" | "weekly" | "monthly", string>;
}

// ─── What the site calls things (each held to its source by scripts/mcp.test.ts) ─────────────────────────────────

/** The Long/Short Book's saved blob (client/src/lib/bookStore.ts BOOK_KEY), in the site's prefs. */
export const BOOK_PREF = "reit-viz:book";
/** The Book's saved snapshots (lib/bookStore BOOK_SNAPSHOTS_KEY): one array for both data modes. */
export const BOOK_SNAPSHOTS_PREF = "reit-viz:book:snapshots";
/** The saved time zone (shared/timeZonePref.ts TIME_ZONE_KEY): the Book dates a position in it. */
const ZONE_PREF = "stock-alerts:time-zone:v1";
/** The Scatter page's group levels for its fit (its "Regression" choice but "All (universe)"). */
const FIT_LEVELS = REGRESSION_LEVEL_OPTIONS.filter((o) => o.key !== "none").map((o) => o.key) as [string, ...string[]];
/** A nightly scan alert as the Scanner's "Create alerts…" dialog saves one (ScanToAlertDialog.tsx, scan-alert-reopen.tsx). */
export const NIGHTLY_SCAN = { screenId: "alert-scanner", route: "/stock-alerts/scanner", presetKey: "stock-alerts-scanner" } as const;
/** The Scanner's "no filter" (defaultStockDatabaseFilters): a nightly scan saved here reads a list, not filters. */
export const NO_SCAN_FILTERS = {
  countries: [], exchanges: [], assetType: "All", economies: [], sectors: [], subsectors: [], industryGroups: [], industries: [],
  subindustries: [], issuers: [], assetClasses: [], focuses: [], niches: [],
};
/** Breadth's averages (breadth-actions.ts BREADTH_MA_TYPES). */
export const BREADTH_MAS = [
  "sma", "ema", "wma", "rma", "hma", "dema", "tema", "trima", "kama", "frama", "lsma", "slsma", "t3", "vwma", "alma", "zlema", "vidya", "mcginley",
] as const;
/** Direction Ranks' charts, in the order its lists hold them (client/src/lib/directionRank.ts DIR_TFS). */
export const DIRECTION_CHARTS = ["hourly", "daily", "weekly"] as const;

/** The Liquidity and Capacity page's sizing settings, as the tools take them. The page keeps them in the browser that set
 *  them, so a tool takes them as input, each the page's default when not given. */
const FUND_INPUT = z.object({
  aum_mm: z.number().positive().optional(), tiers: z.array(z.object({ label: z.string().min(1).max(20), pct: z.number().positive().max(100) })).min(1).max(6).optional(),
  build_days: z.number().positive().max(250).optional(), participation_pct: z.number().positive().max(100).optional(), size_for_exit: z.boolean().optional(),
  exit_days: z.number().positive().max(250).optional(), exit_participation_pct: z.number().positive().max(100).optional(),
  stress_haircut_pct: z.number().min(0).max(90).optional(), adv_basis: z.enum(["median", "mean", "p25"]).optional(),
}).optional().describe("the page's sizing settings, each its default when not given: a $3,000 million book, tiers Core 5%, Standard 2.5%, Starter 1.5%, built over 5 days at 15% of volume, and exitable in 2 days at 20%, on the median ADV, no stress haircut");
/** The settings given, sanitised as the page sanitises what it stores. */
const fundConfig = (f?: Record<string, any>) => sanitizeConfig({
  aumMM: f?.aum_mm, tiers: f?.tiers, buildDays: f?.build_days, participationPct: f?.participation_pct, sizeForExit: f?.size_for_exit,
  exitDays: f?.exit_days, exitParticipationPct: f?.exit_participation_pct, stressHaircutPct: f?.stress_haircut_pct, advBasis: f?.adv_basis,
});
const fundEcho = (cfg: ReturnType<typeof fundConfig>) => ({
  aum_mm: cfg.aumMM, build_days: cfg.buildDays, participation_pct: cfg.participationPct, size_for_exit: cfg.sizeForExit,
  exit_days: cfg.exitDays, exit_participation_pct: cfg.exitParticipationPct, stress_haircut_pct: cfg.stressHaircutPct, adv_basis: cfg.advBasis,
});
const NOT_A_FORECAST = "The site says none of this has been shown to predict returns: it describes the charts as they stand.";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const listed = (xs: { name: string }[]) => xs.map((x) => x.name).slice(0, 30).join(", ") || "none";
/** An alert's timeframe as a scan names it: alerts store either spelling ("daily", "1d"). */
const scanTf = (tf: string): string => ({ hourly: "1h", "60m": "1h", daily: "1d", d: "1d", weekly: "1wk", "1w": "1wk", w: "1wk", monthly: "1mo", "1m": "1mo", m: "1mo" } as Record<string, string>)[String(tf ?? "").trim().toLowerCase()] ?? String(tf ?? "").trim().toLowerCase();

/** A day in a time zone, YYYY-MM-DD. */
const dayIn = (zone: string, at = new Date()): string => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at); }
  catch { return at.toISOString().slice(0, 10); }
};
/** The earnings calendar's day: New York's, as the site's own calendar route dates it. A UTC "today" is already
 *  tomorrow from 7 or 8 PM New York, which left out that evening's after-the-close reports. */
export const marketDay = (at = new Date()): string => dayIn("America/New_York", at);

/** The ways Daily Ranks judges a pair (client/src/lib/dailyRank.ts DAILY_METHODS, by id) and the levels it compares within. */
export const DAILY_JUDGINGS = ["trend", "breakout", "reversion", "valhist", "cheap", "revisions", "strengthrev", "balanced", "harsi"] as const;
export const DAILY_WITHIN = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
/** A new saved list as the Lists page makes one (viz/lists/lists-model.ts newList), with its first members. */
export const newListBody = (id: string, name: string, tickers: string[], now: number) => ({
  id, name: name.trim(), tickers, pairs: [], alerts: { enabled: false }, kind: "list" as const, createdAt: now, updatedAt: now,
  weighting: "market_cap", rebalance: "monthly", customWeights: {}, volLookback: 60,
});

/** A scan or alert that reads a workbook valuation (viz/scan-alerts.ts scanReadsValuation): only a workbook name that
 *  carries the series can be checked (on a pair, both legs: it is the first leg's valuation ÷ the second's), and a
 *  name or pair it can't check reads no data. */
export const readsValuation = (conditions: string[]): boolean => conditions.some((c) => /\bvaluation\s*\(/i.test(c));
/** The names the engine couldn't check these tests on, with why, asked of the site's scan 1,000 names a call. The
 *  Scanner's dialog leaves them out of a valuation scan's alerts and nightly scan (`withoutUnchecked`): so do the tools. */
export async function uncheckedNames(sa: Kit["sa"], api: Api, names: string[], conditions: string[], logic: string, timeframe: string): Promise<{ ticker: string; reason: string }[]> {
  const out: { ticker: string; reason: string }[] = [];
  for (let i = 0; i < names.length; i += 1000) {
    const r = await sa<{ unchecked: { ticker: string; reason: string }[] }>(api, "alert-scan-actions", "scanTickers", [{ tickers: names.slice(i, i + 1000), timeframe, conditions, logic, lookbackBars: 0 }]);
    out.push(...r.unchecked);
  }
  return out;
}
/** The engine's timeframe for the site's scan spelling: the Scanner's own action (scanner-actions.runScan) takes it. */
const ENGINE_TF: Record<string, Timeframe> = { "1h": Timeframe.TIMEFRAME_HOURLY, "1d": Timeframe.TIMEFRAME_DAILY, "1wk": Timeframe.TIMEFRAME_WEEKLY, "1mo": Timeframe.TIMEFRAME_MONTHLY };
/** These tests on pairs (each leg's alert symbol), as the Scanner's pairs mode reads them, 1,000 pairs a call: how many
 *  pairs the engine checked them on, and the ones it couldn't, by both legs, with why. A valuation reads on a pair only
 *  where both legs carry the series; the Scanner's dialog leaves the rest out of a valuation scan's alerts and nightly
 *  scan (`withoutUnchecked`, by `ticker2`), and so do the tools. */
export async function pairScan(sa: Kit["sa"], api: Api, pairs: { ticker1: string; ticker2: string }[], conditions: string[], logic: string, timeframe: string): Promise<{ checked: number; unchecked: { ticker: string; ticker2: string; reason: string }[] }> {
  const tf = ENGINE_TF[timeframe];
  if (tf === undefined) throw new Error(`no such timeframe: ${timeframe}`);
  let checked = 0;
  const unchecked: { ticker: string; ticker2: string; reason: string }[] = [];
  for (let i = 0; i < pairs.length; i += 1000) {
    const r = await sa<{ data?: unknown[]; checked?: number; unchecked?: { ticker: string; ticker2?: string; reason: string }[]; error?: string }>(
      api, "scanner-actions", "runScan", [{ timeframe: tf, conditions, combinationLogic: logic, tickers: [], pairs: pairs.slice(i, i + 1000), lookbackDays: 0 }]);
    // The action answers a failed scan as { error }: an error here too, never "every pair checked".
    if (typeof r?.error === "string" || !Array.isArray(r?.data)) throw new Error(`the alert engine's pair scan: ${r?.error ?? "no answer"}`);
    checked += r.checked ?? 0;
    for (const u of r.unchecked ?? []) unchecked.push({ ticker: u.ticker, ticker2: u.ticker2 ?? "", reason: u.reason });
  }
  return { checked, unchecked };
}
/** A portfolio row that is viz's copy of one of its own lists (server/lists/copy.ts): it carries the list's id, one
 *  of the Book's three, or an auto basket's (`auto:…`, server/lists/auto.ts). The rest are the alert app's own, not
 *  imported yet. */
export const isListCopy = (portfolioId: string, listIds: ReadonlySet<string>): boolean => listIds.has(portfolioId) || /^book:(all|long|short)$/.test(portfolioId) || isAutoListId(portfolioId);

/** A readable name for a Direction Ranks group opened from here (the page sends its picker's); "" where the group keeps its own. */
export function directionLabel(group: string): string {
  const g = group.trim();
  if (g === "workbook") return "Whole workbook";
  if (g === "book:all") return "Book";
  if (g === "book:long") return "Book: longs";
  if (g === "book:short") return "Book: shorts";
  const m = /^(basket|portfolio|daily):(.+)$/i.exec(g);
  return m && !/^daily:\d+$/i.test(g) ? m[2].trim().slice(0, 120) : "";
}

/** A Direction Ranks group as the tools take it (a basket, portfolio or Daily Ranks list by name) → the site's own key. */
export async function directionKeyOf(k: Kit, group: string, ctx: Ctx): Promise<string> {
const { api, sa, need } = k;
  const g = group.trim();
  if (g === "alerts" || g === "workbook" || /^book:(all|long|short)$/.test(g) || /^daily:\d+$/.test(g)) return g;
  const m = /^(basket|portfolio|daily):(.+)$/i.exec(g);
  if (!m) throw new Error("group is one of: alerts, workbook, book:all, book:long, book:short, basket:<name>, portfolio:<name>, daily:<list name>");
  const kind = m[1].toLowerCase(), want = m[2].trim();
  if (kind === "basket") {
    const list: { id: string; name: string }[] = need(await api.get("/api/baskets"), "the baskets")?.baskets ?? [];
    // An automatic basket (a sector, a tag value) has no saved entry: its key goes as given.
    return `basket:${list.find((b) => b.id === want || same(b.name, want))?.id ?? want}`;
  }
  if (kind === "portfolio") {
    const list = await sa<{ id: string; name: string }[]>(api, "direction-actions", "getDirectionPortfolios", [], ctx);
    const p = list.find((x) => x.id === want || same(x.name, want));
    if (!p) throw new Error(`no portfolio named "${want}" (there are: ${listed(list)})`);
    return `portfolio:${p.id}`;
  }
  const setups: { id: number; name: string }[] = need(await api.get("/api/daily-ranks"), "Daily Ranks")?.setups ?? [];
  const s = setups.find((x) => same(x.name, want));
  if (!s) throw new Error(`no Daily Ranks list "${want}" (there are: ${listed(setups)})`);
  return `daily:${s.id}`;
}

// ─── The Book, as the site's own store keeps it ──────────────────────────────────────────────────────────────────

interface BookBlob extends HistBook { log?: BookLogEntry[]; [setting: string]: unknown }
const positions = (v: unknown): HistPosition[] => (Array.isArray(v) ? v.filter((p) => p && typeof p.t === "string" && p.t.trim()) : []);

export interface BookChange { side: "long" | "short"; add: string[]; remove: string[]; size?: number | null; note?: string }
/** The Book after adding and removing names, with its change log kept as lib/bookStore's setBook keeps it (a book
 *  with no log yet is first recorded as it stands). A name sits on one side only: one on the other side isn't moved.
 *  Every field this doesn't touch (the page's window, scope…) is kept as stored. */
export function changeBook(stored: unknown, c: BookChange, today: string, now: number): { book: BookBlob; added: string[]; updated: string[]; removed: string[]; not_changed: string[] } {
  const prev: BookBlob = stored && typeof stored === "object" ? { ...(stored as BookBlob) } : { v: 1, longs: [], shorts: [] };
  prev.longs = positions(prev.longs);
  prev.shorts = positions(prev.shorts);
  const next: BookBlob = { ...prev, longs: prev.longs.map((p) => ({ ...p })), shorts: prev.shorts.map((p) => ({ ...p })) };
  const mine = c.side === "long" ? "longs" : "shorts", other = c.side === "long" ? "shorts" : "longs";
  const added: string[] = [], updated: string[] = [], removed: string[] = [], not_changed: string[] = [];
  for (const t of c.remove) {
    const before = next.longs.length + next.shorts.length;
    next.longs = next.longs.filter((p) => p.t.toUpperCase() !== t);
    next.shorts = next.shorts.filter((p) => p.t.toUpperCase() !== t);
    if (next.longs.length + next.shorts.length < before) removed.push(t);
    else not_changed.push(`${t}: not in the Book`);
  }
  for (const t of c.add) {
    if (next[other].some((p) => p.t.toUpperCase() === t)) { not_changed.push(`${t}: on the ${c.side === "long" ? "short" : "long"} side (remove it first to move it)`); continue; }
    const have = next[mine].find((p) => p.t.toUpperCase() === t);
    if (!have) { next[mine].push({ t, w: c.size ?? null, note: c.note ?? "", at: today }); added.push(t); continue; }
    const w = c.size === undefined ? have.w : c.size, note = c.note === undefined ? have.note : c.note;
    if (w === have.w && note === have.note) { not_changed.push(`${t}: already ${c.side}`); continue; }
    have.w = w; have.note = note;
    updated.push(t);
  }
  return { book: loggedBook(prev, next, today, now), added, updated, removed, not_changed };
}

/** `next` with the change log lib/bookStore's setBook keeps when it replaces `prev` (a book with no log yet is first
 *  recorded as it stands, each name on its added date). */
function loggedBook(prev: BookBlob, next: BookBlob, today: string, now: number): BookBlob {
  const log = normalizeLog(prev.log);
  return { ...next, log: appendLog(log.length ? log : seedLog(prev, today, now - 1), diffBook(prev, next, today, now)) };
}

/** The Book after the page's "Restore as my book" (pages/Book.tsx restore): its longs and shorts become the restored
 *  book's, each position copied; every other field (the page's window, scope…) is kept as stored. */
export function restoreBook(stored: unknown, to: HistBook, today: string, now: number): BookBlob {
  const prev: BookBlob = stored && typeof stored === "object" ? { ...(stored as BookBlob) } : { v: 1, longs: [], shorts: [] };
  prev.longs = positions(prev.longs);
  prev.shorts = positions(prev.shorts);
  return loggedBook(prev, { ...prev, longs: to.longs.map((p) => ({ ...p })), shorts: to.shorts.map((p) => ({ ...p })) }, today, now);
}

/** The Book page's snapshot picker: the saved snapshots, newest first. */
const snapshotList = (snaps: BookSnapshot[]) =>
  sortSnapshots(snaps).map((s) => ({ id: s.id, date: s.date, ...(s.note ? { note: s.note } : {}), longs: s.longs.length, shorts: s.shorts.length }));

/** The book the page shows for a snapshot or a day (lib/bookHistory bookViewOf), or why there is none. */
function bookViewFor(stored: BookBlob | null, snaps: BookSnapshot[], a: { snapshot?: string; as_of?: string }, today: string): { view: BookView; label: string } {
  if (a.snapshot && a.as_of) throw new Error("give a snapshot or a day (as_of), one of the two");
  if (a.as_of && a.as_of > today) throw new Error(`${a.as_of} is after today (${today}): the Book has no record of a day still to come`);
  const viewing: BookViewing = a.snapshot ? { kind: "snap", id: a.snapshot.trim() } : { kind: "date", date: a.as_of! };
  const view = bookViewOf(viewing, snaps, { longs: positions(stored?.longs), shorts: positions(stored?.shorts), log: normalizeLog(stored?.log) }, today);
  if (!view) throw new Error(`no snapshot "${a.snapshot}": ${snaps.length ? `the saved ones are ${snapshotList(snaps).map((s) => `${s.date}${s.note ? ` "${s.note}"` : ""} (${s.id})`).join(", ")}` : "none is saved"}`);
  return { view, label: viewing.kind === "snap" ? `the ${view.asOf} snapshot` : `the book as of ${view.asOf}` };
}

// ─── The tools that read ─────────────────────────────────────────────────────────────────────────────────────────

// ─── Charts' saved charts (My Charts) ────────────────────────────────────────

/** A saved chart as the site's store answers it (server/storage.ts custom_charts). */
export interface SavedChartRow { id: number; name: string; state: string | Record<string, any>; dataMode?: string; updated_at?: string; updatedAt?: string }

const onBarsOf = (f?: string) => (f === "weekly" || f === "monthly" ? ` ${f}` : "");
/** The indicators on one pane of a saved chart, by name, read from the state Charts saved for it (ActiveIndicators). */
function paneIndicatorNames(ind: Record<string, any> | null | undefined): string[] {
  if (!ind || typeof ind !== "object") return [];
  const out: string[] = [];
  if (ind.heikinAshi) out.push(typeof ind.heikinAshi === "object" ? `Heikin-Ashi ${ind.heikinAshi.type} ${ind.heikinAshi.period}` : "Heikin-Ashi");
  for (const key of MA_KEYS) for (const l of getMaLines(ind, key)) out.push(`${key.toUpperCase()} ${l.p}${onBarsOf(l.f)}`);
  const instances = (ind.instances ?? {}) as Record<string, { params?: Record<string, number | number[]>; text?: Record<string, string>; freq?: string }[]>;
  for (const [key, list] of Object.entries(instances)) {
    for (const i of list ?? []) {
      const values = Object.values(i.params ?? {}).flat();
      out.push(`${i.text?.expr?.trim() || `${key}${values.length ? `(${values.join(", ")})` : ""}`}${onBarsOf(i.freq)}`);
    }
  }
  // Set before a chart's indicators were kept one by one: only that it is on.
  for (const key of ["rsi", "macd", "atr", "roc", "stochastic", "obv", "bollinger"]) if (ind[key] && !instances[key]?.length) out.push(key);
  for (const [key, st] of Object.entries((ind.registry ?? {}) as Record<string, { enabled?: boolean }>)) if (st?.enabled && !instances[key]?.length) out.push(key);
  for (const [field, label] of [["vwap", "VWAP"], ["fibLevels", "Fibonacci"], ["autoTrendlines", "Trendlines v2"], ["fractalLines", "Fractal Trendlines"], ["srLevels", "S/R levels"]] as const) if (ind[field]) out.push(label);
  const overlays = Array.isArray(ind.indicatorOverlays) ? ind.indicatorOverlays.length : 0;
  if (overlays) out.push(`${overlays} line${overlays === 1 ? "" : "s"} drawn on an indicator`);
  return out;
}

/** A saved chart as Charts' My Charts menu knows it: its name, ticker and bar size, what each pane plots and the
 *  indicators on it, read from the state the page saved (pages/Dashboard.tsx buildCustomChartSnapshot). */
/** Charts' saved views as GET /api/chart-view-templates answers them: their metrics stored as JSON text. */
export interface SavedView { id: number; label: string; metrics: unknown; dataMode?: string }
export const savedViews = (rows: unknown): SavedView[] => (Array.isArray(rows) ? rows : []).map((t: any) => ({
  id: Number(t?.id), label: String(t?.label ?? ""), dataMode: t?.dataMode,
  metrics: typeof t?.metrics === "string" ? (() => { try { return JSON.parse(t.metrics); } catch { return t.metrics; } })() : t?.metrics,
}));
/** A saved view as the connector shows it: a plain list of metrics, or a view with derived series (pairs, formulas). */
export const viewShown = (v: SavedView): Record<string, unknown> => {
  const m = v.metrics as any;
  return { id: v.id, label: v.label, ...(Array.isArray(m) ? { metrics: m } : m && Array.isArray(m.plain) ? { metrics: m.plain, derived: Array.isArray(m.derived) ? m.derived.length : 0 } : {}), ...(v.dataMode ? { data_source: v.dataMode } : {}) };
};

export function savedChartSummary(c: SavedChartRow): Record<string, unknown> & { name: string; ticker: string | null } {
  let s: Record<string, any> | null = null;
  try { const raw = typeof c.state === "string" ? JSON.parse(c.state) : c.state; s = raw && typeof raw === "object" ? raw : null; } catch { /* unreadable: listed by name */ }
  const series = (Array.isArray(s?.plottedSeries) ? s!.plottedSeries : []) as { paneIndex?: number; metric?: string; ticker?: string }[];
  const main = typeof s?.activeTicker === "string" ? s.activeTicker : null;
  const panes = ((Array.isArray(s?.panes) ? s!.panes : []) as { id: number }[]).map((p) => {
    const plots = series.filter((x) => x.paneIndex === p.id).map((x) => `${x.ticker && x.ticker !== main ? `${x.ticker} ` : ""}${x.metric === PRICE_METRIC ? "price" : x.metric ?? "?"}`);
    const indicators = paneIndicatorNames(s?.indicatorsMap?.[p.id]);
    return { plots, ...(indicators.length ? { indicators } : {}) };
  });
  return {
    id: c.id, name: c.name, ticker: main, timeframe: s?.chartConfig?.frequency ?? "daily", panes,
    ...(c.dataMode && c.dataMode !== "bloomberg" ? { data_source: c.dataMode } : {}), updated: c.updated_at ?? c.updatedAt ?? null,
  };
}

/** Runs in the Nightly Screens' worker, through a try (server/alerts/tryRun.ts): run_screen, the Research runner and
 *  save_chart share these. */
// ── Pair Rank's saved composites (pages/PairRank.tsx), in the pref reit-viz:pair-rank:composites as { composites }. ──
const COMPOSITES_PATH = `/api/prefs/${encodeURIComponent("reit-viz:pair-rank:composites")}`;
/** The judge builder's "My judges" (pages/PairRank.tsx, as { judges }). */
const JUDGES_PATH = `/api/prefs/${encodeURIComponent("reit-viz:pair-rank:judges")}`;
/** Your judges as the page loads them. */
async function storedJudgesOf(k: Pick<Kit, "api" | "need">): Promise<SavedJudge[]> {
  const v = k.need(await k.api.get(JUDGES_PATH), "your judges on Pair Rank")?.value;
  return v && Array.isArray(v.judges) ? v.judges : [];
}
/** The judge builder's own modules, loaded when a tool needs them (they bring Charts' indicator registry), and its
 *  indicators: lib/indicatorCompute's catalog, each one's settings and lines, the lines a registry entry doesn't
 *  declare read once off synthetic bars as the builder reads them. That needs the engine on in this thread. */
async function judgeBuilder() {
  const [{ engineOnNode }, IC, JB, PP] = await Promise.all([import("../engine"), import("@/lib/indicatorCompute"), import("@/lib/pairRankJudgeBuild"), import("@/lib/pairRankPipe")]);
  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start on the server: the judge builder's indicators can't be read");
  return { catalog: IC.computeCatalog(), JB, PP };
}
/** The saved composites as the page loads them. */
async function storedCompositesOf(k: Pick<Kit, "api" | "need">): Promise<SavedComposite[]> {
  const v = k.need(await k.api.get(COMPOSITES_PATH), "Pair Rank's composites")?.value;
  return Array.isArray(v?.composites) ? v.composites : [];
}
/** A composite by its id or its name (exactly, else case aside), as the pickers list them. */
function findComposite(have: SavedComposite[], which: string): SavedComposite {
  const w = which.trim();
  const hits = have.filter((c) => c.id === w).length ? have.filter((c) => c.id === w) : have.filter((c) => c.name === w).length ? have.filter((c) => c.name === w) : have.filter((c) => same(c.name, w));
  if (hits.length > 1) throw new Error(`${hits.length} composites are named "${w}": give its id (${hits.map((c) => c.id).join(", ")})`);
  if (!hits.length) throw new Error(`no composite "${w}" saved on Pair Rank: ${have.length ? `the saved ones are ${have.map((c) => `${c.name} (${c.id})`).join(", ")}` : "none is saved"} (save_pair_composite saves one)`);
  return hits[0];
}
/** pair_rank's `composite` (server/mcp/pageTools.ts): the page's Load, its judges and how they combine. */
export async function pairComposite(k: Pick<Kit, "api" | "need">, which: string): Promise<Pick<SavedComposite, "name" | "specs" | "combine">> {
  const c = findComposite(await storedCompositesOf(k), which);
  if (!c.specs?.length) throw new Error(`the composite "${c.name}" has no judges`);
  return { name: c.name, specs: c.specs, ...(c.combine ? { combine: c.combine } : {}) };
}

export function tryKit(k: Kit) {
  const { d, api, need, seg } = k;
  /** How long run_screen waits on a try in one call: under Claude's 240 s as a tool call, the whole run as a job. */
  const TRY_WAIT_MS = 180_000, TRY_WAIT_JOB_MS = 14 * 60_000, TRY_LOOK_MS = 2000;
  /** A try's looks, one every two seconds: three minutes as a call, fourteen as a job. Waiting to start and waiting
   *  for the answer spend the same looks, so a call is never longer than that. */
  const looksFor = (ctx: Ctx) => ({ left: (ctx.big ? TRY_WAIT_JOB_MS : TRY_WAIT_MS) / TRY_LOOK_MS });
  const look = () => (d.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(TRY_LOOK_MS);
  /** Starts a try. The worker runs one thing at a time (server/alerts/tryRun.ts), so while another try or the
   *  nightly run holds it (409, in these words) this waits its turn; if the looks run out, the site's refusal stands. */
  const BUSY = /is being tried|screens are running now/;
  const startTry = async (path: string, body: unknown, looks: { left: number }, what: string): Promise<any> => {
    let a = await api.post(path, body);
    for (; !a.ok && a.status === 409 && BUSY.test(String(a.body?.error ?? "")) && looks.left > 0; looks.left--) { await look(); a = await api.post(path, body); }
    return need(a, what);
  };
  /** Starts (or reads) a try and waits on it as run_screen does: a fixed number of looks, then "running". */
  const tryRun = async (screenId: string, spec: unknown, fresh: boolean, ctx: Ctx): Promise<Record<string, any>> => {
    const looks = looksFor(ctx);
    let t = (await startTry("/api/alerts/try", { screenId, spec, fresh }, looks, "starting the run") as { try?: Record<string, any> }).try;
    const path = t ? `/api/alerts/try/${seg(t.key)}` : "";
    for (; t?.status === "running" && looks.left > 0; looks.left--) {
      await look();
      t = need(await api.get(path), "the run").try as Record<string, any> | undefined;
    }
    if (!t) throw new Error("the site lost the run (a deploy restarts it): call again");
    if (t.status === "failed") throw new Error(`the run failed after ${Math.round(t.ms / 1000)} s: ${t.error ?? "no reason given"}`);
    return t;
  };
  return { looksFor, look, startTry, tryRun };
}

export function siteReadTools(k: Kit): void {
  const { tool, d, api, sa, need, round, upper, okTicker, seg, tickersOf, alertSymbols, workbook, basket, trailing, ownHistory, cheaperWhen, seriesNote, chartUrl, READ_ONLY, JOB_CALL_MS, TF, SCAN_TF } = k;
  const today = () => d.today?.() ?? marketDay();

  // ── Ranks and signals ──

  tool("daily_ranks", {
    title: "Daily Ranks",
    description: [
      "The site's Daily Ranks: saved groups ranked 1…N every trading night by comparing every pair of names. Without `list`: the saved lists, how each is judged and its newest day.",
      "With `list` (a name or id): its newest ranking. Each row has the place (1 = beats the others by the most), the average margin over its pairs (-100…+100), its own reading against cash (-100 down…+100 up), pairs won, lost and too close to call, and its place the session before and a week ago.",
      "`view` reads the list's other tabs: Track record (how the top fifth did against the bottom, and each stock's up and down calls, with the page's Reading), Over time (each name's place on 20 saved days), and Sizes (the list turned into position sizes beside the Book's, with the page's totals, notes and leans).",
      NOT_A_FORECAST,
    ].join(" "),
    inputSchema: {
      list: z.string().max(120).optional(),
      top: z.number().int().min(1).max(1000).default(50),
      view: z.enum(["today", "record", "over_time", "sizes"]).default("today").describe("with `list`: today's ranking (the default), or a tab. record: per horizon (1 week, 1 month, 3 months) how the top fifth did against the bottom fifth and how well the order matched what came next, and each stock's up and down calls, with the page's Reading (promising, could be luck, mixed, worked backwards, not a test), a t only where the tab shows one; its ten-year test (today's members ranked at each month-end: survivors only) and the days filled in later, never judged. over_time: each name's place now and 20 saved days back, best, worst, average and share of days in the top fifth. sizes: the list's saved sizing settings (or `sizes`), the Book's sides and sizes, and `fund`'s volume limits"),
      fund: FUND_INPUT,
      sizes: z.object({
        long_pct: z.number().min(0).max(500).optional(), short_pct: z.number().min(0).max(500).optional(), max_pct: z.number().min(0.1).max(100).optional(),
        band_pct: z.number().min(0).optional(), use_own_reading: z.boolean().optional(), use_volatility: z.boolean().optional(), use_volume: z.boolean().optional(),
        held_only: z.boolean().optional(),
      }).optional().describe("with view sizes: settings to try instead of the list's saved ones (each one not given stays the saved one; nothing is saved): the long and short targets and the largest position (% of the book), changes ignored under band_pct, smaller when its own reading disagrees, smaller when it's jumpy, limited by trading volume, only names in the Book"),
    },
    annotations: { ...READ_ONLY, title: "Daily Ranks" },
  }, (async ({ list, top, view, fund, sizes }: { list?: string; top: number; view: "today" | "record" | "over_time" | "sizes"; fund?: Record<string, any>; sizes?: Record<string, any> }) => {
    if ((fund || sizes) && view !== "sizes") throw new Error("`fund` and `sizes` are for view \"sizes\"");
    const all = need(await api.get("/api/daily-ranks"), "Daily Ranks");
    const setups: Record<string, any>[] = all.setups ?? [];
    const head = (s: Record<string, any>) => ({
      id: s.id, name: s.name, group: s.spec?.groupLabel || undefined, judging: s.spec?.judging?.label, within: s.spec?.within ?? undefined,
      on: !!s.enabled, newest: s.date ?? null, days_held: s.lists ?? 0, days_live: s.live ?? 0,
      last_run: s.last ? { at: s.last.at, ok: !!s.last.ok, status: s.last.status } : null,
    });
    if (!list) {
      if (view !== "today") throw new Error(`view "${view}" is one list's: give \`list\``);
      return { lists: setups.map(head), running: all.state?.running ?? null, next_run: all.state?.nextScheduledAt ?? null };
    }
    const hit = setups.find((s) => String(s.id) === list.trim() || same(String(s.name), list));
    if (!hit) throw new Error(`no Daily Ranks list "${list}" (there are: ${listed(setups as { name: string }[])})`);
    const latest = need(await api.get(`/api/daily-ranks/setups/${hit.id}/latest`), String(hit.name));
    const run = latest.run as { date: string; kind: string; computedAt: string; cash: number | null; pairs: number; names: Record<string, any>[] } | null;
    if (!run) return { ...head(hit), note: "no ranking yet: its first run hasn't finished" };
    if (view === "record") return { ...head(hit), view, ...dailyRecord(hit, latest.record ?? null, latest.test ?? null), note: NOT_A_FORECAST };
    if (view === "over_time") return { ...head(hit), view, ...(await dailyOverTime(hit.id, run, top)), note: NOT_A_FORECAST };
    if (view === "sizes") return { ...head(hit), view, ...(await dailySizes(hit, latest as DailyLatest, fund, sizes, top)) };
    const rows = [...run.names].sort((a, b) => a.r - b.r);
    return {
      ...head(hit), as_of: run.date, made: run.kind, computed_at: run.computedAt, names: rows.length, pairs: run.pairs, cash_place: run.cash,
      shown: Math.min(top, rows.length),
      rows: rows.slice(0, top).map((x) => ({
        ticker: x.t, ...(latest.labels?.[x.t] ? { name: latest.labels[x.t] } : {}), place: x.r, margin: x.s, own: x.a ?? null,
        won: x.w, lost: x.l, close_calls: x.c, best_place: x.lo, worst_place: x.hi, vol: round(x.v, 4),
        ...(x.g ? { group: x.g, group_place: x.gr, group_size: x.gn } : {}),
        place_session_before: latest.prev?.places?.[x.t] ?? null, place_week_ago: latest.week?.places?.[x.t] ?? null, ...chartUrl(d, x.t),
      })),
      ...(latest.dropped?.length ? { dropped: (latest.dropped as { t: string; why: string }[]).slice(0, 50) } : {}),
      note: NOT_A_FORECAST,
    };
  }));

  /** Daily Ranks' Sizes tab (lib/dailySizesView, lib/dailySizing): the newest list sized with the list's saved settings
   *  (or the ones given, not saved), the Book's sides and sizes, and the fund's trading-volume limits, read as the tab
   *  reads them: the nightly dollar volumes first, then a direct read of the rest. */
  async function dailySizes(setup: Record<string, any>, latest: DailyLatest, f: Record<string, any> | undefined, so: Record<string, any> | undefined, top: number) {
    const run = latest.run!;
    const saved = normalizeSizes(setup.spec?.sizes ?? DEFAULT_SIZES);
    const tried = so ? Object.fromEntries(Object.entries({ longPct: so.long_pct, shortPct: so.short_pct, maxPct: so.max_pct, band: so.band_pct, useAbs: so.use_own_reading, useVol: so.use_volatility, useCap: so.use_volume, heldOnly: so.held_only }).filter(([, v]) => v !== undefined)) : null;
    const o = tried ? normalizeSizes({ ...saved, ...tried }) : saved;
    const cfg = fundConfig(f), tiers = tierThresholds(cfg).map((t) => t.tier), tau = setup.spec?.judging?.tau;
    const blob = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value;
    // The Book's sides as its store reads them; the day a position was added isn't read here.
    const book = blob && typeof blob === "object" ? bookSides(blob, () => "") : { longs: [], shorts: [] };
    const held = heldOf(book), rows = todayRowsOf(latest, book), info = new Map(rows.map((r) => [r.t, r]));
    const names = run.names.map((x) => x.t);
    const adv = o.useCap && names.length ? await sizesAdv(names, bulkAdv, advRead) : { map: null, failed: false };
    const plan = sizePlanOf(run, held, adv.map, cfg, o, tau), lines = sizeLinesOf(plan, info, tiers, tau);
    const sum = sizeSummaryOf(lines, run, held, info, o, adv.map), bal = sizeBalanceOf(plan, o, sum.now, sum.sized);
    const together = latest.detail?.near ? movesTogether(lines, latest.detail.near) : null;
    const notes = [
      ...([1, -1] as const).map((side) => sideLimitText(plan, lines, side)),
      sum.off.length > 0 ? offText(sum.off.length, sum.offPct) : null,
      sum.anyHeld && !sum.sized ? UNSIZED_TEXT : null,
      plan.skipped.length > 0 ? skippedText(plan.skipped) : null,
      adv.failed ? VOLUME_FAILED_TEXT : sum.noVol > 0 ? noVolText(sum.noVol) : null,
    ].filter((x): x is string => !!x);
    const tilts = sizeTiltsOf(lines), shown = [...lines].sort((a, b) => a.rank - b.rank);
    return {
      as_of: run.date, sizing_test: sizingSentence(latest.test ?? null, run.names.length).text,
      settings: { long_pct: o.longPct, short_pct: o.shortPct, max_pct: o.maxPct, band_pct: o.band, use_own_reading: o.useAbs, use_volatility: o.useVol, use_volume: o.useCap, held_only: o.heldOnly, saved: !tried },
      fund: fundEcho(cfg),
      totals: bal.totals.map(([k, a, b, c]) => ({ side: k, in_book_now_pct: sum.sized ? round(a, 4) : null, suggested_pct: round(b, 4), target_pct: c })),
      notes,
      ...(bal.evened ? { to_bring_the_net_back: { long_pct: bal.evened.longPct, short_pct: bal.evened.shortPct } } : {}),
      ...(bal.canMatch ? { book_totals: { long_pct: bal.match.longPct, short_pct: bal.match.shortPct } } : {}),
      leans: tilts.slice(0, 8).map((x) => ({ group: x.k, long_pct: round(x.long, 4), short_pct: round(x.short, 4), net_pct: round(x.net, 4) })),
      ...(tilts.length > 8 ? { leans_not_shown: tilts.length - 8 } : {}),
      moving_together: together == null ? "comes with the next run" : together.slice(0, 6).map((g) => ({
        side: sideWord(g.side), size_pct: round(g.size, 4), names: g.names.slice(0, 10), ...(g.names.length > 10 ? { more: g.names.length - 10 } : {}),
        correlation: g.lo === g.hi ? round(g.lo, 2) : [round(g.lo, 2), round(g.hi, 2)],
      })),
      sized: lines.length, shown: Math.min(top, shown.length),
      rows: shown.slice(0, top).map((l) => ({
        rank: l.rank, ticker: l.t, name: l.name, group: l.kind || null, side: sideWord(l.side), in_book: l.held != null, ...(l.against ? { book_side_against_the_list: true } : {}),
        now_pct: l.held == null ? null : l.now, suggested_pct: round(l.size, 4), suggested_usd_mm: round((l.size / 100) * cfg.aumMM, 4),
        change_pct: l.change == null || l.held == null ? null : round(l.change, 4), do: ACT[l.act], tier: l.tier || null, held_down_by: l.cappedBy,
        rank_score: Math.round(100 * l.conviction),
        own_reading: o.useAbs && l.a != null ? { times: round(l.absMult, 3), reads: READING_LABEL[readingOf(l.a)] } : null,
        volatility: o.useVol && l.v != null ? { times: round(l.volMult, 3), yearly_pct: Math.round(100 * l.v) } : null,
        volume_limit_pct: !o.useCap || l.capPct == null ? null : l.capPct >= 100 ? "none" : round(l.capPct, 3),
      })),
      book_changes: sum.changes.length,
      note: `Sizes for the closes of ${run.date}. Suggestions only: nothing trades, and the Book changes only when they are copied on the page. The book size and volume rules are the Liquidity and Capacity page's, which it keeps in the browser that set them: give \`fund\` for yours. ${NOT_A_FORECAST}`,
    };
  }

  /** The nightly dollar volumes the Sizes tab reads first (GET /api/liquidity/adv-bulk); none when the route can't answer. */
  async function bulkAdv(): Promise<AdvMap> {
    const map: AdvMap = new Map();
    const r = await api.get(`/api/liquidity/adv-bulk?window=${SIZES_ADV}`, JOB_CALL_MS).catch(() => null);
    if (!r?.ok || !r.body || typeof r.body !== "object") return map;
    for (const [t, e] of Object.entries((r.body.results ?? {}) as Record<string, AdvEntry | null>)) if (e) map.set(t.toUpperCase(), e);
    return map;
  }
  /** Then a direct read of the rest, 500 names a call as the page asks (POST /api/liquidity/adv). */
  async function advRead(names: string[]): Promise<AdvMap> {
    const map: AdvMap = new Map();
    for (let i = 0; i < names.length; i += 500) {
      const body = need(await api.post("/api/liquidity/adv", { tickers: names.slice(i, i + 500), window: SIZES_ADV, refresh: false }, JOB_CALL_MS), "the trading volumes");
      for (const [t, e] of Object.entries((body?.results ?? {}) as Record<string, AdvEntry | null>)) if (e) map.set(t.toUpperCase(), e);
    }
    return map;
  }

  /** Daily Ranks' Track record tab, by its rules (lib/dailyRanksViews, lib/dailyRanksWords): each table's rows with the
   *  page's Reading, a t only where the tab shows one. */
  function dailyRecord(setup: Record<string, any>, record: DailyRecord | null, test: DailyTest | null) {
    const pctOf = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : round(100 * x, 4));
    const tables = (lines: RecordLine[], unit: string, judged: (l: RecordLine) => boolean) => {
      const alone = lines.some((l) => l.alone.all.n > 0);
      return lines.map((l) => ({
        over_the_next: AHEAD[l.h], [unit]: l.pair.ic.n,
        the_list: {
          top_minus_bottom_fifth_pct: pctOf(l.pair.fifths.v), rank_match: l.pair.ic.v == null ? null : round(l.pair.ic.v, 3),
          t: judged(l) && l.pair.ic.t != null ? round(l.pair.ic.t, 2) : null, reading: verdictWord(judged(l) ? l.pair.ic.t : null, l.pair.ic.n, listProof(l.pair)),
        },
        ...(alone ? {
          each_stock: {
            up_calls_rose_pct: l.alone.up.rose == null ? null : Math.round(100 * l.alone.up.rose), up_calls_mean_pct: l.alone.up.rose == null ? null : pctOf(l.alone.up.mean),
            down_calls_rose_pct: l.alone.down.rose == null ? null : Math.round(100 * l.alone.down.rose), down_calls_mean_pct: l.alone.down.rose == null ? null : pctOf(l.alone.down.mean),
            all_names_rose_pct: l.alone.all.rose == null ? null : Math.round(100 * l.alone.all.rose), all_names_mean_pct: l.alone.all.rose == null ? null : pctOf(l.alone.all.mean),
            up_minus_down_same_day_pct: pctOf(l.alone.diff.v), t: judged(l) && l.alone.diff.t != null ? round(l.alone.diff.t, 2) : null,
            reading: verdictWord(judged(l) ? l.alone.diff.t : null, l.alone.all.n, proofOf(l.alone.diff.t)),
          },
        } : {}),
      }));
    };
    const live = recordLines(record, "live"), rebuilt = recordLines(record, "rebuilt");
    const sentence = test ? testSentence(test) : null;
    return {
      live_lists: {
        days: setup.live ?? 0, judge_after: JUDGE_AFTER,
        ...((setup.live ?? 0) < JUDGE_AFTER ? { too_early: `Too early to judge: ${setup.live ?? 0} of ${JUDGE_AFTER} live days (about six months).` } : {}),
        ...(record?.liveFrom ? { since: record.liveFrom } : {}),
        ...(live.some((l) => l.n > 0) ? { rows: tables(live, "days", apart) } : {}),
      },
      ten_year_test: test && sentence ? {
        sentence: sentence.text, names: test.names, from: test.from, to: test.to,
        rows: tables(testLines(test), "month_ends", () => true),
        note: "today's members ranked at each month-end, bought at the next close, dividends included: companies that failed or left are missing",
      } : { note: "Not run yet. It runs with the first list." },
      ...(rebuilt.some((l) => l.n > 0) ? {
        filled_in_later: { rows: tables(rebuilt, "days", () => false), note: "recent days ranked after the fact; neighbouring days share most of their results, so no t is read from them" },
      } : {}),
    };
  }

  /** Daily Ranks' Over time tab: every name's place on each saved day, as its table (lib/dailyRanksViews' historyRows,
   *  sorted by the rank now as the table opens). */
  async function dailyOverTime(id: number, run: { names: Record<string, any>[] }, top: number) {
    const h = need(await api.get(`/api/daily-ranks/setups/${id}/history`), "the list's saved days");
    if (!h.dates?.length) return { saved_days: 0, note: "no saved days yet" };
    const order = run.names.map((x) => String(x.t));
    const canAlone = run.names.some((x) => x.a != null);
    const rows = sortRowsBy(historyRows(h, order), (r, k) => (r as any)[k], "now", "asc");
    const live = (h.kinds as string[]).filter((k) => k === "live").length, firstLive = (h.kinds as string[]).indexOf("live");
    return {
      saved_days: h.dates.length, from: h.dates[0], to: h.dates[h.dates.length - 1], ranked_live: live, filled_in_later: h.dates.length - live,
      ...(firstLive > 0 ? { first_day_ranked_live: h.dates[firstLive] } : {}),
      shown: Math.min(top, rows.length),
      rows: rows.slice(0, top).map((r) => ({
        ticker: r.t, rank_now: Number.isFinite(r.now) ? r.now : null, rank_20_days_ago: r.back20,
        best: Number.isFinite(r.best) ? r.best : null, worst: Number.isFinite(r.worst) ? r.worst : null, average: Number.isFinite(r.avg) ? round(r.avg, 3) : null,
        top_fifth_pct: Math.round(100 * r.top), days_ranked: r.days,
        ...(canAlone ? { own: r.a, own_reading: r.a == null ? null : READING_LABEL[readingOf(r.a)] } : {}),
      })),
    };
  }

  /** A group as Direction Ranks keys it; a basket, portfolio or Daily Ranks list may be given by its name. */
  const directionKey = (group: string, ctx: Ctx) => directionKeyOf(k, group, ctx);

  tool("direction_ranks", {
    title: "Direction Ranks",
    description: [
      "Which way each stock of a group points now on the hourly, daily and weekly chart, as the site's Direction Ranks lists them: a score from -100 (down) to +100 (up) per chart, their average (only when all three could be read), and the share of the group each beats.",
      "`group`: alerts (every name with an alert, the default), workbook, book:all, book:long, book:short, basket:<name>, portfolio:<name> or daily:<Daily Ranks list>. `pairs: true` answers the strongest pairs instead, each written rising/falling.",
      "The lists are the site's own hourly job's: a group nobody has opened on the site has none yet.", NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { group: z.string().min(1).max(200).default("alerts"), pairs: z.boolean().default(false), top: z.number().int().min(1).max(1000).default(50) },
    annotations: { ...READ_ONLY, title: "Direction Ranks" },
  }, (async ({ group, pairs, top }: { group: string; pairs: boolean; top: number }, ctx: Ctx) => {
    const key = await directionKey(group, ctx);
    type Score = number | null;
    const v = await sa<{
      label: string; running: boolean; queued: boolean; behind: boolean; nextAt: string | null; last: { at: string; ok: boolean; status: string } | null;
      data: { lists: { names: string[]; s: Score[][]; w: Score[][]; p: Score[][]; prevDay: string | null; bars: Record<string, string | null> }; labels: Record<string, string>; dropped: unknown[]; madeAt: string } | null;
    }>(api, "direction-actions", "getDirectionRanks", [key], ctx);
    const state = { group: key, label: v.label, last_run: v.last ? { at: v.last.at, ok: v.last.ok, status: v.last.status } : null, running: v.running, queued: v.queued, next_run: v.nextAt };
    if (!v.data) return { ...state, note: "no lists for this group yet: open it once on the site's Direction Ranks page, which runs it and keeps it up to date from then on" };
    const L = v.data.lists;
    const trio = (xs: Score[][], i: number): Score[] => DIRECTION_CHARTS.map((_, c) => xs?.[c]?.[i] ?? null);
    // The page's own average: only when all three charts could be read, to one decimal.
    const average = (t: Score[]): Score => (t.some((x) => x == null) ? null : Math.round(((t[0]! + t[1]! + t[2]!) / 3) * 10) / 10);
    const charts = (t: Score[]) => Object.fromEntries(DIRECTION_CHARTS.map((c, i) => [c, t[i]]));
    const byAverage = <T extends { average: Score }>(rows: T[]) => rows.sort((a, b) => (b.average ?? -Infinity) - (a.average ?? -Infinity));
    let rows: Record<string, unknown>[];
    if (!pairs) {
      rows = byAverage(L.names.map((t, i) => ({ ticker: t, ...(v.data!.labels?.[t] ? { name: v.data!.labels[t] } : {}), ...charts(trio(L.s, i)), average: average(trio(L.s, i)), beats_pct: charts(trio(L.w, i)), ...chartUrl(d, t) })));
    } else {
      const out: { pair: string; rising: string; falling: string; average: Score }[] = [];
      let q = 0;
      for (let i = 0; i < L.names.length; i++) for (let j = i + 1; j < L.names.length; j++, q++) {
        const raw = trio(L.p, q), avg = average(raw);
        if (avg == null) continue;
        // Each pair is read "i over j": the falling side goes second.
        const flip = avg < 0, a = L.names[flip ? j : i], b = L.names[flip ? i : j];
        out.push({ pair: `${a}/${b}`, rising: a, falling: b, ...charts(raw.map((x) => (x == null ? null : flip ? 0 - x : x))), average: flip ? 0 - avg : avg });
      }
      rows = byAverage(out);
    }
    return {
      ...state, made_at: v.data.madeAt, behind: v.behind, newest_bars: L.bars, names: L.names.length, ...(v.data.dropped?.length ? { dropped: v.data.dropped.length } : {}),
      of: pairs ? "pairs" : "stocks", found: rows.length, shown: Math.min(top, rows.length), rows: rows.slice(0, top), note: NOT_A_FORECAST,
    };
  }));

  tool("signal_performance", {
    title: "Signal Performance",
    description: [
      "How each alert signal has done since it fired, as the site's Signal Performance page scores it: a signal is a timeframe, a test and one side (1D RSI(14) under 30). Each row has how often it fired, on how many names, its verdict (working, backwards, none, early, watch) and the record the verdict rests on.",
      "Returns and edges are fractions (0.01 = 1%); an edge is the return beyond the stock's country and sector group and its usual lead over it. `record`: live (real alerts) or replay (today's signals over past prices). `signal` (an id or label from the table) answers one signal's record by horizon and year, the names it worked on and its newest fires.",
      "`view`: by_stock (the By stock tab: each name's record over the signals in view), today (the Dashboard's signals: fired today and this week, the newest fires; `time_zone`, else the site's), last (each name's newest signal; `symbols`).",
      "The verdict rule is the site's own and fixed: don't re-judge it from a filtered window.",
    ].join(" "),
    inputSchema: {
      signal: z.string().max(300).optional(),
      timeframe: z.enum(["all", "hourly", "daily", "weekly", "monthly"]).default("all"),
      record: z.enum(["live", "replay"]).default("live"),
      window_days: z.number().int().min(1).max(10000).optional().describe("Calendar days back. Left out: everything."),
      names: z.string().max(80).default("all").describe("all, stocks, pairs, or a property type (a sub-industry)."),
      top: z.number().int().min(1).max(500).default(100),
      view: z.enum(["signals", "by_stock", "today", "last"]).default("signals"),
      horizon: z.union(MAIN_HORIZONS.map((n) => z.literal(n)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(10).describe("by_stock: trading days after each fire"),
      include_thin: z.boolean().default(false).describe(`by_stock: also names with under ${MIN_STOCK_FIRES} fires`),
      sort_by: z.enum(Object.keys(STOCK_SORTS) as [string, ...string[]]).default("edge"),
      sort_dir: z.enum(["asc", "desc"]).optional(),
      find: z.string().max(80).optional().describe("by_stock: names whose ticker, name or property type holds this"),
      symbols: z.array(z.string().min(1).max(40)).min(1).max(200).optional().describe("last: the names (a pair as A/B); left out, the newest"),
      time_zone: z.string().max(60).optional(),
    },
    annotations: { ...READ_ONLY, title: "Signal Performance" },
  }, (async (a: {
    signal?: string; timeframe: string; record: "live" | "replay"; window_days?: number; names: string; top: number; view: "signals" | "by_stock" | "today" | "last";
    horizon: number; include_thin: boolean; sort_by: string; sort_dir?: "asc" | "desc"; find?: string; symbols?: string[]; time_zone?: string;
  }, ctx: Ctx) => {
    const query = { source: a.record, windowDays: a.window_days ?? null, names: a.names, timeframe: a.timeframe };
    const stat = (h: Record<string, any> | null | undefined) => (h ? { days: h.days, fires: h.nEdge, edge: round(h.edge, 4), ret: round(h.ret, 4), beat: round(h.beat, 3), t: round(h.t, 3), weeks: h.weeks } : null);
    if (a.signal && a.view !== "signals") throw new Error("`signal` reads one signal's record: leave `view` out (or signals)");
    if (a.view === "by_stock") {
      // Signal Performance › By stock (StocksPanel), by its own rules (signalViews).
      const data = await sa<StockRow[]>(api, "signal-actions", "getSignalStocks", [query, a.horizon], ctx);
      const rows = stockRowsView(data, { by: a.sort_by, desc: a.sort_dir ? a.sort_dir === "desc" : stockSortDesc(a.sort_by) }, a.find ?? "", a.include_thin);
      return {
        view: "by_stock", record: a.record, timeframe: a.timeframe, window_days: a.window_days ?? null, names: a.names, horizon_days: a.horizon,
        names_fired: data.length, ...(a.include_thin ? {} : { left_out: `${thinStocks(data)} with under ${MIN_STOCK_FIRES} fires` }), shown: Math.min(a.top, rows.length),
        rows: rows.slice(0, a.top).map((r) => ({
          name: r.symbol, ...(r.name ? { company: r.name } : {}), type: r.type, fired: r.fired, judged: stat(r.stats),
          most_fired: r.bySignal.slice(0, 5).map((x) => ({ signal: x.label, fires: x.n, edge: round(x.edge, 4) })),
        })),
      };
    }
    if (a.view === "today") {
      // The Dashboard's signal parts (useDashboardSignals): its table, and its Recent triggers. "Today" is the day in
      // the zone the site was set to (shared/timeZonePref), as the Dashboard reads it in the zone picked there.
      const saved = a.time_zone?.trim() ? null : (await api.get(`/api/prefs/${encodeURIComponent(ZONE_PREF)}`)).body?.value;
      const zone = a.time_zone?.trim() || (typeof saved === "string" && saved && saved !== "auto" ? saved : "UTC");
      const dash = await sa<DashboardSignals>(api, "signal-actions", "getDashboardSignals", [zone], ctx);
      const at = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
      return {
        view: "today", time_zone: zone, today: dayIn(zone), prices_to: dash.pricesTo, headline: dash.headline,
        signals: dash.rows.map((r) => ({
          id: r.id, label: r.label, timeframe: r.timeframe, read: r.read, verdict: r.verdict, verdict_from: r.from,
          ...Object.fromEntries(DASHBOARD_EDGE_DAYS.map((n) => { const h = statAt(r, n); return [`edge_${n}d`, h ? round(cellValue(h), 4) : null]; })),
          fired_today: r.today, fired_7d: r.week, last_fired: r.lastDay, ...(r.retired ? { retired: true } : {}),
        })),
        recent: dash.recent.map((t) => ({
          name: t.symbol, ...(t.name ? { company: t.name } : {}), signal: t.signalLabel, on: t.day, at: at(t.firedAtMs), read: t.reading,
          ret_5d: round(t.ret5, 4), ret_20d: round(t.ret20, 4), ret_since: round(t.since, 4), beyond_group_5d: round(t.excess5, 4), beyond_group_20d: round(t.excess20, 4),
        })),
      };
    }
    if (a.view === "last") {
      // What fired last on each name (lastSignals), as Direction Ranks shows beside a direction.
      const all = await sa<Record<string, LastSignal>>(api, "signal-actions", "getLastSignals", [], ctx);
      const one = (name: string, s: LastSignal) => ({ name, signal: s.label, id: s.id, read: s.read, at: new Date(s.atMs).toISOString() });
      if (!a.symbols?.length) {
        const rows = Object.entries(all).sort((x, y) => y[1].atMs - x[1].atMs || x[0].localeCompare(y[0]));
        return { view: "last", names_fired: rows.length, shown: Math.min(a.top, rows.length), rows: rows.slice(0, a.top).map(([k, s]) => one(k, s)) };
      }
      // A name as the alert database spells it, else the site's ticker turned into that spelling (a pair leg by leg).
      const held = new Map(Object.keys(all).map((k) => [k.toUpperCase(), k]));
      const asked = a.symbols.map((x) => x.trim());
      const legs = [...new Set(asked.flatMap((x) => (held.has(x.toUpperCase()) ? [] : x.split("/").map((l) => upper(l)))))];
      const { symbol } = legs.length ? await alertSymbols(api, legs, ctx) : { symbol: new Map<string, string>() };
      const rows: ReturnType<typeof one>[] = [], none: string[] = [];
      for (const x of asked) {
        const k = held.get(x.toUpperCase()) ?? held.get(x.split("/").map((l) => symbol.get(upper(l)) ?? upper(l)).join("/").toUpperCase());
        if (k) rows.push({ ...one(k, all[k]), ...(k.toUpperCase() !== x.toUpperCase() ? { asked: x } : {}) });
        else none.push(x);
      }
      return { view: "last", rows, ...(none.length ? { no_signal: none } : {}) };
    }
    const table = await sa<{ rows: Record<string, any>[]; headline: { text: string; detail: string }; firstDay: unknown; pricesTo: string; replayReady: boolean; total: Record<string, any> }>(api, "signal-actions", "getSignalTable", [query], ctx);
    const row = (r: Record<string, any>) => ({
      id: r.id, label: r.label, timeframe: r.timeframe, read: r.read, verdict: r.verdict, verdict_from: r.from, judged: stat(r.judged),
      fired: r.fired, on_names: r.firedNames, last_fired: r.lastDay, ...(r.retired ? { retired: true } : {}),
    });
    const frame = { record: a.record, timeframe: a.timeframe, window_days: a.window_days ?? null, names: a.names, prices_to: table.pricesTo, first_day: table.firstDay, replay_ready: table.replayReady };
    if (!a.signal) {
      return {
        ...frame, headline: table.headline, signals: table.rows.length, shown: Math.min(a.top, table.rows.length), rows: table.rows.slice(0, a.top).map((r) => ({ ...row(r), by_horizon: (r.stats ?? []).map(stat) })),
        total: { fired: table.total?.fired, on_names: table.total?.firedNames, by_horizon: (table.total?.stats ?? []).map(stat) },
      };
    }
    const hit = table.rows.find((r) => r.id === a.signal || same(String(r.label), a.signal!));
    if (!hit) throw new Error(`no signal "${a.signal}" in this view: take an id from the table (signal_performance without \`signal\`)`);
    const horizon = verdictHorizon(String(hit.timeframe));
    const detail = await sa<Record<string, any>>(api, "signal-actions", "getSignalDetail", [hit.id, query, horizon], ctx);
    return {
      ...frame, signal: row(hit), horizon_days: horizon, live: (detail.live ?? []).map(stat), replay: (detail.replay ?? []).map(stat),
      by_year: (detail.byYear ?? []).slice(0, 30), by_type: (detail.byType ?? []).slice(0, 30),
      // The names behind it: the detail's Name breakdown, best first, from the fires it shows a name from.
      by_name: ((rows: BreakdownRow[]) => {
        const enough = breakdownEnough(rows, NAME_BREAKDOWN_MIN);
        return { names: rows.length, left_out: `${rows.length - enough.length} with under ${NAME_BREAKDOWN_MIN} fires`, rows: enough.slice(0, a.top).map((r) => ({ name: r.label, judged: stat(r.stats) })) };
      })((detail.byStock ?? []) as BreakdownRow[]),
      fires: detail.totalTriggers ?? (detail.triggers ?? []).length,
      newest_fires: ((detail.triggers ?? []) as Record<string, any>[]).slice(0, 25).map((t) => ({ name: t.symbol, on: t.day, read: t.reading, ret_5d: round(t.ret5, 4), ret_20d: round(t.ret20, 4) })),
    };
  }));

  tool("breadth", {
    title: "Breadth",
    description: [
      "The share of each group's names trading above a moving average (or two), as the site's Breadth page counts it from the alert price database: for each group the names, how many have data, the percent above, its change over a week and a month, and where today's reading stands in the group's own history (percentile, and over the last year).",
      "`group_by`: an RBICS level, country, exchange, portfolio, or all (one row). The names counted: `tickers`, a saved `basket`, `universe: workbook`, or every listed stock, narrowed by `countries` and `sectors`. `detail_group` (a group's name, or __all__) adds its members and their distance from the average.",
    ].join(" "),
    inputSchema: {
      group_by: z.enum(["all", "rbics_economy", "rbics_sector", "rbics_subsector", "rbics_industry_group", "rbics_industry", "rbics_subindustry", "country", "exchange", "portfolio"]).default("rbics_sector"),
      ma_type: z.enum(BREADTH_MAS).default("sma"),
      periods: z.array(z.number().int().min(2).max(500)).min(1).max(2).default([200]),
      combine: z.enum(["all", "any"]).default("all").describe("With two periods: above both, or above either."),
      tickers: z.array(z.string()).max(5000).optional(),
      basket: z.string().max(120).optional(),
      universe: z.enum(["workbook"]).optional(),
      countries: z.array(z.string().max(60)).max(60).optional(),
      sectors: z.array(z.string().max(80)).max(60).optional(),
      detail_group: z.string().max(120).optional(),
    },
    annotations: { ...READ_ONLY, title: "Breadth" },
  }, (async (a: { group_by: string; ma_type: string; periods: number[]; combine: "all" | "any"; tickers?: string[]; basket?: string; universe?: "workbook"; countries?: string[]; sectors?: string[]; detail_group?: string }, ctx: Ctx) => {
    const names = a.tickers?.length ? a.tickers.map(upper).filter(k.okTicker) : a.basket ? (await basket(api, a.basket)).tickers : a.universe === "workbook" ? (await workbook(api)).map((n) => upper(n.ticker)) : undefined;
    const r = await sa<Record<string, any>>(api, "breadth-actions", "getBreadth", [{
      groupBy: a.group_by, maType: a.ma_type, periods: a.periods, combine: a.combine,
      filter: { ...(a.countries?.length ? { countries: a.countries } : {}), ...(a.sectors?.length ? { sectors: a.sectors } : {}) },
      ...(names ? { universe: [...new Set(names)] } : {}), ...(a.detail_group ? { detailGroup: a.detail_group } : {}),
    }], ctx);
    const row = (x: Record<string, any> | null) => (x ? {
      group: x.group, names: x.names, with_data: x.withData, pct_above: round(x.pctAbove, 4), ...(a.periods.length > 1 ? { pct_above_each: (x.pctAboveEach ?? []).map((p: number | null) => round(p, 4)) } : {}),
      change_1w: round(x.change1w, 4), change_1m: round(x.change1m, 4), percentile: round(x.percentile, 4), percentile_1y: round(x.percentile1y, 4),
    } : null);
    const members: Record<string, any>[] = r.detail?.members ?? [];
    return {
      as_of: r.asOf || null, history_from: r.historyFrom || null, above: a.periods.map((n) => `${a.ma_type}(${n})`).join(a.combine === "all" ? " and " : " or "),
      rows: (r.rows ?? []).map(row), total: row(r.total),
      ...(r.detail ? { detail: {
        group: r.detail.group, percentile: round(r.detail.percentile, 4), percentile_1y: round(r.detail.percentile1y, 4), members: members.length, shown: Math.min(members.length, ctx.big ? 5000 : 300),
        rows: members.slice(0, ctx.big ? 5000 : 300).map((m) => ({ ticker: m.vizTicker || m.symbol, name: m.name, close: round(m.close), state: m.state, distance_pct: (m.distancePct ?? []).map((p: number | null) => round(p, 4)), as_of: m.lastDate, ...(m.note ? { note: m.note } : {}) })),
      } } : {}),
      ...(names ? { asked: r.requested, not_in_alert_database: { count: (r.unmatched ?? []).length, first: ((r.unmatched ?? []) as { ticker: string }[]).slice(0, 25).map((u) => u.ticker) } } : {}),
    };
  }));

  // ── Fundamentals and events ──

  tool("earnings_calendar", {
    title: "Upcoming earnings",
    description: "Upcoming earnings dates for the site's names, from its earnings calendar: the day, before the open (bmo) or after the close (amc), the EPS estimate, and whether the company confirmed the date or it is the data vendor's projection. `tickers` narrows it to your names; otherwise every name reporting in the window (`days` from today, or `from`/`to`). Past prints are earnings_history's.",
    inputSchema: {
      tickers: z.array(z.string()).max(2000).optional(),
      days: z.number().int().min(1).max(120).default(30),
      from: z.string().regex(DAY).optional(),
      to: z.string().regex(DAY).optional(),
    },
    annotations: { ...READ_ONLY, title: "Upcoming earnings" },
  }, (async ({ tickers, days, from, to }: { tickers?: string[]; days: number; from?: string; to?: string }, ctx: Ctx) => {
    const start = from ?? today();
    const end = to ?? new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    if (end < start) throw new Error("`to` is before `from`");
    const all: { symbol: string; date: string; time: string; epsEstimated: number | null; confirmed: boolean | null; tickers?: string[] }[] = need(await api.get("/api/earnings-calendar"), "the earnings calendar");
    const asked = tickers?.length ? new Set(tickers.map(upper)) : null;
    const mine = (r: (typeof all)[number]) => [...(r.tickers ?? []), r.symbol].map(upper).filter((t) => !asked || asked.has(t));
    const rows = (Array.isArray(all) ? all : []).filter((r) => r.date >= start && r.date <= end && mine(r).length).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const found = new Set(rows.flatMap(mine));
    return {
      // The calendar holds every listed name (thousands of rows): one call carries the first 500 by date.
      from: start, to: end, reports: rows.length, shown: Math.min(rows.length, ctx.big ? 20000 : 500),
      rows: rows.slice(0, ctx.big ? 20000 : 500).map((r) => ({ ticker: mine(r)[0], symbol: r.symbol, date: r.date, time: r.time || null, eps_estimate: round(r.epsEstimated), confirmed: r.confirmed })),
      ...(rows.length > 500 && !ctx.big ? { note: "more reports than one call carries: give `tickers`, a shorter window, or run it with start_job" } : {}),
      ...(asked && found.size < asked.size ? { no_date_in_window: [...asked].filter((t) => !found.has(t)) } : {}),
    };
  }));

  tool("earnings_history", {
    title: "Past earnings",
    description: "Each name's past earnings prints, oldest first: the day, before the open (bmo) or after the close (amc), EPS and revenue as reported and as estimated before the print. The newest `last` prints of up to 10 names a call (start_job takes 100). `next` is the next scheduled report, with its estimates, when the site has one.",
    inputSchema: { tickers: z.array(z.string()).min(1).max(100), last: z.number().int().min(1).max(60).default(8) },
    annotations: { ...READ_ONLY, title: "Past earnings" },
  }, (async ({ tickers, last }: { tickers: string[]; last: number }, ctx: Ctx) => {
    const out: Record<string, unknown> = {};
    for (const t of tickersOf(tickers, 10, ctx)) {
      const a = await api.get(`/api/earnings-history/${seg(t)}`);
      const all: Record<string, any>[] = a.ok && Array.isArray(a.body?.rows) ? a.body.rows : [];
      // The site's history carries the reports still to come (a date and estimates): those aren't past prints.
      const day = today(), rows = all.filter((r) => String(r.date) <= day), next = all.filter((r) => String(r.date) > day).sort((x, y) => (x.date < y.date ? -1 : 1))[0];
      const coming = next ? { next: { date: next.date, time: next.time || null, eps_estimate: round(next.epsEstimated), revenue_estimate: round(next.revenueEstimated, 9) } } : {};
      if (!a.ok) out[t] = { error: a.body?.error ?? `the site answered ${a.status}` };
      else if (!rows.length) out[t] = { prints: 0, note: a.body?.noKey ? "the site has no data-vendor key here" : "no prints on file for this name", ...coming };
      else out[t] = {
        prints: rows.length, ...(a.body.stale ? { stale: true } : {}),
        rows: rows.slice(-last).map((r) => ({ date: r.date, time: r.time || null, eps: round(r.epsActual), eps_estimate: round(r.epsEstimated), revenue: round(r.revenueActual, 9), revenue_estimate: round(r.revenueEstimated, 9) })),
        ...coming,
      };
    }
    return { names: out };
  }));

  tool("dividends", {
    title: "Dividends",
    description: "Each name's ex-dividend dates and amounts per share, oldest first, with the data vendor's label for how often it pays (Quarterly, Monthly, Special…). The newest `last` of up to 10 names a call (start_job takes 100). A dividend yield and its history are workbook metrics: valuation_snapshot and metric_history.",
    inputSchema: { tickers: z.array(z.string()).min(1).max(100), last: z.number().int().min(1).max(120).default(12) },
    annotations: { ...READ_ONLY, title: "Dividends" },
  }, (async ({ tickers, last }: { tickers: string[]; last: number }, ctx: Ctx) => {
    const out: Record<string, unknown> = {};
    for (const t of tickersOf(tickers, 10, ctx)) {
      const a = await api.get(`/api/dividend-history/${seg(t)}`);
      const rows: Record<string, any>[] = a.ok && Array.isArray(a.body?.rows) ? [...a.body.rows].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0)) : [];
      if (!a.ok) out[t] = { error: a.body?.error ?? `the site answered ${a.status}` };
      else if (!rows.length) out[t] = { dividends: 0, note: a.body?.noKey ? "the site has no data-vendor key here" : "no dividends on file for this name" };
      else out[t] = { dividends: rows.length, ...(a.body.stale ? { stale: true } : {}), rows: rows.slice(-last).map((r) => ({ ex_date: r.date, dividend: round(r.dividend), frequency: r.frequency || null })) };
    }
    return { names: out };
  }));

  tool("fundamentals", {
    title: "Fundamentals",
    description: [
      "A name's reported fundamentals from the fundamentals workbook the site holds: its own rows (each company's sheet is its own, so row names differ by name), by fiscal quarter (Q) or fiscal year (FY), with each period's end and report date.",
      "Without `filter` or `rows`: the row names by category with their units, to pick from. With `filter` (part of a row or category name) or `rows` (exact names): their values over the newest `periods`.",
      "`revisions` adds the cells a later upload overwrote.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(40),
      filter: z.string().max(80).optional(),
      rows: z.array(z.string().min(1).max(160)).max(40).optional(),
      cadence: z.enum(["Q", "FY"]).default("Q"),
      periods: z.number().int().min(1).max(60).default(8),
      revisions: z.boolean().default(false).describe("the cells a later upload overwrote, as the Data Explorer's Revisions toggle underlines them: with the row names, how many the name has and on which rows; with values, each shown cell's revisions (a cell revised twice lists both, oldest first), its old and new value, the upload's time and workbook"),
    },
    annotations: { ...READ_ONLY, title: "Fundamentals" },
  }, (async ({ ticker, filter, rows, cadence, periods, revisions }: { ticker: string; filter?: string; rows?: string[]; cadence: "Q" | "FY"; periods: number; revisions: boolean }) => {
    const t = tickersOf([ticker], 1)[0];
    const table = need(await api.get(`/api/fundamentals/${seg(t)}`), t) as {
      fiscalYearEndMonth: number; order?: string[]; periods: Record<string, { label: string; end: string; reported: string | null }[]>;
      values: Record<string, Record<string, (number | null)[]>>; metricMeta: Record<string, { unit: string; unitLabel: string; category: string; subcategory: string }>;
    };
    const all = (table.order?.length ? table.order : Object.keys(table.values ?? {})).filter((r) => table.values?.[r]);
    const meta = (r: string) => table.metricMeta?.[r];
    const q = (filter ?? "").trim().toLowerCase();
    const pick = rows?.length ? all.filter((r) => rows.some((w) => same(w, r)))
      : q ? all.filter((r) => [r, meta(r)?.category, meta(r)?.subcategory].some((f) => (f ?? "").toLowerCase().includes(q)))
      : all.length <= 25 ? all : null;
    // The cells a later upload overwrote (GET /api/fundamentals/:ticker/revisions), by cell as the table finds them.
    const revs = revisions ? ((need(await api.get(`/api/fundamentals/${seg(t)}/revisions`), `${t}'s revisions`)?.revisions ?? []) as Revision[]) : null;
    if (!pick) {
      const by: Record<string, { row: string; unit: string }[]> = {};
      for (const r of all) (by[meta(r)?.category || "Other"] ??= []).push({ row: r, unit: meta(r)?.unitLabel || meta(r)?.unit || "" });
      const perRow: Record<string, number> = {};
      for (const r of revs ?? []) perRow[r.row] = (perRow[r.row] ?? 0) + 1;
      return { ticker: t, fiscal_year_ends_month: table.fiscalYearEndMonth, rows: all.length, by_category: by, ...(revs ? { revisions: { total: revs.length, by_row: perRow } } : {}), note: "give `filter` or `rows` for the values" };
    }
    if (!pick.length) throw new Error(`${t} has no fundamentals row matching ${rows?.length ? rows.join(", ") : `"${filter}"`}: ask without a filter for its row names`);
    const ps = table.periods?.[cadence] ?? [], from = Math.max(0, ps.length - periods);
    const byCell = revs ? revisionsByCell(revs) : null;
    const shownRevs = byCell ? pick.flatMap((r) => ps.slice(from).flatMap((p) => (byCell.get(revisionCellKey(r, cadence, p.end)) ?? []).map((rv) => ({
      row: r, period: p.label, end: p.end, old: round(rv.old, 9), new: round(rv.new, 9), uploaded_at: rv.uploadedAt, workbook: rv.workbook,
    })))) : null;
    return {
      ticker: t, cadence, fiscal_year_ends_month: table.fiscalYearEndMonth,
      periods: ps.slice(from).map((p) => ({ label: p.label, end: p.end, reported: p.reported })),
      rows: Object.fromEntries(pick.map((r) => [r, { unit: meta(r)?.unitLabel || meta(r)?.unit || "", category: meta(r)?.category || undefined, values: (table.values[r]?.[cadence] ?? []).slice(from).map((x) => round(x, 9)) }])),
      ...(rows?.length && pick.length < rows.length ? { not_found: rows.filter((w) => !pick.some((r) => same(w, r))) } : {}),
      ...(shownRevs ? { revisions: { all_cells: revs!.length, shown: shownRevs } } : {}),
    };
  }));

  tool("short_interest", {
    title: "Short interest",
    description: "Short interest for workbook names, from the short-interest series the workbook carries (its own, and FINRA's twice-monthly reports where the site has them): each series' value now, the day it is from, the value about a month of trading days earlier, and where today's stands in the name's own history over the look-back (`own_pct`: the share of days at or below it). In the site's units (percent of shares; days to cover in days).",
    inputSchema: { tickers: z.array(z.string()).min(1).max(1000), lookback_years: z.number().min(0.5).max(15).default(2) },
    annotations: { ...READ_ONLY, title: "Short interest" },
  }, (async ({ tickers, lookback_years }: { tickers: string[]; lookback_years: number }, ctx: Ctx) => {
    const asked = tickersOf(tickers, 100, ctx);
    const names = await workbook(api);
    const meta = new Map(names.map((n) => [upper(n.ticker), n]));
    const known = asked.filter((t) => meta.has(t));
    if (!known.length) return { not_in_workbook: asked, note: "none of these is a workbook name: the site holds short interest for workbook names only" };
    const metrics = [...new Set(known.flatMap((t) => meta.get(t)!.metrics ?? []))].filter((m) => /short interest|days to cover/i.test(m)).slice(0, 6);
    if (!metrics.length) throw new Error("these names carry no short-interest series (list_metrics shows what they carry)");
    const rows: Record<string, Record<string, unknown>> = Object.fromEntries(known.map((t) => [t, {}]));
    for (const metric of metrics) {
      const data = await trailing(api, metric, Math.round(lookback_years * 252));
      for (const t of known) {
        const s = data[t];
        if (!s || s.current === null || !s.values.length) { rows[t][metric] = null; continue; }
        const h = ownHistory(s.values, s.current);
        rows[t][metric] = { value: round(s.current), as_of: s.dates[s.dates.length - 1], month_earlier: round(s.values[s.values.length - 22]), own_pct: h ? round(h.pct, 3) : null, days: h?.n ?? s.values.length };
      }
    }
    const finra = await api.get("/api/finra-si");
    return {
      lookback_years, series: metrics,
      ...(finra.ok && finra.body?.latestSettlement ? { finra: { latest_settlement: finra.body.latestSettlement, fetched_at: finra.body.fetchedAt ?? null } } : {}),
      names: Object.fromEntries(known.map((t) => [t, { name: meta.get(t)!.name, ...chartUrl(d, t), ...rows[t] }])),
      ...(known.length < asked.length ? { not_in_workbook: asked.filter((t) => !meta.has(t)) } : {}),
    };
  }));

  // ── The Book and the saved lists ──

  tool("book", {
    title: "The Long/Short Book",
    description: "The person's Long/Short Book as the site holds it: each long and each short with its size in percent of capital (when one is set), its note and the day it was added, and the snapshots saved of it (`snapshots`, when there are any). With `snapshot` (an id) or `as_of` (a day) it reads that book instead, as the page's view picker shows it: a day is the newest snapshot on or before it with the change log after it replayed. Read every long against every short with pair_readings; rank it with daily_ranks or direction_ranks (group book:all).",
    inputSchema: {
      snapshot: z.string().min(1).max(80).optional().describe("a saved snapshot's id (from `snapshots`): the Book as it holds it"),
      as_of: z.string().regex(DAY).optional().describe("a day: the Book at the end of it, from the newest snapshot on or before it and the change log after, as the page's date view reads it"),
    },
    annotations: { ...READ_ONLY, title: "The Long/Short Book" },
  }, (async (a: { snapshot?: string; as_of?: string }) => {
    const v = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as BookBlob | null;
    const snaps = normalizeSnapshots(need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_SNAPSHOTS_PREF)}`), "the Book's snapshots")?.value);
    const side = (ps: unknown) => positions(ps).map((p) => ({ ticker: upper(p.t), size_pct: typeof p.w === "number" ? p.w : null, ...(p.note ? { note: p.note } : {}), added: p.at || null, ...chartUrl(d, upper(p.t)) }));
    const snapshots = snapshotList(snaps);
    if (a.snapshot || a.as_of) {
      const zone = (await api.get(`/api/prefs/${encodeURIComponent(ZONE_PREF)}`)).body?.value;
      const today = d.today?.() ?? dayIn(typeof zone === "string" && zone !== "auto" ? zone : "America/New_York");
      const { view } = bookViewFor(v, snaps, a, today);
      const longs = side(view.longs), shorts = side(view.shorts);
      return {
        viewing: a.snapshot ? "snapshot" : "day", as_of: view.asOf, ...(a.snapshot && view.snap?.note ? { note: view.snap.note } : {}),
        ...(a.as_of ? { from: { snapshot: view.snap ? { id: view.snap.id, date: view.snap.date } : null, changes_replayed: view.changes, records_from: view.earliest || null } } : {}),
        longs: longs.length, shorts: shorts.length, long: longs, short: shorts, ...(longs.length + shorts.length ? {} : { empty: "nothing was held then, by the records the Book keeps" }),
        snapshots,
      };
    }
    const longs = side(v?.longs), shorts = side(v?.shorts);
    return { longs: longs.length, shorts: shorts.length, long: longs, short: shorts, ...(longs.length + shorts.length ? {} : { note: "the Book is empty" }), ...(snapshots.length ? { snapshots } : {}) };
  }));

  tool("saved_lists", {
    title: "Saved lists",
    description: "The person's saved lists as the site's Lists page holds them: each list's names (the site's tickers), its pairs in leg order, and whether its Discord delivery is on and a webhook is set (never the webhook). Also the alert app's own portfolios that haven't been imported as lists yet (alert symbols). `name` answers the lists of that name only; `kind` narrows to lists (baskets) or to those portfolios. A list's name works as `basket` in screen, breadth and valuation_snapshot.",
    inputSchema: { kind: z.enum(["all", "baskets", "portfolios"]).default("all"), name: z.string().max(120).optional() },
    annotations: { ...READ_ONLY, title: "Saved lists" },
  }, (async ({ kind, name }: { kind: "all" | "baskets" | "portfolios"; name?: string }, ctx: Ctx) => {
    const named = <T extends { name: string }>(xs: T[]) => (name ? xs.filter((x) => same(x.name, name)) : xs);
    const lists: { id: string; name: string; tickers: string[]; pairs: { a: string; b: string }[]; alerts: { enabled: boolean }; kind: string; imported?: unknown }[] = need(await api.get("/api/lists?symbols=0"), "the lists")?.lists ?? [];
    const out: Record<string, unknown> = {};
    if (kind !== "portfolios") {
      // Whether each list's copy in the alert app has a webhook: only that, and only when the alert app answers.
      const status = (await api.get("/api/lists/alert-status")).body?.lists as Record<string, { webhookSet?: boolean }> | null | undefined;
      out.lists = named(lists).map((l) => ({
        id: l.id, name: l.name, ...(l.kind !== "list" ? { kind: l.kind } : {}), names: l.tickers.length, tickers: l.tickers, ...(l.pairs?.length ? { pairs: l.pairs.map((p) => `${p.a}/${p.b}`) } : {}),
        discord: !!l.alerts?.enabled, ...(status?.[l.id] ? { discord_webhook_set: !!status[l.id].webhookSet } : {}), ...(l.imported ? { imported_from_a_portfolio: true } : {}),
      }));
    }
    if (kind !== "baskets") {
      try {
        const ids = new Set(lists.map((l) => l.id));
        const ps = (await sa<{ portfolioId: string; name: string; tickers: string[]; pairs?: { ticker1: string; ticker2: string }[]; enabled: boolean; webhookSet: boolean }[]>(api, "portfolio-actions", "listPortfolios", [], ctx))
          .filter((p) => !isListCopy(p.portfolioId, ids));
        out.portfolios_not_imported = named(ps).map((p) => ({ id: p.portfolioId, name: p.name, names: p.tickers.length, tickers: p.tickers, ...(p.pairs?.length ? { pairs: p.pairs.map((x) => `${x.ticker1}/${x.ticker2}`) } : {}), alerts_on: !!p.enabled, discord_webhook_set: !!p.webhookSet }));
      } catch (e) {
        if (kind === "portfolios") throw e;
        out.portfolios_error = (e as Error).message;
      }
    }
    return out;
  }));

  // ── What a set of tests did before, and a group's pairs screened ──

  tool("condition_history", {
    title: "How did this do before?",
    description: [
      "Every past bar a set of tests turned true on for one stock, or for a ratio of two, and what the price did after, beside what it did from any day: the site's \"How did this do before?\" on Add Alert and the Scanner.",
      "Tests are engine comparisons, as screen takes them (rsi(14) < 30, close > sma(200)); `ticker2` makes it the ratio ticker ÷ ticker2. Give `conditions` on one timeframe, or `groups` (one list of tests per timeframe) with `group_logic`.",
      "It answers each horizon in trading days after the signal: how many times, the mean and median return and the share that rose, with the same over every day of the period to compare against. A handful of signals is an anecdote, not a record: say how many there were.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(30),
      ticker2: z.string().max(30).optional(),
      conditions: z.array(z.string().min(1).max(300)).max(30).optional(),
      logic: z.enum(["AND", "OR"]).default("AND"),
      timeframe: TF.default("daily"),
      groups: z.array(z.object({ timeframe: TF, conditions: z.array(z.string().min(1).max(300)).min(1).max(30), logic: z.enum(["AND", "OR"]).default("AND") })).max(4).optional(),
      group_logic: z.enum(["AND", "OR"]).default("AND"),
      max_signals: z.number().int().min(0).max(500).default(20).describe("How many of the newest signals to list one by one."),
      legs: z.boolean().default(false).describe("Also Indicator Response's past legs behind the tests' first ind_response_* / ind_leg_* condition, as the Scanner's result dialog shows them: one stock, `conditions` on one timeframe."),
      legs_at: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z)?$/).optional().describe("The bar the legs explain (a date; for hourly, its UTC time). The newest bar when left out."),
    },
    annotations: { ...READ_ONLY, title: "How did this do before?" },
  }, (async (a: {
    ticker: string; ticker2?: string; conditions?: string[]; logic: "AND" | "OR"; timeframe: "hourly" | "daily" | "weekly" | "monthly";
    groups?: { timeframe: "hourly" | "daily" | "weekly" | "monthly"; conditions: string[]; logic: "AND" | "OR" }[]; group_logic: "AND" | "OR"; max_signals: number;
    legs: boolean; legs_at?: string;
  }, ctx: Ctx) => {
    if (!!a.conditions?.length === !!a.groups?.length) throw new Error("give `conditions` (one timeframe) or `groups` (a list of tests per timeframe), not both");
    if (a.legs && (a.ticker2?.trim() || a.groups?.length)) throw new Error("`legs` reads one stock's `conditions` on one timeframe, as the Scanner's result dialog does");
    if (a.legs_at && !a.legs) throw new Error("`legs_at` is for `legs`");
    const t1 = upper(a.ticker), t2 = a.ticker2?.trim() ? upper(a.ticker2) : "";
    if (!okTicker(t1) || (t2 && !okTicker(t2))) throw new Error("not a ticker");
    if (t2 === t1) throw new Error("a ratio needs two different names");
    const { symbol } = await alertSymbols(api, t2 ? [t1, t2] : [t1], ctx);
    const missing = [t1, t2].filter((t) => t && !symbol.has(t));
    if (missing.length) throw new Error(`${missing.join(", ")}: not in the alert price database (search_symbols finds a ticker's spelling)`);
    const groups = a.groups?.length
      ? a.groups.map((g) => ({ timeframe: SCAN_TF[g.timeframe], conditions: g.conditions.map((c) => c.trim()), logic: g.logic }))
      : [{ timeframe: SCAN_TF[a.timeframe], conditions: a.conditions!.map((c) => c.trim()), logic: a.logic }];
    type Stats = { n: number; mean: number | null; median: number | null; up: number | null };
    const h = await sa<{
      fires: { bar: string; entryDate: string; close: number; returns: (number | null)[] }[]; horizons: { days: number; signal: Stats; anyDay: Stats }[];
      from: string; to: string; barsTested: number; barsTrue: number; trueNow: boolean;
    }>(api, "condition-history-actions", "getConditionHistory", [{ ticker: symbol.get(t1)!, ...(t2 ? { ticker2: symbol.get(t2)! } : {}), timeframe: SCAN_TF[a.timeframe], groups, logic: a.group_logic }], ctx);
    const stats = (x: Stats) => ({ n: x.n, mean_pct: round(x.mean, 4), median_pct: round(x.median, 4), rose_pct: round(x.up, 3) });
    const days = h.horizons.map((x) => x.days);
    const legs = a.legs ? await responseLegs(symbol.get(t1)!, a.timeframe, groups[0].conditions, a.legs_at, ctx) : undefined;
    return {
      on: t2 ? `${t1}/${t2}` : t1, timeframe: a.timeframe, tests: a.groups?.length ? groups.map((g) => ({ timeframe: g.timeframe, tests: g.conditions, logic: g.logic })) : groups[0].conditions,
      ...(a.groups?.length ? { group_logic: a.group_logic } : groups[0].conditions.length > 1 ? { logic: a.logic } : {}),
      period: { from: h.from, to: h.to, bars_tested: h.barsTested, bars_true: h.barsTrue }, true_on_newest_bar: h.trueNow, signals: h.fires.length,
      horizons: h.horizons.map((x) => ({ trading_days_after: x.days, after_a_signal: stats(x.signal), from_any_day: stats(x.anyDay) })),
      newest_signals: h.fires.slice(0, a.max_signals).map((f) => ({
        bar: f.bar, ...(f.entryDate && f.entryDate !== f.bar ? { entry_close_of: f.entryDate } : {}), close: round(f.close, 6),
        return_pct_after_days: Object.fromEntries(days.map((n, i) => [String(n), round(f.returns[i] ?? null, 4)])),
      })),
      reading: "a signal is a bar the tests turned true on (not every bar they stayed true); returns run from that bar's daily close; null = that day hasn't come yet",
      ...(h.fires.length < 10 ? { note: `only ${h.fires.length} signal${h.fires.length === 1 ? "" : "s"} in the period: too few to call a record` } : {}),
      ...(legs ? { legs } : {}),
      ...chartUrl(d, t1),
    };
  }));

  /** Indicator Response's past legs as the Scanner's result dialog shows them (ResponseAnalogPanel, by its own rules in
   *  responseAnalogRows.ts): the condition that stands for all, the leg in progress, and every past leg of at least
   *  its size with the current one among them, weakest price response first (the order the percentile ranks by). */
  async function responseLegs(ticker: string, tf: "hourly" | "daily" | "weekly" | "monthly", conditions: string[], at: string | undefined, ctx: Ctx) {
    const condition = analogConditionOf(conditions);
    if (!condition) return { none: "no Indicator Response condition (ind_response_* or ind_leg_*) among the tests" };
    const r = await sa<{ data?: ResponseAnalogsData; error?: string }>(api, "scanner-actions", "getResponseAnalogs", [{ ticker, timeframe: ENGINE_TF[SCAN_TF[tf]], condition, ...(at ? { barTime: at } : {}) }], ctx);
    if (r.error || !r.data) return { condition, error: `the alert engine: ${r.error ?? "no answer"}` };
    const x = r.data;
    const when = (iso: string | null) => (!iso ? null : tf === "hourly" ? iso.slice(0, 16) + "Z" : iso.slice(0, 10));
    const pct = (v: number | null | undefined) => round(v ?? null, 4);
    const head = { condition, input: x.inputLabel, reads: x.label, history_bars: x.history, reversal: round(x.reversal, 6) };
    if (x.direction === 0) return { ...head, leg: null, note: "No indicator leg is established yet for this ticker (not enough history to confirm a reversal)." };
    const n = x.analogs.length;
    return {
      ...head,
      leg: { direction: legDirection(x), from: when(x.legStartTime), at: when(x.barTime), bars: x.bars, indicator_move: round(x.indicatorMove, 6), price_pct: pct(x.pricePct) },
      past_legs: n,
      ...(n === 0 ? { note: "No past leg in the window reached this size, so there is nothing to compare against." }
        : { median_price_pct: pct(x.medianResponse), ...(enoughAnalogs(x) ? { percentile: round(x.pctile, 4), ratio: round(x.ratio, 4) } : { note: `Fewer than ${x.minAnalogs} analogs, so percentile and ratio are blank.` }) }),
      rows: n === 0 ? [] : analogRows(x).map((row) => row.kind === "current"
        ? { leg: "current", from: when(x.legStartTime), to: `now (${when(x.barTime)})`, indicator_move: round(x.indicatorMove, 6), bars_to_match: x.bars, price_at_match_pct: pct(x.pricePct) }
        : { leg: `A${row.index + 1}`, from: when(row.leg.startTime), to: when(row.leg.endTime), indicator_move: round(row.leg.indicatorMove, 6), bars_to_match: row.leg.sampleBars, price_at_match_pct: pct(row.leg.responsePct), price_full_leg_pct: pct(row.leg.fullPct) }),
      reading: "Rows are sorted weakest response first, which is how the percentile ranks them; `current` is the current leg. \"Price at match\" is price's move by the bar where that leg had covered the same indicator distance the current leg has now.",
    };
  }

  tool("pairs_screen", {
    title: "Pairs screen",
    description: [
      "Screen every pair of a group at once, as the site's Pairs Screening page does: for each pair A ÷ B its ratio, how stretched it is (`z`: the log ratio against its own last `z_window` days; `spread_z` and `ols_resid_z`: beta-hedged versions), the two legs' correlation, beta and R² on daily returns, and whether the pair has held together (Engle-Granger: `adf_p` under 0.05 = cointegrated, with the spread's half-life in days and its Hurst exponent, under 0.5 = mean-reverting).",
      "The group is `tickers`, a saved `basket`, or `longs` and `shorts` (each long ÷ each short only), or `book: true` for the Book's longs against its shorts. `metric` is close, or for workbook names any series from list_metrics (a multiple's ratio is a relative valuation).",
      "Answers the most stretched pairs first. Up to 60 names a call; start_job takes 150. pair_readings reads chosen pairs in depth; this ranks a whole group.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).max(150).optional(),
      basket: z.string().max(120).optional(),
      longs: z.array(z.string()).max(150).optional(),
      shorts: z.array(z.string()).max(150).optional(),
      book: z.boolean().default(false),
      metric: z.string().min(1).max(80).default("close"),
      z_window: z.number().int().min(10).max(750).default(60),
      as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Read every statistic as of this day, not the newest."),
      only_cointegrated: z.boolean().default(false),
      min_abs_z: z.number().min(0).max(10).default(0),
      max_pairs: z.number().int().min(1).max(500).default(40),
    },
    annotations: { ...READ_ONLY, title: "Pairs screen" },
  }, (async (a: {
    tickers?: string[]; basket?: string; longs?: string[]; shorts?: string[]; book: boolean; metric: string; z_window: number; as_of?: string; only_cointegrated: boolean; min_abs_z: number; max_pairs: number;
  }, ctx: Ctx) => {
    const sides = !!(a.longs?.length || a.shorts?.length);
    if ([!!a.tickers?.length, !!a.basket, sides, a.book].filter(Boolean).length !== 1) throw new Error("give one of: tickers, basket, longs with shorts, or book: true");
    const clean = (xs: string[]) => [...new Set(xs.map(upper).filter(okTicker))];
    let first: string[] = [], second: string[] = [];
    if (a.book) {
      const v = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as BookBlob | null;
      first = clean(positions(v?.longs).map((p) => p.t));
      second = clean(positions(v?.shorts).map((p) => p.t));
    } else if (sides) {
      first = clean(a.longs ?? []);
      second = clean(a.shorts ?? []);
    } else {
      first = clean(a.tickers?.length ? a.tickers : (await basket(api, a.basket!)).tickers);
    }
    const cross = a.book || sides;
    if (cross) {
      second = second.filter((t) => !first.includes(t));
      if (!first.length || !second.length) throw new Error(a.book ? "the Book needs at least one long and one short" : "give at least one long and one short (a name on both sides counts as a long)");
    } else if (first.length < 2) throw new Error("a pairs screen needs at least two names");
    const names = [...first, ...second], cap = ctx.big ? 150 : 60;
    if (names.length > cap) throw new Error(`${names.length} names: at most ${cap} a ${ctx.big ? "job" : "call (start_job takes 150)"}`);
    const r = need(await api.post("/api/pairs-screen", {
      tickers: names, metricA: a.metric, metricB: a.metric, zWindow: a.z_window, ...(cross ? { splitAt: first.length } : {}), ...(a.as_of ? { asOf: a.as_of } : {}),
    }, ctx.big ? JOB_CALL_MS : undefined), "the pairs screen");
    type Row = Record<string, any> & { tickerA: string; tickerB: string; rawZ: number };
    const all: Row[] = r.results ?? [];
    const read = new Set(all.flatMap((x) => [x.tickerA, x.tickerB]));
    const kept = all.filter((x) => Math.abs(x.rawZ) >= a.min_abs_z && (!a.only_cointegrated || x.isCointegrated)).sort((x, y) => Math.abs(y.rawZ) - Math.abs(x.rawZ));
    const unread = names.filter((t) => !read.has(t));
    return {
      group: a.book ? "the Book: each long ÷ each short" : cross ? "each long ÷ each short" : a.basket ? `basket ${a.basket}` : `${names.length} names`,
      metric: a.metric, z_window_days: a.z_window, beta_window_days: r.betaLookback, ...(r.asOfDate ? { as_of: r.asOfDate } : {}),
      pairs_screened: all.length, cointegrated: all.filter((x) => x.isCointegrated).length, passing: kept.length, shown: Math.min(a.max_pairs, kept.length),
      pairs: kept.slice(0, a.max_pairs).map((x) => ({
        pair: `${x.tickerA}/${x.tickerB}`, ratio: x.ratio, z: x.rawZ, spread_z: x.spreadZ, ols_resid_z: x.olsResidZ, correlation: x.correlation, beta: x.rollingBeta, r2: x.rollingR2,
        half_life_days: x.halfLife, cointegrated: !!x.isCointegrated, adf_p: x.adfPValue ?? null, ou_half_life_days: x.ouHalfLife ?? null, hurst: x.hurstH ?? null, days: x.dataPoints,
      })),
      ...(unread.length ? { no_pairs_for: unread, why: `no "${a.metric}" series for the name, or fewer than ${Math.max(a.z_window, 10)} days shared with any other` } : {}),
      reading: "z above 0: A is rich against B on its own recent history; a stretched pair that isn't cointegrated has no record of coming back",
    };
  }));

  // ── Valuation and performance: a pair on any metric, a name against its peers, cross-sections, a group's
  //    forward returns, formulas, calendar patterns, macro series, rate sensitivity, RS ratings, liquidity ──

  type Pt = { time: string; value: number };
  const EVERY = z.enum(["none", "week", "month"]);
  const YEARS = z.number().min(0.25).max(17).default(5);
  /** The last value of each week or month, as metric_history keeps them. */
  const lastOfEach = (pts: Pt[], every: "week" | "month"): Pt[] => {
    const key = every === "month" ? monthNumber : weekNumber, out: Pt[] = [];
    for (const p of pts) {
      if (out.length && key(out[out.length - 1].time) === key(p.time)) out.pop();
      out.push(p);
    }
    return out;
  };
  const recent = <T>(xs: T[], years: number): T[] => xs.slice(-Math.round(years * 252));
  /** Where the newest value stands among the last `years` of its own. */
  const standing = (pts: Pt[], years: number) => {
    const w = recent(pts, years), own = w.length ? ownHistory(w.map((p) => p.value), w[w.length - 1].value) : null;
    return own ? { lookback_years: years, days: own.n, from: w[0].time, pct: round(own.pct, 3), median: round(own.median), low: round(own.low), high: round(own.high) } : null;
  };
  /** Each metric's display multiplier by the site's own rule (POST /api/metric-units): 100 for a percentage the
   *  workbook stores as a decimal (a yield, a growth rate, a payout), else 1. The routes these tools read answer
   *  stored values; valuation_snapshot's route answers display units, and every tool has to say the same number. */
  const unitsOf = async (metrics: string[]): Promise<(m: string) => number> => {
    const u = (need(await api.post("/api/metric-units", { metrics: [...new Set(metrics)] }), "the metrics' units")?.units ?? {}) as Record<string, number>;
    return (m) => (typeof u[m] === "number" && u[m] > 0 ? u[m] : 1);
  };
  const scaled = (pts: Pt[], by: number): Pt[] => (by === 1 ? pts : pts.map((p) => ({ time: p.time, value: p.value * by })));
  const query = (q: Record<string, string | number | undefined>) => Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([key, v]) => `${key}=${encodeURIComponent(String(v))}`).join("&");
  /** A group given as tickers or a saved basket; null when neither was given. */
  const groupOf = async (a: { tickers?: string[]; basket?: string }, max: number, ctx: Ctx): Promise<string[] | null> => {
    if (a.tickers?.length && a.basket) throw new Error("give tickers or a basket, not both");
    if (a.tickers?.length) return tickersOf(a.tickers, max, ctx);
    if (a.basket) return tickersOf((await basket(api, a.basket)).tickers, max, ctx);
    return null;
  };

  tool("metric_pair", {
    title: "A pair on any metric",
    description: [
      "One pair of workbook names on any stored series, as the site's Pairs page reads it: each leg's value and A ÷ B now, how stretched the log ratio is against its own last `z_window` days (`z`), the legs' correlation over the same window, and where the ratio stands in its own history.",
      "`metric` is close or a name from list_metrics (the ratio of a multiple is the pair's relative valuation); `metric_b` reads the second leg on another series. `every` adds the ratio's history, one value a period.",
      "Workbook names only: pair_readings reads any listed pair on the alert engine's bars, and pairs_screen ranks a whole group.",
    ].join(" "),
    inputSchema: {
      a: z.string().min(1).max(30), b: z.string().min(1).max(30),
      metric: z.string().min(1).max(80).default("close"), metric_b: z.string().max(80).optional(),
      z_window: z.number().int().min(10).max(750).default(60), lookback_years: YEARS, every: EVERY.default("none"),
    },
    annotations: { ...READ_ONLY, title: "A pair on any metric" },
  }, (async (a: { a: string; b: string; metric: string; metric_b?: string; z_window: number; lookback_years: number; every: "none" | "week" | "month" }) => {
    const A = upper(a.a), B = upper(a.b), mB = a.metric_b?.trim() || a.metric;
    if (!okTicker(A) || !okTicker(B)) throw new Error("not a ticker");
    if (A === B && mB === a.metric) throw new Error("a pair needs two different names, or one name on two series");
    const r = need(await api.get(`/api/pairs?${query({ a: A, b: B, metricA: a.metric, metricB: mB, zscore: a.z_window })}`), `${A}/${B}`);
    // Each leg in the site's units; the ratio of two series in different units carries both (z and the correlation don't change).
    const unit = await unitsOf([a.metric, mB]), uA = unit(a.metric), uB = unit(mB);
    const ratio: Pt[] = scaled(r.ratio ?? [], uA / uB), zs: Pt[] = r.zScore ?? [], corr: Pt[] = r.correlation ?? [];
    if (!ratio.length) throw new Error(`${A}/${B}: no day both carry ${mB === a.metric ? `"${a.metric}"` : `"${a.metric}" and "${mB}"`} above zero`);
    const end = <T>(xs: T[]): T | undefined => xs[xs.length - 1];
    const zAt = new Map(zs.map((p) => [p.time, p.value]));
    const hist = a.every === "none" ? null : lastOfEach(recent(ratio, a.lookback_years), a.every);
    return {
      pair: `${A}/${B}`, ...(mB === a.metric ? { metric: a.metric } : { metric_a: a.metric, metric_b: mB }), as_of: end(ratio)!.time, days: ratio.length,
      a: round((end(r.priceA as Pt[])?.value ?? NaN) * uA), b: round((end(r.priceB as Pt[])?.value ?? NaN) * uB), ratio: round(end(ratio)!.value),
      z: end(zs)?.time === end(ratio)!.time ? end(zs)!.value : null, correlation: end(corr)?.value ?? null, z_window_days: a.z_window,
      ratio_in_own_history: standing(ratio, a.lookback_years),
      ...(hist ? { history: { every: a.every, dates: hist.map((p) => p.time), ratio: hist.map((p) => round(p.value)), z: hist.map((p) => zAt.get(p.time) ?? null) } } : {}),
      ...chartUrl(d, A),
    };
  }));

  tool("relative_value", {
    title: "Against its peers",
    description: [
      "A workbook name's metric against its peer group's through time, as the site's peer-relative charts read it: its value, the group's median (the name itself left out), its premium to the group in percent, and where that premium stands in its own history.",
      "The group is the names sharing its `dimension`, the sub-industry unless said. valuation_snapshot ranks a name within its group today; this says whether today's premium is unusual for the name. Up to 10 names a call.",
      "With `growth_metric` (a growth series from list_metrics) it adds the site's verdict: Attractive, Neutral or Expensive, from whether the premium is low for the growth gap the name has over its peers, and the growth high for the premium it carries, each against the name's own history at a similar gap. A verdict needs 60 days of both series; it describes the past relation, not a forecast.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(100), metric: z.string().min(1).max(80),
      dimension: z.enum(["subindustry", "industry", "industryGroup", "sector", "subsector", "economy"]).default("subindustry"),
      peers: z.enum(["median", "mean"]).default("median"), lookback_years: YEARS,
      growth_metric: z.string().max(80).optional(),
      band: z.number().min(0.1).max(2).default(0.5).describe("How near in growth gap (or premium) a past day must be to count as similar, in standard deviations."),
    },
    annotations: { ...READ_ONLY, title: "Against its peers" },
  }, (async (a: { tickers: string[]; metric: string; dimension: string; peers: "median" | "mean"; lookback_years: number; growth_metric?: string; band: number }, ctx: Ctx) => {
    const names: Record<string, Record<string, unknown>> = {};
    const u = (await unitsOf([a.metric]))(a.metric);
    for (const t of tickersOf(a.tickers, 10, ctx)) {
      const r = await api.get(`/api/peer-relative?${query({ ticker: t, dimension: a.dimension, metric: a.metric, aggregation: a.peers })}`);
      if (!r.ok) { names[t] = { note: r.body?.error ?? `the site answered ${r.status}` }; continue; }
      const { targetSeries, groupSeries, dates, peerClass, n } = r.body as { targetSeries: (number | null)[]; groupSeries: (number | null)[]; dates: string[]; peerClass: string; n: number };
      // The page's own premium (lib/computePeerDelta, "pct"): (value − peers) ÷ |peers|, on the days both have one.
      const delta = computePeerDelta(targetSeries as number[], groupSeries as number[], "pct");
      const pts: (Pt & { i: number })[] = [];
      dates.forEach((time, i) => { if (targetSeries[i] != null && groupSeries[i] != null && Number.isFinite(delta[i])) pts.push({ time, value: delta[i] * 100, i }); });
      const last = pts[pts.length - 1];
      if (!last) {
        names[t] = { peer_group: peerClass || null, note: !peerClass ? `no ${a.dimension} for this name` : targetSeries.every((v) => v == null) ? `no "${a.metric}" series for this name` : "no day with both a value and a peer value" };
        continue;
      }
      names[t] = {
        peer_group: peerClass, names_in_group: n, as_of: last.time, value: round(targetSeries[last.i]! * u), peers: round(groupSeries[last.i]! * u),
        premium_pct: round(last.value, 4), premium_in_own_history: standing(pts, a.lookback_years), ...chartUrl(d, t),
      };
    }
    const way = cheaperWhen(a.metric);
    const growth = a.growth_metric?.trim();
    if (growth) {
      // The site's verdict (POST /api/rv-verdict-batch: shared/rvVerdict.ts, the maths its screeners run), always
      // against the group's median.
      type V = { ticker: string; label: string; premPctile: number | null; growthPctile: number | null; premGap: number | null; impliedPrem: number | null; lastP: number | null; lastG: number | null; rationale: string; n: number };
      const rows: V[] = need(await api.post("/api/rv-verdict-batch", { tickers: Object.keys(names), dimension: a.dimension, valMetric: a.metric, growthMetric: growth, band: a.band }, ctx.big ? JOB_CALL_MS : undefined), "the verdict")?.data ?? [];
      for (const v of rows) {
        if (!names[v.ticker]) continue;
        names[v.ticker].verdict = v.label === "—" ? { verdict: null, why: v.rationale } : {
          verdict: v.label, why: v.rationale, premium_pct: round(v.lastP, 4), growth_gap_pts: round(v.lastG, 4),
          premium_usual_for_this_growth_pct: round(v.impliedPrem, 4), premium_gap_pts: round(v.premGap, 4),
          premium_pctile_at_this_growth: round(v.premPctile, 3), growth_pctile_at_this_premium: round(v.growthPctile, 3), similar_days: v.n,
        };
      }
    }
    return {
      metric: a.metric, dimension: a.dimension, peers: `the group's ${a.peers}, the name left out`, ...(way ? { cheaper_when: way } : {}),
      ...(growth ? { growth_metric: growth, band: a.band, verdict_reading: "premium and growth gap against the group's median; `premium_usual_for_this_growth_pct` is the median premium on past days with a similar growth gap" } : {}), names,
      reading: "premium above 0: the name's value is above its peers'. `pct` is the share of its own past premiums at or below today's",
    };
  }));

  /** metric_cross_section's `fit`: the Scatter page's fit (lib/scatterFit) of Y on X over the names with both. */
  const scatterFitOf = async (f: { log_x: boolean; log_y: boolean; by?: string; band_pct: number; loess_span?: number }, metrics: string[], kept: Record<string, any>[], valuesOf: (r: any) => (number | null | undefined)[]) => {
    if (f.by) {
      const tax = computeClassTaxonomy((await workbook(api)) as never);
      if (!tax.isVisible(f.by)) throw new Error(`fit: this workbook's classification has no ${f.by} level (the page offers ${FIT_LEVELS.filter((l) => tax.isVisible(l)).join(", ")})`);
    }
    // The page's points: both values on the day (its filteredPoints), then its log axes (transformedPoints).
    const both = kept.flatMap((r) => {
      const [x, y] = valuesOf(r);
      return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? [{ ...r, ticker: String(r.ticker), x, y }] : [];
    });
    const pts = transformPoints(both, f.log_x, f.log_y);
    const level = f.by ?? "none";
    const drawn = overallFitOf(pts, true, level), every = overallFitOf(pts, true, "none");
    const out = outliersOf(pts, drawn, true), band = confBandOf(pts, drawn, true, f.band_pct);
    const groups = groupFitsOf(pts, true, level), loess = f.loess_span != null ? loessOf(pts, true, f.loess_span) : null;
    const residuals = new Map((every ? residualsOf(pts, every) : []).map((r) => [upper(r.ticker), r.residual] as const));
    const xs = pts.map((p) => p.x), lo = Math.min(...xs), hi = Math.max(...xs);
    const line = (r: { slope: number; intercept: number; rSquared: number }) => ({ slope: round(r.slope), intercept: round(r.intercept), r_squared: round(r.rSquared) });
    return {
      residuals,
      fit: {
        x: metrics[0], y: metrics[1], ...(f.log_x ? { log_x: true } : {}), ...(f.log_y ? { log_y: true } : {}),
        names: pts.length,
        ...(both.length > pts.length ? { left_out_on_the_log_axis: both.length - pts.length } : {}),
        ...(f.by ? {} : drawn ? { line: { ...line(drawn), label: fitLabel(drawn), reading: `${ABOVE_LINE}; ${BELOW_LINE}` } } : { line: null, line_note: "fewer than 3 names: the page draws no line" }),
        ...(f.by ? { by: f.by, groups: groups.map((g) => ({ group: g.group, names: g.points.length, ...line(g.reg), label: groupFitLabel(g.group, g.reg, g.points.length) })) } : {}),
        ...(out.above.length ? { expensive: out.above, cheap: out.below } : { outliers_note: "fewer than 5 names: the page marks no outliers" }),
        ...(band ? { band: { level_pct: f.band_pct, residual_se: round(band.se), t: round(band.t), at: [0, 0.25, 0.5, 0.75, 1].map((q) => { const x = lo + (hi - lo) * q, y = band.slope * x + band.intercept, h = bandHalfWidth(band, x); return { x: round(x), fitted: round(y), low: round(y - h), high: round(y + h) }; }) } } : {}),
        ...(f.loess_span != null ? { loess: loess ? loess.map((p) => ({ x: round(p.x), y: round(p.y) })) : null, ...(loess ? {} : { loess_note: "fewer than 6 names: the page draws no curve" }) } : {}),
      },
    };
  };

  tool("metric_cross_section", {
    title: "Metrics across names",
    description: [
      "Up to three workbook metrics for every workbook name on one day, side by side with each name's sub-industry: the data behind the site's scatter and cross-section pages (a multiple against growth, a yield against leverage).",
      "`date` reads an earlier day (the closest day on or before it); `avg_days` averages each value over that many days. Narrow with `tickers` or a saved `basket`. Metric names from list_metrics.",
      "`as_of` is the day read. A value the site carried from an earlier day (an estimate or a fundamental between its prints) is dated in its row's `value_dates`; a metric's `note` says when the series isn't kept up at all.",
      "`fit` adds the Scatter page's fit of the second metric on the first: its line, each name's residual, the names furthest above and below, the band and the curve.",
    ].join(" "),
    inputSchema: {
      metrics: z.array(z.string().min(1).max(80)).min(1).max(3), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), avg_days: z.number().int().min(0).max(252).default(0),
      tickers: z.array(z.string()).max(1000).optional(), basket: z.string().max(120).optional(),
      fit: z.object({
        log_x: z.boolean().default(false).describe("the page's Log X: a value at or below 0 is left out, the rest are read as log10, and the fit, residuals and band are in log10"),
        log_y: z.boolean().default(false).describe("the page's Log Y, the same way"),
        by: z.enum(FIT_LEVELS).optional().describe("one line a group at this classification level, as the page's Regression choice draws them: groups of 3 names or more, a name without one is Other. The page then draws no line over every name and no band; the residuals, expensive and cheap are still read from that line"),
        band_pct: z.number().min(50).max(99.9).default(95).describe("the confidence band's level (the page's Conf %)"),
        loess_span: z.number().min(0.1).max(1).optional().describe("adds the page's LOESS curve with this span (the page's default is 0.5)"),
      }).optional().describe("Scatter's fit of the second metric (Y) on the first (X), over the names with both on the day, as the page computes it. `line` is the page's (from 3 names; `label` is what it writes on the plot, and `reading` its words beside the line); each row's `residual` is its distance above (+) or below (−) that line; `expensive` and `cheap` are the page's Outliers, the three furthest above and below (from 5 names); `band` is the mean response's confidence band (from 4 names) at five points across the names' X; `loess` the curve's 64 points. The page draws no path over time: metric_history on each metric reads a name's"),
    },
    annotations: { ...READ_ONLY, title: "Metrics across names" },
  }, (async (a: { metrics: string[]; date?: string; avg_days: number; tickers?: string[]; basket?: string; fit?: { log_x: boolean; log_y: boolean; by?: string; band_pct: number; loess_span?: number } }, ctx: Ctx) => {
    const metrics = [...new Set(a.metrics.map((m) => m.trim()))];
    if (a.fit && metrics.length < 2) throw new Error("fit: give two metrics, X then Y (the page fits Y on X)");
    const only = await groupOf(a, 500, ctx);
    const when = { date: a.date, avgDays: a.avg_days > 1 ? a.avg_days : undefined };
    type Row = { ticker: string; name: string; subindustry: string; x?: number | null; y?: number | null; z?: number | null };
    // One metric is both axes, as quintile_backtest asks the backtest route: /api/metric/:metric/latest answers the
    // same values without the day they were read on.
    const s = need(await api.get(`/api/scatter?${query({ x: metrics[0], y: metrics[1] ?? metrics[0], z: metrics[2], ...when })}`), "the cross-section") as { points: Row[]; resolvedDate: string };
    const rows: Row[] = s.points ?? [], resolved: string | null = s.resolvedDate ?? null;
    // Each value's own day (POST /api/batch-trailing, the route valuation_snapshot dates its values by). Both routes
    // carry a value forward inside its freshness window, so the day read isn't every value's day: a row says which of
    // its values are older. An average over days has no one day.
    const older: Record<string, Record<string, string>> = {};
    if (resolved && a.avg_days <= 1) {
      for (const m of metrics) {
        const data = (need(await api.post("/api/batch-trailing", { metric: m, trailingDays: 1, end: resolved }, ctx.big ? JOB_CALL_MS : undefined), `"${m}"`)?.data ?? {}) as Record<string, { dates?: string[] }>;
        for (const [t, v] of Object.entries(data)) {
          const day = v.dates?.[v.dates.length - 1];
          if (day && day < resolved) (older[upper(t)] ??= {})[m] = day;
        }
      }
    }
    const unit = await unitsOf(metrics);
    const valuesOf = (r: Row): (number | null | undefined)[] =>
      [r.x, r.y, r.z].slice(0, metrics.length).map((v, i) => (typeof v === "number" && Number.isFinite(v) ? v * unit(metrics[i]) : v));
    /** The row's values that are from an earlier day than the one read, each with its day. */
    const datesOf = (r: Row): Record<string, string> | null => {
      const vals = valuesOf(r);
      const own = Object.entries(older[upper(r.ticker)] ?? {}).filter(([m]) => { const v = vals[metrics.indexOf(m)]; return typeof v === "number" && Number.isFinite(v); });
      return own.length ? Object.fromEntries(own) : null;
    };
    const want = only ? new Set(only) : null;
    const kept = rows.filter((r) => !want || want.has(upper(r.ticker)));
    const withAny = kept.filter((r) => valuesOf(r).some((v) => typeof v === "number" && Number.isFinite(v)));
    const found = new Set(kept.map((r) => upper(r.ticker)));
    const fitted = a.fit ? await scatterFitOf(a.fit, metrics, kept, valuesOf) : null;
    return {
      metrics: metrics.map((m) => ({ metric: m, ...(cheaperWhen(m) ? { cheaper_when: cheaperWhen(m) } : {}), ...(seriesNote(m) ? { note: seriesNote(m) } : {}) })),
      ...(resolved ? { as_of: resolved } : a.date ? { on_or_before: a.date } : {}), ...(a.avg_days > 1 ? { averaged_over_days: a.avg_days } : {}),
      names: withAny.length,
      rows: withAny.map((r) => ({
        ticker: r.ticker, name: r.name, subindustry: r.subindustry || null, ...Object.fromEntries(metrics.map((m, i) => [m, round(valuesOf(r)[i])])),
        ...(datesOf(r) ? { value_dates: datesOf(r) } : {}),
        ...(fitted?.residuals.has(upper(r.ticker)) ? { residual: round(fitted.residuals.get(upper(r.ticker))) } : {}),
      })),
      ...(fitted ? { fit: fitted.fit } : {}),
      ...(kept.length > withAny.length ? { no_values: kept.filter((r) => !withAny.includes(r)).map((r) => r.ticker) } : {}),
      ...(only && only.some((t) => !found.has(t)) ? { not_in_workbook: only.filter((t) => !found.has(t)) } : {}),
    };
  }));

  tool("cohort_backtest", {
    title: "How a group did afterwards",
    description: [
      "The forward returns of a group of workbook names from one start day, beside every workbook name's from the same day: per horizon (in trading days) the group's mean, median, share that rose, best and worst, the whole workbook's, and the edge between the two. The site's cohort backtest, for judging a screen's picks after the fact.",
      "Without `start_date` it starts as late as the longest horizon still fits. Log returns, in percent. One start day is one sample: it says what happened, not what will.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).max(1000).optional(), basket: z.string().max(120).optional(),
      horizons: z.array(z.number().int().min(1).max(756)).min(1).max(5).default([63, 126, 252]), start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    },
    annotations: { ...READ_ONLY, title: "How a group did afterwards" },
  }, (async (a: { tickers?: string[]; basket?: string; horizons: number[]; start_date?: string }, ctx: Ctx) => {
    const group = await groupOf(a, 500, ctx);
    if (!group?.length) throw new Error("give the group: tickers or a saved basket");
    const horizons = [...new Set(a.horizons)].sort((x, y) => x - y);
    const r = need(await api.post("/api/cohort-backtest", { tickers: group, horizons, ...(a.start_date ? { startDate: a.start_date } : {}) }), "the cohort backtest");
    const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? round(v * 100, 4) : null);
    type Sum = { n: number; mean: number; median: number; winRate: number; best: number; worst: number };
    return {
      start_date: r.startDate, group: { asked: r.cohortRequested, with_prices: r.cohortResolved }, workbook_names: r.universeSize,
      horizons: horizons.map((h) => {
        const x = r.results?.[h] as { cohort: Sum; baseline: Sum; edge: { meanEdge: number; medianEdge: number; winRateEdge: number } } | undefined;
        if (!x) return { trading_days: h, note: "no result" };
        return {
          trading_days: h,
          group: { n: x.cohort.n, mean_pct: pct(x.cohort.mean), median_pct: pct(x.cohort.median), rose_pct: pct(x.cohort.winRate), best_pct: pct(x.cohort.best), worst_pct: pct(x.cohort.worst) },
          workbook: { n: x.baseline.n, mean_pct: pct(x.baseline.mean), median_pct: pct(x.baseline.median), rose_pct: pct(x.baseline.winRate) },
          edge: { mean_pct: pct(x.edge.meanEdge), median_pct: pct(x.edge.medianEdge), rose_pct_points: pct(x.edge.winRateEdge) },
        };
      }),
      reading: "log returns from the start day's close; the workbook's figures include the group's own names",
    };
  }));

  // The Scatter page's own choices (BT_STEPS, BT_LOOKBACKS): trading days between rebalances, and a year's.
  const REBALANCE = { daily: 1, weekly: 5, monthly: 21 } as const;
  tool("quintile_backtest", {
    title: "Sorting names on a metric",
    description: [
      "What sorting workbook names on a metric would have earned, as the site's Scatter page backtests it: at each rebalance the names with data are ranked into five equal groups on the metric, and each group is held equal-weight to the next rebalance.",
      "It answers each quintile's annualised and total return (Q1 holds the lowest values: the cheapest names on a multiple, the lowest-yielding on a yield), the top-minus-bottom spread and how often it was positive, and the rank correlation between the metric and the next period's return (the IC, with its t-statistic).",
      "With `against`, the names are sorted on how far `metric` sits from the line fitted against that second metric across the names that day (a multiple for its growth, say): Q1 is furthest below the line.",
      "`tickers` or `basket` limits the names; a rebalance needs at least 10 with data. Price returns from closes, no dividends and no costs. A few years of one group describe the past.",
    ].join(" "),
    inputSchema: {
      metric: z.string().min(1).max(80), against: z.string().max(80).optional(),
      rebalance: z.enum(["daily", "weekly", "monthly"]).default("monthly"), years: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5)]).default(3),
      end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      tickers: z.array(z.string()).max(1000).optional(), basket: z.string().max(120).optional(),
    },
    annotations: { ...READ_ONLY, title: "Sorting names on a metric" },
  }, (async (a: { metric: string; against?: string; rebalance: keyof typeof REBALANCE; years: number; end_date?: string; tickers?: string[]; basket?: string }, ctx: Ctx) => {
    const group = await groupOf(a, 1000, ctx);
    const step = REBALANCE[a.rebalance], periods = Math.max(2, Math.floor((252 * a.years) / step));
    // The page's run: X and Y sampled at each rebalance. One metric is the plane's X; with `against`, the metric is Y
    // and the signal its residual from the fit on X.
    const x = a.against || a.metric, signal = a.against ? "residual" : "x";
    const data: PlaneBacktestData = need(await api.get(`/api/scatter-backtest?${query({ x, y: a.metric, step, periods, end: a.end_date })}`, ctx.big ? JOB_CALL_MS : undefined), "the backtest's samples");
    const only = group ? new Set(group) : null;
    const r = planeBacktest(data, signal, only ? (t) => only.has(upper(t)) : null);
    if (!r) throw new Error(`not enough to sort: a rebalance needs at least ${2 * PLANE_BT_Q} names with ${a.against ? "both metrics" : "the metric"} and a close, over at least 3 periods`);
    const total = (curve: number[]) => round((curve[curve.length - 1] - 1) * 100, 4);
    return {
      metric: a.metric, ...(a.against ? { against: a.against, sorted_on: `${a.metric} minus its fit on ${a.against} across the names that day` } : { sorted_on: a.metric }),
      rebalance: a.rebalance, periods: r.nPeriods, period_ends: { first: r.usedDates[0], last: r.usedDates[r.usedDates.length - 1] },
      names_per_rebalance: round(r.avgNames, 3), ...(only ? { limited_to: only.size } : {}),
      quintiles: r.annQ.map((ann, q) => ({ quintile: q + 1, ...(q === 0 ? { holds: "lowest" } : q === PLANE_BT_Q - 1 ? { holds: "highest" } : {}), annualised_pct: round(ann, 4), total_pct: total(r.curves[q]) })),
      top_minus_bottom: { annualised_pct: round(r.annSpread, 4), total_pct: total(r.spreadCurve), positive_periods_pct: round(r.spreadHit, 3) },
      ic: { mean: round(r.icMean, 3), t: round(r.icT, 3) },
      reading: "equal-weight price returns from closes, no dividends or costs; the IC is the Spearman rank correlation between the sort and the next period's return, averaged over the periods",
    };
  }));

  tool("formula_series", {
    title: "A formula of two series",
    description: [
      "One workbook series combined day by day with another, or with a number: A + − × ÷ B, as the site's formula builder computes it (a spread between two yields, a multiple ÷ a growth rate, one name's multiple minus another's).",
      "Give `other_metric` (on `other_ticker`, or the same name) or a `constant`. It answers the newest value, where that stands in the formula's own history, and with `every` its history, one value a period.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(30), metric: z.string().min(1).max(80), operator: z.enum(["+", "-", "*", "/"]),
      other_ticker: z.string().max(30).optional(), other_metric: z.string().max(80).optional(), constant: z.number().optional(),
      lookback_years: YEARS, every: EVERY.default("month"),
    },
    annotations: { ...READ_ONLY, title: "A formula of two series" },
  }, (async (a: { ticker: string; metric: string; operator: "+" | "-" | "*" | "/"; other_ticker?: string; other_metric?: string; constant?: number; lookback_years: number; every: "none" | "week" | "month" }) => {
    const A = upper(a.ticker), otherMetric = a.other_metric?.trim();
    if (!okTicker(A)) throw new Error("not a ticker");
    if (!!otherMetric === (a.constant !== undefined)) throw new Error("give `other_metric` or a `constant`: one of the two");
    const B = otherMetric ? (a.other_ticker?.trim() ? upper(a.other_ticker) : A) : null;
    // The route computes on stored values. In the site's units: a sum or difference needs both sides in one unit
    // (a constant is given in the site's units, so it goes to the route in the stored one); a product or a ratio
    // carries each side's unit.
    const unit = await unitsOf(otherMetric ? [a.metric, otherMetric] : [a.metric]), uA = unit(a.metric), uB = otherMetric ? unit(otherMetric) : 1;
    const sum = a.operator === "+" || a.operator === "-";
    if (sum && otherMetric && uA !== uB) throw new Error(`"${a.metric}" and "${otherMetric}" aren't in one unit (one is a percentage, the other isn't): their ${a.operator === "+" ? "sum" : "difference"} has no meaning`);
    const out = sum ? uA : a.operator === "*" ? uA * uB : uA / uB;
    const raw = need(await api.post("/api/formula", { tickerA: A, metricA: a.metric, operator: a.operator, ...(B ? { tickerB: B, metricB: otherMetric } : { constant: sum ? a.constant! / uA : a.constant }) }), "the formula") as Pt[];
    const pts = Array.isArray(raw) ? scaled(raw, out) : raw;
    const sign = { "+": "+", "-": "−", "*": "×", "/": "÷" }[a.operator];
    const formula = `${A} ${a.metric} ${sign} ${B ? `${B} ${otherMetric}` : a.constant}`;
    if (!Array.isArray(pts) || !pts.length) throw new Error(`${formula}: no day carries both sides`);
    const hist = a.every === "none" ? null : lastOfEach(recent(pts, a.lookback_years), a.every);
    return {
      formula, as_of: pts[pts.length - 1].time, value: round(pts[pts.length - 1].value), days: pts.length, in_own_history: standing(pts, a.lookback_years),
      ...(hist ? { history: { every: a.every, dates: hist.map((p) => p.time), values: hist.map((p) => round(p.value)) } } : {}),
    };
  }));

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
  type CourseAsk = { years: number; min_days?: number; max_days?: number; lengths?: number; starts?: "month" | "semimonth" | "week" | "3day"; min_years?: number; distinct?: boolean };

  /** Seasonal Patterns' path panel: one window's path in every finished year and this one (GET
   *  /api/performance/seasonal-path), read by shared/seasonalScan's summaries and the panel's words (lib/seasonalPathWords). */
  async function seasonalPath(asked: string[], w: { from: string; days: number; side: "bullish" | "bearish" }, ctx: Ctx) {
    const side = w.side === "bullish" ? "bull" : "bear", bull = side === "bull", names: Record<string, unknown> = {}, missing: Record<string, string> = {};
    for (const t of asked) {
      const r = await api.get(`/api/performance/seasonal-path?${query({ ticker: t, start: w.from, days: w.days })}`, ctx.big ? JOB_CALL_MS : undefined);
      if (!r.ok) { if (r.status === 404) { missing[t] = String(r.body?.error ?? "no closes"); continue; } need(r, `the path for ${t}`); }
      const data = r.body as SeasonalPaths & { ticker: string };
      const summary = summarizeSeasonalPaths(data, side), course = courseStats(data, side), cur = data.current;
      if (!summary) { names[t] = { finished_years: 0, note: "No finished years for this window." }; continue; }
      const days = data.days, cc = course ? pathCourseCounts(course) : null;
      const year = (y: SeasonalPaths["years"][number]) => { const st = seasonalYearStats(y, side); return { window_pct: round(y.final, 4), days_right_side_pct: Math.round(st.timeOnSide), worst_point_pct: round(st.worst, 3), best_point_pct: round(st.best, 3) }; };
      names[t] = {
        finished_years: data.years.length, prices_to: data.asOf ?? null,
        ...(cur ? { this_year: { year: cur.year, day: cur.points.length - 1, of: days, so_far_pct: round(cur.final, 4) } } : {}),
        shape: pathShapeName(summary.shape), shape_says: pathShapeSentence(summary),
        where_the_average_move_happens: summary.fifths.map((f, i) => { const [from, to] = fifthDays(days, i); return { days: `${from}–${to}`, from: dayLabel(data.startMMDD, from), to: dayLabel(data.startMMDD, to), share_pct: Math.round(f) }; }),
        time_on_right_side_pct: Math.round(summary.timeOnSide), half_the_move_by_day: summary.halfDay,
        average_peak: { pct: round(summary.peakValue, 4), day: summary.peakDay }, average_at_end_pct: round(summary.mean[days], 4),
        typical_worst_point_pct: round(pathTypicalWorst(summary, bull), 4), went_2pct_against: { years: summary.yearsAgainst2, of: summary.n },
        ...(course && cc ? { today: {
          going: course.against ? "against the pattern" : "on track", day: course.day, of: course.days, so_far_pct: round(course.soFar, 4),
          years_like_it: cc.n, of_years: course.n, finished_the_patterns_way: cc.k, pct: cc.share == null ? null : Math.round(cc.share),
          as_far_or_more: { years: course.nDeep, finished_the_patterns_way: course.deepFinished },
          note: "this window was chosen because it worked most years, so these counts flatter it: course_study tests it out of sample",
        } } : {}),
        years: [...(cur ? [{ year: `${cur.year} (live)`, ...year(cur) }] : []), ...data.years.slice().reverse().map((y) => ({ year: y.year, went_the_patterns_way: yearWorked(y, bull), ...year(y) }))],
      };
    }
    return { window: { from: w.from, days: w.days, side: w.side, from_label: dayLabel(w.from, 0), to_label: dayLabel(w.from, w.days) }, names, ...(Object.keys(missing).length ? { not_found: missing } : {}) };
  }

  /** Seasonal Rank › Windows' "Does it stay the course?" (POST /api/performance/seasonal-course-study, the panel's body:
   *  this tool's scan settings, the names and the test years), with the panel's verdict at halfway (lib/courseStudyWords). */
  async function courseStudy(asked: string[], c: CourseAsk, ctx: Ctx) {
    const D = SEASONAL_SETTINGS_DEFAULTS, lo = c.min_days ?? D.minDays, hi = c.max_days ?? D.maxDays;
    // The panel's body: the page's scan settings ({ ...scanOpts }, its pool of windows a side), the names and the test years.
    const scan = { minYears: c.min_years ?? D.minYears, minDays: Math.min(lo, hi), maxDays: Math.max(lo, hi), steps: c.lengths ?? D.steps, grid: c.starts ?? D.grid, top: SEASONAL_POOL, distinct: c.distinct ?? D.distinct };
    const r = need(await api.post("/api/performance/seasonal-course-study", { ...scan, tickers: asked, testYears: c.years }, ctx.big ? JOB_CALL_MS : undefined), "the course study") as { cells: CourseCell[]; names: number; windows: number; testYears: number[] };
    const st = (x: CourseStat, pl: CourseStat, rest = false) => ({ windows: x.n, finished_the_patterns_way_pct: x.finished == null ? null : Math.round(x.finished), random_windows_pct: pl.finished == null ? null : Math.round(pl.finished),
      ...(rest ? { rest_of_window_avg_pct: round(x.rest, 4), its_t: round(x.restT, 3), random_rest_avg_pct: round(pl.rest, 4) } : {}) });
    return {
      scan: { min_days: scan.minDays, max_days: scan.maxDays, lengths: scan.steps, starts: scan.grid, min_years: scan.minYears, distinct: scan.distinct },
      names_read: r.names, of: asked.length, picked_windows: r.windows, test_years: r.testYears.length ? `${r.testYears[0]}–${r.testYears[r.testYears.length - 1]}` : null,
      verdict: Object.fromEntries((["bull", "bear"] as const).map((side) => [side === "bull" ? "bullish_against_halfway" : "bearish_against_halfway", courseVerdict(r.cells.find((c) => c.side === side && c.at === 0.5))?.text ?? "too few cases to say"])),
      rows: r.cells.map((c) => ({
        window: `${c.side === "bull" ? "Bullish" : "Bearish"} · ${Math.round(c.at * 100)}% in`,
        against_so_far: st(c.against, c.placeboAgainst, true), on_track_so_far: st(c.onTrack, c.placeboOnTrack),
        all: { finished_the_patterns_way_pct: c.all.finished == null ? null : Math.round(c.all.finished), random_windows_pct: c.placeboAll.finished == null ? null : Math.round(c.placeboAll.finished) },
      })),
      note: "Each test year picks its windows from the years before it (the scan settings given), then checks them at 25, 50 and 75% of the way through. Random windows: the same length and side, a random start.",
    };
  }

  tool("seasonality", {
    title: "Calendar patterns",
    description: [
      "A workbook name's calendar habits in its own price history: for each month the average and median return, the share of years it rose, and its average against its sub-industry peers that month; and its strongest recurring windows of the year, bullish and bearish (from, to, average and median return, the share of years it went that way, the years counted, t-statistic). The site's Seasonality pages.",
      "Up to 10 names a call; a name outside the workbook is read on its own trading days, as the page's group table reads it, without peers (`own_calendar`). `windows` is how many of each kind (0 = months only); `min_days` and `max_days` bound a window's length. A window found by searching the calendar describes the past: most don't repeat.",
      "`window` (`from` MM-DD, `days`, `side`): that window's path, as the path panel draws it: its shape, where the average move happens, time on the right side, the typical worst point, how this year stands today and how years like it finished, and each year. `course_study`: the out-of-sample check of the windows the page's scan picks, whether a window that starts badly still finishes the pattern's way more often than a random one.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(100), windows: z.number().int().min(0).max(10).default(3),
      min_days: z.number().int().min(3).max(365).default(5), max_days: z.number().int().min(3).max(365).default(30), min_years: z.number().int().min(3).max(40).default(5),
      window: z.object({
        from: z.string().regex(/^\d{2}-\d{2}$/).describe("the window's first day, MM-DD"), days: z.number().int().min(1).max(366), side: z.enum(["bullish", "bearish"]).default("bullish"),
      }).optional().describe("one window's path, as Seasonal Patterns' path panel draws it"),
      course_study: z.object({
        years: z.number().int().refine((y) => [5, 8, 10, 12].includes(y), "years is 5, 8, 10 or 12 (the panel's choices)").default(8),
        min_days: z.number().int().min(3).max(365).optional(), max_days: z.number().int().min(3).max(365).optional(), lengths: z.number().int().min(1).max(12).optional(),
        starts: z.enum(["month", "semimonth", "week", "3day"]).optional(), min_years: z.number().int().min(3).max(40).optional(), distinct: z.boolean().optional(),
      }).optional().describe("Seasonal Rank's \"Does it stay the course?\" on the workbook names given: `years` tested, and the page's scan settings (each the page's own when not given: 30 to 180 days, 3 lengths, starts on the 1st and 15th, 5 years, distinct windows)"),
    },
    annotations: { ...READ_ONLY, title: "Calendar patterns" },
  }, (async (a: { tickers: string[]; windows: number; min_days: number; max_days: number; min_years: number; window?: { from: string; days: number; side: "bullish" | "bearish" }; course_study?: CourseAsk }, ctx: Ctx) => {
    if (a.window && a.course_study) throw new Error("give `window` or `course_study`, one of the two");
    if (a.window) return seasonalPath(tickersOf(a.tickers, 10, ctx), a.window, ctx);
    if (a.course_study) return courseStudy(tickersOf(a.tickers, 100, ctx), a.course_study, ctx);
    const asked = tickersOf(a.tickers, 10, ctx), wait = ctx.big ? JOB_CALL_MS : undefined;
    const monthly: Record<string, any>[] = need(await api.get("/api/performance/monthly-seasonality", wait), "monthly seasonality");
    const scan: Record<string, any>[] = a.windows
      ? need(await api.get(`/api/performance/seasonal-patterns?${query({ minYears: a.min_years, minDays: Math.min(a.min_days, a.max_days), maxDays: Math.max(a.min_days, a.max_days), top: a.windows })}`, wait), "the seasonal windows")
      : [];
    const byMonth = new Map(monthly.map((r) => [upper(String(r.ticker)), r])), byScan = new Map(scan.map((r) => [upper(String(r.ticker)), r]));
    // Names outside the workbook: the page's group table (POST /api/performance/group), its months and, when asked,
    // its windows on the same scan settings, each on the name's own trading days.
    const outside = asked.filter((t) => !byMonth.has(t)), own = new Set<string>();
    if (outside.length) {
      const g = await groupRows(api, "monthly", outside, { touch: 3 });
      for (const r of g.rows) if (r.yearsOfData) { byMonth.set(upper(String(r.ticker)), r); own.add(upper(String(r.ticker))); }
      if (a.windows && own.size) {
        const w = await groupRows(api, "seasonal", [...own], { minYears: a.min_years, minDays: Math.min(a.min_days, a.max_days), maxDays: Math.max(a.min_days, a.max_days), top: a.windows });
        for (const r of w.rows) byScan.set(upper(String(r.ticker)), r);
      }
    }
    type Win = { startLabel: string; endLabel: string; calendarDays: number; avgReturn: number; medianReturn: number; winRate: number; years: number; tStat: number };
    const win = (w: Win) => ({ from: w.startLabel, to: w.endLabel, days: w.calendarDays, avg_pct: round(w.avgReturn, 4), median_pct: round(w.medianReturn, 4), went_that_way_pct: round(w.winRate, 3), years: w.years, t: round(w.tStat, 3) });
    const names: Record<string, unknown> = {}, missing: string[] = [];
    for (const t of asked) {
      const m = byMonth.get(t), s = byScan.get(t);
      if (!m || !m.yearsOfData) { missing.push(t); continue; }
      names[t] = {
        years: m.yearsOfData,
        months: Object.fromEntries(MONTHS.map((mo) => [mo, { avg_pct: round(m[mo], 3), median_pct: round(m[`${mo}Med`], 3), rose_pct: round(m[`${mo}Win`], 3), vs_peers_pct: round(m[`${mo}Rel`], 3) }])),
        ...(a.windows ? { bullish_windows: ((s?.bullish ?? []) as Win[]).slice(0, a.windows).map(win), bearish_windows: ((s?.bearish ?? []) as Win[]).slice(0, a.windows).map(win) } : {}),
        ...chartUrl(d, t),
      };
    }
    return {
      names, ...(missing.length ? { no_price_history: missing } : {}),
      ...(own.size ? { own_calendar: asked.filter((t) => own.has(t)), own_calendar_reads: "outside the workbook: each on its own trading days from the price store, with no `vs_peers_pct` (the peers are the workbook's sub-industries)" } : {}),
      reading: "`vs_peers_pct`: the month's average minus the same month's sub-industry average. A bearish window's `went_that_way_pct` is the share of years it fell",
      note: "calendar patterns describe the past; a window picked by searching every start and length is the best of many tries",
    };
  }));

  tool("event_returns", {
    title: "Returns around events",
    description: [
      "How a workbook name has moved around its own earnings prints or ex-dividend dates, or around macro prints (CPI, NFP, FOMC, GDP), as the site's Event Lab shows it: for each window, in trading days from the event day's close, the average and median move and the share of events it rose on, over every event in its history.",
      "Earnings also have the run-up windows (-21, -10, -5, -1: the move into the print). The dates are the checked ones the charts mark (the workbook's list confirmed against the vendor's history). Up to 10 names a call.",
      "An average over a few dozen events describes the past: say how many events there were.",
    ].join(" "),
    inputSchema: { tickers: z.array(z.string()).min(1).max(100), kind: z.enum(["earnings", "ex_div", "CPI", "NFP", "FOMC", "GDP"]).default("earnings") },
    annotations: { ...READ_ONLY, title: "Returns around events" },
  }, (async (a: { tickers: string[]; kind: "earnings" | "ex_div" | "CPI" | "NFP" | "FOMC" | "GDP" }, ctx: Ctx) => {
    const asked = tickersOf(a.tickers, 10, ctx);
    type Row = { ticker: string; name: string; eventCount: number; avg: Record<string, number | null>; winRate: Record<string, number | null>; median: Record<string, number | null> };
    const rows: Row[] = need(await api.get(`/api/performance/event-returns?${query({ kind: a.kind, tickers: asked.join(",") })}`, ctx.big ? JOB_CALL_MS : undefined), "the event returns");
    const by = new Map(rows.map((r) => [upper(String(r.ticker)), r]));
    const names: Record<string, unknown> = {}, none: string[] = [], missing: string[] = [];
    for (const t of asked) {
      const r = by.get(t);
      if (!r) { missing.push(t); continue; }
      if (!r.eventCount) { none.push(t); continue; }
      const windows = Object.keys(r.avg).map(Number).sort((x, y) => x - y);
      names[t] = {
        name: r.name, events: r.eventCount,
        windows: Object.fromEntries(windows.map((w) => [w > 0 ? `+${w}` : String(w), { avg_pct: round(r.avg[w], 4), median_pct: round(r.median[w], 4), rose_pct: round(r.winRate[w], 3) }])),
        ...chartUrl(d, t),
      };
    }
    return {
      kind: a.kind, names, ...(none.length ? { no_events: none } : {}), ...(missing.length ? { not_in_workbook: missing } : {}),
      reading: "a window is trading days from the event day's close: +5 is the move over the five sessions after it, -5 the move over the five sessions into it",
    };
  }));

  tool("macro_series", {
    title: "Macro series",
    description: [
      "The macro series the site keeps (Treasury yields, the spreads between them, inflation, credit and more). Without `ids`: the catalog, each series' id, what it is, its unit, how often it prints and its newest reading's day; `search` narrows it.",
      "With `ids` (up to 6): each series' newest value and day, where that stands in its own history, and with `every` its history, one value a period.",
    ].join(" "),
    inputSchema: { ids: z.array(z.string().min(1).max(40)).max(6).optional(), search: z.string().max(60).optional(), lookback_years: YEARS, every: EVERY.default("none") },
    annotations: { ...READ_ONLY, title: "Macro series" },
  }, (async (a: { ids?: string[]; search?: string; lookback_years: number; every: "none" | "week" | "month" }) => {
    if (!a.ids?.length) {
      const all: { id: string; label?: string; category?: string; unit?: string; freq?: string; lastObs?: string | null; computed?: boolean }[] = need(await api.get("/api/macro/catalog"), "the macro catalog");
      const q = a.search?.trim().toLowerCase();
      const hits = all.filter((s) => !q || [s.id, s.label, s.category].some((x) => String(x ?? "").toLowerCase().includes(q)));
      return { series: hits.length, of: all.length, catalog: hits.map((s) => ({ id: s.id, label: s.label ?? s.id, category: s.category ?? null, unit: s.unit ?? null, prints: s.freq ?? null, newest: s.lastObs ?? null, ...(s.computed ? { computed_spread: true } : {}) })) };
    }
    const ids = [...new Set(a.ids.map((x) => x.trim().toUpperCase()))];
    const got = need(await api.get(`/api/macro/series?${query({ ids: ids.join(",") })}`), "the macro series") as Record<string, { data: Pt[]; meta: { label?: string; unit?: string; error?: string } }>;
    const series: Record<string, unknown> = {}, unknown: string[] = [];
    for (const id of ids) {
      const s = got[id], pts = s?.data ?? [];
      if (!s || s.meta?.error) { unknown.push(id); continue; }
      if (!pts.length) { series[id] = { label: s.meta.label ?? id, note: "no readings on the site yet" }; continue; }
      const hist = a.every === "none" ? null : lastOfEach(recent(pts, a.lookback_years), a.every);
      series[id] = {
        label: s.meta.label ?? id, unit: s.meta.unit ?? null, as_of: pts[pts.length - 1].time, value: round(pts[pts.length - 1].value), in_own_history: standing(pts, a.lookback_years),
        ...(hist ? { history: { every: a.every, dates: hist.map((p) => p.time), values: hist.map((p) => round(p.value)) } } : {}),
      };
    }
    return { series, ...(unknown.length ? { unknown_ids: unknown, hint: "call without ids for the catalog" } : {}) };
  }));

  const REGIME_KEYS = REGIME_PRESETS.map((p) => p.key) as [string, ...string[]];
  const REGIME_DRIVERS = Object.keys(DRIVERS) as [string, ...string[]];
  type RegimeAsk = {
    preset?: string; driver?: string; mode?: "direction" | "level" | "percentile"; transform?: "yoy" | "ann3m" | "ann6m"; lookback_days?: number; band?: number; hi?: number; lo?: number;
    pct_years?: number; pct_hi?: number; pct_lo?: number; confirm_days?: number;
  };
  /** The page's own spec: a preset's, or the driver's defaults (shared/macroRegimes normalizeSpec), with what was given on top. */
  function regimeSpecOf(a: RegimeAsk): RegimeSpec {
    const from = a.preset ? REGIME_PRESETS.find((p) => p.key === a.preset)!.spec : normalizeRegimeSpec({ driver: a.driver as DriverId, mode: a.mode });
    const given = Object.fromEntries(Object.entries({
      mode: a.mode, transform: a.transform, lookbackDays: a.lookback_days, band: a.band, hi: a.hi, lo: a.lo, pctYears: a.pct_years, pctHi: a.pct_hi, pctLo: a.pct_lo, confirmDays: a.confirm_days,
    }).filter(([, v]) => v !== undefined));
    return normalizeRegimeSpec({ ...from, ...given });
  }

  /** Regimes' Validate panel: the rank walked forward (POST /api/performance/regimes/validate, the page's body), with its
   *  verdict and table by the panel's rules (lib/regimeChecks). */
  async function regimeValidate(spec: RegimeSpec, spec2: RegimeSpec | null, names: string[], years: number, basis: "abs" | "rel", ctx: Ctx) {
    const v = need(await api.post("/api/performance/regimes/validate", { spec, spec2, tickers: names, years, basis }, ctx.big ? JOB_CALL_MS : undefined), "the walk-forward check") as RankValidateResult & { basis: string; unit?: string };
    return {
      regime: specLabel(spec), ...(spec2 ? { crossed_with: specLabel(spec2) } : {}), view: "validate", years: years || "all history",
      basis: v.basis === "rel" ? "each name minus its sub-industry" : "each name's own return",
      verdict: validateVerdict(v), names: v.names, month_ends: v.rebalances, from: v.from, to: v.to,
      rows: v.real.map((h, i) => ({
        over_the_next: AFTER_LABEL[h.h] ?? `${h.h} bars`, dates: h.dates, rank_corr: round(h.icMean, 3), rank_corr_t: round(h.icT, 3), positive_pct: round(h.icHit, 3),
        top_minus_bottom_fifth: round(h.lsMean, 4), top_minus_bottom_t: round(h.lsT, 3), chance_abs_t: round(v.placeboMedAbsT[i], 3),
      })),
      ...(v.unit ? { unit: v.unit } : {}),
      note: "At each month-end: take the state then, score every name on the spells completed by then, and measure the next 1M and 3M. Chance |t| is the median |t| of the same walk on the regime shifted in time (5 shifts).",
    };
  }

  /** Regimes' Sensitivity panel: the first-minus-second gap as the regime's two main parameters move (POST
   *  /api/performance/regimes/sensitivity, the page's body), each cell by the panel's rules (lib/regimeChecks). */
  async function regimeSensitivity(spec: RegimeSpec, names: string[], ticker: string | null, basis: "abs" | "rel", ctx: Ctx) {
    const g = need(await api.post("/api/performance/regimes/sensitivity", { spec, tickers: names, ticker: ticker ?? undefined }, ctx.big ? JOB_CALL_MS : undefined), "the sensitivity grid") as { axes: SensAxes; cells: SensCell[]; names: number; ticker: string | null };
    if (ticker && g.ticker == null) throw new Error(`${ticker} isn't a workbook name among the names given`);
    const rel = basis === "rel", one = sensIsOne(g, ticker ?? "");
    const st = stateNames(spec).names;
    return {
      regime: specLabel(spec), view: "sensitivity", for: one ? g.ticker : `median of the ${g.names} names`,
      reads: `${st[0]} − ${st[1]} spread${rel ? " vs sub-industry" : ""} (%/yr, while in the regime)`, rows_are: g.axes.rowLabel, columns_are: g.axes.colLabel,
      grid: g.axes.rows.map((row, i) => ({
        [g.axes.rowLabel]: row.label,
        cells: g.axes.cols.map((col, j) => {
          const cell = g.cells.find((x) => x.i === i && x.j === j)!;
          if (!cell.ok) return { [g.axes.colLabel]: col.label, ok: false };
          const luck = sensLuck(cell, one, rel);
          return {
            [g.axes.colLabel]: col.label, value: round(sensValue(cell, one, rel), 4), ...(cell.current ? { current: true } : {}), ...(sensThin(cell) ? { thin: true } : {}),
            spells: { [st[0]]: cell.episodes[0], [st[1]]: cell.episodes[1] }, share_of_days_pct: { [st[0]]: round(cell.share[0] * 100, 3), [st[1]]: round(cell.share[1] * 100, 3) },
            ...(one ? { luck: luck == null ? null : round(luck, 3) } : { names_positive_pct: round(rel ? cell.posShareRel : cell.posShare, 3), names: cell.names }),
            settings: { ...row.patch, ...col.patch },
          };
        }),
      })),
      note: `current = today's settings; thin = fewer than ${MIN_EPISODES} spells in a state. A result that holds in one cell only is fragile; one that keeps its sign across the grid is sturdier.`,
    };
  }

  tool("macro_regimes", {
    title: "Returns by macro regime",
    description: [
      "How workbook names have done in each state of a macro regime, as Performance › Regimes shows it. A regime is a driver (the 10-year or 2-year yield, the curve, the real yield, Fed funds, mortgage rates, CPI, breakevens, credit spreads, unemployment) read one way: its `direction` over a look-back, its `level` against two lines, or its `percentile` in its own history.",
      "`preset` is one of the page's ready-made regimes; or give `driver` and `mode`. Any setting not given is the page's default for that driver. Without names it answers the regimes on offer.",
      "For `tickers` or a saved `list`: the states, which holds today and since when, each one's share of history, and per name its annualised return in each state, the gap between the first two, `luck` (the share of time-shifted regimes with a gap as wide: near 0 is unusual, near 1 is chance), its average month in today's state and how today's spell is going (`todays_spell`). `basis: rel` reads names against their sub-industry; `after` adds what followed each start. Values are known-when. Few spells is an anecdote: `spells` says how many.",
      "`cross` and `view` give the page's Cross, Validate and Sensitivity.",
    ].join(" "),
    inputSchema: {
      preset: z.enum(REGIME_KEYS).optional(), driver: z.enum(REGIME_DRIVERS).optional(), mode: z.enum(["direction", "level", "percentile"]).optional(),
      transform: z.enum(["yoy", "ann3m", "ann6m"]).optional(), lookback_days: z.number().int().min(5).max(730).optional(), band: z.number().min(0).optional(),
      hi: z.number().optional(), lo: z.number().optional(), pct_years: z.number().int().min(0).max(30).optional(), pct_hi: z.number().min(1).max(99).optional(), pct_lo: z.number().min(1).max(99).optional(),
      confirm_days: z.number().int().min(0).max(120).optional(),
      tickers: z.array(z.string()).max(1000).optional(), list: z.string().max(120).optional(), basis: z.enum(["abs", "rel"]).default("abs"),
      after: z.string().max(60).optional(), top: z.number().int().min(1).max(500).default(60),
      cross: z.object({
        preset: z.enum(REGIME_KEYS).optional(), driver: z.enum(REGIME_DRIVERS).optional(), mode: z.enum(["direction", "level", "percentile"]).optional(),
        transform: z.enum(["yoy", "ann3m", "ann6m"]).optional(), lookback_days: z.number().int().min(5).max(730).optional(), band: z.number().min(0).optional(),
        hi: z.number().optional(), lo: z.number().optional(), pct_years: z.number().int().min(0).max(30).optional(), pct_hi: z.number().min(1).max(99).optional(), pct_lo: z.number().min(1).max(99).optional(),
        confirm_days: z.number().int().min(0).max(120).optional(),
      }).optional().describe("Regime B, given as the first is: the rows read every pair of states, as the page's Cross does, sorted by today's spell at +1M, with no gap or luck"),
      view: z.enum(["states", "validate", "sensitivity"]).default("states").describe("validate: the rank of today's state walked forward month-end to month-end over `years`, with its verdict and, per horizon, the rank correlation, its t, the top-minus-bottom-fifth spread and what time-shifted regimes give by chance (10 names at least). sensitivity (no cross): the first-minus-second gap as the regime's two main settings move, for the names' median or one `ticker`, each cell with its spells and settings"),
      years: z.number().int().refine((y) => [0, 5, 8, 10].includes(y), "years is 5, 8, 10, or 0 for all history (the page's choices)").default(10).describe("validate: the years walked (0 = all history)"),
      ticker: z.string().max(40).optional().describe("sensitivity: one name's grid instead of the median of the names"),
    },
    annotations: { ...READ_ONLY, title: "Returns by macro regime" },
  }, (async (a: {
    preset?: string; driver?: string; mode?: "direction" | "level" | "percentile"; transform?: "yoy" | "ann3m" | "ann6m"; lookback_days?: number; band?: number; hi?: number; lo?: number;
    pct_years?: number; pct_hi?: number; pct_lo?: number; confirm_days?: number; tickers?: string[]; list?: string; basis: "abs" | "rel"; after?: string; top: number;
    cross?: RegimeAsk; view: "states" | "validate" | "sensitivity"; years: number; ticker?: string;
  }, ctx: Ctx) => {
    if (a.preset && a.driver) throw new Error("give a preset or a driver, one of the two");
    if (a.cross && a.cross.preset && a.cross.driver) throw new Error("cross: give a preset or a driver, one of the two");
    if (a.cross && !a.cross.preset && !a.cross.driver) throw new Error("cross: give the second regime's preset or driver");
    if (a.view === "sensitivity" && a.cross) throw new Error("the sensitivity grid works on a single regime, as on the page: leave out `cross`");
    if (a.ticker && a.view !== "sensitivity") throw new Error("`ticker` is the sensitivity grid's: give `view: \"sensitivity\"`");
    if (a.list && a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const offered = {
      presets: REGIME_PRESETS.map((p) => ({ preset: p.key, label: p.label, reads: specLabel(p.spec), states: stateNames(p.spec).names.slice(0, stateNames(p.spec).nStates) })),
      drivers: Object.values(DRIVERS).map((d) => ({ driver: d.id, label: d.label, unit: d.unit, band_in: d.changeUnit })),
      modes: ["direction", "level", "percentile"],
    };
    if (!a.preset && !a.driver) return { ...offered, note: "give a preset or a driver, with tickers or a list, to read names in it" };
    const spec = regimeSpecOf(a), spec2 = a.cross ? regimeSpecOf(a.cross) : null;
    const names = a.list ? (await k.basket(api, a.list)).tickers.map(upper) : (a.tickers ?? []).map(upper).filter(okTicker);
    if (!names.length) throw new Error("give tickers or a saved list to read in this regime (without a preset or a driver this lists the regimes)");
    if (a.view === "validate") return regimeValidate(spec, spec2, names, a.years, a.basis, ctx);
    if (a.view === "sensitivity") return regimeSensitivity(spec, names, a.ticker ? upper(a.ticker) : null, a.basis, ctx);
    const r = need(await api.get(`/api/performance/regimes?spec=${encodeURIComponent(JSON.stringify(spec))}${spec2 ? `&spec2=${encodeURIComponent(JSON.stringify(spec2))}` : ""}`, ctx.big ? JOB_CALL_MS : undefined), "the regimes") as {
      names: string[]; nStates: number; valid: number[]; asOf: string | null; rows: Record<string, any>[];
      summary: { today: number; since: string | null; daysIn: number; value: number | null; metric: number | null; share: number[]; episodes: number[] };
    };
    // The page's columns: the states that can occur and have days.
    const states = r.valid.filter((s) => r.summary.share[s] > 0).map((s) => ({ s, name: r.names[s] }));
    const rel = a.basis === "rel" ? "Rel" : "";
    const want = new Set(names);
    const rows = r.rows.filter((x) => want.has(upper(String(x.ticker))));
    const found = new Set(rows.map((x) => upper(String(x.ticker))));
    const afterState = a.after === undefined ? null : states.find((x) => same(x.name, a.after!)) ?? (same("today", a.after) ? states.find((x) => x.s === r.summary.today) : undefined);
    if (a.after !== undefined && !afterState) throw new Error(`no state "${a.after}" (there are: ${states.map((x) => x.name).join(", ")}, or today)`);
    // The table's opening sort: by the gap, or crossed (no gap) by today's spell on track at +1M; missing last.
    const courseOf = (x: Record<string, any>, h: number): RegimeCourse | null => x.course?.[h]?.[a.basis === "rel" ? "rel" : "abs"] ?? null;
    const sortOf = (x: Record<string, any>) => { const v = spec2 ? (courseOf(x, 21) ? courseCounts(courseOf(x, 21)!).share : null) : x[`spread${rel}`]; return typeof v === "number" && Number.isFinite(v) ? v : -Infinity; };
    const out = rows.sort((x, y) => sortOf(y) - sortOf(x)).slice(0, a.top).map((x) => ({
      ticker: x.ticker, subindustry: x.subindustry || null,
      annualised_pct: Object.fromEntries(states.map(({ s, name }) => [name, round(x[`s${s}Ann${rel}`], 4)])),
      days: Object.fromEntries(states.map(({ s, name }) => [name, x[`s${s}Days`] ?? 0])),
      spells: Object.fromEntries(states.map(({ s, name }) => [name, x[`s${s}Ep`] ?? 0])),
      ...(spec2 ? {} : { gap_first_minus_second: round(x[`spread${rel}`], 4), luck: round(x[`luck${rel}`], 3) }),
      ...(AFTER_H.some((h) => courseOf(x, h)) ? { todays_spell: Object.fromEntries(AFTER_H.filter((h) => courseOf(x, h)).map((h) => { const c = courseOf(x, h)!, n = courseCounts(c); return [AFTER_LABEL[h], { going: c.against ? "against its usual way" : "its usual way", like_it_before: n.n, finished_the_usual_way: n.k, pct: n.share == null ? null : round(n.share, 3), rest_of_horizon_avg_pct: round(c.restMean, 4) }]; })) } : {}),
      ...(r.summary.today >= 0 ? { in_todays_state: { average_month_pct: round(x[`rankAvg${rel}`], 4), months: x[`rankBlocks${rel}`] ?? 0, score: round(x[`rankScore${rel}`], 3) } } : {}),
      ...(afterState ? { after_a_start: { starts: x[`a${afterState.s}Starts`] ?? 0, ...Object.fromEntries(AFTER_H.map((h) => [AFTER_LABEL[h], { average_pct: round(x[`a${afterState.s}h${h}Avg${rel}`], 4), rose_pct: round(x[`a${afterState.s}h${h}Win${rel}`], 3), finished: x[`a${afterState.s}h${h}N`] ?? 0, edge_pct: round(x[`a${afterState.s}h${h}Edge${rel}`], 4) }])) } } : {}),
    }));
    const drv = driverOf(spec);
    return {
      regime: specLabel(spec), spec, ...(spec2 ? { crossed_with: specLabel(spec2), spec2 } : {}), states: states.map((x) => x.name),
      today: r.summary.today >= 0 ? { state: r.names[r.summary.today], since: r.summary.since, days: r.summary.daysIn, driver: round(r.summary.value, 5), unit: drv.unit || null, judged_on: round(r.summary.metric, 5) } : { state: null, note: "the driver has no current reading" },
      history_share_pct: Object.fromEntries(states.map(({ s, name }) => [name, round(r.summary.share[s] * 100, 3)])),
      spells: Object.fromEntries(states.map(({ s, name }) => [name, r.summary.episodes[s]])),
      prices_to: r.asOf, basis: a.basis === "rel" ? "each name minus its sub-industry" : "each name's own return",
      ...(afterState ? { after: afterState.name } : {}),
      names: rows.length, shown: out.length, rows: out,
      ...(names.some((t) => !found.has(t)) ? { not_workbook_names: names.filter((t) => !found.has(t)) } : {}),
    };
  }));

  /** Yield Correlation's dashboard for one name (GET /api/yc/dashboard, the page's own read), shaped: the full-period
   *  correlations and their autocorrelation-adjusted significance, each rolling series' newest value and where it stands
   *  in its own history, the regime table, and with `every` the rolling 10-year lines one value a period. */
  const ycDashboard = async (a: { ticker?: string; window: number; bars: string; every: "none" | "week" | "month"; lookback_years: number }, through: { data_through: string | null }) => {
    const ticker = upper(a.ticker ?? YC_DEFAULTS.ticker);
    const res = await api.get(`/api/yc/dashboard?window=${a.window}&ticker=${encodeURIComponent(ticker)}${a.bars === "daily" ? "" : `&freq=${a.bars}`}`);
    if (res.status === 404 && res.body?.error === "unknown ticker") throw new Error(`${ticker} is not one of the names Yield Correlation covers (yield_sensitivity's ranking lists them)`);
    const d = need(res, "the yield correlations") as YcDashboard;
    const r4 = (v: unknown) => (typeof v === "number" ? round(v, 4) : null);
    const last = <T extends { date: string }>(rows: T[], key: keyof T) => { for (let i = rows.length - 1; i >= 0; i--) if (typeof rows[i][key] === "number") return rows[i]; return null; };
    const from = (rows: { date: string }[]) => { const end = rows.at(-1)?.date; if (!end) return ""; const t = new Date(`${end}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - Math.round(a.lookback_years * 365.25)); return t.toISOString().slice(0, 10); };
    const stand = <T extends { date: string }>(rows: T[], key: keyof T) => {
      const pts = rows.filter((r) => r.date >= from(rows) && typeof r[key] === "number").map((r) => r[key] as number);
      const own = pts.length ? ownHistory(pts, pts[pts.length - 1]) : null;
      return own ? { bars: own.n, pct: round(own.pct, 3), median: r4(own.median), low: r4(own.low), high: r4(own.high) } : null;
    };
    const m = d.correlationMatrix, md = d.metadata as YcDashboard["metadata"] & { bars?: number; windowBars?: number };
    const rc = last(d.rollingCorrelations, "reit_vs_10y"), adj = last(d.adjustedRollingCorrelations, "sig_upper"), cc = last(d.rollingCurveCorr, "corr_10y2y");
    const rb = last(d.rollingBeta, "beta_10y"), sp = last(d.spreadSensitivity, "corr_vs_spread"), rr = last(d.realRateSensitivity, "corr_vs_real");
    const ex = d.earningsYieldSpread.at(-1) ?? null, ts = d.timeSeries.at(-1) ?? null, now = last(d.regimeCorrelations?.timeSeries ?? [], "yieldChange");
    const rank = ((await api.get("/api/yc/curve-ranking")).body?.rankings ?? []) as { ticker: string; sector?: string }[];
    const pts = (rows: { date: string }[], key: string): Pt[] => rows.filter((r) => r.date >= from(rows) && typeof (r as any)[key] === "number").map((r) => ({ time: r.date, value: (r as any)[key] }));
    return {
      ...through, ticker, ...(rank.find((x) => upper(x.ticker) === ticker)?.sector ? { group: rank.find((x) => upper(x.ticker) === ticker)!.sector } : {}),
      window_days: a.window, bars: a.bars, ...(md.windowBars ? { window_bars: md.windowBars } : {}), observations: md.bars ?? md.dataPoints, from: md.startDate, to: md.endDate,
      correlations: { vs_2y: r4(m.reit_vs_2y), vs_5y: r4(m.reit_vs_5y), vs_10y: r4(m.reit_vs_10y), y2_vs_y5: r4(m.yield2y_vs_5y), y2_vs_y10: r4(m.yield2y_vs_10y), y5_vs_y10: r4(m.yield5y_vs_10y) },
      significance: d.autocorrelationAdjusted.map((x) => ({
        pair: x.pair, r: r4(x.raw_correlation), observations: x.raw_n, effective_n: x.effective_n, se: r4(x.adjusted_se), t: round(x.t_stat, 3), p: round(x.p_value, 3),
        ci_95: [r4(x.ci_lower), r4(x.ci_upper)], significant: x.significant,
      })),
      newest: {
        rolling_corr: rc && { date: rc.date, vs_2y: r4(rc.reit_vs_2y), vs_5y: r4(rc.reit_vs_5y), vs_10y: r4(rc.reit_vs_10y), ...(adj ? { significant_beyond: r4(adj.sig_upper) } : {}), standing_10y: stand(d.rollingCorrelations, "reit_vs_10y") },
        curve_corr: cc && { date: cc.date, vs_10y2y: r4(cc.corr_10y2y), vs_5y2y: r4(cc.corr_5y2y), vs_10y5y: r4(cc.corr_10y5y), standing_10y2y: stand(d.rollingCurveCorr, "corr_10y2y") },
        beta_per_bp: rb && { date: rb.date, vs_2y: r4(rb.beta_2y), vs_5y: r4(rb.beta_5y), vs_10y: r4(rb.beta_10y), r2_2y: r4(rb.r2_2y), r2_5y: r4(rb.r2_5y), r2_10y: r4(rb.r2_10y), standing_10y: stand(d.rollingBeta, "beta_10y") },
        spread: sp && { date: sp.date, corr_vs_10y2y: r4(sp.corr_vs_spread), spread_10y2y: r4(sp.spread) },
        real_rates: rr && { date: rr.date, corr_vs_real: r4(rr.corr_vs_real), corr_vs_breakeven: r4(rr.corr_vs_breakeven), real_10y: r4(rr.realYield), breakeven_10y: r4(rr.breakeven) },
        excess_vs_10y_treasury: ex && { date: ex.date, name_cum_pct: r4(ex.reitCumReturn), treasury_cum_pct: r4(ex.treasuryCumReturn), spread_pct: r4(ex.spread) },
        yields: ts && { date: ts.date, y2: r4(ts.yield2y), y5: r4(ts.yield5y), y10: r4(ts.yield10y), real_10y: r4(ts.realYield10y), breakeven_10y: r4(ts.breakeven10y), price: r4(ts.reit) },
      },
      regimes: {
        ...(now ? { now: { date: now.date, regime: now.regime, ten_year_change_126d_bp: r4(now.yieldChange) } } : {}),
        rows: (d.regimeCorrelations?.correlations ?? []).map((x) => ({ regime: x.regime, observations: x.count, vs_2y: r4(x.r_vs_2y), vs_5y: r4(x.r_vs_5y), vs_10y: r4(x.r_vs_10y) })),
      },
      ...(a.every !== "none" ? {
        every: a.every, lookback_years: a.lookback_years,
        history: (() => {
          // Each line's last value in each period, joined by the period (a line may end a period on another day).
          const key = a.every === "month" ? monthNumber : weekNumber, every = a.every as "week" | "month";
          const byPeriod = (rows: { date: string }[], k: string) => new Map(lastOfEach(pts(rows, k), every).map((p) => [key(p.time), p.value]));
          const b10 = byPeriod(d.rollingBeta, "beta_10y"), cv = byPeriod(d.rollingCurveCorr, "corr_10y2y");
          return lastOfEach(pts(d.rollingCorrelations, "reit_vs_10y"), every).map((p) => ({ date: p.time, corr_10y: r4(p.value), beta_10y: r4(b10.get(key(p.time))), curve_10y2y: r4(cv.get(key(p.time))) }));
        })(),
      } : {}),
      reading: "correlations of the name's % returns with the change in each yield (bp) over the window; beta is the % return per 1bp; a regime is the 10-year's change over the last 126 days (rising above +50bp, falling below -50bp)",
    };
  };

  tool("yield_sensitivity", {
    title: "Sensitivity to rates",
    description: [
      "How each name's daily return has moved with Treasury yields, as the site's Yield Correlation pages rank it: its correlation with the daily change in the 2-, 5- and 10-year yield and in the 10y–2y spread over its whole history, with the spread over the last one and three years, its beta to the spread, and whether the spread correlation is distinguishable from none.",
      "`tickers` narrows it; `groups: true` answers each sub-industry's average instead. A negative correlation with the 10-year: the name has tended to fall on days yields rose.",
      "`view: \"dashboard\"` is one `ticker`'s Yield Correlation page over a rolling `window` on daily, weekly or monthly `bars`: the full-period correlations and their autocorrelation-adjusted significance, the newest rolling correlations, betas and curve correlations with where each stands in its own history, the rate-regime table, and with `every` the rolling lines one value a period.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).max(1000).optional(), groups: z.boolean().default(false), top: z.number().int().min(1).max(500).default(60),
      view: z.enum(["ranking", "dashboard"]).default("ranking").describe("ranking: every name (or each group) as above; dashboard: one name's Yield Correlation page"),
      ticker: z.string().min(1).max(40).optional().describe(`the dashboard's name; left out, the page's (${YC_DEFAULTS.ticker})`),
      window: z.number().int().refine((v) => YC_WINDOWS.some((w) => +w.v === v), { message: `window is one of ${YC_WINDOWS.map((w) => w.v).join(", ")} trading days (the page's)` })
        .default(+YC_DEFAULTS.window).describe("the dashboard's rolling window in trading days, counted in the bars' own when weekly or monthly"),
      bars: z.enum(YC_FREQS.map((f) => f.v) as [string, ...string[]]).default(YC_DEFAULTS.freq).describe("the dashboard's returns and yield changes: daily, week-end to week-end, or month-end to month-end"),
      every: EVERY.default("none").describe("the dashboard's rolling 10-year correlation, beta and curve correlation, one value a week or a month"),
      lookback_years: YEARS.describe("how far back the dashboard's own-history standing and `every` reach"),
    },
    annotations: { ...READ_ONLY, title: "Sensitivity to rates" },
  }, (async (a: { tickers?: string[]; groups: boolean; top: number; view: "ranking" | "dashboard"; ticker?: string; window: number; bars: string; every: "none" | "week" | "month"; lookback_years: number }, ctx: Ctx) => {
    const health = (await api.get("/api/yc/health")).body as { endDate?: string | null; lastUpdated?: string | null } | undefined;
    const through = { data_through: health?.endDate ?? null };
    const r3 = (v: unknown) => (typeof v === "number" ? round(v, 3) : null);
    if (a.view === "dashboard") {
      if (a.tickers?.length || a.groups) throw new Error("the dashboard is one name's: ticker (tickers and groups are the ranking's)");
      return ycDashboard(a, through);
    }
    if (a.ticker || a.every !== "none") throw new Error("ticker and every are the dashboard's (view: dashboard); the ranking takes tickers");
    if (a.groups) {
      const s = need(await api.get("/api/yc/sector-heatmap"), "the yield correlations")?.sectors as { sector: string; tickers: string[]; r_vs_2y: number | null; r_vs_5y: number | null; r_vs_10y: number | null; r_vs_spread: number | null }[];
      return { ...through, groups: (s ?? []).map((g) => ({ group: g.sector, names: g.tickers.length, vs_2y: r3(g.r_vs_2y), vs_5y: r3(g.r_vs_5y), vs_10y: r3(g.r_vs_10y), vs_spread: r3(g.r_vs_spread) })), reading: "each a group's average correlation of daily returns with the daily change in that yield, or in the 10y–2y spread" };
    }
    const rows: Record<string, any>[] = need(await api.get("/api/yc/curve-ranking"), "the yield correlations")?.rankings ?? [];
    const only = a.tickers?.length ? tickersOf(a.tickers, 500, ctx) : null, have = new Set(rows.map((x) => upper(String(x.ticker))));
    const kept = only ? rows.filter((x) => only.includes(upper(String(x.ticker)))) : rows;
    return {
      ...through, names: kept.length, shown: Math.min(a.top, kept.length),
      rows: kept.slice(0, a.top).map((x) => ({
        ticker: x.ticker, group: x.sector, days: x.n_obs, vs_2y: r3(x.corr_vs_2y), vs_5y: r3(x.corr_vs_5y), vs_10y: r3(x.corr_vs_10y), vs_spread: r3(x.corr_vs_spread),
        vs_spread_1y: r3(x.corr_spread_1y), vs_spread_3y: r3(x.corr_spread_3y), beta_to_spread: r3(x.beta_vs_spread), spread_significant: !!x.significant, rank_by_spread: x.rank,
      })),
      ...(only && only.some((t) => !have.has(t)) ? { not_covered: only.filter((t) => !have.has(t)) } : {}),
      reading: "correlations of daily returns with the daily change in each yield; ranked by the size of the spread correlation, either sign",
    };
  }));

  tool("rs_ratings", {
    title: "Relative-strength ratings",
    description: "The site's relative-strength rating, 1 to 99, for names of its global universe: where a name's price performance ranks against every other's (99 = stronger than 99 in 100), on daily, weekly or monthly bars, as the Trend Template reads it. Give `tickers`, or `min_rating` for every name at or above it, strongest first.",
    inputSchema: { tickers: z.array(z.string()).max(1000).optional(), frame: z.enum(["daily", "weekly", "monthly"]).default("daily"), min_rating: z.number().int().min(1).max(99).optional(), top: z.number().int().min(1).max(500).default(50) },
    annotations: { ...READ_ONLY, title: "Relative-strength ratings" },
  }, (async (a: { tickers?: string[]; frame: "daily" | "weekly" | "monthly"; min_rating?: number; top: number }, ctx: Ctx) => {
    if (!a.tickers?.length && a.min_rating === undefined) throw new Error("give tickers, or min_rating for the strongest names");
    const r = need(await api.get(`/api/rs-ratings?frame=${a.frame}`), "the RS ratings") as { asOf: string | null; computedAt: string | null; count: number; ratings: Record<string, number> | null };
    if (!r.ratings) return { frame: a.frame, note: "no ratings yet: the nightly run hasn't finished once" };
    const head = { frame: a.frame, as_of: r.asOf, names_rated: r.count };
    if (a.tickers?.length) {
      const asked = tickersOf(a.tickers, 500, ctx), floor = a.min_rating ?? 0;
      const rated = asked.filter((t) => typeof r.ratings![t] === "number");
      return {
        ...head, ratings: Object.fromEntries(rated.filter((t) => r.ratings![t] >= floor).sort((x, y) => r.ratings![y] - r.ratings![x]).map((t) => [t, r.ratings![t]])),
        ...(rated.length < asked.length ? { not_rated: asked.filter((t) => !rated.includes(t)) } : {}),
      };
    }
    const strong = Object.entries(r.ratings).filter(([, v]) => v >= a.min_rating!).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    return { ...head, at_or_above: a.min_rating, found: strong.length, shown: Math.min(a.top, strong.length), ratings: Object.fromEntries(strong.slice(0, a.top)) };
  }));

  tool("liquidity", {
    title: "Trading liquidity",
    description: [
      "Each name's daily dollar volume over a trailing window of trading days, in $ millions, for sizing a position: the mean, the median (which an earnings-day spike doesn't move: the one to size on) and the 25th percentile (a thin day), with the average share volume, the newest close and its currency.",
      "Give `tickers` (up to 100 a call), a saved `basket`, or `book: true` for the Book's names.",
      "`fund` sizes each name as the Liquidity and Capacity page does for a fund (the largest position, the tier it clears, the days to exit it); `pairs` adds the page's Pairs view, pairs of names alike in liquidity within a classification group, each sized by its smaller leg and exited at its slower one. Either reads the page's 63-day window unless `window_days` is 21 or 126.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).max(1000).optional(), basket: z.string().max(120).optional(), book: z.boolean().default(false),
      window_days: z.number().int().min(5).max(504).optional().describe("trading days; 90 by default, the page's 63 with `fund` or `pairs`"),
      fund: FUND_INPUT,
      pairs: z.object({
        level: z.enum(["subindustry", "industry", "industryGroup", "subsector", "sector", "economy"]).optional(), same_bucket_only: z.boolean().optional(),
        min_adv_ratio_pct: z.number().min(0).max(100).optional(), max_tier: z.number().int().min(0).optional(),
      }).optional().describe("the page's pair settings, each its default when not given: within a sub-industry, both legs clearing the same tier, the smaller leg's ADV at least 50% of the larger's, any tier"),
    },
    annotations: { ...READ_ONLY, title: "Trading liquidity" },
  }, (async (a: { tickers?: string[]; basket?: string; book: boolean; window_days?: number; fund?: Record<string, any>; pairs?: Record<string, any> }, ctx: Ctx) => {
    if ([!!a.tickers?.length, !!a.basket, a.book].filter(Boolean).length !== 1) throw new Error("give one of: tickers, basket, or book: true");
    const sizing = !!(a.fund || a.pairs);
    if (sizing && a.window_days != null && !ADV_WINDOWS.some((w) => w.d === a.window_days)) throw new Error(`with fund or pairs, window_days is one of the page's: ${ADV_WINDOWS.map((w) => w.d).join(", ")}`);
    const window = a.window_days ?? (sizing ? ADV_WINDOW : 90);
    let list: string[];
    if (a.book) {
      const v = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as BookBlob | null;
      list = tickersOf([...positions(v?.longs), ...positions(v?.shorts)].map((p) => p.t), 100, ctx);
      if (!list.length) return { window_days: window, names: {}, note: "the Book is empty" };
    } else list = (await groupOf(a, 100, ctx))!;
    const r = need(await api.post("/api/liquidity/adv", { tickers: list, window }, ctx.big ? JOB_CALL_MS : undefined), "the liquidity read") as { window: number; results: Record<string, Record<string, any> | null> };
    const names: Record<string, Record<string, unknown>> = {}, none: string[] = [];
    for (const t of list) {
      const e = r.results?.[t] ?? r.results?.[upper(t)];
      if (!e || e.medianUsdMM == null) { none.push(e?.delisted ? `${t}: no longer listed` : e?.stale ? `${t}: stopped trading (last bar ${e.asOf})` : `${t}: no volume history`); continue; }
      names[t] = {
        median_usd_mm: round(e.medianUsdMM, 4), mean_usd_mm: round(e.advUsdMM, 4), thin_day_usd_mm: round(e.p25UsdMM, 4), shares_mm: round(e.advShares, 4),
        last_close: round(e.lastClose), currency: e.currency ?? null, days: e.days, as_of: e.asOf,
      };
    }
    const sized = sizing ? await liquiditySizing(list, r.results ?? {}, names, a.fund, a.pairs) : {};
    return { window_days: r.window, names, ...(none.length ? { no_reading: none } : {}), ...sized, reading: "dollar volume = close × shares traded, converted to US dollars; a listing without a known currency has no reading" };
  }));

  /** The Liquidity and Capacity page's sizing (lib/liquidityCapacity) and Pairs view (lib/liquidityPairs) on the names
   *  read, with its settings (each sanitised as the page sanitises what it stores). Adds `capacity` to each name. */
  async function liquiditySizing(list: string[], results: Record<string, Record<string, any> | null>, names: Record<string, Record<string, unknown>>, f?: Record<string, any>, p?: Record<string, any>) {
    const cfg = fundConfig(f);
    const th = tierThresholds(cfg);
    const rows = list.map((t) => ({ t, c: capacityOf(cfg, th, (results[t] ?? results[upper(t)] ?? undefined) as Parameters<typeof capacityOf>[2], null, cfg.advBasis) }));
    for (const { t, c } of rows) {
      if (!names[t] || c.bucket < 0) continue;
      names[t].capacity = {
        sized_on_usd_mm: round(c.eff, 4), tier: c.bucket < th.length ? th[c.bucket].tier.label : "below every tier",
        max_position_pct: round(c.maxPct, 4), max_position_usd_mm: round(c.maxPosMM, 4), days_to_exit_its_tier: round(c.exitDays, 3),
      };
    }
    const fund = {
      ...fundEcho(cfg),
      tiers: th.map((x) => ({ tier: x.tier.label, pct: x.tier.pct, position_usd_mm: round((x.tier.pct / 100) * cfg.aumMM, 6), needs_adv_usd_mm: round(x.requiredAdvMM, 4) })),
    };
    if (!p) return { fund };
    const pc = sanitizePairCfg({ level: p.level, sameBucketOnly: p.same_bucket_only, minAdvRatioPct: p.min_adv_ratio_pct, maxTier: p.max_tier });
    // Each name's classification as the page's rows read it: the workbook's (with the saved overrides), else the Global
    // Universe's; the subsector level as the workbook's taxonomy shows it.
    const wb = await workbook(api), tax = computeClassTaxonomy(wb as never);
    if (!tax.isVisible(pc.level)) throw new Error(`pairs: this workbook's classification has no ${pc.level} level (the page offers ${PAIR_LEVELS.filter((l) => tax.isVisible(l.value)).map((l) => l.value).join(", ")})`);
    const meta = new Map<string, Record<string, any>>(wb.map((n) => [upper(n.ticker), n as Record<string, any>]));
    if (list.some((t) => !meta.has(upper(t)))) {
      const g = need(await api.get("/api/global-universe/live", JOB_CALL_MS), "the global universe");
      for (const row of (g.records ?? g.rows ?? []) as Record<string, any>[]) { const k = upper(String(row.ticker ?? "")); if (!meta.has(k)) meta.set(k, row); }
    }
    const legs: PairLeg[] = rows.map(({ t, c }) => ({
      ticker: t, display: t, name: String(meta.get(upper(t))?.name ?? t), group: capacityRowClass(meta.get(upper(t)) ?? {}, tax.isVisible("subsector"))[pc.level] || "—",
      bucket: c.bucket, effAdvMM: c.eff, maxPosPct: c.maxPct, maxPosMM: c.maxPosMM, exitDays: c.exitDays,
    }));
    const res = buildLiquidityPairs(legs, pairOptsOf(pc, th.length));
    return {
      fund,
      pairs: {
        level: pc.level, same_bucket_only: pc.sameBucketOnly, min_adv_ratio_pct: pc.minAdvRatioPct, max_tier: pc.maxTier, total: res.totalPairs,
        groups: res.groups.map((g) => ({ group: g.label, pairs: g.pairs.map((x) => ({
          a: x.a.ticker, b: x.b.ticker, adv_ratio: round(x.advRatio, 3), max_position_pct: round(x.pairMaxPosPct, 4), max_position_usd_mm: round(x.pairMaxPosMM, 4), exit_days: round(x.pairExitDays, 3),
        })) })),
        reading: "`a` is the leg with more ADV. Equal-sized legs: the pair's largest position is the smaller leg's, and its exit the slower leg's",
      },
    };
  }

  tool("list_nightly_scans", {
    title: "Nightly screens",
    description: "The site's Nightly Screens: each saved screen that runs after the close and posts the names that newly pass to the Inbox (never to Discord), with whether it is on, which page's screen it is, its last run and how many hits that found. Its hits are GET /api/alerts/hits (api_get).",
    inputSchema: {},
    annotations: { ...READ_ONLY, title: "Nightly screens" },
  }, (async () => {
    const r = need(await api.get("/api/alerts"), "the nightly screens");
    return {
      screens: ((r.alerts ?? []) as Record<string, any>[]).map((a) => ({
        id: a.id, name: a.name, screen: a.screenId, on: !!a.enabled, posts: a.mode === "every" ? "every hit of every run" : "newly passing names", cooldown_days: a.cooldownDays,
        last_run: a.lastRunAt ?? null, last_status: a.lastStatus ?? null, last_hits: a.lastHitCount ?? null, unread_hits: a.unread ?? 0, data_mode: a.dataMode,
      })),
      running: !!r.run?.running, next_run: r.run?.nextScheduledAt ?? null,
    };
  }));

  const { looksFor, look, startTry, tryRun } = tryKit(k);

  tool("run_screen", {
    title: "Run a screen now",
    description: [
      "Run one of the site's screens now, by its own page code, and read everything that passes, without saving anything: no run is recorded, nothing is posted to the Inbox, and what a nightly run counts as new is unchanged.",
      "Either `screen`, a saved Nightly Screen's id or name (list_nightly_scans), run on its saved settings; or `kind: trend_template` on `tickers` or a saved `list`: the eight Trend Template criteria on `frame` bars, passing all 8, or with `near: true` at least 7 (`params` changes its thresholds; RS is the site's nightly rating). The other screens' settings are made on their pages: save one there to run it here.",
      "A screen can take minutes. If this answers `running`, call it again with the same arguments: the run carries on and a finished one is kept 15 minutes (`fresh: true` runs it again). For a long one, start_job waits. `side` keeps the long or the short hits; `find` the subjects containing a text.",
    ].join(" "),
    inputSchema: {
      screen: z.union([z.number().int().positive(), z.string().min(1).max(120)]).optional(),
      kind: z.enum(["trend_template"]).optional(), tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional(),
      frame: z.enum(["daily", "weekly", "monthly"]).default("daily"), near: z.boolean().default(false),
      params: z.object({ above_low_pct: z.number().min(0).max(500).optional(), within_high_pct: z.number().min(0).max(100).optional(), rs_min: z.number().min(0).max(99).optional(), slope_months: z.number().int().min(1).max(12).optional() }).strict().optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), find: z.string().max(40).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "Run a screen now" },
  }, (async (a: {
    screen?: number | string; kind?: "trend_template"; tickers?: string[]; list?: string; frame: TrendFrame; near: boolean;
    params?: { above_low_pct?: number; within_high_pct?: number; rs_min?: number; slope_months?: number }; fresh: boolean; side?: "long" | "short"; find?: string; limit: number;
  }, ctx: Ctx) => {
    if ((a.screen != null) === !!a.kind) throw new Error("give a saved `screen`, or a `kind` with its names, one of the two");
    type Try = { key: string; status: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; dataDate: string | null; ms: number; hits?: Record<string, any>[]; partial?: boolean; note?: string | null; error?: string };
    let what: Record<string, unknown>, started: { try?: Try };
    const looks = looksFor(ctx);
    if (a.screen != null) {
      const screens = (need(await api.get("/api/alerts"), "the nightly screens").alerts ?? []) as Record<string, any>[];
      const wanted = String(a.screen).trim().toLowerCase();
      const hit = screens.filter((x) => String(x.id) === wanted || String(x.name ?? "").trim().toLowerCase() === wanted);
      if (hit.length !== 1) throw new Error(hit.length ? `${hit.length} screens are named "${a.screen}": give the id (${hit.map((x) => x.id).join(", ")})` : `no nightly screen "${a.screen}" (list_nightly_scans has them${screens.length ? "" : ": none is saved"})`);
      what = { id: hit[0].id, name: hit[0].name, kind: hit[0].screenId };
      started = await startTry(`/api/alerts/${hit[0].id}/try`, { fresh: a.fresh }, looks, "trying the screen");
    } else {
      if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
      const book = await workbook(api);
      const names = k.tickersOf(a.list ? (await k.basket(api, a.list)).tickers : a.tickers!, 300, ctx);
      const nameOf = new Map(book.map((n) => [upper(n.ticker), n.name]));
      const p = a.params ?? {};
      // pages/TrendTemplate.tsx getSpec: the names in scope, the frame, the page's thresholds and "all 8" or "7+ of 8".
      const params: TrendTemplateParams = {
        aboveLowPct: p.above_low_pct ?? TREND_TEMPLATE_DEFAULTS.aboveLowPct, withinHighPct: p.within_high_pct ?? TREND_TEMPLATE_DEFAULTS.withinHighPct,
        rsMin: p.rs_min ?? TREND_TEMPLATE_DEFAULTS.rsMin, slopeMonths: p.slope_months ?? TREND_TEMPLATE_DEFAULTS.slopeMonths,
      };
      const spec = { targets: names.map((t) => ({ ticker: t, name: nameOf.get(t) ?? t })), frame: a.frame, params, mode: a.near ? "near" : "all" };
      what = { kind: "trend-template", names: names.length, frame: a.frame, passing: a.near ? "at least 7 of 8" : "all 8", params };
      started = await startTry("/api/alerts/try", { screenId: "trend-template", spec, fresh: a.fresh }, looks, "trying the screen");
    }
    let t = started.try;
    const path = t ? `/api/alerts/try/${seg(t.key)}` : "";
    // Looked at every two seconds, a fixed number of times: the wait is the looks, not a clock a test would have to turn.
    for (; t?.status === "running" && looks.left > 0; looks.left--) {
      await look();
      t = need(await api.get(path), "the screen's run").try as Try | undefined;
    }
    if (!t) throw new Error("the site lost the run (a deploy restarts it): call run_screen again");
    const head = { screen: what, started: t.startedAt, data_to: t.dataDate };
    if (t.status === "running") return { ...head, running: true, seconds_so_far: Math.round(t.ms / 1000), note: "still running, and it carries on: call run_screen again with the same arguments to read it (or start_job, which waits)" };
    if (t.status === "failed") throw new Error(`the screen failed after ${Math.round(t.ms / 1000)} s: ${t.error ?? "no reason given"}`);
    const all = t.hits ?? [];
    const q = a.find?.trim().toUpperCase();
    const kept = all.filter((h) => (!a.side || h.direction === (a.side === "long" ? 1 : -1)) && (!q || String(h.subject ?? "").toUpperCase().includes(q)));
    return {
      ...head, finished: t.finishedAt, seconds: Math.round(t.ms / 1000),
      hits: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ subject: h.subject, label: h.label, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { date: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: the nightly runs' record and the Inbox are as they were",
    };
  }));

  // The Research runner's tools (research_pages, research_optimize) are ./researchTools.ts.

  // ── Batch 4 (docs/mcp-tools-sweep-plan.md §2): a saved list as an index, what the nightly screens and the alerts
  //    found, whether the checker ran, the logged setups, Weekly Ranks against the models, the HARSI setup, tags,
  //    the alert database's listings and how whole the data is ──

  /** A moment from an alert action (a Date after the wire) or a route (a string), as an ISO string. */
  const iso = (v: unknown): string | null => (v instanceof Date ? (Number.isNaN(v.getTime()) ? null : v.toISOString()) : typeof v === "string" && v ? v : null);
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();
  const DAY_ARG = z.string().regex(DAY);

  tool("basket_index", {
    title: "A list as an index",
    description: [
      "A saved list (or the names given) as one index, as the site's basket charts draw it: its level now, where that stands in its own history, today's weights (the largest first), the last time they were set, and which names it could price.",
      "`list` is a saved list's name (saved_lists has them) and reads with its own weighting and rebalance; `tickers` are weighted equally. `every` adds the index's history, one value a period; `candles` its last daily candles; `as_of` reads the holdings as they stood on an earlier day.",
      "With `metric` (a name from list_metrics) it answers the members' plain average of that series instead, each name counted once whatever the list's weighting (the site's route weights a metric only by fixed weights, which a saved list doesn't carry), in the site's units: only workbook names carry one.",
    ].join(" "),
    inputSchema: {
      list: z.string().max(120).optional(), tickers: z.array(z.string()).min(1).max(1000).optional(), metric: z.string().max(80).optional(),
      as_of: DAY_ARG.optional(), every: EVERY.default("month"), lookback_years: YEARS, top: z.number().int().min(1).max(500).default(25),
      candles: z.number().int().min(1).max(750).optional().describe("the index's last this many daily candles (open, high, low, close and volume, the members' volumes held in the index's proportions) as the site's basket charts draw them: the same index from the same route (POST /api/basket/ohlc answers it as rows). Not with `metric`"),
    },
    annotations: { ...READ_ONLY, title: "A list as an index" },
  }, (async (a: { list?: string; tickers?: string[]; metric?: string; as_of?: string; every: "none" | "week" | "month"; lookback_years: number; top: number; candles?: number }, ctx: Ctx) => {
    if (!!a.list === !!a.tickers?.length) throw new Error("give a saved list's name or tickers, one of the two");
    if (a.candles && a.metric?.trim()) throw new Error("`candles` are the price index's: not with `metric`");
    const wait = ctx.big ? JOB_CALL_MS : undefined;
    let name = "the names given", spec: Record<string, unknown>;
    if (a.list) {
      const all = (need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? []) as Record<string, any>[];
      const b = all.find((x) => same(x.name, a.list!));
      if (!b) throw new Error(`no saved list named "${a.list}" (there are: ${all.map((x) => x.name).slice(0, 30).join(", ") || "none"})`);
      name = b.name;
      // What the basket charts post: the list's own scheme (server/routes.ts basketSpecOf).
      spec = { tickers: ((b.tickers ?? []) as string[]).map(upper), weighting: b.weighting, customWeights: b.customWeights, volLookback: b.volLookback, rebalance: b.rebalance };
    } else spec = { tickers: tickersOf(a.tickers!, 100, ctx), weighting: "equal" };
    const metric = a.metric?.trim();
    const s = need(await api.post("/api/basket/series", { basket: spec, ...(metric ? { metric } : {}) }, wait), "the index") as { closes?: number[]; opens?: number[]; highs?: number[]; lows?: number[]; volumes?: number[]; priceDates?: string[]; coverage?: Record<string, any> | null };
    const u = metric ? (await unitsOf([metric]))(metric) : 1;
    const pts: Pt[] = [];
    (s.priceDates ?? []).forEach((time, i) => { const v = s.closes?.[i]; if (typeof v === "number" && Number.isFinite(v)) pts.push({ time, value: v * u }); });
    const cover = (c: Record<string, any> | null | undefined) => (c ? {
      asked: c.requested, from_workbook: c.workbook, from_price_store: (c.yahoo ?? []).length,
      ...(c.unpriced?.length ? { no_prices: c.unpriced } : {}), ...(c.pending?.length ? { still_loading: c.pending } : {}), ...(c.weightNote ? { note: c.weightNote } : {}),
    } : undefined);
    const head = { list: name, names: (spec.tickers as string[]).length, ...(metric ? { metric } : {}) };
    if (!pts.length) return { ...head, note: metric ? `no member carries "${metric}"` : "none of these names has prices", coverage: cover(s.coverage) };
    const last = pts[pts.length - 1];
    const hist = a.every === "none" ? null : lastOfEach(recent(pts, a.lookback_years), a.every);
    const out: Record<string, unknown> = { ...head, as_of: last.time, value: round(last.value), in_own_history: standing(pts, a.lookback_years) };
    if (!metric) {
      type W = { date: string; weights: Record<string, number> };
      const w = need(await api.post("/api/basket/weights", { basket: spec, ...(a.as_of ? { asOf: a.as_of } : {}) }, wait), "the weights") as {
        weighting?: string; rebalance?: string; latest: W | null; holdings: W | null; point: { date: string; reason: string } | null; coverage?: Record<string, any> | null;
      };
      const held = a.as_of ? w.holdings : w.latest;
      const rows = Object.entries(held?.weights ?? {}).filter(([, v]) => Number.isFinite(v)).sort((x, y) => y[1] - x[1]);
      Object.assign(out, {
        weighting: w.weighting ?? null, rebalance: w.rebalance ?? null,
        weights: held ? { on: held.date, held: rows.length, shown: Math.min(rows.length, a.top), rows: rows.slice(0, a.top).map(([ticker, v]) => ({ ticker, weight_pct: round(v * 100, 4) })) } : null,
        weights_last_set: w.point ? { on: w.point.date, why: w.point.reason } : null,
        coverage: cover(w.coverage ?? s.coverage),
      });
    }
    if (hist) out.history = { every: a.every, dates: hist.map((p) => p.time), values: hist.map((p) => round(p.value)) };
    if (a.candles) {
      // The route's bars, the basket charts' candles (lib/basketOhlc reads /api/basket/ohlc, the same index as rows).
      const days = s.priceDates ?? [], from = Math.max(0, days.length - a.candles), cut = (v: number[] | undefined) => (v ?? []).slice(from, days.length).map((x) => round(x));
      out.candles = { dates: days.slice(from), open: cut(s.opens), high: cut(s.highs), low: cut(s.lows), close: cut(s.closes), volume: cut(s.volumes) };
    }
    return out;
  }));

  tool("nightly_hits", {
    title: "What the nightly screens found",
    description: "The names the Nightly Screens found, newest run first: the screen, the run, the stock or pair, what it found (a label, the way it points, the event's day, the supporting numbers) and whether it has been read. `screen` narrows to one screen (a name or id from list_nightly_scans); `unread_only`, `direction` and `search` (a ticker) narrow further. Reading here marks nothing read.",
    inputSchema: {
      screen: z.string().max(120).optional(), unread_only: z.boolean().default(false), direction: z.enum(["any", "long", "short"]).default("any"),
      search: z.string().max(40).optional(), limit: z.number().int().min(1).max(500).default(100),
    },
    annotations: { ...READ_ONLY, title: "What the nightly screens found" },
  }, (async (a: { screen?: string; unread_only: boolean; direction: "any" | "long" | "short"; search?: string; limit: number }) => {
    let alertId: number | undefined;
    if (a.screen) {
      const screens = (need(await api.get("/api/alerts"), "the nightly screens").alerts ?? []) as { id: number; name: string }[];
      const hit = screens.find((x) => String(x.id) === a.screen!.trim()) ?? screens.find((x) => same(x.name, a.screen!));
      if (!hit) throw new Error(`no nightly screen "${a.screen}" (there are: ${screens.map((x) => x.name).slice(0, 30).join(", ") || "none"})`);
      alertId = hit.id;
    }
    const r = need(await api.get(`/api/alerts/hits?${query({ limit: a.limit, alertId, unread: a.unread_only ? 1 : undefined, dir: a.direction === "any" ? undefined : a.direction, q: a.search?.trim() })}`), "the nightly hits") as { hits?: Record<string, any>[]; total?: number };
    const hits = r.hits ?? [];
    return {
      total: r.total ?? hits.length, shown: hits.length,
      hits: hits.map((h) => ({
        id: h.id, screen: h.alertName, page: h.screenId, run_at: h.runAt, on: h.subject, found: h.label,
        ...(h.direction === 1 ? { points: "up" } : h.direction === -1 ? { points: "down" } : {}), ...(h.date ? { date: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}), read: !!h.readAt,
      })),
    };
  }));

  type AuditRow = { timestamp?: unknown; alertId: string; alertName: string; ticker: string; timeframe: string; alertTriggered: boolean; triggerReason: string; errorMessage: string; priceDataPulled: boolean; conditionsEvaluated: boolean };
  const auditRow = (r: AuditRow) => ({
    at: iso(r.timestamp), alert_id: r.alertId, alert: r.alertName || undefined, ticker: r.ticker, timeframe: r.timeframe, fired: !!r.alertTriggered,
    // A check the checker skipped is not one whose prices failed (shared/auditSkip.ts).
    ...(auditSkipReason(r) ? { skipped: auditSkipReason(r) } : { ...(r.triggerReason ? { why: r.triggerReason } : {}), ...(r.priceDataPulled === false ? { no_prices: true } : {}) }),
    ...(r.errorMessage ? { error: r.errorMessage } : {}),
  });
  const skippedCount = (rows: AuditRow[]) => { const n = rows.filter((r) => auditSkipReason(r)).length; return n ? { skipped: n } : {}; };
  type Split = { hourly?: number; daily?: number; weekly?: number; monthly?: number } | undefined;

  tool("alert_history", {
    title: "Which alerts fired",
    description: [
      "The alert engine's record of what fired. Without a ticker or an alert: the Alerts dashboard's counts (active alerts, fired today and in the last 7 days, each by timeframe), the fires a day over `days`, and the alerts that fired most in the last 30 days.",
      "With `ticker`: that stock's fires, newest first (`all_checks: true` adds the checks that didn't fire; `days` looks back that far, all of it unless said). With `alert_id` (list_alerts has them): that alert's checks.",
      "A row marked `skipped` is a check that wasn't made: an alert fires at most once a day, so after it fires it is skipped until its exchange's next day (or it was off). `no_prices` is a check whose prices failed.",
      "Times are UTC. `time_zone` (an IANA name such as Europe/London) says where \"today\" starts, UTC unless given.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().max(40).optional(), alert_id: z.string().max(80).optional(), all_checks: z.boolean().default(false),
      days: z.number().int().min(1).max(90).optional(), limit: z.number().int().min(1).max(500).default(50), time_zone: z.string().max(60).optional(),
    },
    annotations: { ...READ_ONLY, title: "Which alerts fired" },
  }, (async (a: { ticker?: string; alert_id?: string; all_checks: boolean; days?: number; limit: number; time_zone?: string }, ctx: Ctx) => {
    if (a.ticker && a.alert_id) throw new Error("give a ticker or an alert_id, not both");
    if (a.alert_id) {
      const rows = await sa<AuditRow[]>(api, "audit-actions", "getAlertHistory", [a.alert_id.trim(), a.limit], ctx);
      return { alert_id: a.alert_id.trim(), checks: rows.length, fired: rows.filter((r) => r.alertTriggered).length, ...skippedCount(rows), rows: rows.map(auditRow) };
    }
    if (a.ticker) {
      const t = upper(a.ticker);
      if (!okTicker(t)) throw new Error(`"${a.ticker}" isn't a ticker`);
      // The engine files a fire under its own spelling of the listing.
      const symbol = (await alertSymbols(api, [t], ctx)).symbol.get(t) ?? t;
      const rows = await sa<AuditRow[]>(api, "alert-history-actions", "getTriggerHistoryByTicker", [symbol, { includeAllEvaluations: a.all_checks, limit: a.limit, daysBack: a.days ?? 0 }], ctx);
      return { ticker: t, ...(symbol !== t ? { alert_symbol: symbol } : {}), looked_back: a.days ? `${a.days} days` : "all of it", shown: rows.length, fired: rows.filter((r) => r.alertTriggered).length, ...skippedCount(rows), rows: rows.map(auditRow) };
    }
    const days = Math.max(7, a.days ?? 30), tz = a.time_zone?.trim() || undefined;
    // The throwing reads (audit-actions, alert-actions): the dashboard's own wrappers answer zeros when the engine is down.
    const stats = await sa<{ activeAlerts: number; triggeredToday: number; watchedSymbols: number; triggersLast7d: number; activeAlertsByTimeframe?: Split; triggeredTodayByTimeframe?: Split; triggersLast7dByTimeframe?: Split }>(api, "audit-actions", "getDashboardStatsFromServer", [tz], ctx);
    const byDay = await sa<{ date: string; count: number }[]>(api, "audit-actions", "getTriggerCountByDayFromServer", [days, tz], ctx);
    const top = await sa<{ alerts: Record<string, any>[]; triggerCountByAlertId?: Record<string, number> }>(api, "alert-actions", "getTopTriggeredAlerts", [30, Math.min(50, a.limit)], ctx);
    const some = byDay.filter((x) => x.count > 0);
    return {
      active_alerts: stats.activeAlerts, watched_symbols: stats.watchedSymbols, fired_today: stats.triggeredToday, fired_last_7d: stats.triggersLast7d,
      by_timeframe: { active: stats.activeAlertsByTimeframe ?? null, fired_today: stats.triggeredTodayByTimeframe ?? null, fired_last_7d: stats.triggersLast7dByTimeframe ?? null },
      day_starts_in: tz ?? "UTC",
      fires_by_day: { days, total: byDay.reduce((n, x) => n + x.count, 0), days_with_a_fire: some.length, rows: some },
      most_fired_30d: top.alerts.map((x) => ({ id: x.alertId, name: x.name, on: x.isRatio ? `${x.ticker1}/${x.ticker2}` : x.ticker, timeframe: x.timeframe, fires: top.triggerCountByAlertId?.[x.alertId] ?? null })),
    };
  }));

  tool("alert_monitoring", {
    title: "Is the alert checker running",
    description: [
      "Whether the alert checker ran and what it couldn't read: the scheduler's state (its heartbeat, the job running now, its last run and last error, its queue, any cadence that is stopped), the checks of the last `days` (how many were made, the share that got prices, the errors, and how many were `skipped`: not made, because the alert had already fired that day or was off), the alerts whose prices failed most, and each exchange's last run on a `timeframe` beside how many names it priced of those it expected.",
      "`errors` lists that many of the newest failed checks with their messages. `queue_tasks`: the `timeframe`'s tasks in the queue as the Scheduler page lists them (each exchange's job, waiting, ready or running). Times are UTC. It reads only: starting, stopping or running the scheduler stays on the site.",
    ].join(" "),
    inputSchema: {
      days: z.number().int().min(1).max(90).default(7), timeframe: z.enum(["hourly", "daily", "weekly"]).default("daily"), errors: z.number().int().min(0).max(100).default(10),
    },
    annotations: { ...READ_ONLY, title: "Is the alert checker running" },
  }, (async (a: { days: number; timeframe: "hourly" | "daily" | "weekly"; errors: number }, ctx: Ctx) => {
    const st = await sa<Record<string, any>>(api, "scheduler-actions", "getSchedulerStatus", [], ctx);
    const perf = await sa<Record<string, number> | null>(api, "audit-actions", "getPerformanceMetrics", [a.days], ctx);
    // The checks not made (the alert had already fired that day, or was off): the audit log's own count of them.
    const skipped = perf ? await sa<{ totalCount: number }>(api, "audit-actions", "getAuditLog", [{ days: a.days, page: 1, pageSize: 1, sortField: "timestamp", sortDirection: "desc", statusFilter: "skipped" }], ctx) : null;
    const failed = await sa<{ rows?: Record<string, any>[]; totalFailedAlerts?: number; totalFailures?: number; failureRate?: number; exchangeBreakdown?: Record<string, any>[]; assetTypeBreakdown?: Record<string, any>[] } | null>(api, "audit-actions", "getFailedPriceData", [a.days], ctx);
    const sched = await sa<{ rows: Record<string, any>[]; unscheduledAlerts: number }>(api, "scheduler-actions", "getExchangeSchedule", [a.timeframe], ctx);
    const log = a.errors
      ? await sa<{ rows: AuditRow[]; totalCount: number }>(api, "audit-actions", "getAuditLog", [{ days: a.days, page: 1, pageSize: a.errors, sortField: "timestamp", sortDirection: "desc", statusFilter: "error" }], ctx)
      : null;
    const stopped = (["hourly", "daily", "weekly", "monthly"] as const).filter((c) => st[`${c}Paused`]);
    const tied = sched.rows.filter((r) => r.alertsTied > 0);
    return {
      checker: {
        status: st.status, heartbeat: st.heartbeat ?? null, running_now: st.currentJob ?? null, last_run: st.lastRun ?? null, last_error: st.lastError ?? null,
        queue: { size: st.queueSize, ...(st.queueBreakdown ?? {}) }, workers: st.activeWorkers, worker_processes: st.workerProcesses,
        stopped: st.queuePaused ? "every cadence" : stopped.length ? stopped : "none",
      },
      checks: perf ? {
        days: a.days, total: perf.totalChecks, got_prices: perf.successfulPricePulls, got_prices_pct: round(perf.successRate, 4), cache_hits_pct: round(perf.cacheHitRate, 4),
        errors: perf.totalErrors, errors_pct: round(perf.errorRate, 4), skipped: skipped?.totalCount ?? 0, avg_ms: round(perf.avgExecutionTimeMs, 4),
      } : null,
      prices_failed: failed ? {
        alerts: failed.totalFailedAlerts ?? 0, failures: failed.totalFailures ?? 0, failures_pct: round(failed.failureRate, 4),
        by_exchange: (failed.exchangeBreakdown ?? []).map((x) => ({ exchange: x.exchange, alerts: x.failedAlerts, failures: x.failureCount })),
        by_asset_type: (failed.assetTypeBreakdown ?? []).map((x) => ({ asset_type: x.assetType, alerts: x.failedAlerts, failures: x.failureCount })),
        most: (failed.rows ?? []).slice(0, 20).map((x) => ({ alert_id: x.alertId, ticker: x.ticker, exchange: x.exchange, timeframe: x.timeframe, failures: x.failureCount, last: iso(x.lastFailure) })),
      } : null,
      schedule: {
        timeframe: a.timeframe, alerts_no_job_checks: sched.unscheduledAlerts, exchanges_with_alerts: tied.length,
        rows: tied.map((r) => ({
          exchange: r.exchange, ...(r.symbol ? { code: r.symbol } : {}), alerts: r.alertsTied, last_run: r.lastRunDate || null, last_run_end: r.lastRunEnd || null, names_expected: r.stocksExpected,
          names_priced: r.stocksPriced < 0 ? null : r.stocksPriced, next_run: r.nextRunUnix ? new Date(r.nextRunUnix * 1000).toISOString() : null, open_now: !!r.isOpen,
        })),
      },
      ...(log ? { failed_checks: { in_days: a.days, total: log.totalCount, shown: log.rows.length, rows: log.rows.map(auditRow) } } : {}),
      // The Scheduler page's queue card for this timeframe's tab, by its own rules (queueView).
      queue_tasks: ((tf: QueueTaskData[]) => ({
        timeframe: a.timeframe, ...queueBreakdown(tf), shown: Math.min(tf.length, 100),
        tasks: tf.slice(0, 100).map((t) => ({ exchange: t.exchange, state: t.state, job: t.type, next_at: t.nextProcessAt })),
      }))(tasksFor(await sa<QueueTaskData[]>(api, "scheduler-actions", "listQueueTasks", [""], ctx), a.timeframe)),
    };
  }));

  tool("setups_log", {
    title: "The logged month-end setups",
    description: [
      "The Setups log: the pairs model's reading of a group, written down at each month-end before the result is known. Without `log`: the logs, what each covers, its settings, the month-ends logged and when the next is due.",
      "With `log` (a name or id): one month-end's entry (the newest, or `as_of`). For each horizon in trading days: the ranking of the names, best first, with scores, and the calls, strongest first, each a long and a short with its edge in basis points and its z.",
      "A horizon with no `model_month_ends` had too little history to make calls. An entry is what the model said that day: how the calls did afterwards is on the site's Setups log page. " + NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { log: z.string().max(140).optional(), as_of: DAY_ARG.optional(), top: z.number().int().min(1).max(500).default(25) },
    annotations: { ...READ_ONLY, title: "The logged month-end setups" },
  }, (async (a: { log?: string; as_of?: string; top: number }, ctx: Ctx) => {
    const all = need(await api.get("/api/setups-log"), "the Setups log") as { logs?: Record<string, any>[]; state?: Record<string, any> };
    const logs = all.logs ?? [];
    const headOf = (l: Record<string, any>) => ({
      id: l.id, name: l.name, names: l.spec?.legs?.length ?? 0, on: !!l.active, since: l.startFrom, settings: l.spec?.settings ?? null,
      month_ends_logged: ((l.entries ?? []) as { asOf: string }[]).map((e) => e.asOf), last_check: l.lastRunAt ?? null, last_status: l.lastStatus ?? null,
    });
    const state = { running: !!all.state?.running, next_month_end: all.state?.nextMonthEnd ?? null, next_check: all.state?.nextScheduledAt ?? null };
    if (!a.log) return { logs: logs.map(headOf), ...state };
    const hit = logs.find((l) => String(l.id) === a.log!.trim()) ?? logs.find((l) => same(l.name, a.log!));
    if (!hit) throw new Error(`no Setups log "${a.log}" (there are: ${logs.map((l) => l.name).slice(0, 20).join(", ") || "none"})`);
    type Entry = { asOf: string; loggedAt: string; late: boolean; manual: boolean; payload: Record<string, any> | null };
    const entries = (need(await api.get(`/api/setups-log/${hit.id}/entries`, ctx.big ? JOB_CALL_MS : undefined), "the log's entries").entries ?? []) as Entry[];
    const e = a.as_of ? [...entries].reverse().find((x) => x.asOf <= a.as_of!) : entries[entries.length - 1];
    if (!e?.payload) return { log: headOf(hit), note: entries.length ? `no entry on or before ${a.as_of}` : "nothing logged yet: the first entry is written at the next month-end", ...state };
    const p = e.payload, legs: string[] = p.legs ?? [];
    return {
      log: headOf(hit), as_of: e.asOf, logged_at: e.loggedAt, ...(e.late ? { logged_late: true } : {}), ...(e.manual ? { back_filled: true } : {}),
      names_read: legs.length, ...(p.dropped?.length ? { left_out: p.dropped } : {}), calls_need_z_of: p.zMin, market_adjusted: !!p.marketUsed,
      horizons: ((p.horizons ?? []) as Record<string, any>[]).map((h) => {
        const order: number[] = h.order ?? [], pairs: [number, number, number, number][] = h.pairs ?? [];
        // A pair is [i, j, edge bp, z], signed toward leg i (lib/setupsLog LogPair): positive = long i, short j.
        const calls = pairs.filter((x) => Math.abs(x[3]) >= (p.zMin ?? 0)).sort((x, y) => Math.abs(y[3]) - Math.abs(x[3]));
        return {
          trading_days: h.h, model_month_ends: h.modelDates ?? null,
          ranking: { names: order.length, shown: Math.min(order.length, a.top), rows: order.slice(0, a.top).map((i, k) => ({ place: k + 1, ticker: legs[i], score: round(h.score?.[i], 4) })) },
          calls: { count: calls.length, shown: Math.min(calls.length, a.top), rows: calls.slice(0, a.top).map(([i, j, bp, zz]) => ({ long: legs[bp >= 0 ? i : j], short: legs[bp >= 0 ? j : i], edge_bp: round(Math.abs(bp), 4), z: round(Math.abs(zz), 4) })) },
        };
      }),
      ...state,
    };
  }));

  tool("vs_models", {
    title: "Weekly Ranks against the models",
    description: [
      "Weekly Ranks › Vs models: each of your rankings read every night by the Rank Matrix models. Without `ranking`: the nightly job's state, its last run's word on each ranking, and how many nights each has.",
      "With `ranking` (a name or key): the newest night's reading (or the one on or before `as_of`), a row a name: the models' consensus percentile and each model's own, 100 = the models' favourite, beside the name's place in your own order.",
      "A reading is the models' view of that day, kept as written. " + NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { ranking: z.string().max(140).optional(), as_of: DAY_ARG.optional(), top: z.number().int().min(1).max(500).default(50) },
    annotations: { ...READ_ONLY, title: "Weekly Ranks against the models" },
  }, (async (a: { ranking?: string; as_of?: string; top: number }) => {
    const state = need(await api.get("/api/vs-models/state"), "the models' job") as { running?: boolean; nextScheduledAt?: string | null; lastSummary?: string | null; lastFinishedAt?: string | null; mode?: string };
    // The job's own keys (server/vsModels): your rankings are one store for both data modes (lib/rankingsStore); its
    // nightly readings are one store a mode, Bloomberg's without a suffix (modeKey).
    const modeKey = (k: string) => (state.mode && state.mode !== "bloomberg" ? `${k}@${state.mode}` : k);
    const pref = async (k: string) => need(await api.get(`/api/prefs/${encodeURIComponent(k)}`), "the saved rankings")?.value ?? null;
    const [mine, nightly] = [normalizeBlob(await pref("reit-viz:weekly-ranks:rankings")), normalizeRunsBlob(await pref(modeKey("reit-viz:weekly-ranks:model-runs-nightly")))];
    const job = { running: !!state.running, next_run: state.nextScheduledAt ?? null, last_run: state.lastFinishedAt ?? null, last_summary: state.lastSummary ?? nightly.status?.summary ?? null, data_mode: state.mode ?? null };
    const keys = [...new Set([...Object.keys(mine.rankings), ...Object.keys(nightly.runs)])];
    const label = (k: string) => mine.rankings[k]?.label || k;
    if (!a.ranking) {
      return {
        ...job, last_night: nightly.status ? { date: nightly.status.date, at: nightly.status.at } : null,
        rankings: keys.map((k) => {
          const runs = nightly.runs[k] ?? [];
          return { key: k, name: label(k), names: mine.rankings[k]?.order.length ?? null, nights: runs.length, newest: runs.length ? runs[runs.length - 1].date : null, last_night: nightly.status?.rankings?.[k] ?? null };
        }),
        ...(keys.length ? {} : { note: "no ranking saved yet: the job reads rankings with 5 names or more" }),
      };
    }
    const k = keys.find((x) => x === a.ranking!.trim()) ?? keys.find((x) => same(label(x), a.ranking!));
    if (!k) throw new Error(`no ranking "${a.ranking}" (there are: ${keys.map(label).slice(0, 30).join(", ") || "none"})`);
    const runs = [...(nightly.runs[k] ?? [])].sort((x, y) => (x.date < y.date ? -1 : 1));
    const run = a.as_of ? [...runs].reverse().find((r) => r.date <= a.as_of!) : runs[runs.length - 1];
    if (!run) return { ...job, ranking: label(k), note: runs.length ? `no night on or before ${a.as_of}` : `the nightly job has no reading of it yet${nightly.status?.rankings?.[k] ? `: ${nightly.status.rankings[k]}` : ""}` };
    const place = new Map((mine.rankings[k]?.order ?? []).map((t, i) => [t, i + 1]));
    const val = (v: number | undefined) => (typeof v === "number" && v >= 0 ? v : null);
    const rows = Object.entries(run.rows).map(([ticker, v]) => ({ ticker, consensus: val(v[0]), ...Object.fromEntries(run.cols.map((c, i) => [c, val(v[i + 1])])), your_place: place.get(ticker) ?? null }))
      .sort((x, y) => (y.consensus ?? -1) - (x.consensus ?? -1));
    return {
      ...job, ranking: label(k), as_of: run.date, made: run.kind, computed_at: run.at, models: run.cols, nights: runs.length,
      names: rows.length, shown: Math.min(rows.length, a.top), rows: rows.slice(0, a.top),
    };
  }));

  tool("harsi_setup", {
    title: "The HARSI pullback setup",
    description: [
      "Your HARSI pullback read on each chart, a stock's own or a pair's (\"A/B\" = A ÷ B), on the bars Charts draws. A long setup has four parts: the last finished week's HARSI candle closed back near 0 (within ±10) after a week at +20 or more in the 13 before; that candle is green after a red one in the 2 before; the trend holds (the week's close above its 20-week EMA, or the 10- and 20-week EMAs both higher than 4 weeks ago); and the daily HARSI candle closes at or below 0. A short setup is the mirror.",
      "Each chart (`on`) answers the day and week read, the weekly and daily HARSI, and for each side which parts are met and whether all four are (`setup`). `as_of` reads an earlier day. Up to 100 charts a call. " + NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { tickers: z.array(z.string()).max(1000).optional(), pairs: z.array(z.string().max(90)).max(1000).optional().describe("Each \"A/B\"."), as_of: DAY_ARG.optional() },
    annotations: { ...READ_ONLY, title: "The HARSI pullback setup" },
  }, (async (a: { tickers?: string[]; pairs?: string[]; as_of?: string }, ctx: Ctx) => {
    const charts: string[][] = (a.tickers?.length ? tickersOf(a.tickers, 100, ctx) : []).map((t) => [t]);
    for (const p of a.pairs ?? []) {
      const legs = p.split("/").map((x) => upper(x.trim()));
      if (legs.length !== 2 || !legs.every(okTicker) || legs[0] === legs[1]) throw new Error(`"${p}" isn't a pair: write it A/B`);
      charts.push(legs);
    }
    const cap = ctx.big ? 1000 : 100;
    if (!charts.length) throw new Error("give tickers, pairs or both");
    if (charts.length > cap) throw new Error(ctx.big ? `at most ${cap} charts a job (got ${charts.length})` : `at most ${cap} charts a call (got ${charts.length}): use start_job for up to ${cap * 10}`);
    type Side = { parts: Record<string, boolean>; met: number; setup: boolean; extreme: number; extremeAgo: number; otherAgo: number | null };
    type Reading = { day: string; week: string; wHarsi: number; wGreen: boolean; dHarsi: number; long: Side; short: Side };
    const r = need(await api.post("/api/harsi-setup", { charts, ...(a.as_of ? { asOf: a.as_of } : {}) }, ctx.big ? JOB_CALL_MS : undefined), "the HARSI setup") as { answers?: { reading: Reading | null; bars: number; error?: string }[] };
    const side = (s: Side, turned: string) => ({
      setup: !!s.setup, parts_met: s.met, pulled_back: !!s.parts.pulled, turning: !!s.parts.turning, trend_holds: !!s.parts.trend, daily: !!s.parts.daily,
      weekly_extreme: round(s.extreme, 4), extreme_weeks_ago: s.extremeAgo || null, [turned]: s.otherAgo,
    });
    const name = (c: string[]) => c.join("/");
    const rows: Record<string, unknown>[] = [], none: string[] = [];
    charts.forEach((c, i) => {
      const x = r.answers?.[i], g = x?.reading;
      if (!g) return void none.push(`${name(c)}: ${x?.error ?? (x && x.bars === 0 ? "no prices" : "no finished week with a HARSI candle yet")}`);
      rows.push({
        on: name(c), day: g.day, week: g.week, weekly_harsi: round(g.wHarsi, 4), weekly_candle: g.wGreen ? "green" : "red", daily_harsi: round(g.dHarsi, 4),
        long: side(g.long, "red_week_ago"), short: side(g.short, "green_week_ago"), ...(c.length === 1 ? chartUrl(d, c[0]) : {}),
      });
    });
    const setups = (k: "long" | "short") => rows.filter((x) => (x[k] as { setup: boolean }).setup).map((x) => x.on);
    return { ...(a.as_of ? { as_of: a.as_of } : {}), charts: rows.length, long_setups: setups("long"), short_setups: setups("short"), rows, ...(none.length ? { no_reading: none } : {}) };
  }));

  // ── Charts' saved charts (My Charts) ──

  tool("list_charts", {
    title: "Saved charts",
    description: "The charts saved on Charts (its My Charts menu), newest first: each one's name, ticker and bar size, what every pane plots, and the indicators on it. `ticker` keeps one name's charts, `search` a word of the name. A chart saved while the site was on another data source says which (`data_source`): the menu hides those until switched. save_chart makes one.",
    inputSchema: { ticker: z.string().max(40).optional(), search: z.string().max(80).optional(), limit: z.number().int().min(1).max(200).default(50) },
    annotations: { ...READ_ONLY, title: "Saved charts" },
  }, (async (a: { ticker?: string; search?: string; limit: number }) => {
    const all = (need(await api.get("/api/custom-charts"), "the saved charts") ?? []) as SavedChartRow[];
    const t = a.ticker ? upper(a.ticker) : "", q = (a.search ?? "").trim().toLowerCase();
    const rows = all.map(savedChartSummary).filter((c) => (!t || String(c.ticker ?? "").toUpperCase() === t) && (!q || String(c.name).toLowerCase().includes(q)));
    // Each with its link (lib/chartLinks `?chart=<id>`), which Charts opens as its My Charts menu opens one.
    const linked = rows.slice(0, a.limit).map((c) => ({ ...c, ...(d.origin && typeof c.id === "number" ? { open_it: chartLink(d.origin, c.id) } : {}) }));
    return { saved_charts: all.length, ...(rows.length < all.length ? { matching: rows.length } : {}), charts: linked, where: "Charts, the My Charts menu" };
  }));

  // A scan's own view on Charts (stock-alerts/viz/scan-charts), as a link: the view the Scanner's chart icon opens on a
  // result, built by the page's own scanChartSpec and carried whole in the link (lib/chartLinks `?scanview=`), which
  // Charts opens over its layout. Nothing is stored. Each chart is read once as the view reads it
  // (scanner-actions.getIndicatorSeries), so a test or a name the engine can't read is refused here, not on the page.
  tool("scan_view_link", {
    title: "A link to a scan's view on Charts",
    description: [
      "A link that opens a scan's own view on Charts for one name or a pair (A/B, A ÷ B): what the Scanner's chart icon opens on a result, one chart per timeframe the scan reads, on the alert engine's bars, with each test's answer on every bar. Nothing is saved: the link carries the view, and Back goes to the Scanner.",
      "The scan is `conditions` (engine tests, as screen takes them) joined by `logic` on `timeframe`, or `groups` of { timeframe, conditions, logic } joined by `group_logic`. `match_date` (YYYY-MM-DD) is the bar a look-back scan matched on, `lookback_bars` its look-back, `label` its name.",
      "Each chart is read once as the view reads it: a test the engine can't read, or a name it has no bars for, is refused.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(40),
      conditions: z.array(z.string().min(1).max(300)).max(30).optional(),
      logic: z.enum(["AND", "OR"]).default("AND"),
      timeframe: TF.default("daily"),
      groups: z.array(z.object({ timeframe: TF, conditions: z.array(z.string().min(1).max(300)).min(1).max(30), logic: z.enum(["AND", "OR"]).default("AND") }).strict()).min(1).max(4).optional(),
      group_logic: z.enum(["AND", "OR"]).default("AND"),
      lookback_bars: z.number().int().min(0).max(250).default(0),
      match_date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).optional(),
      label: z.string().max(80).optional(),
    },
    annotations: { ...READ_ONLY, title: "A link to a scan's view on Charts" },
  }, (async (a: {
    ticker: string; conditions?: string[]; logic: "AND" | "OR"; timeframe: keyof typeof SCAN_TF; groups?: { timeframe: keyof typeof SCAN_TF; conditions: string[]; logic: "AND" | "OR" }[];
    group_logic: "AND" | "OR"; lookback_bars: number; match_date?: string; label?: string;
  }, ctx: Ctx) => {
    if (!a.conditions?.length === !a.groups?.length) throw new Error("give `conditions` (one timeframe) or `groups` (several), one of the two");
    if (!d.origin) throw new Error("the site's address isn't known on this connection, so no link can be made");
    const pair = a.ticker.includes("/") ? parsePairTicker(a.ticker) : null;
    if (a.ticker.includes("/") && !pair) throw new Error(`"${a.ticker}" isn't a pair as A/B`);
    if (pair && (pair.a.startsWith("BASKET:") || pair.b.startsWith("BASKET:"))) throw new Error("a basket leg isn't taken here: the Scanner's pairs are two names");
    const legs = pair ? [pair.a, pair.b] : [upper(a.ticker.trim())];
    if (pair && pair.a === pair.b) throw new Error(`${pair.a}/${pair.b} is one name over itself`);
    // The Scanner's results are the alert price database's symbols, which the view reads.
    const { symbol } = await alertSymbols(api, legs, ctx);
    const missing = legs.filter((t) => !symbol.has(t));
    if (missing.length) throw new Error(`not in the alert price database: ${missing.join(", ")}`);
    // The scan as the Scanner's question holds one (viz/scan-alerts ScanQuestion), then the page's own view of it.
    const q = {
      timeframe: SCAN_TF[a.timeframe], mixed: !!a.groups, conditions: a.conditions ?? [], combinationLogic: a.logic,
      groups: (a.groups ?? []).map((g) => ({ timeframe: SCAN_TF[g.timeframe], conditions: g.conditions, logic: g.logic })),
      groupLogic: a.group_logic, lookbackDays: a.lookback_bars,
    };
    const spec = scanChartSpec(q as unknown as Parameters<typeof scanChartSpec>[0], {
      ticker: symbol.get(legs[0])!, ...(pair ? { ticker2: symbol.get(legs[1])!, isRatio: true } : {}), matchDate: a.match_date ?? null,
    }, { label: a.label ?? null });
    const param = encodeScanView(spec);
    if (param.length > SCAN_VIEW_MAX_CHARS) throw new Error(`the view is too long for a link (${param.length} characters, at most ${SCAN_VIEW_MAX_CHARS}): fewer or shorter tests`);
    const charts: Record<string, unknown>[] = [];
    for (const p of spec.panes) {
      const tf = SCAN_CHART_TF_NAME[p.tf];
      const r = await sa<{ error?: string; bars?: { time: string | null }[] }>(api, "scanner-actions", "getIndicatorSeries",
        [{ ticker: spec.ticker, ...(spec.ticker2 ? { ticker2: spec.ticker2 } : {}), timeframe: SCAN_CHART_TF_ENUM[p.tf], conditions: paneConditions(p), maxBars: 300 }], ctx);
      if (r.error) throw new Error(`${tf}: ${r.error}`);
      if (!r.bars?.length) throw new Error(`${tf}: no price history for ${spec.name}`);
      charts.push({ timeframe: tf.toLowerCase(), tests: paneConditions(p), newest_bar: r.bars[r.bars.length - 1].time?.slice(0, p.tf === "1h" ? 16 : 10) ?? null });
    }
    return {
      open_it: scanViewLink(d.origin, spec), name: spec.name, ...(spec.label ? { label: spec.label } : {}), charts,
      ...(spec.panes.length > 1 ? { group_logic: spec.groupLogic } : {}), ...(spec.matchDate ? { matched_on: spec.matchDate } : {}),
      saved: "nothing: the link carries the view",
    };
  }));

  tool("tags", {
    title: "Your tags and classification changes",
    description: [
      "The tags you keep on names (the Universe page's own columns) and the classifications you changed. Without arguments: each tag column with how many names carry it and its values, and how many names you reclassified.",
      "`column` (a column's name) lists the names carrying it, `value` only those with that value; `tickers` answers those names' tags and classification changes. A key is a workbook ticker, or the Global Universe's row id for a name off the workbook, which isn't always its price symbol.",
    ].join(" "),
    inputSchema: { column: z.string().max(40).optional(), value: z.string().max(80).optional(), tickers: z.array(z.string()).max(200).optional(), limit: z.number().int().min(1).max(2000).default(200) },
    annotations: { ...READ_ONLY, title: "Your tags and classification changes" },
  }, (async (a: { column?: string; value?: string; tickers?: string[]; limit: number }) => {
    // The store keeps a column's values under its id: values[column id][key] = value (server/routes.ts TagStore).
    const store = need(await api.get("/api/ticker-labels"), "the tags") as { columns?: { id: string; name: string }[]; values?: Record<string, Record<string, string>> };
    const over = (need(await api.get("/api/classification-overrides"), "the classification overrides")?.overrides ?? {}) as Record<string, Record<string, string>>;
    const columns = store.columns ?? [];
    const held = (id: string) => Object.entries(store.values?.[id] ?? {}).filter(([, v]) => typeof v === "string" && v !== "");
    const find = <T>(m: Record<string, T>, t: string): T | undefined => m[t] ?? m[upper(t)] ?? Object.entries(m).find(([k]) => upper(k) === upper(t))?.[1];
    if (a.tickers?.length) {
      return {
        names: Object.fromEntries(a.tickers.map((t) => [upper(t), {
          tags: Object.fromEntries(columns.map((c) => [c.name, find(Object.fromEntries(held(c.id)), t)] as const).filter(([, v]) => v !== undefined)),
          reclassified: find(over, t) ?? null,
        }])),
      };
    }
    if (a.column) {
      const col = columns.find((c) => same(c.name, a.column!)) ?? columns.find((c) => c.id === a.column);
      if (!col) throw new Error(`no tag column "${a.column}" (there are: ${columns.map((c) => c.name).join(", ") || "none"})`);
      const rows = held(col.id).filter(([, v]) => !a.value || same(v, a.value)).map(([key, value]) => ({ key, value }));
      return { column: col.name, ...(a.value ? { value: a.value } : {}), names: rows.length, shown: Math.min(rows.length, a.limit), rows: rows.slice(0, a.limit) };
    }
    return {
      columns: columns.map((c) => {
        const count = new Map<string, number>();
        for (const [, v] of held(c.id)) count.set(v, (count.get(v) ?? 0) + 1);
        const vals = [...count.entries()].sort((x, y) => y[1] - x[1]);
        return { column: c.name, names: vals.reduce((n, x) => n + x[1], 0), values: vals.slice(0, 40).map(([value, names]) => ({ value, names })), ...(vals.length > 40 ? { more_values: vals.length - 40 } : {}) };
      }),
      reclassified: { names: Object.keys(over).length, shown: Math.min(Object.keys(over).length, a.limit), rows: Object.entries(over).slice(0, a.limit).map(([key, to]) => ({ key, ...to })) },
    };
  }));

  tool("listings", {
    title: "The alert database's listings",
    description: [
      "What the alert price database lists, which is every name an alert, a screen or the Global Universe can read. `show: \"exchanges\"` (the default): each exchange with its listings, hours and whether it is open. `show: \"count\"`: how many listings pass the filters. `show: \"names\"`: those listings (symbol, name, exchange, country). `show: \"classes\"`: the RBICS values to filter by, each level narrowed by the levels chosen above it.",
      "Filters are exact names: `exchanges` (as `show: \"exchanges\"` spells them), `country` (a two-letter code or the country's name), `asset_type` (Stocks, ETFs or Futures), and the RBICS levels `economies`, `sectors`, `subsectors`, `industry_groups`, `industries`, `subindustries`. The symbols are the alert database's spellings.",
    ].join(" "),
    inputSchema: {
      show: z.enum(["exchanges", "count", "names", "classes"]).default("exchanges"), exchanges: z.array(z.string().max(40)).max(60).optional(), country: z.string().max(60).optional(),
      asset_type: z.enum(["Stocks", "ETFs", "Futures"]).optional(), economies: z.array(z.string().max(80)).max(40).optional(), sectors: z.array(z.string().max(80)).max(40).optional(),
      subsectors: z.array(z.string().max(80)).max(40).optional(), industry_groups: z.array(z.string().max(80)).max(40).optional(), industries: z.array(z.string().max(80)).max(40).optional(),
      subindustries: z.array(z.string().max(80)).max(40).optional(), limit: z.number().int().min(1).max(2000).default(200),
    },
    annotations: { ...READ_ONLY, title: "The alert database's listings" },
  }, (async (a: {
    show: "exchanges" | "count" | "names" | "classes"; exchanges?: string[]; country?: string; asset_type?: "Stocks" | "ETFs" | "Futures"; economies?: string[]; sectors?: string[];
    subsectors?: string[]; industry_groups?: string[]; industries?: string[]; subindustries?: string[]; limit: number;
  }, ctx: Ctx) => {
    if (a.show === "exchanges") {
      const h = await sa<{ rows: Record<string, any>[]; referenceEt: string }>(api, "scheduler-actions", "listExchangeHours", [], ctx);
      const rows = h.rows.filter((r) => !a.exchanges?.length || a.exchanges.some((e) => same(r.exchange, e)));
      return {
        exchanges: rows.length, listings: rows.reduce((n, r) => n + (r.stockCount ?? 0), 0),
        rows: rows.sort((x, y) => (y.stockCount ?? 0) - (x.stockCount ?? 0)).map((r) => ({
          exchange: r.exchange, name: r.displayName, listings: r.stockCount, time_zone: r.timezone, opens_local: r.openLocal, closes_local: r.closeLocal, open_now: !!r.isOpen,
          ...(r.isHoliday ? { holiday_today: true } : {}), ...(r.isHalfDay ? { early_close_local: r.earlyCloseLocal } : {}), ...(r.supported ? {} : { checked_by_alerts: false }),
        })),
      };
    }
    const industry = { economies: a.economies, sectors: a.sectors, subsectors: a.subsectors, industryGroups: a.industry_groups, industries: a.industries, subindustries: a.subindustries };
    const base = { ...(a.exchanges?.length ? { exchanges: a.exchanges } : {}), ...(a.country ? { country: a.country.trim() } : {}) };
    const filters = { ...base, ...(a.asset_type ? { assetType: a.asset_type } : {}), industry };
    if (a.show === "classes") {
      const o = await sa<Record<string, string[]> & { error?: string }>(api, "stock-database-actions", "getIndustryFilterOptions", [base, industry], ctx);
      if (o.error) throw new Error(`the alert engine: ${o.error}`);
      const cut = (xs: string[] | undefined) => ({ count: xs?.length ?? 0, values: (xs ?? []).slice(0, a.limit) });
      return { economies: cut(o.economies), sectors: cut(o.sectors), subsectors: cut(o.subsectors), industry_groups: cut(o.industryGroups), industries: cut(o.industries), subindustries: cut(o.subindustries) };
    }
    if (a.show === "count") {
      const c = await sa<{ count: number; error?: string }>(api, "stock-database-actions", "countSymbolsByFilters", [filters], ctx);
      if (c.error) throw new Error(`the alert engine: ${c.error}`);
      return { listings: c.count };
    }
    const s = await sa<{ symbols: { symbol: string; name: string; exchange: string; country: string }[]; error?: string }>(api, "stock-database-actions", "getSymbolsByFilters", [filters], ctx);
    if (s.error) throw new Error(`the alert engine: ${s.error}`);
    const cap = ctx.big ? Math.max(a.limit, 20000) : a.limit;
    return { listings: s.symbols.length, shown: Math.min(s.symbols.length, cap), rows: s.symbols.slice(0, cap) };
  }));

  tool("data_health", {
    title: "How fresh and whole the data is",
    description: [
      "The site's own checks of its data, in one answer: the workbook (its last upload day, the day prices were extended to, names left out); the outside sources (macro series overdue, short interest, earnings dates, dollar volume, the rate-sensitivity build); the series audit (names and series that stopped updating, the EV series held at the upload, macro calendars that need new dates); and the price check of Charts' bars against the alert database's (names that agree, differ by over 1%, or are flagged for units, scale, a step or a stop).",
      "`metric` lists the names where that series stopped, with each one's last day. `price_database`: the alert price database's bars as its Price Database page counts them (bars, names, first and last, by bar size). Read it before trusting a number that looks stale.",
      "`workbook_prices`: Data Management's \"Workbook names' prices\", whether each workbook name is drawn on FMP's bars or held on the workbook's, the held names with why and whether FMP's prices could be used (`passing_names` lists the names that pass, as its table does). `uploads`: its \"Data sources\", each workbook upload, how old, how many names, stale after 10 days.",
    ].join(" "),
    inputSchema: { metric: z.string().max(80).optional(), passing_names: z.boolean().default(false).describe("list the workbook names that pass the price check, as the panel's \"Show the names that pass\" table") },
    annotations: { ...READ_ONLY, title: "How fresh and whole the data is" },
  }, (async (a: { metric?: string; passing_names?: boolean }, ctx: Ctx) => {
    const wait = ctx.big ? JOB_CALL_MS : undefined;
    const audit = need(await api.get("/api/series-audit", wait), "the series audit") as Record<string, any>;
    const stale = (audit.staleSeries ?? {}) as Record<string, { ticker: string; lastDate: string }[]>;
    if (a.metric) {
      const m = Object.keys(stale).find((k) => same(k, a.metric!));
      return { metric: m ?? a.metric.trim(), data_through: audit.lastDate ?? null, stopped_for: m ? stale[m].length : 0, rows: m ? [...stale[m]].sort((x, y) => (x.lastDate < y.lastDate ? -1 : 1)).map((x) => ({ ticker: x.ticker, last_day: x.lastDate })) : [] };
    }
    const st = need(await api.get("/api/data/status"), "the data's status") as Record<string, any>;
    const src = need(await api.get("/api/source-health", wait), "the sources' health") as Record<string, any>;
    const px = need(await api.get("/api/price-sources"), "the price check") as { running?: unknown; report?: Record<string, any> | null };
    const byNames = Object.entries(stale).map(([metric, rows]) => ({ metric, names: rows.length })).sort((x, y) => y.names - x.names);
    // The Price Database page's cards (DatabaseStatsCards): hourly times are moments, the rest bar days. The alert stack
    // being down is said here, not a reason to answer nothing about the rest; an answer with no counts says so.
    const priceDatabase = async () => {
      try {
        const db = await sa<DatabaseStatsData>(api, "price-database-actions", "getDatabaseStats", [], ctx);
        const size = (k: "hourly" | "daily" | "weekly" | "monthly") => ({ bars: db[`${k}Records`], names: db[`${k}Tickers`], first: db[`${k}Min`], last: db[`${k}Max`] });
        const out = { hourly: size("hourly"), daily: size("daily"), weekly: size("weekly"), monthly: size("monthly") };
        return Object.values(out).every((x) => !x.bars && x.first == null) ? { ...out, note: "the database answered no counts" } : out;
      } catch (e) {
        return { error: String((e as Error)?.message ?? e) };
      }
    };
    // Data Management's "Workbook names' prices" panel, read by its own rules (lib/workbookPricesView): its route not
    // answering is said there.
    const workbookPrices = async () => {
      const r = await api.get("/api/workbook-prices");
      if (!r.ok) return { error: r.body?.error ?? `the site answered ${r.status}` };
      const w = r.body as WorkbookPricesAnswer;
      const head = { switch: w.on ? "on" : "off", ...(w.on ? { since: w.at } : {}), last_run: w.lastRun ? { at: w.lastRun.at, ok: w.lastRun.ok, said: w.lastRun.message } : null };
      if (!w.workbook) return { ...head, note: "No check yet: it runs with the daily price update." };
      const wb = w.workbook;
      const { names, held, onStore } = workbookPriceNames(wb);
      return {
        ...head, checked_at: wb.checkedAt,
        ...(wb.synced ? {} : { note: "The copy of the price database hasn't synced yet, so nothing was checked." }),
        names: names.length, pass: onStore.length, held: held.length,
        ...(w.on ? { on_fmp_prices: wb.rebuilt, workbook_days_set_to_fmp: wb.days, days_kept_no_fmp_bar: wb.kept } : {}),
        held_names: held.map(([t, x]) => ({
          name: t, ...(x.symbol && x.symbol !== t ? { symbol: x.symbol } : {}), why: x.why ?? [],
          decision: x.decision ? decisionLabel(x) : null, ...(x.decision === "workbook" && w.decisions[t]?.at ? { decided_at: w.decisions[t].at } : {}),
          fmp_prices_possible: !lasting(x),
        })),
        ...(a.passing_names ? {
          passing: onStore.map(([t, x]) => ({
            name: t, symbol: x.symbol, days_compared: x.shared, largest_difference: x.worst ? { pct: x.worst.pct, on: x.worst.date } : null, units: unitsLabel(x.factor),
            ...(x.level ? { step: { on: x.level.date, workbook_level_before: round(x.level.before, 3), after: round(x.level.after, 3) } } : {}),
            drawn_on: drawnOnLabel(x, w.on),
          })),
        } : {}),
      };
    };
    // Its "Data sources": each workbook upload, newest first as the route sorts them (lib/uploadsView's rules).
    const uploads = async () => {
      const r = await api.get("/api/data/sources");
      if (!r.ok) return { error: r.body?.error ?? `the site answered ${r.status}` };
      const sources = (r.body?.sources ?? {}) as Record<string, { uploadedAt: string }>;
      const books = (r.body?.workbooks ?? []) as { name: string; uploadedAt: string; tickers: string[]; totalSize: number }[];
      const now = Date.now();
      return {
        workbooks: books.length, stale_after_days: STALE_DAYS,
        names_stale: Object.values(sources).filter((x) => isStale(x.uploadedAt, now)).length,
        rows: books.slice(0, 50).map((b) => ({ workbook: b.name, uploaded_at: b.uploadedAt, days_old: daysAgo(b.uploadedAt, now), stale: isStale(b.uploadedAt, now), names: b.tickers.length, size: formatBytes(b.totalSize) })),
      };
    };
    const si = src.finraShortInterest, c = px.report?.counts;
    return {
      workbook: {
        data_mode: st.mode, names: st.tickers, data_through: st.lastDate, last_upload_day: st.workbookLastDate, prices_extended_through: st.pricesExtendedThrough ?? null,
        names_extended: st.pricesExtendedNames ?? null, names_not_extended: st.pricesSkippedNames ?? null, last_updated: st.lastUpdated ?? null,
      },
      sources: {
        checked_at: src.checkedAt,
        macro: src.fred ? { series: src.fred.series, current: src.fred.ok, overdue: src.fred.overdue ?? [] } : null,
        rate_sensitivity: src.yieldCorr ? { through: src.yieldCorr.endDate ?? null, names: src.yieldCorr.tickers ?? null, building: !!src.yieldCorr.building } : null,
        dollar_volume: src.adv ? { names: src.adv.entries, stale: src.adv.stale, newest: src.adv.newestAsOf ?? null, last_error: src.adv.nightly?.lastError ?? null } : null,
        earnings_dates: src.earnings ? { cache_age_hours: src.earnings.cacheAgeHours ?? null, upcoming: src.earnings.upcoming ?? null } : null,
        short_interest: si ? { latest_settlement: si.latestSettlement ?? null, names: si.names, covered: si.covered, last_run: si.lastRun ? { at: si.lastRun.at, ok: !!si.lastRun.ok, said: si.lastRun.message } : null, ...(si.lastError ? { last_error: si.lastError } : {}) } : null,
        weekend_bars_dropped: src.weekendBars?.dropped ?? null,
      },
      series: {
        audited_at: audit.generatedAt, names_stopped: audit.staleTickers ?? [],
        series_stopped: { series: byNames.length, shown: Math.min(byNames.length, 25), rows: byNames.slice(0, 25) },
        ev_held_at: audit.heldEv ? { day: audit.heldEv.asOf, series: audit.heldEv.metrics } : null,
        ...(audit.derivedMissing?.length ? { derived_missing_sources: audit.derivedMissing } : {}),
        ...(audit.unclassifiedPriceLike?.length ? { price_like_without_a_rule: audit.unclassifiedPriceLike } : {}),
        macro_calendars_needing_dates: ((audit.macroCalendar ?? []) as { type: string; lastScheduled: string; needsUpdate: boolean }[]).filter((x) => x.needsUpdate).map((x) => ({ calendar: x.type, last_date_held: x.lastScheduled })),
        new_since_last_audit: audit.newSinceLast ?? null,
      },
      price_check: px.report ? {
        ran_at: px.report.ranAt, running: !!px.running, names: c?.names, on_workbook_prices: c?.workbook, on_store_prices: c?.store, agree: c?.agree, differ_over_1pct: c?.over1, flagged: c?.flagged,
        flags: c?.flags ?? null, in_alert_database_only: c?.alertOnly, no_shared_days: c?.noOverlap,
        with_an_issue: ((px.report.rows ?? []) as Record<string, any>[]).slice(0, 50).map((r) => ({ ticker: r.ticker, prices: r.charts, shared_days: r.shared, days_over_1pct: r.over1, worst: r.worst ?? null })),
      } : { note: "no price check has run yet" },
      price_database: await priceDatabase(),
      workbook_prices: await workbookPrices(),
      uploads: await uploads(),
    };
  }));

}

// ─── The tools that change something: only for a connection that was allowed to (WRITE_SCOPE) ────────────────────

export function siteWriteTools(k: Kit): void {
  const { tool, d, api, sa, need, upper, okTicker, seg, alertSymbols, workbook, chartUrl, JOB_CALL_MS, TF, SCAN_TF } = k;
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;
  type Alert = Record<string, any> & { alertId: string; name: string; ticker: string; ticker1: string; ticker2: string; isRatio: boolean; timeframe: string };
  const on = (a: Alert) => (a.isRatio ? `${a.ticker1}/${a.ticker2}` : a.ticker);
  /** A flat alert's tests (`{ condition_1: { conditions: [...] } }`, as the site's dialogs save them), or null. */
  const flat = (a: Alert): string[] | null => {
    const c = a.conditions as Record<string, { conditions?: unknown }> | null | undefined;
    const keys = Object.keys(c ?? {}), list = c?.condition_1?.conditions;
    return keys.length === 1 && Array.isArray(list) && list.every((x) => typeof x === "string") ? (list as string[]) : null;
  };
  const filled = (v: unknown) => !!v && typeof v === "object" && Object.keys(v as object).length > 0;
  /** The engine reads these tests on at least one of the names, or says why not: a test it can't read never saves. */
  const readable = async (names: string[], conditions: string[], logic: string, timeframe: string): Promise<void> => {
    const r = await sa<{ checked: number; unchecked: { ticker: string; reason: string }[] }>(api, "alert-scan-actions", "scanTickers", [{ tickers: names.slice(0, 5), timeframe, conditions, logic, lookbackBars: 0 }]);
    if (!r.checked) throw new Error(`the alert engine couldn't read these tests (tried on ${names.slice(0, 5).join(", ")}): ${r.unchecked[0]?.reason ?? "no answer"}`);
  };
  /** The same for a ratio alert, on the pair itself: what a leg alone reads isn't what the pair reads (a valuation on a
   *  pair needs both legs to carry the series). */
  const readableOnPair = async (pair: { ticker1: string; ticker2: string }, conditions: string[], logic: string, timeframe: string): Promise<void> => {
    const r = await pairScan(sa, api, [pair], conditions, logic, timeframe);
    if (!r.checked) throw new Error(`the alert engine couldn't read these tests on ${pair.ticker1}/${pair.ticker2}: ${r.unchecked[0]?.reason ?? "no answer"}`);
  };

  tool("edit_alert", {
    title: "Edit an alert",
    description: [
      "Change one saved alert (its id from list_alerts): its name, its timeframe, whether it fires only when its tests start passing, and, for an alert with one flat list of tests, the tests and their AND/OR. What isn't given stays as it is; the stock or pair can't be changed (delete it and create another).",
      "`once_a_day`: an alert fires at most once a day; false lets an hourly alert fire on every hourly candle its tests pass on (the edit page's \"At most once a day\" box, unticked).",
      "New tests are engine comparisons, as screen takes them, and are read by the engine first: one it can't read is refused. An alert built from timeframe groups keeps its tests (edit those on the site).",
      "An edit leaves a paused alert paused: pause_alerts pauses and resumes. Say what will change before calling this.",
    ].join(" "),
    inputSchema: {
      alert_id: z.string().min(1).max(80),
      name: z.string().min(1).max(200).optional(),
      timeframe: TF.optional(),
      only_when_it_changes: z.boolean().optional(),
      once_a_day: z.boolean().optional(),
      conditions: z.array(z.string().min(1).max(300)).min(1).max(30).optional(),
      logic: z.enum(["AND", "OR"]).optional(),
    },
    annotations: { ...CHANGES, title: "Edit an alert" },
  }, (async (a: { alert_id: string; name?: string; timeframe?: "hourly" | "daily" | "weekly" | "monthly"; only_when_it_changes?: boolean; once_a_day?: boolean; conditions?: string[]; logic?: "AND" | "OR" }) => {
    const old = await sa<Alert | null>(api, "alert-actions", "getAlert", [a.alert_id.trim()]);
    if (!old) throw new Error(`no alert ${a.alert_id}: take the id from list_alerts`);
    const tests = flat(old), grouped = filled(old.mixedTimeframeParams) || filled(old.multiTimeframeParams);
    const changed: string[] = [];
    // UpdateAlert replaces the whole alert, so everything it holds goes back as loaded (the site's edit page does the same).
    const next: Record<string, unknown> = {
      alertId: old.alertId, name: old.name, stockName: old.stockName, ticker: old.ticker, ticker1: old.ticker1, ticker2: old.ticker2, combinationLogic: old.combinationLogic,
      timeframe: old.timeframe, exchange: old.exchange, country: old.country, ratio: old.ratio, isRatio: old.isRatio,
      conditions: old.conditions, multiTimeframeParams: old.multiTimeframeParams, mixedTimeframeParams: old.mixedTimeframeParams, rawPayload: old.rawPayload,
    };
    if (a.name !== undefined && a.name.trim() !== old.name) { next.name = a.name.trim(); changed.push("name"); }
    if (a.only_when_it_changes !== undefined && a.only_when_it_changes !== !!old.triggerOnChange) { next.triggerOnChange = a.only_when_it_changes; changed.push("only_when_it_changes"); }
    const timeframe = a.timeframe ? SCAN_TF[a.timeframe] : scanTf(old.timeframe);
    if (a.timeframe && timeframe !== scanTf(old.timeframe)) {
      if (grouped) throw new Error("this alert is built from timeframe groups: its timeframe and tests are edited on the site");
      next.timeframe = timeframe; changed.push("timeframe");
    }
    // The edit page's "At most once a day" box: only an hourly alert can untick it, and one moved off hourly gets the cap back.
    if (a.once_a_day === false && !isHourlyTimeframe(timeframe)) throw new Error("only an hourly alert can fire more than once a day: every other timeframe has one bar a day at most");
    const repeat = a.once_a_day !== undefined ? !a.once_a_day : !!old.repeatWithinDay && isHourlyTimeframe(timeframe);
    if (repeat !== !!old.repeatWithinDay) { next.repeatWithinDay = repeat; if (a.once_a_day !== undefined) changed.push("once_a_day"); }
    const logic = a.logic ?? (String(old.combinationLogic).toUpperCase() === "OR" ? "OR" : "AND");
    const newTests = a.conditions?.map((c) => c.trim());
    const testsChange = !!newTests && JSON.stringify(newTests) !== JSON.stringify(tests), logicChange = !!a.logic && a.logic !== String(old.combinationLogic).toUpperCase();
    if (testsChange || logicChange) {
      if (grouped || !tests) throw new Error("this alert's tests aren't one flat list (it is built from timeframe groups, or an older kind): edit them on the site");
      next.conditions = { condition_1: { conditions: newTests ?? tests, combination_logic: logic } };
      next.combinationLogic = logic;
      if (testsChange) changed.push("conditions");
      if (logicChange) changed.push("logic");
    }
    if (!changed.length) throw new Error("nothing to change: what was given is what the alert already holds");
    // New tests, or the same ones on other bars: the engine reads them on the alert's own stock, or its pair, first.
    if ((testsChange || changed.includes("timeframe")) && (newTests ?? tests)) {
      if (old.isRatio) await readableOnPair({ ticker1: old.ticker1, ticker2: old.ticker2 }, newTests ?? tests!, logic, timeframe);
      else await readable([old.ticker], newTests ?? tests!, logic, timeframe);
    }
    const saved = await sa<Alert | null>(api, "alert-actions", "updateAlert", [next]);
    if (!saved) throw new Error("the alert service didn't answer with the saved alert");
    return { changed, alert: { id: saved.alertId, name: saved.name, on: on(saved), timeframe: saved.timeframe, logic: saved.combinationLogic || undefined, conditions: flat(saved) ?? saved.conditions, only_when_it_changes: !!saved.triggerOnChange, ...(saved.repeatWithinDay ? { once_a_day: false } : {}) } };
  }), true);

  tool("delete_alerts", {
    title: "Delete alerts",
    description: "Delete saved alerts for good, by id (from list_alerts), up to 50 a call. The site has no undo and no trash: a deleted alert stops being checked and has to be created again. Its past fires stay in the Inbox and in Signal Performance. Call this only when the person asked for these alerts to be deleted, and name them to the person first. Answers the alerts it deleted.",
    inputSchema: { alert_ids: z.array(z.string().min(1).max(80)).min(1).max(50) },
    annotations: { ...DELETES, title: "Delete alerts" },
  }, (async ({ alert_ids }: { alert_ids: string[] }) => {
    const ids = [...new Set(alert_ids.map((x) => x.trim()).filter(Boolean))];
    const found: Alert[] = [], unknown: string[] = [];
    for (const id of ids) {
      const a = await sa<Alert | null>(api, "alert-actions", "getAlert", [id]);
      if (a) found.push(a);
      else unknown.push(id);
    }
    if (!found.length) throw new Error(`none of these is an alert's id: ${unknown.join(", ")} (list_alerts has the ids)`);
    const deleted = await sa<number>(api, "alert-actions", "bulkDeleteAlerts", [found.map((a) => a.alertId)]);
    return { deleted, alerts: found.map((a) => ({ id: a.alertId, name: a.name, on: on(a), timeframe: a.timeframe })), ...(unknown.length ? { not_found: unknown } : {}) };
  }), true);

  tool("pause_alerts", {
    title: "Pause or resume alerts",
    description: [
      "Pause saved alerts, or resume them, by id (from list_alerts), up to 50 a call. A paused alert is kept as it is, with its history, and isn't checked: nothing fires, nothing goes to Discord or the Inbox, until it is resumed. Resumed, it is checked again from its timeframe's next run.",
      "`paused: false` resumes. An alert already in that state is left alone and named. Name the alerts to the person before pausing or resuming them.",
    ].join(" "),
    inputSchema: { alert_ids: z.array(z.string().min(1).max(80)).min(1).max(50), paused: z.boolean().default(true) },
    annotations: { ...CHANGES, title: "Pause or resume alerts" },
  }, (async ({ alert_ids, paused }: { alert_ids: string[]; paused: boolean }) => {
    const ids = [...new Set(alert_ids.map((x) => x.trim()).filter(Boolean))];
    const found: Alert[] = [], unknown: string[] = [];
    for (const id of ids) {
      const a = await sa<Alert | null>(api, "alert-actions", "getAlert", [id]);
      if (a) found.push(a);
      else unknown.push(id);
    }
    if (!found.length) throw new Error(`none of these is an alert's id: ${unknown.join(", ")} (list_alerts has the ids)`);
    const row = (a: Alert) => ({ id: a.alertId, name: a.name, on: on(a), timeframe: a.timeframe });
    const change = found.filter((a) => !!a.paused !== paused), already = found.filter((a) => !!a.paused === paused);
    // The Alerts page's own call (alert-actions setAlertsPaused): the ids and the state, nothing of the alert itself.
    const r = change.length ? await sa<{ changed: number; notFound: string[] }>(api, "alert-actions", "setAlertsPaused", [change.map((a) => a.alertId), paused]) : { changed: 0, notFound: [] };
    const gone = new Set(r.notFound);
    return {
      [paused ? "paused" : "resumed"]: r.changed, alerts: change.filter((a) => !gone.has(a.alertId)).map(row),
      ...(already.length ? { [paused ? "already_paused" : "already_running"]: already.map(row) } : {}),
      ...(unknown.length || gone.size ? { not_found: [...unknown, ...gone] } : {}),
      ...(paused ? {} : { note: "each is checked again from its timeframe's next run" }),
    };
  }), true);

  tool("save_nightly_scan", {
    title: "Save a nightly scan",
    description: [
      "Save a scan that the site runs every night after the close, as the Scanner's own \"Create alerts…\" does: one saved scan over a list, which posts the names (or pairs) that newly pass to the Inbox, never to Discord. Use it for a list too long for one alert each.",
      "Tests are engine comparisons, as screen takes them, and are read by the engine first. The list is `tickers`, a saved `basket` (as its names are today) or `pairs`; names the alert price database doesn't hold are left out and named.",
      "A scan that reads a workbook valuation (`valuation(key='…')`) keeps only the names or pairs the engine could check it on, as the Scanner's own dialog does, and names the rest with why. On a pair it is the first leg's valuation ÷ the second's (a relative multiple, so 0.9 is 10% cheaper), read only where both legs carry the series.",
      "Its first run only notes who passes already. It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(120),
      conditions: z.array(z.string().min(1).max(300)).min(1).max(30),
      logic: z.enum(["AND", "OR"]).default("AND"),
      timeframe: TF.default("daily"),
      lookback_bars: z.number().int().min(0).max(100).default(0).describe("Also passes when the tests held on any of this many bars before the newest."),
      tickers: z.array(z.string()).max(2000).optional(),
      basket: z.string().max(120).optional(),
      pairs: z.array(z.tuple([z.string(), z.string()])).max(2000).optional(),
      every_run: z.boolean().default(false).describe("Post every passing name every night, not only the newly passing ones."),
    },
    annotations: { ...CHANGES, title: "Save a nightly scan" },
  }, (async (a: { name: string; conditions: string[]; logic: "AND" | "OR"; timeframe: "hourly" | "daily" | "weekly" | "monthly"; lookback_bars: number; tickers?: string[]; basket?: string; pairs?: [string, string][]; every_run: boolean }) => {
    const name = a.name.trim(), conditions = a.conditions.map((c) => c.trim()), timeframe = SCAN_TF[a.timeframe];
    if ([a.tickers?.length, a.basket, a.pairs?.length].filter(Boolean).length !== 1) throw new Error("give one of tickers, basket or pairs");
    const existing: Record<string, any>[] = need(await api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === NIGHTLY_SCAN.screenId && same(String(x.name), name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly scan of this name exists: pick another name, or delete that one first" };
    const singles = a.pairs?.length ? [] : [...new Set((a.tickers?.length ? a.tickers.map(upper) : (await k.basket(api, a.basket!)).tickers).filter(okTicker))];
    const legs = (a.pairs ?? []).map(([x, y]) => [upper(x), upper(y)] as [string, string]).filter(([x, y]) => okTicker(x) && okTicker(y) && x !== y);
    if (!singles.length && !legs.length) throw new Error("no usable name or pair in the list");
    const { symbol } = await alertSymbols(api, [...new Set([...singles, ...legs.flat()])]);
    const missing = [...new Set([...singles, ...legs.flat()])].filter((t) => !symbol.has(t));
    const tickers = [...new Set(singles.filter((t) => symbol.has(t)).map((t) => symbol.get(t)!))];
    const seen = new Set<string>();
    const pairs = legs.filter(([x, y]) => symbol.has(x) && symbol.has(y)).map(([x, y]) => ({ ticker1: symbol.get(x)!, ticker2: symbol.get(y)! })).filter((p) => !seen.has(`${p.ticker1}/${p.ticker2}`) && !!seen.add(`${p.ticker1}/${p.ticker2}`));
    if (!tickers.length && !pairs.length) throw new Error(`none of these is in the alert price database: ${missing.slice(0, 20).join(", ")}`);
    const valuation = readsValuation(conditions);
    // Asked by the site's own tickers, which the scan turns into alert symbols itself. A valuation on pairs is read
    // on the pairs themselves below: a first leg alone would say nothing of the second.
    const held = singles.filter((t) => symbol.has(t));
    if (!(valuation && pairs.length)) await readable(legs.length ? [...new Set(legs.filter(([x, y]) => symbol.has(x) && symbol.has(y)).map(([x]) => x))] : held, conditions, a.logic, timeframe);
    // A valuation scan: the names it couldn't be checked on would read no data every night, so they are left out
    // (viz/scan-alerts.ts withoutUnchecked, which the Scanner's dialog applies before it saves).
    const unchecked = valuation ? await uncheckedNames(sa, api, held, conditions, a.logic, timeframe) : [];
    if (unchecked.length) {
      const out = new Set(unchecked.map((u) => symbol.get(upper(u.ticker))).filter(Boolean));
      for (let i = tickers.length - 1; i >= 0; i--) if (out.has(tickers[i])) tickers.splice(i, 1);
      if (!tickers.length) throw new Error(`the alert engine couldn't check this valuation on any of the names: ${unchecked[0].reason}`);
    }
    // The same for pairs (the Scanner's pairs mode), named back in the site's tickers.
    const pairsOut = valuation && pairs.length ? await pairScan(sa, api, pairs, conditions, a.logic, timeframe) : null;
    const asGiven = new Map(legs.map(([x, y]) => [`${symbol.get(x)}/${symbol.get(y)}`, `${x}/${y}`]));
    if (pairsOut) {
      const out = new Set(pairsOut.unchecked.map((u) => `${u.ticker}/${u.ticker2}`));
      for (let i = pairs.length - 1; i >= 0; i--) if (out.has(`${pairs[i].ticker1}/${pairs[i].ticker2}`)) pairs.splice(i, 1);
      if (!pairs.length || !pairsOut.checked) throw new Error(`the alert engine couldn't check this valuation on any of the pairs: ${pairsOut.unchecked[0]?.reason ?? "no answer"}`);
    }
    const leftOut = [
      ...unchecked.map((u) => `${u.ticker}: ${u.reason}`),
      ...(pairsOut?.unchecked ?? []).map((u) => `${asGiven.get(`${u.ticker}/${u.ticker2}`) ?? `${u.ticker}/${u.ticker2}`}: ${u.reason}`),
    ];
    // What the Scanner's dialog saves (viz/scan-alerts.ts scanAlertSpec, scan-alert-reopen.tsx ScanAlertConfig): the
    // scan the nightly run repeats, and the Scanner's settings so the Inbox card reopens it there.
    const question = { timeframe, mixed: false, conditions, combinationLogic: a.logic, groups: [{ timeframe, conditions, logic: a.logic }], groupLogic: "AND", lookbackDays: a.lookback_bars };
    const groupNames = [...new Set(pairs.flatMap((p) => [p.ticker1, p.ticker2]))];
    const editor = {
      conditions, combinationLogic: a.logic, timeframe, enableMixedTimeframe: false, timeframeGroups: [], interGroupLogic: "AND", filters: NO_SCAN_FILTERS, portfolioId: "All",
      lookbackDays: a.lookback_bars, pairMode: pairs.length > 0, pairSource: "group", ratioGroupTickers: groupNames.join(", "), universeSource: "symbols", symbolList: tickers.join(", "),
    };
    const made = need(await api.post("/api/alerts", {
      name, ...NIGHTLY_SCAN, config: { label: name, editor }, mode: a.every_run ? "every" : "new",
      spec: { v: 1, label: name, question, universe: pairs.length ? { kind: "pairs", pairs } : { kind: "symbols", tickers } },
    }), "saving the nightly scan")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved scan");
    return {
      saved: true, id: made.id, name: made.name, scans: pairs.length ? { pairs: pairs.length } : { names: tickers.length },
      ...(missing.length ? { not_in_alert_database: missing } : {}),
      ...(leftOut.length ? { left_out_unchecked: leftOut } : {}),
      runs: "every night after the close; the first run only notes who passes already",
      ...(pairs.length ? { on_the_scanner: "its card reopens the Scanner with these legs as one ratio group (every pair among them); the nightly run keeps to the pairs given" } : {}),
    };
  }), true);

  tool("set_nightly_scan", {
    title: "Switch a nightly screen off or on",
    description: "Pause or resume one of the site's Nightly Screens (its id from list_nightly_scans), or rename it: a screen that is off isn't run and posts nothing until it is switched on again, and keeps its history. This is the site's pause: single alerts have none.",
    inputSchema: { id: z.number().int().min(1), on: z.boolean().optional(), name: z.string().min(1).max(120).optional() },
    annotations: { ...CHANGES, title: "Switch a nightly screen off or on" },
  }, (async ({ id, on: enabled, name }: { id: number; on?: boolean; name?: string }) => {
    if (enabled === undefined && name === undefined) throw new Error("give `on` (true or false) or a new `name`");
    const r = await api.post(`/api/alerts/${id}/update`, { ...(enabled === undefined ? {} : { enabled }), ...(name === undefined ? {} : { name: name.trim() }) });
    if (r.status === 404) throw new Error(`no nightly screen ${id}: list_nightly_scans has the ids`);
    const a = need(r, "the nightly screen").alert as Record<string, any>;
    return { id: a.id, name: a.name, screen: a.screenId, on: !!a.enabled };
  }), true);

  tool("delete_nightly_scan", {
    title: "Delete a nightly screen",
    description: "Delete one of the site's Nightly Screens for good (its id from list_nightly_scans), with its run history and the hits it found. There is no undo: to stop it for a while, switch it off with set_nightly_scan instead. Call this only when the person asked for it to be deleted.",
    inputSchema: { id: z.number().int().min(1) },
    annotations: { ...DELETES, title: "Delete a nightly screen" },
  }, (async ({ id }: { id: number }) => {
    const list: Record<string, any>[] = need(await api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const hit = list.find((x) => x.id === id);
    if (!hit) throw new Error(`no nightly screen ${id}: list_nightly_scans has the ids`);
    need(await api.post(`/api/alerts/${id}/delete`, {}), "deleting the nightly screen");
    return { deleted: { id: hit.id, name: hit.name, screen: hit.screenId } };
  }), true);

  tool("run_now", {
    title: "Run a job now",
    description: [
      "Start one of the site's own scheduled jobs now, as its page's \"Run now\" button does, and answer at once: the job goes on in the background and its own tool reads the result a few minutes later.",
      "`what`: daily_ranks (one list by `name`: daily_ranks reads it), nightly_screens (every screen that is on, or one by `name` or id: new names post to the Inbox, and to the phone, as at night; list_nightly_scans reads it), direction_ranks (a `group` as direction_ranks takes it, kept up to date from then on), chart_says (every name's reading: chart_says), setups_log (logs any month-end that is due) or vs_models (Weekly Ranks' model comparison).",
      "Nothing here changes a list, an alert or a setting: it only brings a result forward. One run of a kind at a time: `started: false` means one is already running.",
    ].join(" "),
    inputSchema: {
      what: z.enum(["daily_ranks", "nightly_screens", "direction_ranks", "chart_says", "setups_log", "vs_models"]),
      name: z.string().max(120).optional().describe("The Daily Ranks list, or the nightly screen (its name or id)."),
      group: z.string().max(160).optional().describe("direction_ranks only: alerts, workbook, book:all, basket:<name>, portfolio:<name>, daily:<list>."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: "Run a job now" },
  }, (async (a: { what: "daily_ranks" | "nightly_screens" | "direction_ranks" | "chart_says" | "setups_log" | "vs_models"; name?: string; group?: string }, ctx: Ctx) => {
    const want = a.name?.trim() ?? "";
    if (a.what === "daily_ranks") {
      const setups: { id: number; name: string; enabled?: boolean }[] = need(await api.get("/api/daily-ranks"), "Daily Ranks")?.setups ?? [];
      if (!want) throw new Error(`which Daily Ranks list? give its \`name\` (there are: ${listed(setups)})`);
      const s = setups.find((x) => same(x.name, want));
      if (!s) throw new Error(`no Daily Ranks list "${want}" (there are: ${listed(setups)})`);
      const r = need(await api.post(`/api/daily-ranks/setups/${s.id}/run`, {}), "starting the run");
      return { what: a.what, list: s.name, started: !!r.started, running_now: r.state?.running ?? null, queued: r.state?.queued ?? [], read_it_with: "daily_ranks", note: "a list made tonight by the scheduled run is never replaced by this one" };
    }
    if (a.what === "nightly_screens") {
      const screens: { id: number; name: string; enabled: boolean; screenId: string }[] = need(await api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
      const one = want ? screens.find((x) => String(x.id) === want || same(String(x.name), want)) : undefined;
      if (want && !one) throw new Error(`no nightly screen "${want}" (there are: ${listed(screens)})`);
      if (!want && !screens.some((x) => x.enabled)) return { what: a.what, started: false, note: "no nightly screen is switched on" };
      const r = need(await api.post("/api/alerts/run", one ? { ids: [one.id] } : {}), "starting the run");
      return {
        what: a.what, ...(one ? { screen: { id: one.id, name: one.name } } : { screens: screens.filter((x) => x.enabled).length }), started: !!r.started,
        ...(r.message ? { note: r.message } : !r.started ? { note: "a run is already going" } : {}), read_it_with: "list_nightly_scans, then alert_inbox for what it posted",
      };
    }
    if (a.what === "direction_ranks") {
      const group = a.group?.trim() || "alerts", key = await directionKeyOf(k, group, ctx);
      // The page sends the group's name with its key; an empty one keeps the name the group already has.
      const v = await sa<{ label: string; running: boolean; queued: boolean; last: { at: string; ok: boolean; status: string } | null; nextAt: string | null }>(api, "direction-actions", "followDirectionRanks", [key, directionLabel(group), true], ctx);
      return { what: a.what, group: key, label: v.label, started: v.running || v.queued, running: v.running, queued: v.queued, last_run: v.last, read_it_with: "direction_ranks" };
    }
    const path = a.what === "chart_says" ? "/api/abs-direction/run" : a.what === "setups_log" ? "/api/setups-log/run" : "/api/vs-models/run";
    const r = need(await api.post(path, {}), "starting the run");
    return {
      what: a.what, started: !!r.started, ...(r.started ? {} : { note: "a run is already going" }),
      read_it_with: a.what === "chart_says" ? "chart_says" : a.what === "setups_log" ? "api_get /api/setups-log" : "api_get /api/vs-models/state",
    };
  }), true);

  /** Tickers the site can chart: a workbook name, or one its symbol search knows by exactly that symbol. */
  const chartable = async (tickers: string[]): Promise<{ ok: string[]; unknown: string[] }> => {
    const have = new Set((await workbook(api)).map((n) => upper(n.ticker)));
    const ok: string[] = [], unknown: string[] = [];
    for (const t of tickers) {
      if (have.has(t)) { ok.push(t); continue; }
      const hits: { symbol: string }[] = (await api.get(`/api/yahoo-search?q=${encodeURIComponent(t)}`)).body?.results ?? [];
      (hits.some((h) => upper(String(h.symbol)) === t) ? ok : unknown).push(t);
    }
    return { ok, unknown };
  };

  tool("edit_list", {
    title: "Add or remove names",
    description: [
      "Add names to, or remove names from, the Long/Short Book or a saved list. `where`: book, or list with the list's `name` (saved_lists has them). Up to 50 names each way a call.",
      "A saved list is the site's one list for both apps: a basket on the research pages and a portfolio in the alert app, which gets its copy within seconds. `basket` means the same as `list`. `portfolio` is for a name in saved_lists' `portfolios_not_imported`, the alert app's own; a portfolio that has become a list is edited as that list. A list's pairs aren't changed here.",
      "The Book: `side` (long or short) for the names added, with an optional `size_pct` and `note`; adding a name already on that side updates its size or note; a name on the other side isn't moved. Its change log records the edit as the page's own would.",
      "A name the site can't find isn't added and is named in the answer. Removing a name from a list deletes no alert. Say what will change before calling this.",
    ].join(" "),
    inputSchema: {
      where: z.enum(["book", "list", "basket", "portfolio"]),
      name: z.string().max(120).optional(),
      add: z.array(z.string()).max(50).default([]),
      remove: z.array(z.string()).max(50).default([]),
      side: z.enum(["long", "short"]).optional(),
      size_pct: z.number().min(0).max(1000).nullable().optional(),
      note: z.string().max(500).optional(),
    },
    annotations: { ...CHANGES, title: "Add or remove names" },
  }, (async (a: { where: "book" | "list" | "basket" | "portfolio"; name?: string; add: string[]; remove: string[]; side?: "long" | "short"; size_pct?: number | null; note?: string }) => {
    const add = [...new Set(a.add.map(upper).filter(okTicker))], remove = [...new Set(a.remove.map(upper).filter(okTicker))];
    if (!add.length && !remove.length) throw new Error("nothing to do: give names to add or to remove");
    const both = add.filter((t) => remove.includes(t));
    if (both.length) throw new Error(`${both.join(", ")}: asked to be both added and removed`);

    if (a.where === "book") {
      if (add.length && !a.side) throw new Error("say which `side` (long or short) the names are added to");
      const { ok, unknown } = await chartable(add);
      const path = `/api/prefs/${encodeURIComponent(BOOK_PREF)}`;
      const stored = need(await api.get(path), "the Book")?.value;
      const zone = (await api.get(`/api/prefs/${encodeURIComponent(ZONE_PREF)}`)).body?.value;
      const day = d.today?.() ?? dayIn(typeof zone === "string" && zone !== "auto" ? zone : "America/New_York");
      const c = changeBook(stored, { side: a.side ?? "long", add: ok, remove, ...(a.size_pct === undefined ? {} : { size: a.size_pct }), ...(a.note === undefined ? {} : { note: a.note }) }, day, Date.now());
      if (c.added.length + c.updated.length + c.removed.length) need(await api.post(path, { value: c.book }), "saving the Book");
      return {
        where: "book", ...(a.side ? { side: a.side } : {}), added: c.added, updated: c.updated, removed: c.removed,
        ...(c.not_changed.length || unknown.length ? { not_changed: [...c.not_changed, ...unknown.map((t) => `${t}: the site doesn't know this ticker (search_symbols finds its spelling)`)] } : {}),
        now: { longs: c.book.longs.length, shorts: c.book.shorts.length },
      };
    }

    if (!a.name?.trim()) throw new Error(`which ${a.where}? give its \`name\` (saved_lists has them)`);
    // The stored lists whole (GET /api/baskets answers the stored objects), so one goes back as it was but for its tickers.
    const lists: Record<string, any>[] = need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? [];
    let own: { portfolioId: string; name: string; tickers: string[] } | undefined;
    if (a.where === "portfolio") {
      // The alert app's own portfolios only: a row that is viz's copy of a list refuses the old portfolio writes.
      const ids = new Set(lists.map((x) => String(x.id)));
      const ps = await sa<{ portfolioId: string; name: string; tickers: string[] }[]>(api, "portfolio-actions", "listPortfolios", []);
      const named = ps.filter((x) => same(x.name, a.name!));
      own = named.find((x) => !isListCopy(x.portfolioId, ids));
      if (!own && named.some((x) => /^book:/.test(x.portfolioId))) throw new Error(`"${a.name}" is the alert app's copy of the Book: change the Book itself (where: "book")`);
      if (!own && !lists.some((x) => same(String(x.name), a.name!))) {
        throw new Error(`no portfolio or list named "${a.name}" (portfolios not imported yet: ${listed(ps.filter((x) => !isListCopy(x.portfolioId, ids)))}; lists: ${listed(lists as { name: string }[])})`);
      }
    }

    if (!own) {
      const b = lists.find((x) => same(String(x.name), a.name!));
      if (!b) throw new Error(`no list named "${a.name}" (there are: ${listed(lists as { name: string }[])}). This tool adds to a list that exists: make a new one on the site's Lists page`);
      const { ok, unknown } = await chartable(add);
      const have: string[] = (Array.isArray(b.tickers) ? b.tickers : []).map((t: string) => upper(String(t)));
      const added = ok.filter((t) => !have.includes(t)), removed = remove.filter((t) => have.includes(t));
      const not_changed = [...ok.filter((t) => have.includes(t)).map((t) => `${t}: already in it`), ...remove.filter((t) => !have.includes(t)).map((t) => `${t}: not in it`), ...unknown.map((t) => `${t}: the site doesn't know this ticker (search_symbols finds its spelling)`)];
      const tickers = [...have.filter((t) => !removed.includes(t)), ...added];
      // The whole stored list goes back with its tickers changed, as the Baskets page saves one (its pairs, Discord
      // switch and import record are kept by the route: shared/lists.ts keepListFields); a removed name's custom weight goes with it.
      if (added.length || removed.length) {
        const customWeights = b.customWeights && typeof b.customWeights === "object" ? Object.fromEntries(Object.entries(b.customWeights).filter(([t]) => !removed.includes(upper(t)))) : b.customWeights;
        need(await api.post("/api/baskets", { ...b, tickers, ...(b.customWeights === undefined ? {} : { customWeights }), updatedAt: Date.now() }), "saving the list");
      }
      const legs = new Set((Array.isArray(b.pairs) ? b.pairs : []).flatMap((p: { a?: string; b?: string }) => [upper(String(p?.a ?? "")), upper(String(p?.b ?? ""))]));
      const inPairs = removed.filter((t) => legs.has(t));
      return {
        where: "list", name: b.name, added, removed, ...(not_changed.length ? { not_changed } : {}), now: { names: tickers.length },
        ...(a.where === "portfolio" ? { note: "this portfolio is one of the site's saved lists now: the list was changed, and the alert app's copy follows within seconds" } : {}),
        ...(inPairs.length ? { still_in_its_pairs: inPairs } : {}),
      };
    }

    const p = own;
    const { symbol } = await alertSymbols(api, [...add, ...remove]);
    const have = new Set(p.tickers.map(upper));
    const sym = (t: string) => symbol.get(t) ?? t;
    const adding = [...new Set(add.filter((t) => symbol.has(t) && !have.has(upper(sym(t)))).map(sym))], removing = [...new Set(remove.map(sym).filter((s) => have.has(upper(s))))];
    const not_changed = [
      ...add.filter((t) => !symbol.has(t)).map((t) => `${t}: not in the alert price database`), ...add.filter((t) => symbol.has(t) && have.has(upper(sym(t)))).map((t) => `${t}: already in it`),
      ...remove.filter((t) => !have.has(upper(sym(t)))).map((t) => `${t}: not in it`),
    ];
    let names = p.tickers.length;
    if (adding.length) names = (await sa<{ tickers: string[] } | undefined>(api, "portfolio-actions", "addStocksToPortfolio", [p.portfolioId, adding]))?.tickers.length ?? names + adding.length;
    if (removing.length) names = (await sa<{ tickers: string[] } | undefined>(api, "portfolio-actions", "removeStocksFromPortfolio", [p.portfolioId, removing]))?.tickers.length ?? names - removing.length;
    return { where: "portfolio", name: p.name, added: adding, removed: removing, ...(not_changed.length ? { not_changed } : {}), now: { names } };
  }), true);
  // ── Saved lists: make one, rename it, its pairs; delete one ──

  tool("save_list", {
    title: "Make or change a saved list",
    description: [
      "Make a new saved list, rename one, or change its pairs. A saved list is one list for both apps: a basket on the research pages and a portfolio in the alert app, which gets its copy within seconds.",
      "`action`: create (with its first `tickers`, up to 200; a name the site can't find is left out and named), rename (`new_name`), or pairs (`add_pairs` and `remove_pairs`, each [A, B] in leg order).",
      "Members change with edit_list. The list's Discord switch and webhook stay on the site's Lists page. Say what will change before calling this.",
    ].join(" "),
    inputSchema: {
      action: z.enum(["create", "rename", "pairs"]), name: z.string().min(1).max(120),
      tickers: z.array(z.string()).max(200).optional(), new_name: z.string().max(120).optional(),
      add_pairs: z.array(z.tuple([z.string(), z.string()])).max(100).optional(), remove_pairs: z.array(z.tuple([z.string(), z.string()])).max(100).optional(),
    },
    annotations: { ...CHANGES, title: "Make or change a saved list" },
  }, (async (a: { action: "create" | "rename" | "pairs"; name: string; tickers?: string[]; new_name?: string; add_pairs?: [string, string][]; remove_pairs?: [string, string][] }) => {
    const lists: Record<string, any>[] = need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? [];
    const name = a.name.trim(), hit = lists.find((x) => same(String(x.name), name));
    const taken = (n: string, self?: string) => lists.some((x) => x.id !== self && same(String(x.name), n));
    if (a.action === "create") {
      // The Lists page's own rule (lists-model nameProblem): no other list of this name, whatever its case.
      if (hit) return { created: false, already_there: { id: hit.id, name: hit.name, names: (hit.tickers ?? []).length }, note: "a list of this name exists: add to it with edit_list, or pick another name" };
      const { ok, unknown } = await chartable([...new Set((a.tickers ?? []).map(upper).filter(okTicker))]);
      const made = need(await api.post("/api/lists", newListBody(randomUUID(), name, ok, Date.now())), "saving the list")?.list as { id: string; name: string; tickers: string[] } | undefined;
      if (!made) throw new Error("the site didn't answer with the saved list");
      return { created: true, id: made.id, name: made.name, names: made.tickers.length, ...(unknown.length ? { left_out: unknown.map((t) => `${t}: the site doesn't know this ticker (search_symbols finds its spelling)`) } : {}), discord: "off until switched on, on the site's Lists page" };
    }
    if (!hit) throw new Error(`no list named "${name}" (there are: ${listed(lists as { name: string }[])})`);
    if (a.action === "rename") {
      const to = a.new_name?.trim() ?? "";
      if (!to) throw new Error("give `new_name`");
      if (to === hit.name) return { renamed: false, name: hit.name, note: "that is its name already" };
      if (taken(to, hit.id)) throw new Error(`another list is called "${to}"`);
      need(await api.post("/api/lists", { ...hit, name: to, updatedAt: Date.now() }), "saving the list");
      return { renamed: true, id: hit.id, from: hit.name, name: to, note: "Daily Ranks lists, Inbox rules and nightly scans name it by its id, so they follow" };
    }
    const have: ListPair[] = (Array.isArray(hit.pairs) ? hit.pairs : []).map(normalizePair).filter((p: ListPair | null): p is ListPair => !!p);
    const key = (p: ListPair) => `${p.a}|${p.b}`, text = (p: ListPair) => `${p.a}/${p.b}`;
    const not_changed: string[] = [], added: ListPair[] = [], removed: ListPair[] = [];
    let next = [...have];
    for (const [x, y] of a.remove_pairs ?? []) {
      const p = normalizePair({ a: x, b: y });
      const at = p ? next.findIndex((q) => key(q) === key(p)) : -1;
      if (at < 0) { not_changed.push(`${upper(x)}/${upper(y)}: not one of its pairs${p && next.some((q) => q.a === p.b && q.b === p.a) ? " (it has the pair the other way round)" : ""}`); continue; }
      removed.push(next[at]);
      next = next.filter((_, i) => i !== at);
    }
    for (const [x, y] of a.add_pairs ?? []) {
      const p = normalizePair({ a: x, b: y });
      if (!p) { not_changed.push(`${upper(x)}/${upper(y)}: a pair needs two different names`); continue; }
      if (next.some((q) => key(q) === key(p))) { not_changed.push(`${text(p)}: is there already`); continue; }
      next.push(p);
      added.push(p);
    }
    if (!added.length && !removed.length && !not_changed.length) throw new Error("give `add_pairs` or `remove_pairs`");
    if (added.length || removed.length) need(await api.post("/api/lists", { ...hit, pairs: next, updatedAt: Date.now() }), "saving the list");
    return { name: hit.name, added: added.map(text), removed: removed.map(text), ...(not_changed.length ? { not_changed } : {}), now: { pairs: next.length } };
  }), true);

  tool("delete_list", {
    title: "Delete a saved list",
    description: "Delete one saved list by its name. Its copy in the alert app goes with it, so a Daily Ranks list, an Inbox rule, a Direction Ranks group or a nightly scan that reads it then has no names. Its alerts are not deleted. Only when the person asked for it: name the list and how many names it holds first.",
    inputSchema: { name: z.string().min(1).max(120) },
    annotations: { ...DELETES, title: "Delete a saved list" },
  }, (async ({ name }: { name: string }) => {
    const lists: Record<string, any>[] = need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? [];
    const hit = lists.find((x) => same(String(x.name), name));
    if (!hit) throw new Error(`no list named "${name}" (there are: ${listed(lists as { name: string }[])})`);
    const setups: { name: string; spec?: { group?: { kind?: string; id?: string } } }[] = (await api.get("/api/daily-ranks")).body?.setups ?? [];
    const ranked = setups.filter((s) => s.spec?.group?.kind === "basket" && s.spec.group.id === hit.id).map((s) => s.name);
    const r = need(await api.post(`/api/lists/${seg(String(hit.id))}/delete`, {}), "deleting the list");
    if (!r?.deleted) throw new Error(`"${hit.name}" wasn't deleted: the site says there is no such list now`);
    return { deleted: { id: hit.id, name: hit.name, names: (hit.tickers ?? []).length, pairs: (hit.pairs ?? []).length }, ...(ranked.length ? { daily_ranks_lists_now_without_names: ranked } : {}) };
  }), true);

  tool("merge_lists", {
    title: "Lists that look the same: merge, or keep both",
    description: "The Lists page's \"Lists that look the same\": each list imported from the alert app beside a saved list that shares over 80% of the smaller one's names. With no `imported` and `other` it lists the pairs and changes nothing. With them, `do: \"merge\"` makes one list, as the page's Merge does: the imported list's id is kept (Inbox rules, Direction Ranks groups and nightly scans name it), `name` is either list's, `members` either list's or both, and the other list is deleted. `do: \"keep_both\"` keeps both, and the pair isn't offered again. A merge can't be undone: only when the person asked for it.",
    inputSchema: {
      imported: z.string().min(1).max(200).optional().describe("the imported list: its id or exact name"),
      other: z.string().min(1).max(200).optional().describe("the saved list beside it: its id or exact name"),
      do: z.enum(["merge", "keep_both"]).optional(),
      name: z.enum(["imported", "other"]).default("imported").describe("which list's name the merged one takes (the page's default: the imported one's)"),
      members: z.enum(["both", "imported", "other"]).default("both").describe("whose names it holds (the page's default: both lists')"),
    },
    annotations: { ...DELETES, title: "Lists that look the same: merge, or keep both" },
  }, (async (a: { imported?: string; other?: string; do?: "merge" | "keep_both"; name: "imported" | "other"; members: "both" | "imported" | "other" }) => {
    type L = { id: string; name: string; tickers: string[] };
    const lists = (need(await api.get("/api/lists?symbols=0"), "the saved lists")?.lists ?? []) as L[];
    const pairs = (need(await api.get("/api/lists/similar"), "the lists that look the same")?.pairs ?? []) as { imported: string; other: string; shared: number; importedSize: number; otherSize: number; overlap: number }[];
    const nameOf = (id: string) => lists.find((l) => l.id === id)?.name ?? id;
    const shown = pairs.map((p) => ({ imported: { id: p.imported, name: nameOf(p.imported), names: p.importedSize }, other: { id: p.other, name: nameOf(p.other), names: p.otherSize }, shared: p.shared, overlap: Math.round(p.overlap * 1000) / 1000 }));
    if (!a.imported && !a.other) {
      if (a.do) throw new Error("say which pair: `imported` and `other`");
      return { pairs: shown, ...(shown.length ? {} : { note: "no lists look the same" }) };
    }
    if (!a.imported || !a.other) throw new Error("give both `imported` and `other`");
    if (!a.do) throw new Error("say what to do: `merge` or `keep_both`");
    const find = (w: string) => lists.find((l) => l.id === w.trim()) ?? lists.filter((l) => same(l.name, w)).at(0);
    const imp = find(a.imported), oth = find(a.other);
    if (!imp || !oth) throw new Error(`no saved list "${!imp ? a.imported : a.other}"`);
    const pair = pairs.find((p) => p.imported === imp.id && p.other === oth.id);
    if (!pair) throw new Error(`${imp.name} and ${oth.name} aren't a pair the page offers: ${shown.length ? `the pairs are ${shown.map((p) => `${p.imported.name} with ${p.other.name}`).join("; ")}` : "no lists look the same"}`);
    if (a.do === "keep_both") {
      need(await api.post("/api/lists/keep-both", { imported: imp.id, other: oth.id }), "keeping both");
      return { kept_both: true, imported: { id: imp.id, name: imp.name }, other: { id: oth.id, name: oth.name }, note: "the pair isn't offered again" };
    }
    // The page's own body (ListsPage SimilarRow): one of the two names, and whose members.
    const name = a.name === "imported" ? imp.name : oth.name;
    const r = need(await api.post("/api/lists/merge", { imported: imp.id, other: oth.id, name, members: a.members }), "merging the lists")?.list as L | undefined;
    return { merged: true, list: { id: r?.id ?? imp.id, name: r?.name ?? name, names: r?.tickers?.length ?? null }, deleted: { id: oth.id, name: oth.name }, members: a.members };
  }), true);

  // ── Daily Ranks: save or change a list ──

  // ── Pair Rank's composites (pages/PairRank.tsx Save, Delete and Load; lib/pairRankComposites). ──
  const storedComposites = () => storedCompositesOf({ api, need });
  const storedJudges = () => storedJudgesOf({ api, need });
  const judgesShown = (specs: SavedComposite["specs"]) => specs.map((sp) => ({ id: sp.id, label: sp.pipe?.name?.trim() || getJudge(sp.id)?.label || sp.id, weight: sp.weight, sign: sp.sign, ...(sp.params ? { params: sp.params } : {}), ...(sp.series ? { series: sp.series } : {}) }));

  tool("save_pair_composite", {
    title: "Save a composite of judges on Pair Rank",
    description: [
      "Saves a composite of Pair Rank's judges under a name, as the page's Save does: the judges with their weights, signs and settings, and how their votes combine.",
      "Give `preset` (one of the page's presets: its judges as they stand) or `judges` (the page's built-in judges by id, as pair_rank takes them; or one of your own judges, `saved`, or a judge builder starter, `starter`, as the page's \"+ starter / my judges…\" adds them), and `combine` (rule mean, vote, geo or rankMean; min_agree and vote_tau 0 to 1; the page's default is mean, 0, 0.1).",
      "A name already saved is replaced, keeping its id; a Daily Ranks list judged by it keeps its own copy. pair_rank runs one (`composite`), save_daily_ranks_list judges a list by one, and delete_saved deletes one.",
      "A Pair Rank tab already open keeps its own copy: reload it first. Saving one shows nothing about whether it predicts returns: the site has not shown that any judge does.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(120),
      preset: z.enum(JUDGE_PRESETS.map((p) => p.id) as [string, ...string[]]).optional(),
      judges: z.array(z.object({
        id: z.string().min(1).max(40).optional(), saved: z.string().min(1).max(120).optional().describe("one of your judges (save_pair_judge), by name or id"),
        starter: z.string().min(1).max(40).optional().describe("one of the judge builder's starters, by id"),
        weight: z.number().min(0).max(10).optional(), sign: z.union([z.literal(1), z.literal(-1)]).optional(),
        params: z.record(z.number()).optional(),
      }).strict()).min(1).max(12).optional(),
      combine: z.object({ rule: z.enum(["mean", "vote", "geo", "rankMean"]).optional(), min_agree: z.number().min(0).max(1).optional(), vote_tau: z.number().min(0).max(1).optional() }).strict().optional(),
    },
    annotations: { ...DELETES, title: "Save a composite of judges on Pair Rank" },
  }, (async (a: { name: string; preset?: string; judges?: Array<{ id?: string; saved?: string; starter?: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>; combine?: { rule?: CombineCfg["rule"]; min_agree?: number; vote_tau?: number } }) => {
    if (!!a.preset === !!a.judges) throw new Error("give a preset or judges, one of the two");
    const name = a.name.trim();
    if (!name) throw new Error("give the composite a name");
    // The page's activeSpecs: a preset's judges, or the custom ones: built-in judges (whose series need no resolving),
    // and a builder judge as "+ starter / my judges…" adds it (with its own name and sign; the run resolves its series),
    // each row's weight and sign as given.
    for (const j of a.judges ?? []) {
      if ([j.id, j.saved, j.starter].filter(Boolean).length !== 1) throw new Error("each judge is one of: id (a built-in judge), saved (one of yours), starter (a builder starter)");
      if (j.params && !j.id) throw new Error("params go with a built-in judge: a builder judge carries its own settings (save_pair_judge changes them)");
    }
    const builder = a.judges?.some((j) => !j.id) ? await judgeBuilder() : null;
    const mine = a.judges?.some((j) => j.saved) ? await storedJudges() : [];
    const specs = a.preset ? JUDGE_PRESETS.find((p) => p.id === a.preset)!.specs : a.judges!.map((j) => {
      if (j.id) return askedJudges([j as { id: string }])[0];
      const { JB, PP } = builder!;
      let pipe: IndicatorPipe, sign: 1 | -1;
      if (j.starter) {
        const st = PP.STARTER_JUDGES.find((x) => x.id === j.starter);
        if (!st) throw new Error(`no starter "${j.starter}": the starters are ${PP.STARTER_JUDGES.map((x) => `${x.id} (${x.label})`).join(", ")}`);
        pipe = { ...st.pipe, name: st.label }; sign = st.sign;
      } else {
        const w = j.saved!.trim();
        const hits = mine.filter((x) => x.id === w).length ? mine.filter((x) => x.id === w) : mine.filter((x) => x.name === w).length ? mine.filter((x) => x.name === w) : mine.filter((x) => same(x.name, w));
        if (hits.length > 1) throw new Error(`${hits.length} of your judges are named "${w}": give its id (${hits.map((x) => x.id).join(", ")})`);
        if (!hits.length) throw new Error(`no judge of yours called "${w}": ${mine.length ? `yours are ${mine.map((x) => `${x.name} (${x.id})`).join(", ")}` : "none is saved"} (save_pair_judge saves one)`);
        pipe = { ...hits[0].pipe, name: hits[0].name }; sign = hits[0].sign;
      }
      const sp = JB.pipeJudgeSpec(pipe, j.sign ?? sign);
      return j.weight === undefined ? sp : { ...sp, weight: j.weight };
    });
    const combine: CombineCfg = {
      ...DEFAULT_COMBINE, ...(a.combine?.rule ? { rule: a.combine.rule } : {}),
      ...(a.combine?.min_agree !== undefined ? { minAgree: a.combine.min_agree } : {}), ...(a.combine?.vote_tau !== undefined ? { voteTau: a.combine.vote_tau } : {}),
    };
    const have = await storedComposites();
    const replaced = have.some((c) => c.name === name);
    const next = withComposite(have, compositeEntry(name, specs, combine, Date.now()));
    need(await api.post(COMPOSITES_PATH, { value: { composites: next } }), "saving the composite");
    const saved = next.find((c) => c.name === name)!;
    return { saved: true, composite: name, id: saved.id, replaced, judges: judgesShown(saved.specs), combine, composites: next.map((c) => c.name) };
  }), true);

  // ── The judge builder's "My judges" (components/pairRank/JudgeBuilder's Save to library; lib/pairRankJudgeBuild). ──
  const shownPipe = (pipe: IndicatorPipe, sign: 1 | -1, PP: { stepsLabel: (s: IndicatorPipe["steps"]) => string; sourceLabel: (p: IndicatorPipe, b?: string) => string }, JB: { stepSettings: (st: IndicatorPipe["steps"][number]) => Record<string, number> }) => ({
    reads: `${PP.stepsLabel(pipe.steps)} · ${PP.sourceLabel(pipe)}`, source: { metric: pipe.source.metric ?? "the run's basis", mode: pipe.source.mode, ...(pipe.source.ohlc ? { ohlc: true } : {}) },
    steps: pipe.steps.map((st) => ({ ind: st.ind, settings: JB.stepSettings(st), ...(st.line ? { line: st.line } : {}), ...(st.freq && st.freq !== "chart" ? { freq: st.freq } : {}) })),
    use: pipe.use, ...(pipe.use === "vote" ? { rule: pipe.rule } : { strength: pipe.strength }), ...(pipe.use === "direction" ? { direction: pipe.direction } : {}),
    sign, ...(pipe.parity === "off" ? { parity: "off" } : {}),
  });
  const RULE_KINDS = ["level", "zone", "cross", "pctile", "z", "slope", "lines"] as const;

  tool("save_pair_judge", {
    title: "Build a judge of your own on Pair Rank and save it",
    description: [
      "Build a judge with Pair Rank's judge builder and save it to your judges, as its \"Save to library\" does: a source line, up to 4 indicators each on the line above it, and how the last line judges a pair.",
      "`start` is the builder's \"start from…\"; left out, its new judge (RSI(14) of the run's basis as the A/B ratio, a vote at 50 ± 50). Only what you give changes, in the builder's order: picking `steps` starts a vote's rule again at the last one's, and a new rule kind starts at its numbers.",
      "A name already saved is replaced, keeping its id. Use one in a composite (save_pair_composite's `saved`), which pair_rank and save_daily_ranks_list run; delete_saved deletes it.",
      "The builder's direction badge isn't here: a line that reads the same either way round (ADX) votes 0, and belongs in a gate. Real OHLC and price indicators are checked as on the price, the basis Pair Rank opens on. Reload an open Pair Rank tab first.",
      "Saving one shows nothing about whether it predicts returns: the site has not shown that any judge does.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(120),
      start: z.string().min(1).max(120).optional().describe("a starter (pct8020, rsiAdxGate, harsiAdxGate, rsiAdxDir, adxLegs, seasonalLegs) or one of your judges, by name or id"),
      source: z.object({ metric: z.string().max(60).nullable().optional(), mode: z.enum(["ratio", "spread", "legs"]).optional(), ohlc: z.boolean().optional() }).strict().optional()
        .describe("metric: a workbook series (null: the run's basis); mode: ratio (A/B), spread (A − B) or legs (each name's own line, scored f(A) − f(B)); ohlc: per leg on the price, real highs and lows"),
      steps: z.array(z.object({
        ind: z.string().min(1).max(40), params: z.record(z.number()).optional(), line: z.string().min(1).max(40).optional(), freq: z.enum(["chart", "weekly", "monthly"]).optional(),
      }).strict()).max(4).optional().describe("the builder's indicators by id (a wrong one is answered with the list), each with its settings, the line it hands on, and per leg a weekly or monthly bar"),
      use: z.enum(["vote", "gate", "direction"]).optional().describe("vote: the rule votes for A or B; gate: the line scales the other judges' confidence (strength); direction: strength times a side"),
      rule: z.object({
        kind: z.enum(RULE_KINDS), mid: z.number().optional(), scale: z.number().optional(), lo: z.number().optional(), hi: z.number().optional(), tau: z.number().optional(),
        win: z.number().optional(), zMax: z.number().optional(), len: z.number().optional(), a: z.string().min(1).max(40).optional(), b: z.string().min(1).max(40).optional(),
      }).strict().optional().describe("level (mid, scale), zone (lo, hi), cross (lo, hi, tau), pctile (win, lo, hi), z (win, zMax), slope (len) or lines (a, b, win: two of the last indicator's lines, or src)"),
      strength: z.object({ when: z.enum(["above", "below"]).optional(), at: z.number().optional(), soft: z.number().optional() }).strict().optional()
        .describe("a gate's or a direction's: on when the line is above or below `at`, ramped over `soft`"),
      direction: z.object({
        kind: z.enum(["mom", "line"]), len: z.number().optional(), step: z.number().optional(), a: z.string().min(1).max(40).optional(), b: z.string().min(1).max(40).optional(), mid: z.number().optional(),
      }).strict().optional().describe("mom: the ratio's momentum over `len` bars; line: step `step`'s line `a` above `b`, or above the level `mid`"),
      parity: z.enum(["auto", "off"]).optional().describe("auto (the default) makes it read a pair the other way round as the opposite; off trusts the raw reading"),
      sign: z.union([z.literal(1), z.literal(-1)]).optional().describe("-1 flips its reading"),
    },
    annotations: { ...DELETES, title: "Build a judge of your own on Pair Rank and save it" },
  }, (async (a: JudgeAsk & { name: string }) => {
    const name = a.name.trim();
    if (!name) throw new Error("give the judge a name");
    const [{ catalog, JB, PP }, have] = await Promise.all([judgeBuilder(), storedJudges()]);
    const { pipe, sign, from } = JB.builtJudge(a, have);
    // The run basis Pair Rank opens on is the price (lib/pairRankSettings' PAIR_RANK_DEFAULTS).
    const problems = JB.pipeProblems(pipe, true, catalog);
    if (problems.length) throw new Error(`the builder can't make that judge: ${problems.join("; ")}`);
    const replaced = have.some((j) => j.name === name);
    const next = JB.withLibJudge(have, JB.libraryEntry(name, pipe, sign, Date.now()));
    need(await api.post(JUDGES_PATH, { value: { judges: next } }), "saving the judge");
    const saved = next.find((j) => j.name === name)!;
    return { saved: true, judge: name, id: saved.id, replaced, started_from: from, ...shownPipe(saved.pipe, saved.sign, PP, JB), yours: next.map((j) => j.name) };
  }), true);

  tool("save_daily_ranks_list", {
    title: "Save a Daily Ranks list",
    description: [
      "Save a Daily Ranks list, or change one (`list` names it): a group of names the site ranks 1…N every trading night by comparing every pair. `group`: workbook, book:all, book:long, book:short or basket:<saved list>; or `built_group`, the page's Build a group (as save_wall's `group`, from the workbook unless `from` is global). It is held to the editor's counts.",
      "`judging`: trend (ride relative strength), breakout, reversion (fade the extreme), valhist (cheap against its own history), cheap (the lower P/FFO), revisions (estimates rising), strengthrev (strength and estimates), balanced (strength, value and estimates) or harsi (the HARSI pullback). The valuation and estimate ones rank workbook names only.",
      "Or `composite`: one saved on Pair Rank (save_pair_composite), by name or id; the list keeps its own copy of its judges. "
        + "`within` compares a name only with others of its own sector or sub-industry. A new list is ranked at once (minutes); changing an existing one's group, judging, `within` or averaging starts a new history for it. " + NOT_A_FORECAST,
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80), list: z.string().max(80).optional().describe("The existing list to change; left out, a new one is made."),
      group: z.string().max(160).optional(), built_group: groupArgOf("workbook").optional(), judging: z.enum(DAILY_JUDGINGS).optional(), composite: z.string().min(1).max(120).optional(),
      within: z.enum([...DAILY_WITHIN, "everyone"]).optional(),
      average_days: z.union([z.literal(1), z.literal(5)]).optional().describe("Sessions the pair verdicts are averaged over: 5 (the site's default) or 1."), on: z.boolean().optional(),
    },
    annotations: { ...CHANGES, title: "Save a Daily Ranks list" },
  }, (async (a: { name: string; list?: string; group?: string; built_group?: WallGroupAsk; judging?: (typeof DAILY_JUDGINGS)[number]; composite?: string; within?: (typeof DAILY_WITHIN)[number] | "everyone"; average_days?: 1 | 5; on?: boolean }, ctx: Ctx) => {
    type Setup = { id: number; name: string; enabled: boolean; spec: Record<string, any> };
    if (a.judging && a.composite) throw new Error("give judging or composite, one of the two");
    if (a.group?.trim() && a.built_group) throw new Error("give group or built_group, one of the two");
    const setups: Setup[] = need(await api.get("/api/daily-ranks"), "Daily Ranks")?.setups ?? [];
    const old = a.list?.trim() ? setups.find((s) => same(s.name, a.list!)) : undefined;
    if (a.list?.trim() && !old) throw new Error(`no Daily Ranks list "${a.list}" (there are: ${listed(setups)})`);
    if (!old && (!(a.group?.trim() || a.built_group) || !(a.judging || a.composite))) throw new Error("a new list needs its `group` (or a `built_group`) and its `judging` (or a `composite`)");
    // components/dailyRanks/SetupEditor: a composite saved on Pair Rank, copied into the list's judging.
    const composite = a.composite ? findComposite(offeredComposites(need(await api.get(COMPOSITES_PATH), "Pair Rank's composites")?.value), a.composite) : null;
    let group: DailyGroup | undefined, groupLabel: string | undefined;
    // The editor's group name (lib/dailySetupChecks dailyGroupLabel), with the basket names as its menu holds them.
    const labelOf = async (g: DailyGroup) => dailyGroupLabel(g, dailyBasketNames(g.kind === "basket" ? need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? [] : []), (old?.spec as DailySetupSpec | undefined) ?? null);
    if (a.group?.trim()) {
      const g = a.group.trim(), book = /^book:(all|long|short)$/.exec(g), basket = /^basket:(.+)$/i.exec(g);
      if (g === "workbook") group = { kind: "workbook" };
      else if (book) group = { kind: "book", side: book[1] as "all" | "long" | "short" };
      else if (basket) {
        const lists: { id: string; name: string }[] = need(await api.get("/api/baskets"), "the saved lists")?.baskets ?? [];
        const l = lists.find((x) => x.id === basket[1].trim() || same(x.name, basket[1]));
        if (!l) throw new Error(`no saved list "${basket[1].trim()}" (there are: ${listed(lists)}): save_list makes one`);
        group = { kind: "basket", id: l.id };
      } else throw new Error("group is one of: workbook, book:all, book:long, book:short, basket:<saved list>");
    }
    // The editor's Build: the group control's state as a filter group (lib/dailySetupChecks builtDailyGroup), each word
    // held to what the group's pool holds (the nightly job's own resolver reads it, research-daily-group).
    const groupRun = async (g: DailyGroup, levels: string[] = [], geo = false): Promise<(GroupPool & { members: GroupMember[] }) | null> => {
      // Read fresh: a list's members or a classification can change within the data day.
      const run = await tryRun("research-daily-group", { group: g, levels, geo }, true, ctx);
      return run.status === "running" ? null : (run.data as GroupPool & { members: GroupMember[] });
    };
    const BUSY_NOTE = { saved: false, running: true, note: "the site is busy with another run: call save_daily_ranks_list again with the same arguments" };
    let preview: { members: GroupMember[] } | null = null;
    if (a.built_group) {
      const b = a.built_group, levels = groupLevelsAsked(b);
      const manual = [...new Set((b.names ?? []).map((t) => upper(t.trim())))];
      if (!levels.length && !b.countries && !b.exchanges && !manual.length) throw new Error("a built group needs values at a level, countries, exchanges or names: the page's Build starts empty");
      const bad = manual.filter((t) => !okTicker(t));
      if (bad.length) throw new Error(`not tickers: ${bad.join(", ")}`);
      const built = (lv: [string, string[]][], nations: string[], exchanges: string[]) => builtDailyGroup({
        source: b.from, filters: serializeClassFilters(deserializeClassFilters(Object.fromEntries(lv))), nations, exchanges, manual, limit: b.largest ?? null,
      });
      const asked = built(levels, [...new Set((b.countries ?? []).map((x) => x.trim()))], [...new Set((b.exchanges ?? []).map((x) => x.trim()))]);
      const first = await groupRun(asked, levels.map(([k2]) => k2), !!(b.countries || b.exchanges));
      if (!first) return BUSY_NOTE;
      const ask = asked as Extract<DailyGroup, { kind: "filter" }>;
      const words = groupWordsRead(levels, ask.nations ?? [], ask.exchanges ?? [], first, b.from === "global" ? "Global Universe" : "workbook");
      group = built(words.levels, words.nations, words.exchanges);
      preview = JSON.stringify(group) === JSON.stringify(asked) ? first : await groupRun(group);
      if (!preview) return BUSY_NOTE;
    }
    if (group) groupLabel = await labelOf(group);
    // The spec whole, as the page's editor sends it; the route makes the judging from its id (normalizeSetupSpec)
    // and keeps the saved sizing settings. Left out when only the name or the switch changes.
    const respec = !!(group || a.judging || composite || a.within || a.average_days);
    const spec = respec ? {
      group: group ?? old!.spec.group, groupLabel: groupLabel ?? old!.spec.groupLabel ?? "",
      judging: a.judging ? { id: a.judging } : composite ? compositeJudging(composite) : old!.spec.judging,
      within: a.within ? (a.within === "everyone" ? null : a.within) : old?.spec.within ?? null,
      smooth: a.average_days ?? old?.spec.smooth ?? 5,
    } : undefined;
    // The editor's Save is held to its preview's counts (lib/dailySetupChecks): the group's members read with the nightly
    // job's own resolver, at least MIN_NAMES of them (in "within" groups of that many), at most the judging's limit.
    let fit: ReturnType<typeof dailyGroupFit> | null = null, inGroups: ReturnType<typeof dailyInGroups> = null;
    if (spec) {
      preview ??= await groupRun(spec.group as DailyGroup);
      if (!preview) return BUSY_NOTE;
      // A way of judging by its id (as this tool sends it) is the page's method, as the server reads it (normalizeSetupSpec).
      const method = DAILY_METHODS.find((m) => m.id === (spec.judging as { id: string }).id);
      const judging = method ? judgingOf(method) : (spec.judging as DailyJudging);
      const within = (spec.within ?? "") as GroupLevel | "";
      inGroups = dailyInGroups(preview.members, within, preview.members.length);
      fit = dailyGroupFit(preview.members, within, judging, true, inGroups);
      const inG = inGroups ? `, ${inGroups.names} of them in ${GROUP_LEVEL_LABEL[within as GroupLevel]} groups of ${MIN_NAMES} or more` : "";
      if (fit.tooFew) throw new Error(`the group has ${fit.n} names${inG}: a list needs at least ${MIN_NAMES}, so nothing was saved`);
      if (fit.tooMany) throw new Error(`the group has ${fit.n.toLocaleString("en-US")} names: the limit is ${fit.limit.toLocaleString("en-US")}${fit.limit < MAX_NAMES ? ` for ${judging.label}, which reads every pair's own chart` : ""}; narrow it or give largest (the page's Top N), so nothing was saved`);
    }
    const r = need(await api.post(old ? `/api/daily-ranks/setups/${old.id}` : "/api/daily-ranks/setups", { name: a.name.trim(), ...(spec ? { spec } : {}), ...(a.on === undefined ? {} : { enabled: a.on }) }), "saving the list");
    const s = r.setup as Setup & { hash?: string };
    const restarted = !!old && respec && (old as Setup & { hash?: string }).hash !== s.hash;
    return {
      saved: true, id: s.id, name: s.name, on: s.enabled, group: s.spec.groupLabel || s.spec.group?.kind, judging: s.spec.judging?.label ?? s.spec.judging?.id, within: s.spec.within ?? "everyone", average_days: s.spec.smooth,
      ...(fit ? { names: fit.n, pairs: fit.pairs, ...(inGroups ? { within_groups: inGroups.groups } : {}), ...(fit.outside > 0 && fit.readsWorkbook ? { note: `${fit.outside} outside your workbook have no multiples or estimates, so this way of judging can't rank them` } : {}) } : {}),
      ...(old ? { changed: true, ...(restarted ? { history: "a new history starts: the old lists are kept under the old settings" } : {}) } : { ranking: "started now; daily_ranks reads it in a few minutes" }),
      running_now: r.state?.running ?? null,
    };
  }), true);

  // ── The Inbox and the signals: what is read, what is starred, which way a signal is read ──

  tool("mark_nightly_read", {
    title: "Mark the nightly screens' finds read",
    description: "Mark what the Nightly Screens found as read, as the page's own presses do: `hits` (ids from nightly_hits; opening a find on the page marks it), the ones a filter matches (`screen`, `direction`, `search`, as nightly_hits takes them: the page's \"Mark filtered read\"), or `all` (its \"Mark all read\"). Only the read mark changes: the finds are kept. Answers how many unread are left.",
    inputSchema: {
      hits: z.array(z.number().int().min(1)).min(1).max(500).optional(),
      screen: z.string().max(120).optional().describe("a nightly screen's name or id"),
      direction: z.enum(["long", "short"]).optional(), search: z.string().max(40).optional(),
      all: z.boolean().optional().describe("every unread find, from every screen"),
    },
    annotations: { ...CHANGES, title: "Mark the nightly screens' finds read" },
  }, (async (a: { hits?: number[]; screen?: string; direction?: "long" | "short"; search?: string; all?: boolean }) => {
    const filtered = a.screen?.trim() || a.direction || a.search?.trim();
    const ways = [a.hits ? "hits" : "", filtered ? "a filter" : "", a.all ? "all" : ""].filter(Boolean);
    if (!ways.length) throw new Error("give `hits` (ids from nightly_hits), a filter (screen, direction, search) or `all: true`");
    if (ways.length > 1) throw new Error(`one of hits, a filter or all, not ${ways.join(" and ")}`);
    let body: Record<string, unknown>, marked: string;
    if (a.hits) { body = { ids: [...new Set(a.hits)] }; marked = `the ${(body.ids as number[]).length} finds given`; }
    else if (a.all) { body = { all: true }; marked = "every unread find"; }
    else {
      let alertId: number | undefined;
      if (a.screen?.trim()) {
        const screens = (need(await api.get("/api/alerts"), "the nightly screens").alerts ?? []) as { id: number; name: string }[];
        const hit = screens.find((x) => String(x.id) === a.screen!.trim()) ?? screens.find((x) => same(x.name, a.screen!));
        if (!hit) throw new Error(`no nightly screen "${a.screen}" (there are: ${screens.map((x) => x.name).slice(0, 30).join(", ") || "none"})`);
        alertId = hit.id;
      }
      // The page's filter (NightlyScreensPage hitFilter); the route adds "unread" itself.
      const filter = { ...(alertId ? { alertId } : {}), ...(a.direction ? { dir: a.direction } : {}), ...(a.search?.trim() ? { q: a.search.trim() } : {}) };
      body = { filter }; marked = "every unread find the filter matches";
    }
    need(await api.post("/api/alerts/hits/read", body), "marking the finds read");
    const left = need(await api.get("/api/alerts/hits?unread=1&limit=1"), "the unread finds")?.total ?? null;
    return { marked, unread_left: left };
  }), true);

  tool("mark_inbox", {
    title: "Mark the Inbox read, or star an alert",
    description: "Mark the Inbox read up to an alert (`read_up_to`: its id from alert_inbox, or 0 for everything so far), or star or unstar one alert (`star` or `unstar`: its id; a starred alert is kept past the Inbox's retention). The read position only moves forward and is shared with the site and the phone: their unread badges clear too.",
    inputSchema: { read_up_to: z.number().int().min(0).optional(), star: z.number().int().min(1).optional(), unstar: z.number().int().min(1).optional() },
    annotations: { ...CHANGES, title: "Mark the Inbox read, or star an alert" },
  }, (async (a: { read_up_to?: number; star?: number; unstar?: number }) => {
    if (a.read_up_to === undefined && a.star === undefined && a.unstar === undefined) throw new Error("give read_up_to, star or unstar");
    type R = { ok: boolean; error?: string };
    const done = (r: R, what: string) => { if (!r.ok) throw new Error(`${what}: ${r.error ?? "the alert app refused"}`); };
    const out: Record<string, unknown> = {};
    if (a.star !== undefined) { done(await sa<R>(api, "inbox-actions", "starInboxNotification", [a.star, true]), `starring ${a.star}`); out.starred = a.star; }
    if (a.unstar !== undefined) { done(await sa<R>(api, "inbox-actions", "starInboxNotification", [a.unstar, false]), `unstarring ${a.unstar}`); out.unstarred = a.unstar; }
    if (a.read_up_to !== undefined) { done(await sa<R>(api, "inbox-actions", "markInboxRead", ["all", a.read_up_to]), "marking read"); out.read_up_to = a.read_up_to === 0 ? "everything so far" : a.read_up_to; }
    return out;
  }), true);

  // The In-App Channels page's saves (plan step A4), through its own actions: server/mcp/inboxChannels.ts.
  tool("edit_inbox_channel", {
    title: "Make, change, move or delete an Inbox channel",
    description: "The In-App Channels page's Channels tab. do: create (a `name`, and a `category`, `color` and `description` if wanted; it starts on and receives nothing until route_inbox points a route or a rule at it), change (`channel`, then any of name, category, color, description, `on` (the row's switch: off, it receives nothing) and `muted` (alerts arrive and count, without a pop-up or sound); only what differs is sent), move (`channel` to `position` in its category, 1 = first) or delete (`channel`: its routes and rules go with it and its alerts stay in All alerts; it can't be undone). `channel` is an id or a name from alert_inbox's channels view. A colour is one the page offers (slate, red, orange, amber, green, emerald, teal, sky, blue, violet, pink), a hex colour, or \"\" for none.",
    inputSchema: {
      do: z.enum(["create", "change", "move", "delete"]),
      channel: z.string().max(200).optional(),
      name: z.string().max(80).optional(), category: z.string().max(60).optional(), color: z.string().max(20).optional(), description: z.string().max(500).optional(),
      on: z.boolean().optional(), muted: z.boolean().optional(), position: z.number().int().min(1).max(1000).optional(),
    },
    annotations: { ...DELETES, title: "Make, change, move or delete an Inbox channel" },
  }, (async (a: ChannelEdit, ctx: Ctx) => inboxChannelEdit(<T,>(m: string, f: string, args: unknown[]) => sa<T>(api, m, f, args, ctx), a)), true);

  tool("route_inbox", {
    title: "Change which alerts go to an Inbox channel",
    description: "The In-App Channels page's Routing and rules tabs. do: route (the routing table's `row` on one `timeframe` goes to `channel`; no channel clears the cell), copy_column (every cell of the `to` timeframe's column becomes the `from` column's), add_rules or remove_rules (`channel` and `rules`, each a `kind` and `value`: condition (a condition, or price_level / multi_timeframe for any of that kind), all (every alert, no value), ticker, pair (T1/T2), portfolio (a list's id or name), system (info, warning or error: that level and above), screen (a nightly screen's id or name, none for every screen); condition, ticker, pair and system take `timeframes`, none = all four). A removal takes out each rule of that kind and value, only those timeframes' when given. Each save sends the channel's whole list of its tab's kinds, as the page does. alert_inbox's channels view reads the table and the rules; its where view tests them.",
    inputSchema: {
      do: z.enum(["route", "copy_column", "add_rules", "remove_rules"]),
      row: z.string().max(100).optional(), timeframe: z.string().max(10).optional(), channel: z.string().max(200).optional(),
      from: z.string().max(10).optional(), to: z.string().max(10).optional(),
      rules: z.array(z.object({
        kind: z.enum(Object.values(RULE_TAB_KINDS).flat() as [InboxRuleKind, ...InboxRuleKind[]]),
        value: z.string().max(500).optional(),
        timeframes: z.array(z.enum(TIMEFRAME_OPTIONS)).max(4).optional(),
      }).strict()).min(1).max(200).optional(),
    },
    annotations: { ...DELETES, title: "Change which alerts go to an Inbox channel" },
  }, (async (a: RouteEdit, ctx: Ctx) => inboxRouteEdit(
    <T,>(m: string, f: string, args: unknown[]) => sa<T>(api, m, f, args, ctx),
    async () => { const r = await api.get("/api/alerts"); return r.ok ? r.body?.alerts ?? [] : null; },
    async () => (await sa<{ portfolioId: string; name: string }[]>(api, "portfolio-actions", "listPortfolios", [], ctx)).map((x) => ({ portfolioId: x.portfolioId, name: x.name })),
    async (tickers) => (await alertSymbols(api, tickers, ctx)).symbol,
    a,
  )), true);

  tool("set_signal_read", {
    title: "Which way a signal is read",
    description: "Set which way Signal Performance reads one signal from now on: up (a fire is judged as a call that the stock rises), down, watch (recorded, not judged), or default to go back to the site's own reading. `signal` is its id from signal_performance. It changes how the record is judged, not the record: say so, and don't pick the side that makes a signal look good.",
    inputSchema: { signal: z.string().min(1).max(400), read: z.enum(["up", "down", "watch", "default"]) },
    annotations: { ...CHANGES, title: "Which way a signal is read" },
  }, (async ({ signal, read }: { signal: string; read: "up" | "down" | "watch" | "default" }, ctx: Ctx) => {
    // The page's own table, every signal in it (the live record, any timeframe, any name).
    const table = await sa<{ rows?: { id: string; label: string; read: string; defaultRead: string }[] }>(api, "signal-actions", "getSignalTable", [{ source: "live", windowDays: null, names: "all", timeframe: "all" }], ctx);
    const row = (table.rows ?? []).find((s) => s.id === signal);
    if (!row) throw new Error(`no signal with the id "${signal}": signal_performance lists them`);
    const to = read === "default" ? row.defaultRead : read;
    if (row.read === to && read !== "default") return { signal: row.id, label: row.label, read: row.read, changed: false };
    await sa<void>(api, "signal-actions", "setSignalRead", [row.id, read === "default" ? null : read]);
    return { signal: row.id, label: row.label, was: row.read, read: to, changed: row.read !== to, ...(read === "default" ? { note: "back to the site's own reading" } : {}) };
  }), true);

  // ── Batch 5 (docs/mcp-tools-sweep-plan.md §3): the page-by-page writes. Each sends what its page sends. ──

  const zoneDay = async (): Promise<string> => {
    const zone = (await api.get(`/api/prefs/${encodeURIComponent(ZONE_PREF)}`)).body?.value;
    return d.today?.() ?? dayIn(typeof zone === "string" && zone !== "auto" ? zone : "America/New_York");
  };
  /** A new id as the pages make theirs: a prefix, the time in base 36 and four random characters. */
  const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const DAY_ARG = z.string().regex(DAY);

  tool("book_snapshot", {
    title: "Save the Book as it stands",
    description: [
      "Save a snapshot of the Long/Short Book, as the Book page's own \"Save snapshot\" does: every long and short with its size and note, kept under a day so the page can show the Book as it stood then. `date` is the day it stands for (today unless given; an earlier day is allowed, a later one isn't), `note` a line about why.",
      "When that day already has a snapshot, `replace: true` puts this one in its place, as the page's Replace does; otherwise this one is kept beside it. It changes nothing in the Book itself: edit_list adds and removes its names. Snapshots are deleted on the Book page. Say what will be saved before calling this.",
    ].join(" "),
    inputSchema: { date: DAY_ARG.optional(), note: z.string().max(500).default(""), replace: z.boolean().default(false) },
    annotations: { ...CHANGES, title: "Save the Book as it stands" },
  }, (async (a: { date?: string; note: string; replace: boolean }) => {
    const book = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as (BookBlob & { window?: number; freq?: string; topK?: number }) | null;
    const longs = positions(book?.longs), shorts = positions(book?.shorts);
    if (!longs.length && !shorts.length) throw new Error("the Book is empty: there is nothing to snapshot");
    const path = `/api/prefs/${encodeURIComponent(BOOK_SNAPSHOTS_PREF)}`;
    const saved = normalizeSnapshots(need(await api.get(path), "the Book's snapshots")?.value);
    const today = await zoneDay(), date = a.date ?? today;
    if (date > today) throw new Error(`${date} is after today (${today}): a snapshot is of the Book as it stands, so its day can't be later`);
    // The page's "already a snapshot for this day": the first one of that day, newest first.
    const sameDay = saved.find((s) => s.date === date);
    // lib/bookStore saveBookSnapshot's own builder: the Book's positions copied, with the page's window, frequency and
    // top-K, the note cut at 500 characters.
    const now = Date.now();
    const snap = bookSnapshotOf({ longs, shorts, window: book?.window as number, freq: book?.freq as BookSnapshot["freq"], topK: book?.topK as number }, date, a.note, bookSnapshotId(now), now);
    const next = normalizeSnapshots([...saved.filter((s) => !(a.replace && s.id === sameDay?.id)), snap]);
    const kept = next.find((s) => s.id === snap.id);
    if (!kept) throw new Error("the snapshot didn't pass the page's own check: nothing was saved");
    need(await api.post(path, { value: sortSnapshots(next) }), "saving the snapshot");
    return {
      saved: true, id: kept.id, date, longs: kept.longs.length, shorts: kept.shorts.length, ...(kept.note ? { note: kept.note } : {}),
      ...(sameDay ? { [a.replace ? "replaced" : "kept_beside"]: { id: sameDay.id, ...(sameDay.note ? { note: sameDay.note } : {}) } } : {}),
      snapshots_now: next.length,
    };
  }), true);

  tool("restore_book", {
    title: "Restore a snapshot as the Book",
    description: [
      "Put the Long/Short Book back as a saved snapshot holds it (`snapshot`: its id from book's `snapshots`) or as it stood at the end of a day (`as_of`), as the Book page's \"Restore as my book\" does.",
      "The Book as it stands is saved as a snapshot first (\"Before restoring <day>\", dated today), so restoring that one undoes it. Then the longs and shorts become that book's, each name with its size, note and added day, and the change log records what moved; the page's window, frequency and top-K stay.",
      "Read it first with book (`snapshot` or `as_of`), say what will change, and restore only when the person asked for it.",
    ].join(" "),
    inputSchema: { snapshot: z.string().min(1).max(80).optional(), as_of: DAY_ARG.optional() },
    annotations: { ...DELETES, title: "Restore a snapshot as the Book" },
  }, (async (a: { snapshot?: string; as_of?: string }) => {
    if (!a.snapshot && !a.as_of) throw new Error("give a snapshot (its id, from book's snapshots) or a day (as_of)");
    const bookPath = `/api/prefs/${encodeURIComponent(BOOK_PREF)}`, snapPath = `/api/prefs/${encodeURIComponent(BOOK_SNAPSHOTS_PREF)}`;
    const stored = need(await api.get(bookPath), "the Book")?.value as (BookBlob & { window?: number; freq?: string; topK?: number }) | null;
    const snaps = normalizeSnapshots(need(await api.get(snapPath), "the Book's snapshots")?.value);
    const today = await zoneDay();
    const { view, label } = bookViewFor(stored, snaps, a, today);
    // The page's button is off when the book shown holds nothing.
    if (!view.longs.length && !view.shorts.length) throw new Error(`${label} holds nothing: the page doesn't restore an empty book`);
    const live = { longs: positions(stored?.longs), shorts: positions(stored?.shorts) };
    // pages/Book.tsx restore: saveBookSnapshot({ date: bookToday(), note: `Before restoring ${asOf}`, from: getBook() }), then the
    // positions copied in, which setBook logs.
    const now = Date.now();
    const before = bookSnapshotOf({ ...live, window: stored?.window as number, freq: stored?.freq as BookSnapshot["freq"], topK: stored?.topK as number }, today, `Before restoring ${view.asOf}`, bookSnapshotId(now), now);
    need(await api.post(snapPath, { value: sortSnapshots([...snaps, before]) }), "saving the Book as it stands first");
    need(await api.post(bookPath, { value: restoreBook(stored, view, today, now + 1) }), "restoring the Book");
    const moved = bookChanges(live, view);
    return {
      restored: label, longs: view.longs.length, shorts: view.shorts.length,
      added: moved.added.map((x) => `${upper(x.t)} (${x.side})`), removed: moved.removed.map((x) => `${upper(x.t)} (${x.side})`), flipped: moved.flipped.map((x) => `${upper(x.t)} (${x.from} to ${x.to})`),
      saved_first: { id: before.id, date: before.date, note: before.note }, undo: "restore_book with that snapshot puts back the Book as it was",
    };
  }), true);

  // ── Weekly Ranks: a ranking found as the page finds its source, and opened as the page opens it. ──
  const RANKINGS_PATH = `/api/prefs/${encodeURIComponent("reit-viz:weekly-ranks:rankings")}`;
  /** The page's sources (pages/WeeklyRanks.tsx source): the Book's three, a saved list, an auto basket ranked before,
   *  or a ranking whose list was deleted. */
  const rankingSource = async (wanted: string) => {
    const blob = normalizeBlob(need(await api.get(RANKINGS_PATH), "the saved rankings")?.value);
    const want = wanted.trim(), bookKey = want.toLowerCase() === "book" ? "book:all" : want.toLowerCase();
    let key = "", label = "", members: string[] = [];
    if (isBookKey(bookKey)) {
      const b = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as BookBlob | null;
      const longs = positions(b?.longs).map((x) => x.t), shorts = positions(b?.shorts).map((x) => x.t);
      key = bookKey; label = BOOK_KEY_LABEL[bookKey]; members = bookKey === "book:long" ? longs : bookKey === "book:short" ? shorts : [...longs, ...shorts];
    } else {
      const ls = need(await api.get("/api/lists?symbols=0&auto=1"), "the saved lists") as { lists?: { id: string; name: string; tickers: string[] }[]; auto?: { id: string; name: string; tickers: string[] }[] };
      const id = basketIdOfKey(want) ?? want;
      const saved = ls.lists ?? [], auto = ls.auto ?? [];
      const byId = saved.find((x) => x.id === id) ?? auto.find((x) => x.id === id);
      const named = byId ? [byId] : [...saved, ...auto].filter((x) => same(x.name, want));
      if (named.length > 1) throw new Error(`${named.length} lists are named "${want}": give its id (${named.map((x) => x.id).join(", ")})`);
      const detached = !named.length ? Object.entries(blob.rankings).filter(([k, r]) => basketIdOfKey(k) && (k === want || same(r.label, want))) : [];
      if (named.length) {
        const l = named[0], isAuto = auto.includes(l);
        key = basketKey(l.id); members = l.tickers.map(upper);
        // An auto basket's label is made in the browser from the classification's names: one ranked there keeps it.
        if (isAuto && !blob.rankings[key]) throw new Error(`the auto basket "${l.name}" has no ranking yet: rank it once on Weekly Ranks first (the page names it from the classification)`);
        label = isAuto ? "" : l.name;
      } else if (detached.length === 1) {
        key = detached[0][0]; label = detached[0][1].label || "Ranking"; members = detached[0][1].order;
      } else {
        throw new Error(detached.length > 1 ? `${detached.length} rankings are called "${want}": give its key (${detached.map(([k]) => k).join(", ")})` : `no list or ranking "${want}": give a saved list's id or name, or book, book:long, book:short`);
      }
    }
    return { blob, key, label, members, stored: blob.rankings[key] };
  };
  /** The page on opening a ranking: the stored one loaded, then made to follow the group's names (newcomers at the end;
   *  names that left dropped with their pins and ties, logged). */
  const openedRanking = (stored: ReturnType<typeof normalizeBlob>["rankings"][string] | undefined, members: string[], now: string) => {
    let w = workingOf(stored);
    const before = w.order;
    w = { ...w, order: reconciledOrder(w.order, members) };
    const gone = callsOutside(w.pins, w.ties, members);
    w = withoutCalls(w, gone.pins, gone.ties, "book", now);
    const inGroup = new Set(members), left = before.filter((t) => !inGroup.has(t)).length, joined = w.order.length - (before.length - left);
    const followed_group = joined || left || gone.pins.length || gone.ties.length ? { joined, left, pins_dropped: gone.pins.length, ties_dropped: gone.ties.length } : null;
    return { w, before, followed_group };
  };

  /** What the page marks on the ranking's rows (its analyzeConviction, with no duels passed on): names whose calls go
   *  round in a circle ("contradiction"), and pins the order breaks ("conflict"). */
  const callMarks = (w: { order: string[]; pins: Array<[string, string]>; ties: Array<[string, string]> }) => {
    const an = analyzeConviction({ order: w.order, pins: w.pins, ties: w.ties });
    return {
      ...(an.cycles.length ? { contradictions: an.cycles } : {}),
      ...(an.conflicts.length ? { conflicts: an.conflicts.map((c) => `${c.a} above ${c.b}, but placed below`) } : {}),
    };
  };

  tool("set_my_ranking", {
    title: "Put in your own order on Weekly Ranks",
    description: [
      "Your own ranking of a group on Weekly Ranks, best first, as the page's Rank view sets it when rows are moved: `ranking` is a saved list (its id or name), the Book (book, book:long, book:short), or an auto basket or a list deleted since that already has a ranking; `order` names the group's names in the order wanted at the top.",
      "Those go first in that order and the group's other names follow in the order they had, as the page's History › Load this order puts an order in. Every name must be in the group: add one to its list first (edit_list).",
      "As on the page, the ranking first follows the group (newcomers at the end; names that left dropped, with their pins and ties, logged), and today's order goes into its automatic history; pins, ties, notes and snapshots stay; the answer names a pin the new order breaks (`conflicts`), as the page marks it. vs_models reads it against the models.",
      "It replaces the order the person had: say what will move, and set it only when they asked. A Weekly Ranks tab already open keeps its own copy: reload it first, or its next change writes over this one.",
    ].join(" "),
    inputSchema: { ranking: z.string().min(1).max(200), order: z.array(z.string().min(1).max(40)).min(1).max(2000) },
    annotations: { ...DELETES, title: "Put in your own order on Weekly Ranks" },
  }, (async (a: { ranking: string; order: string[] }) => {
    const { blob, key, label, members, stored } = await rankingSource(a.ranking);
    const asked = a.order.map(upper);
    const twice = asked.filter((t, i) => asked.indexOf(t) !== i);
    if (twice.length) throw new Error(`named more than once: ${[...new Set(twice)].join(", ")}`);
    const inGroup = new Set(members), outside = asked.filter((t) => !inGroup.has(t));
    if (outside.length) throw new Error(`not in ${label || key}: ${outside.join(", ")}. Add them to it first (edit_list), then set the order`);
    const now = new Date().toISOString(), today = await zoneDay();
    const opened = openedRanking(stored, members, now);
    let w = opened.w;
    const before = opened.before;
    w = { ...w, order: orderWithFirst(asked, w.order) };
    const next = mirroredRanking(stored, w, label, today, now);
    if (next) need(await api.post(RANKINGS_PATH, { value: { ...blob, rankings: { ...blob.rankings, [key]: next } } }), "saving the ranking");
    const placeOf = new Map(before.map((t, i) => [t, i + 1]));
    return {
      ranking: next?.label || stored?.label || label, key, changed: !!next, names: w.order.length,
      ...(opened.followed_group ? { followed_group: opened.followed_group } : {}),
      ...callMarks(w),
      top: w.order.slice(0, Math.max(asked.length, 10)).map((t, i) => ({ place: i + 1, ticker: t, was: placeOf.get(t) ?? null })),
      ...(stored ? {} : { note: "a new ranking of this group" }),
    };
  }), true);

  tool("set_rank_calls", {
    title: "Pin or tie names on Weekly Ranks",
    description: [
      "Your calls on a Weekly Ranks ranking, as the page's rows make them: `pin` one name above another, `tie` two, `unpin` or `untie` one, each with an optional `note`.",
      "A call already there keeps its date, and a note given replaces its note, as the page's note editor does (an empty one clears it). Removals go first, then pins, then ties; each add and removal is logged with its note, as on the page. The order stays as it is: a call doesn't move rows.",
      "`ranking` is as set_my_ranking takes it, and the ranking first follows the group as there; every name must be in the group.",
      "The answer names what the page then marks: `contradictions` (calls that go round in a circle) and `conflicts` (a pin the order breaks; set_my_ranking moves names).",
      "A removal drops a call the person made: do one only when they asked. A Weekly Ranks tab already open keeps its own copy: reload it first.",
    ].join(" "),
    inputSchema: {
      ranking: z.string().min(1).max(200),
      pin: z.array(z.object({ above: z.string().min(1).max(40), below: z.string().min(1).max(40), note: z.string().max(500).optional() }).strict()).max(200).optional(),
      tie: z.array(z.object({ a: z.string().min(1).max(40), b: z.string().min(1).max(40), note: z.string().max(500).optional() }).strict()).max(200).optional(),
      unpin: z.array(z.object({ above: z.string().min(1).max(40), below: z.string().min(1).max(40) }).strict()).max(200).optional(),
      untie: z.array(z.object({ a: z.string().min(1).max(40), b: z.string().min(1).max(40) }).strict()).max(200).optional(),
    },
    annotations: { ...DELETES, title: "Pin or tie names on Weekly Ranks" },
  }, (async (a: { ranking: string; pin?: { above: string; below: string; note?: string }[]; tie?: { a: string; b: string; note?: string }[]; unpin?: { above: string; below: string }[]; untie?: { a: string; b: string }[] }) => {
    const pins = (a.pin ?? []).map((c) => ({ x: upper(c.above), y: upper(c.below), note: c.note })), ties = (a.tie ?? []).map((c) => ({ x: upper(c.a), y: upper(c.b), note: c.note }));
    const unpins = (a.unpin ?? []).map((c) => ({ x: upper(c.above), y: upper(c.below) })), unties = (a.untie ?? []).map((c) => ({ x: upper(c.a), y: upper(c.b) }));
    if (!(pins.length + ties.length + unpins.length + unties.length)) throw new Error("give a call: pin, tie, unpin or untie");
    const self = [...pins, ...ties, ...unpins, ...unties].find((c) => c.x === c.y);
    if (self) throw new Error(`${self.x} can't be pinned above or tied with itself`);
    const { blob, key, label, members, stored } = await rankingSource(a.ranking);
    const inGroup = new Set(members);
    const outside = [...new Set([...pins, ...ties, ...unpins, ...unties].flatMap((c) => [c.x, c.y]).filter((t) => !inGroup.has(t)))];
    if (outside.length) throw new Error(`not in ${label || stored?.label || key}: ${outside.join(", ")}. Add them to it first (edit_list)`);
    const now = new Date().toISOString(), today = await zoneDay();
    const opened = openedRanking(stored, members, now);
    let w = opened.w;
    const said = { added: [] as string[], removed: [] as string[], noted: [] as string[], already_there: [] as string[], not_there: [] as string[] };
    for (const c of unpins) {
      // The page's delPin: the pin taken out with its meta, logged with its note. One that isn't there has nothing to drop.
      if (!w.pins.some(([p, q]) => p === c.x && q === c.y)) { said.not_there.push(`${c.x} above ${c.y}`); continue; }
      w = withoutCalls(w, [[c.x, c.y]], [], "row", now); said.removed.push(`${c.x} above ${c.y}`);
    }
    for (const c of unties) {
      const gone = tiesOf(w.ties, c.x, c.y);
      if (!gone.length) { said.not_there.push(`${c.x} = ${c.y}`); continue; }
      w = withoutCalls(w, [], gone, "row", now); said.removed.push(`${c.x} = ${c.y}`);
    }
    for (const [kind, list] of [["pin", pins], ["tie", ties]] as const) {
      for (const c of list) {
        const text = kind === "pin" ? `${c.x} above ${c.y}` : `${c.x} = ${c.y}`;
        const made = kind === "pin" ? withPin(w, c.x, c.y, "row", now) : withTie(w, c.x, c.y, "row", now);
        if (made) { w = made; said.added.push(text); }
        if (c.note !== undefined) {
          w = withCallNote(w, kind, c.x, c.y, c.note); if (!made) said.noted.push(text);
        } else if (!made) said.already_there.push(text);
      }
    }
    const next = mirroredRanking(stored, w, label, today, now);
    if (next) need(await api.post(RANKINGS_PATH, { value: { ...blob, rankings: { ...blob.rankings, [key]: next } } }), "saving the ranking");
    return {
      ranking: next?.label || stored?.label || label, key, changed: !!next,
      ...Object.fromEntries(Object.entries(said).filter(([, v]) => v.length)),
      now: { pins: w.pins.length, ties: w.ties.length },
      ...callMarks(w),
      ...(opened.followed_group ? { followed_group: opened.followed_group } : {}),
      ...(stored ? {} : { note: "a new ranking of this group" }),
    };
  }), true);

  tool("set_tag", {
    title: "Tag names",
    description: [
      "Put one of your own tags on names, as typing a value into a tag column on the Universe page does: `column` is the column's name (tags lists them), `value` the tag (60 characters at most; an empty value clears it), `tickers` the names.",
      "A value is saved under the company's own key, its Global Universe row id or else its workbook ticker, and a copy under another spelling of the same company is cleared, as the page does. `create_column: true` makes the column when there is none of that name. The built-in Book column can't be written.",
      "Say which names get which tag before calling this.",
    ].join(" "),
    inputSchema: {
      column: z.string().min(1).max(40), value: z.string().max(60), tickers: z.array(z.string()).min(1).max(2000), create_column: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Tag names" },
  }, (async (a: { column: string; value: string; tickers: string[]; create_column: boolean }) => {
    // lib/tickerTags clean(): control characters and runs of white space become one space.
    const clean = (v: string, max: number) => v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    const name = clean(a.column, 40), value = clean(a.value, 60);
    if (!name) throw new Error("the column needs a name");
    // The Book column is built in (lib/bookStore): its values are the Book's sides, not stored tags.
    if (same(name, "Book")) throw new Error("the Book column is built from the Book itself: edit_list changes the Book, and a tag column needs another name");
    const store = need(await api.get("/api/ticker-labels"), "the tags") as { columns?: { id: string; name: string }[]; values?: Record<string, Record<string, string>> };
    let col = (store.columns ?? []).find((c) => same(c.name, name));
    let made = false;
    if (!col) {
      if (!a.create_column) throw new Error(`no tag column "${name}" (there are: ${(store.columns ?? []).map((c) => c.name).join(", ") || "none"}): pass create_column: true to make it`);
      if (!value) throw new Error(`no tag column "${name}": there is nothing to clear`);
      col = { id: newId("c"), name };
      need(await api.post("/api/ticker-labels/columns", { id: col.id, name }), "making the column");
      made = true;
    }
    // The company's key (lib/tickerTagsCore tagKeysBy): its Global row id when the Global file lists it.
    const live = need(await api.get("/api/global-universe/live", JOB_CALL_MS), "the global universe");
    const index = tagKeyIndex((live.records ?? live.rows ?? []) as { ticker?: unknown; fdsTicker?: unknown }[]);
    const held = { ...(store.values?.[col.id] ?? {}) };
    const set: string[] = [], clear: string[] = [], unchanged: string[] = [], refused: string[] = [];
    for (const t of [...new Set(a.tickers.map(upper).filter(Boolean))]) {
      const [key, ...others] = tagKeysBy(index, t);
      if (!key || !TAG_KEY_RE.test(key)) { refused.push(t); continue; }
      for (const alt of others) if (held[alt] !== undefined && TAG_KEY_RE.test(alt)) { delete held[alt]; clear.push(alt); }
      if (value) { if (held[key] === value) unchanged.push(t); else { held[key] = value; set.push(key); } }
      else if (held[key] !== undefined) { delete held[key]; clear.push(key); }
      else unchanged.push(t);
    }
    // One key is the page's single upsert, several its bulk one; clears first, as the page sends them.
    const send = async (keys: string[], val: string) => {
      if (!keys.length) return;
      need(keys.length === 1 ? await api.post("/api/ticker-labels/values", { column: col!.id, key: keys[0], value: val }) : await api.post("/api/ticker-labels/values/_bulk", { column: col!.id, keys, value: val }), "saving the tag");
    };
    await send(clear, "");
    await send(set, value);
    return {
      column: col.name, ...(made ? { column_made: true } : {}), ...(value ? { value, tagged: set } : { cleared: clear }),
      ...(value && clear.length ? { cleared_other_spellings: clear } : {}), ...(unchanged.length ? { unchanged } : {}), ...(refused.length ? { not_a_key_the_site_takes: refused } : {}),
      names_with_this_tag_now: Object.keys(held).length,
    };
  }), true);

  tool("set_tag_column", {
    title: "Rename or delete a tag column",
    description: "Rename one of your tag columns, or delete it with every name's value in it, as the column's own menu on the Universe page does (`column`: its name, from tags). A deleted column's values go on both Universe tabs, and a filter on it stops applying; the site keeps a copy of the file before it deletes. Only when the person asked for that column to go. The Book column is built from the Book and can't be renamed or deleted. set_tag puts values on names.",
    inputSchema: {
      column: z.string().min(1).max(40),
      rename_to: z.string().min(1).max(40).optional(),
      delete: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Rename or delete a tag column" },
  }, (async (a: { column: string; rename_to?: string; delete: boolean }) => {
    // lib/tickerTags clean(), as set_tag reads it.
    const clean = (v: string, max: number) => v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    if (a.delete && a.rename_to !== undefined) throw new Error("rename or delete, one of the two");
    if (!a.delete && a.rename_to === undefined) throw new Error("give `rename_to`, or `delete: true`");
    const store = need(await api.get("/api/ticker-labels"), "the tags") as { columns?: { id: string; name: string }[]; values?: Record<string, Record<string, string>> };
    const cols = store.columns ?? [];
    const col = cols.find((c) => same(c.name, a.column));
    if (!col) {
      if (same(a.column, "Book")) throw new Error("the Book column is built from the Book: it can't be renamed or deleted");
      throw new Error(`no tag column "${a.column}" (there are: ${cols.map((c) => c.name).join(", ") || "none"})`);
    }
    // The page's own guard (lib/tickerTags renameTagColumn / deleteTagColumn): a built-in column is left alone.
    if (isSystemTagColumn(col.id)) throw new Error(`"${col.name}" is built in: it can't be renamed or deleted`);
    const names = Object.keys(store.values?.[col.id] ?? {}).length;
    if (a.delete) {
      need(await api.post(`/api/ticker-labels/columns/${encodeURIComponent(col.id)}/delete`, {}), "deleting the column");
      return { deleted: true, column: col.name, names_that_lost_their_value: names };
    }
    const to = clean(a.rename_to!, 40);
    if (!to) throw new Error("the new name is empty");
    if (same(to, "Book")) throw new Error("Book is the built-in column's name");
    if (to === col.name) return { changed: false, column: col.name };
    const twin = cols.find((c) => c.id !== col.id && same(c.name, to));
    if (twin) throw new Error(`another tag column is called "${twin.name}"`);
    need(await api.post(`/api/ticker-labels/columns/${encodeURIComponent(col.id)}`, { name: to }), "renaming the column");
    return { renamed: true, was: col.name, now: to, names };
  }), true);

  const CLASS_FIELDS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
  tool("set_classification", {
    title: "Reclassify a workbook name",
    description: [
      "Change how one workbook name is classified, as editing it on the Universe page does: any of `subindustry`, `industry`, `industry_group`, `subsector`, `sector`, `economy`. The change is yours (the workbook's own classification is kept underneath) and moves the name into that group on every page and in every tool that ranks or groups names: valuation_snapshot's peers, relative_value, breadth.",
      "A field set back to the workbook's own value is no longer a change. `reset: true` drops every change of yours for the name. Workbook names only: a name off the workbook is reclassified on the Universe page. Say what the name moves from and to before calling this.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(40), subindustry: z.string().max(120).optional(), industry: z.string().max(120).optional(), industry_group: z.string().max(120).optional(),
      subsector: z.string().max(120).optional(), sector: z.string().max(120).optional(), economy: z.string().max(120).optional(), reset: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Reclassify a workbook name" },
  }, (async (a: { ticker: string; subindustry?: string; industry?: string; industry_group?: string; subsector?: string; sector?: string; economy?: string; reset: boolean }) => {
    const t = upper(a.ticker);
    // /api/tickers is the workbook as uploaded: the baseline a change is measured against.
    const raw = ((need(await api.get("/api/tickers"), "the workbook's names") ?? []) as Record<string, any>[]).find((n) => upper(String(n.ticker)) === t);
    if (!raw) throw new Error(`${t} isn't a workbook name: a name off the workbook is reclassified on the Universe page`);
    const all = (need(await api.get("/api/classification-overrides"), "the classification overrides")?.overrides ?? {}) as Record<string, Record<string, string>>;
    const mine = { ...(all[raw.ticker] ?? all[t] ?? {}) };
    const asked: Record<string, string | undefined> = { economy: a.economy, sector: a.sector, subsector: a.subsector, industryGroup: a.industry_group, industry: a.industry, subindustry: a.subindustry };
    const given = CLASS_FIELDS.filter((f) => asked[f] !== undefined);
    if (a.reset === (given.length > 0)) throw new Error("give the fields to change, or reset: true, one of the two");
    const shown = (o: Record<string, string>) => Object.fromEntries(CLASS_FIELDS.map((f) => [f, o[f] || raw[f] || null]));
    const base = `/api/classification-overrides/${seg(t)}`;
    const next: Record<string, string> = a.reset ? {} : { ...mine };
    for (const f of given) {
      const v = asked[f]!.trim();
      // Empty, or the workbook's own value: not a change (the route keeps only non-empty fields).
      if (!v || v === (raw[f] ?? "")) delete next[f];
      else next[f] = v;
    }
    const changed = JSON.stringify(shown(mine)) !== JSON.stringify(shown(next)) || Object.keys(mine).length !== Object.keys(next).length;
    if (!changed) return { ticker: t, changed: false, classification: shown(mine), your_changes: mine };
    // The page posts the name's whole record, or the delete when none is left (lib/reclassificationOverrides).
    need(Object.keys(next).length ? await api.post(base, { overrides: next }) : await api.post(`${base}/delete`, {}), "saving the classification");
    return { ticker: t, changed: true, was: shown(mine), now: shown(next), your_changes: next, ...(Object.keys(next).length ? {} : { note: "back to the workbook's own classification" }) };
  }), true);

  tool("add_chart_note", {
    title: "Add a note to a chart",
    description: "Pin a dated note to a stock's chart, as adding an annotation on Charts does: `ticker`, the `date` it marks, and the `text`. `color` is a hex colour (amber unless given). A note with the same text on the same day isn't added twice. Notes are edited and deleted on the chart. Say what the note says before calling this.",
    inputSchema: { ticker: z.string().min(1).max(40), date: DAY_ARG, text: z.string().min(1).max(500), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() },
    annotations: { ...CHANGES, title: "Add a note to a chart" },
  }, (async (a: { ticker: string; date: string; text: string; color?: string }) => {
    const t = upper(a.ticker), text = a.text.trim();
    if (!okTicker(t)) throw new Error(`"${a.ticker}" isn't a ticker`);
    if (!text) throw new Error("the note needs some text");
    if ((await chartable([t])).unknown.length) throw new Error(`the site doesn't know ${t}: search_symbols finds its spelling`);
    const have = (need(await api.get(`/api/annotations?ticker=${seg(t)}`), "the chart's notes") ?? []) as { id: number; date: string; text: string }[];
    const twin = have.find((n) => n.date === a.date && n.text.trim() === text);
    if (twin) return { saved: false, already_there: { id: twin.id, ticker: t, date: twin.date }, notes_on_this_chart: have.length };
    // ChartArea's own body: the ticker, the day, the text and a colour (its default amber).
    const made = need(await api.post("/api/annotations", { ticker: t, date: a.date, text, color: a.color ?? "#f59e0b" }), "saving the note") as { id?: number };
    return { saved: true, id: made?.id ?? null, ticker: t, date: a.date, text, notes_on_this_chart: have.length + 1, ...chartUrl(d, t) };
  }), true);

  // Charts' own edit and delete of a note (ChartArea's updateAnnotation: the text, day and colour whole; its delete).
  tool("edit_chart_note", {
    title: "Change or remove a note on a chart",
    description: "Change or remove one of the dated notes on a stock's chart, as editing or deleting one on Charts does. With `ticker` alone it lists that chart's notes (id, date, text, colour) and changes nothing. With `note` (an id from that list, or add_chart_note's answer) and any of `text`, `date`, `color`, it saves the note with those changed and the rest as they are. `remove: true` deletes the note for good: only when the person asked for that note to go. A note on another chart is refused.",
    inputSchema: {
      ticker: z.string().min(1).max(40).describe("the chart's ticker, as the note was added"),
      note: z.number().int().min(1).optional().describe("the note's id; left out, the chart's notes are listed"),
      text: z.string().min(1).max(500).optional(), date: DAY_ARG.optional().describe("the day it marks, YYYY-MM-DD"),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("a hex colour"),
      remove: z.boolean().default(false).describe("delete the note (no undo)"),
    },
    annotations: { ...DELETES, title: "Change or remove a note on a chart" },
  }, (async (a: { ticker: string; note?: number; text?: string; date?: string; color?: string; remove: boolean }) => {
    const t = upper(a.ticker);
    if (!okTicker(t)) throw new Error(`"${a.ticker}" isn't a ticker`);
    type Note = { id: number; ticker: string; date: string; text: string; color?: string };
    const have = ((need(await api.get(`/api/annotations?ticker=${seg(t)}`), "the chart's notes") ?? []) as Note[]).filter((n) => n.ticker === t);
    const shown = (n: Note) => ({ id: n.id, date: n.date, text: n.text, color: n.color ?? "#f59e0b" });
    const changes = a.text != null || a.date != null || a.color != null;
    if (a.note == null) {
      if (changes || a.remove) throw new Error("say which note: `note`, its id (with the ticker alone, its chart's notes are listed)");
      return { ticker: t, notes: have.map(shown).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id - y.id)), ...chartUrl(d, t) };
    }
    const n = have.find((x) => x.id === a.note);
    if (!n) throw new Error(`${t}'s chart has no note ${a.note}: ${have.length ? `its notes are ${have.map((x) => x.id).join(", ")}` : "it has none"}`);
    if (a.remove) {
      if (changes) throw new Error("remove the note, or change it: one of the two");
      need(await api.post(`/api/annotations/${n.id}/delete`, {}), "deleting the note");
      return { removed: true, ticker: t, was: shown(n), notes_on_this_chart: have.length - 1, ...chartUrl(d, t) };
    }
    if (!changes) throw new Error("give what to change (text, date or color), or remove: true");
    const text = a.text == null ? n.text : a.text.trim();
    if (!text) throw new Error("the note needs some text");
    const was = shown(n), now = { text, date: a.date ?? was.date, color: a.color ?? was.color };
    if (now.text === was.text && now.date === was.date && now.color === was.color) return { changed: false, ticker: t, note: was };
    need(await api.post(`/api/annotations/${n.id}/update`, now), "saving the note");
    return { changed: true, ticker: t, id: n.id, was, now: { id: n.id, date: now.date, text: now.text, color: now.color }, ...chartUrl(d, t) };
  }), true);

  // ── A chart, saved to open (docs/mcp-full-app-plan.md A1): one of Charts' own saved charts ──

  /** Bar sizes, finest first: an indicator may be computed on coarser bars than the chart's, never finer. */
  const BAR_ORDER = ["hourly", "daily", "weekly", "monthly"] as const;
  /** `sma(40)_weekly` → the call and the bars it is computed on. */
  const onBars = (expression: string): { call: string; bars?: "weekly" | "monthly" } => {
    const m = /^(.*\S)_(hourly|daily|weekly|monthly)$/i.exec(expression);
    if (!m) return { call: expression };
    const bars = m[2].toLowerCase();
    if (bars !== "weekly" && bars !== "monthly") throw new Error(`"${expression}": an indicator can be computed on weekly or monthly bars (…_weekly, …_monthly); for ${bars} bars set the chart's timeframe`);
    return { call: m[1], bars };
  };
  const { tryRun } = tryKit(k);

  // A pair's candles as Charts' indicators read them (lib/ratioCandles ratioCandlesAt: each field ÷ B's on the days
  // both legs have, weekly and monthly from each leg's own periods), from each leg's own bars, the period still
  // forming left out as Charts leaves it out (ChartPane splitPaneForming).
  const pairBars = async (legs: string[], tf: "daily" | "weekly" | "monthly"): Promise<Bars> => {
    const of = (b: Bars) => b.dates.map((time, i) => ({ time, open: b.open[i], high: b.high[i], low: b.low[i], close: b.close[i] }));
    const [ba, bb] = await Promise.all(legs.map(async (x) => {
      try { return (await k.barsOn(x, "daily")).bars; } catch (e) { const m = (e as Error).message; throw new Error(m.startsWith(x) ? m : `${x}: ${m}`); }
    }));
    let r = ratioCandlesAt({ a: of(ba), b: of(bb) }, tf);
    if (tf !== "daily" && r.length && (await Promise.all(legs.map((x) => k.barsOn(x, tf)))).some((x) => x.forming)) r = r.slice(0, -1);
    if (!r.length) throw new Error(`${legs[0]} and ${legs[1]} have no ${tf} bars on the same days`);
    return { dates: r.map((x) => String(x.time)), open: r.map((x) => x.open), high: r.map((x) => x.high), low: r.map((x) => x.low), close: r.map((x) => x.close), volume: r.map(() => 0) };
  };

  tool("save_chart", {
    title: "Save a chart",
    description: [
      "Build a chart and save it to Charts' My Charts menu, under its ticker, laid out as the page lays one out; nothing open changes. `ticker` is one name, or a pair as A/B (A ÷ B). `timeframe` is the bar size.",
      "`indicators` are alert-engine calls drawn on the price, as indicator_readings takes them (sma(200), rsi(14); list_indicators has them), with _weekly or _monthly at the end for those bars. Each is Charts' own indicator where the two agree, else the engine's line (`engine_lines`); one the engine can't compute here is refused, and nothing is saved.",
      "Switches: `heikin_ashi` (true, or { smooth, period }), `vwap`, `fibonacci`, `trendlines`. `panes`: a pane for each stored series of a workbook name (list_metrics), under the price; on a pair A's ÷ B's (A − B for a rate or a yield), so both need it. `pane_indicators` ({ pane, indicators }) draws calls on one, each checked on its line (no highs, lows or volume). `compare` adds names as Charts' + Add stock does: `below`, in a price pane of its own (`copy_indicators` copies the price's), or `overlay` on the price, which then reads as Compare %. A chart of that name is kept unless `replace: true`: only when the person asked to replace it.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80), ticker: z.string().min(1).max(40),
      timeframe: z.enum(SAVED_CHART_FREQUENCIES).default(SAVED_CHART_DEFAULTS.frequency), chart_type: z.enum(SAVED_CHART_TYPES).default(SAVED_CHART_DEFAULTS.chartType),
      indicators: z.array(z.string().min(1).max(200)).max(12).default([]),
      heikin_ashi: z.union([z.boolean(), z.object({ smooth: z.enum(SAVED_CHART_HA_SMOOTH), period: z.number().int().min(2).max(200) })]).default(false),
      vwap: z.boolean().default(false), fibonacci: z.boolean().default(false), trendlines: z.boolean().default(false),
      panes: z.array(z.string().min(1).max(80)).max(6).default([]), volume: z.boolean().default(SAVED_CHART_DEFAULTS.showVolume), log_scale: z.boolean().default(SAVED_CHART_DEFAULTS.log),
      compare: z.array(z.object({ ticker: z.string().min(1).max(40), mode: z.enum(["below", "overlay"]).default("below"), copy_indicators: z.boolean().default(false) }).strict()).max(4).default([]),
      pane_indicators: z.array(z.object({ pane: z.string().min(1).max(80), indicators: z.array(z.string().min(1).max(200)).min(1).max(8) }).strict()).max(6).default([]),
      replace: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Save a chart" },
  }, (async (a: {
    name: string; ticker: string; timeframe: SavedChartSpec["frequency"]; chart_type: SavedChartSpec["chartType"]; indicators: string[];
    heikin_ashi: boolean | { smooth: (typeof SAVED_CHART_HA_SMOOTH)[number]; period: number }; vwap: boolean; fibonacci: boolean; trendlines: boolean;
    panes: string[]; volume: boolean; log_scale: boolean; compare: { ticker: string; mode: "below" | "overlay"; copy_indicators: boolean }[];
    pane_indicators: { pane: string; indicators: string[] }[]; replace: boolean;
  }, ctx: Ctx) => {
    const name = a.name.trim();
    if (!name) throw new Error("the chart needs a name");
    // A pair is Charts' pair target "A/B" (lib/pairSymbol parsePairTicker, the page's rule): its price pane is the
    // legs' ratio candles, every other series A's ÷ B's. Plain names only: a basket leg's candles are the page's own.
    const pair = a.ticker.includes("/") ? parsePairTicker(a.ticker) : null;
    if (a.ticker.includes("/") && !pair) throw new Error(`"${a.ticker}" isn't a pair Charts reads: give it as A/B, each a ticker of up to 12 letters, digits, dots or dashes`);
    if (pair && [pair.a, pair.b].some((x) => x.toUpperCase().startsWith("BASKET:"))) throw new Error("a basket leg isn't taken here: give two names");
    if (pair && pair.a === pair.b) throw new Error(`${pair.a}/${pair.b} is one name over itself: give two different names`);
    const legs = pair ? [pair.a, pair.b] : null;
    const t = pair ? `${pair.a}/${pair.b}` : upper(a.ticker);
    if (!pair && !okTicker(t)) throw new Error(`"${a.ticker}" isn't a ticker`);
    if (pair && a.timeframe === "hourly") throw new Error("Charts builds a pair's candles from its legs' daily bars: pick daily, weekly or monthly");
    if (pair && a.vwap) throw new Error("a pair's candles have no volume (a ratio trades nothing), so VWAP has nothing to weigh: leave it off");

    // The panes under the price: stored series of a workbook name, by their exact names; on a pair, both legs'.
    const extra = [...new Set(a.panes.map((m) => m.trim()).filter((m) => m && m !== PRICE_METRIC))];
    if (extra.length) {
      const wb = await workbook(api);
      for (const leg of legs ?? [t]) {
        const me = wb.find((n) => upper(n.ticker) === leg);
        if (!me) throw new Error(pair ? `${leg} isn't a workbook name: a pair's pane is A's series over B's, so both legs need it` : `${t} isn't a workbook name: it has a price and no other series to put in a pane`);
        const missing = extra.filter((m) => !(me.metrics ?? []).includes(m));
        if (missing.length) throw new Error(`${leg} has no series called ${missing.map((m) => `"${m}"`).join(", ")}: list_metrics has the exact names`);
      }
    }

    // The name has prices at this bar size, and the engine computes each indicator on them: what Charts would refuse
    // under the indicator's row is refused here, before anything is saved.
    const expressions = a.indicators.map((e) => e.trim()).filter(Boolean);
    const barsFor = new Map<string, Bars>();
    const bars = async (tf: SavedChartSpec["frequency"]): Promise<Bars> => {
      if (!barsFor.has(tf)) barsFor.set(tf, legs ? await pairBars(legs, tf as "daily" | "weekly" | "monthly") : (await k.barsOn(t, tf)).bars);
      return barsFor.get(tf)!;
    };
    try { await bars(a.timeframe); }
    catch (e) { throw new Error(`the site has no ${a.timeframe} prices for ${t} (${(e as Error).message}): search_symbols finds a name's spelling`); }
    if (expressions.length && !d.series) throw new Error("the indicator engine isn't running on the server, so the indicators can't be checked: nothing was saved");
    for (const expression of expressions) {
      if (/[<>]|[=!]=/.test(expression.replace(/'[^']*'|"[^"]*"/g, ""))) throw new Error(`"${expression}" is a test, not an indicator: give the call alone (sma(200), not close > sma(200))`);
      const { call, bars: on } = onBars(expression);
      if (on && BAR_ORDER.indexOf(on) <= BAR_ORDER.indexOf(a.timeframe)) throw new Error(`"${expression}": ${on} bars aren't coarser than the chart's ${a.timeframe} bars, so drop the _${on}`);
      try { await d.series!(call, await bars(on ?? a.timeframe)); }
      catch (e) { throw new Error(`the engine can't compute "${expression}" on ${t}: ${(e as Error).message}`); }
    }

    // Indicators on a metric pane, as Charts' hand-off puts a research run's on the metric it ran on. The pane is a line,
    // one value a bar and no highs, lows, opens or volume, so each is checked on that line as the Alert indicator
    // computes one there: the engine refuses what reads what the line hasn't, rather than making it up.
    const paneAsks: NonNullable<SavedChartSpec["paneIndicators"]> = [];
    if (a.pane_indicators.length) {
      if (pair) throw new Error("`pane_indicators` are for one name's chart: Charts' hand-off puts none on a pair's panes");
      const line = async (m: string): Promise<Bars> => {
        const s2 = (await k.trailing(api, m, 17 * 252))[t];
        const pts = (s2?.dates ?? []).map((day, i) => ({ day, v: s2!.values[i] })).filter((x) => Number.isFinite(x.v));
        if (!pts.length) throw new Error(`${t} has no ${m} values to draw an indicator on`);
        const vs = pts.map((x) => x.v);
        return { dates: pts.map((x) => x.day), open: vs, high: vs, low: vs, close: vs };
      };
      for (const pi of a.pane_indicators) {
        const m = pi.pane.trim();
        if (m === PRICE_METRIC) throw new Error("the price pane's indicators are `indicators`: `pane_indicators` are for the metric panes in `panes`");
        if (!extra.includes(m)) throw new Error(`\`pane_indicators\`: the chart has no pane of "${m}": name it in \`panes\` too`);
        if (paneAsks.some((x) => x.metric === m)) throw new Error(`"${m}" is in \`pane_indicators\` twice: give its indicators together`);
        const exprs = [...new Set(pi.indicators.map((e) => e.trim()).filter(Boolean))];
        if (!d.series) throw new Error("the indicator engine isn't running on the server, so the indicators can't be checked: nothing was saved");
        const bars = await line(m);
        for (const expression of exprs) {
          if (/[<>]|[=!]=/.test(expression.replace(/'[^']*'|"[^"]*"/g, ""))) throw new Error(`"${expression}" is a test, not an indicator: give the call alone (sma(200), not close > sma(200))`);
          const { call, bars: on } = onBars(expression);
          if (on && BAR_ORDER.indexOf(on) <= BAR_ORDER.indexOf(a.timeframe)) throw new Error(`"${expression}": ${on} bars aren't coarser than the chart's ${a.timeframe} bars, so drop the _${on}`);
          try { await d.series(call, bars, "candles"); }
          catch (e) { throw new Error(`the engine can't compute "${expression}" on ${t}'s ${m}, a line of one value a bar (no highs, lows, opens or volume): ${(e as Error).message}`); }
        }
        paneAsks.push({ metric: m, expressions: exprs });
      }
    }

    // Names compared, as Charts' "+ Add stock" adds them (lib/comparedLayout): one name each, once, not the chart's
    // own, with prices at the chart's bar size; one below that copies the indicators has them checked on its own bars.
    const compared: NonNullable<SavedChartSpec["compared"]> = [];
    if (a.compare.length) {
      const wb = await workbook(api);
      for (const c of a.compare) {
        const sym = upper(c.ticker.trim());
        if (sym.includes("/") || !okTicker(sym)) throw new Error(`"${c.ticker}" in \`compare\` isn't a ticker: each name compared is one name`);
        if (sym === t) throw new Error(`${sym} is already the main chart: compare another name`);
        if (compared.some((x) => x.ticker === sym)) throw new Error(`${sym} is in \`compare\` twice`);
        if (c.mode === "overlay" && c.copy_indicators) throw new Error("`copy_indicators` is for a name below: an overlay is drawn on the price pane, among its indicators");
        let own: Bars;
        try { own = (await k.barsOn(sym, a.timeframe)).bars; }
        catch (e) { throw new Error(`the site has no ${a.timeframe} prices for ${sym} (${(e as Error).message}): search_symbols finds a name's spelling`); }
        if (c.copy_indicators) for (const expression of expressions) {
          const { call, bars: on } = onBars(expression);
          try { await d.series!(call, on ? (await k.barsOn(sym, on)).bars : own); }
          catch (e) { throw new Error(`the engine can't compute "${expression}" on ${sym}, which copies the chart's indicators: ${(e as Error).message}`); }
        }
        // The page's label for the name (Dashboard stockLabel): with its name where the workbook has one.
        const nm = wb.find((n) => upper(n.ticker) === sym)?.name;
        compared.push({ ticker: sym, mode: c.mode, copyIndicators: c.copy_indicators, label: nm ? `${sym} · ${nm}` : sym });
      }
    }

    const have = (need(await api.get("/api/custom-charts"), "the saved charts") ?? []) as SavedChartRow[];
    const twin = have.find((c) => same(c.name, name));
    if (twin && !a.replace) return { saved: false, already_there: savedChartSummary(twin), note: "a chart of this name exists: pick another name, or pass replace: true if the person asked to replace it" };

    // The state is built by the page's own code, in the screens' worker (lib/savedChart.ts): its defaults with what was asked.
    const spec: SavedChartSpec = {
      ...SAVED_CHART_DEFAULTS, ticker: t, metrics: [PRICE_METRIC, ...extra], frequency: a.timeframe, chartType: a.chart_type, showVolume: a.volume, log: a.log_scale, expressions,
      switches: { ...(a.heikin_ashi ? { heikinAshi: a.heikin_ashi } : {}), ...(a.vwap ? { vwap: true as const } : {}), ...(a.fibonacci ? { fibLevels: true as const } : {}), ...(a.trendlines ? { autoTrendlines: true as const } : {}) },
      ...(compared.length ? { compared } : {}), ...(paneAsks.length ? { paneIndicators: paneAsks } : {}),
    };
    const run = await tryRun("research-chart-state", spec, false, ctx);
    if (run.status === "running") return { saved: false, running: true, note: "the site is busy with another run: call save_chart again with the same arguments" };
    const built = run.data as BuiltSavedChart | undefined;
    if (!built?.state?.panes?.length) throw new Error("the site built no chart: nothing was saved");
    if (built.valuations.length) throw new Error(`a valuation is a pane, not a line on the price: name its series in \`panes\` (list_metrics) and leave it out of \`indicators\` (${built.valuations.join(", ")})`);
    for (const p of built.panes ?? []) {
      if (p.valuations.length) throw new Error(`a valuation is a pane of its own, not a line on the ${p.metric} pane: name its series in \`panes\` (${p.valuations.join(", ")})`);
      if (p.onCandlesOnly.length) throw new Error(`Charts draws ${p.onCandlesOnly.map((e) => `"${e}"`).join(", ")} on candles only, and the ${p.metric} pane is a line: it would draw nothing there, so nothing was saved`);
    }

    // Charts' own save: a new chart, or its "update" for the one being replaced.
    const stored = need(twin ? await api.post(`/api/custom-charts/${twin.id}/update`, { state: built.state }) : await api.post("/api/custom-charts", { name, state: built.state }), "saving the chart") as { id?: number; name?: string };
    return {
      saved: true, ...(twin ? { replaced: true } : {}), id: stored?.id ?? twin?.id ?? null, name: stored?.name ?? twin?.name ?? name, ticker: t, timeframe: a.timeframe,
      panes: spec.metrics.map((m) => (m === PRICE_METRIC ? "price" : m)), on_the_price: built.drawn,
      ...(built.engine.length ? { engine_lines: built.engine } : {}), ...(built.omitted.length ? { not_drawn: built.omitted } : {}),
      ...(compared.length ? { compared: compared.map((c) => ({ ticker: c.ticker, mode: c.mode, ...(c.copyIndicators ? { indicators: "copied" } : {}) })) } : {}),
      ...((built.panes ?? []).length ? { on_panes: Object.fromEntries((built.panes ?? []).map((p) => [p.metric, {
        drawn: p.drawn, ...(p.engine.length ? { engine_lines: p.engine } : {}), ...(p.omitted.length ? { not_drawn: p.omitted } : {}),
      }])) } : {}),
      // Its link (lib/chartLinks `?chart=<id>`) opens it as the My Charts menu does.
      open_it: d.origin && typeof (stored?.id ?? twin?.id) === "number" ? chartLink(d.origin, (stored?.id ?? twin?.id)!) : `Charts, the My Charts menu: it is listed under ${t}`,
      listed: `Charts, the My Charts menu, under ${t}`, saved_charts: have.length + (twin ? 0 : 1),
    };
  }), true);

  // Charts' rename box on a saved chart (ChartArea → Dashboard renameCustomChartMut): the trimmed name, posted to its
  // rename route, which changes the name and nothing else.
  tool("rename_chart", {
    title: "Rename a saved chart",
    description: "Rename one of Charts' saved charts (its My Charts menu), as its rename box does: `chart` is its id or its exact name (list_charts has both), `name` the new name. Only the name changes: the chart, its data source and its place in the menu stay. A name another saved chart has is refused, so that each can still be found by name; two charts of one name are told apart by id.",
    inputSchema: { chart: z.union([z.number().int().positive(), z.string().min(1).max(80)]), name: z.string().min(1).max(80) },
    annotations: { ...CHANGES, title: "Rename a saved chart" },
  }, (async (a: { chart: number | string; name: string }) => {
    const name = a.name.trim();
    if (!name) throw new Error("the new name is empty");
    const have = (need(await api.get("/api/custom-charts"), "the saved charts") ?? []) as SavedChartRow[];
    const hits = typeof a.chart === "number" ? have.filter((c) => c.id === a.chart) : have.filter((c) => same(c.name, a.chart as string));
    if (!hits.length) throw new Error(`no saved chart ${typeof a.chart === "number" ? `has id ${a.chart}` : `is called "${a.chart}"`}: list_charts has them`);
    if (hits.length > 1) throw new Error(`${hits.length} saved charts are called "${hits[0].name}" (ids ${hits.map((c) => c.id).join(", ")}): give the id`);
    const chart = hits[0];
    if (chart.name === name) return { renamed: false, chart: savedChartSummary(chart), note: "it already has this name" };
    const taken = have.find((c) => c.id !== chart.id && same(c.name, name));
    if (taken) throw new Error(`another saved chart is called "${taken.name}" (id ${taken.id}): give another name`);
    const was = savedChartSummary(chart);
    const now = need(await api.post(`/api/custom-charts/${chart.id}/rename`, { name }), "renaming the chart") as SavedChartRow;
    return { renamed: true, id: chart.id, was: was.name, name: now?.name ?? name, chart: savedChartSummary({ ...chart, ...(now ?? {}), name: now?.name ?? name }) };
  }), true);

  // Charts' "Save view" (ChartArea handleSaveView → Dashboard saveChartViewMut): a name and the series' metrics, in
  // pane order, posted to the view templates' route, which stamps the data mode. Picking it in the view menu's Custom
  // Views lays the active name out with one pane a metric.
  tool("save_chart_view", {
    title: "Save a view on Charts",
    description: "Save a view on Charts, as its view menu's \"Save view\" does: a name and the series it lays out, one pane each in order, for whichever name is active when it is picked (the menu's Custom Views). `metrics` are stored series by their exact names (list_metrics has them), with `close` (or `price`) for the price; each is kept once. A view is the same for every name, so it holds no ticker: save_chart saves one name's chart. A name a built-in view has is refused, since the saved one would stand in for it. A saved view of the name is kept unless `replace: true`, which saves the new one and then deletes the old. delete_saved (kind `chart_view`) deletes one.",
    inputSchema: { label: z.string().min(1).max(80), metrics: z.array(z.string().min(1).max(80)).min(1).max(12), replace: z.boolean().default(false) },
    annotations: { ...DELETES, title: "Save a view on Charts" },
  }, (async (a: { label: string; metrics: string[]; replace: boolean }) => {
    const asked = a.metrics.map((m) => (/^\s*price\s*$/i.test(m) ? PRICE_METRIC : m.trim()));
    const view = chartViewToSave(a.label, asked.filter(Boolean));
    if (!view) throw new Error(a.label.trim() ? "the view needs at least one series" : "the view needs a name");
    const builtIn = BUILT_IN_VIEW_LABELS.find((l) => same(l, view.label));
    if (builtIn) throw new Error(`Charts has a built-in view called "${builtIn}": a saved view of that name would stand in for it, so give another name`);
    const held = new Set<string>([PRICE_METRIC]);
    for (const n of await workbook(api)) for (const m of n.metrics ?? []) held.add(m);
    const missing = view.metrics.filter((m) => !held.has(m));
    if (missing.length) throw new Error(`no workbook name has a series called ${missing.map((m) => `"${m}"`).join(", ")}: list_metrics has the exact names`);
    const have = savedViews(need(await api.get("/api/chart-view-templates"), "the saved views"));
    const twins = have.filter((v) => same(v.label, view.label));
    if (twins.length && !a.replace) return { saved: false, already_there: twins.map(viewShown), note: "a view of this name is saved: pick another name, or pass replace: true if the person asked to replace it" };
    // The page's own post: { label, metrics }.
    const stored = need(await api.post("/api/chart-view-templates", view), "saving the view") as { id?: number; label?: string; dataMode?: string };
    for (const old of twins) need(await api.post(`/api/chart-view-templates/${old.id}/delete`, {}), "deleting the view it replaces");
    return {
      saved: true, ...(twins.length ? { replaced: twins.map(viewShown) } : {}), id: stored?.id ?? null, label: stored?.label ?? view.label, metrics: view.metrics,
      ...(stored?.dataMode ? { data_source: stored.dataMode } : {}), open_it: "Charts, the view menu's Custom Views: picking it lays out the active name", views_now: have.length - twins.length + 1,
    };
  }), true);

  tool("delete_chart", {
    title: "Delete a saved chart",
    description: "Delete one of Charts' saved charts (its My Charts menu), by `chart`: its id, or its exact name (list_charts has both). Only when the person asked for that chart to be deleted: it can't be brought back. Two charts of one name are told apart by id.",
    inputSchema: { chart: z.union([z.number().int().positive(), z.string().min(1).max(80)]) },
    annotations: { ...DELETES, title: "Delete a saved chart" },
  }, (async (a: { chart: number | string }) => {
    const have = (need(await api.get("/api/custom-charts"), "the saved charts") ?? []) as SavedChartRow[];
    const hits = typeof a.chart === "number" ? have.filter((c) => c.id === a.chart) : have.filter((c) => same(c.name, a.chart as string));
    if (!hits.length) throw new Error(`no saved chart ${typeof a.chart === "number" ? `has id ${a.chart}` : `is called "${a.chart}"`}: list_charts has them`);
    if (hits.length > 1) throw new Error(`${hits.length} saved charts are called "${hits[0].name}" (ids ${hits.map((c) => c.id).join(", ")}): give the id`);
    const was = savedChartSummary(hits[0]);
    need(await api.post(`/api/custom-charts/${hits[0].id}/delete`, {}), "deleting the chart");
    return { deleted: true, chart: was, saved_charts: have.length - 1 };
  }), true);

  tool("save_scan_setup", {
    title: "Save a Scanner template",
    description: [
      "Save a set of tests as a Scanner template, as the Scanner's own \"Save template\" does: the tests, their AND/OR, the timeframe and the look-back, to load again from its \"Load template…\" menu. A template holds no list of names: it is the question, to run on any list.",
      "Tests are engine comparisons, as screen takes them, and are read by the engine first: one it can't read is refused. A template of that name is kept unless `replace: true`. A Scanner preset (a scan with what it scans) is save_scanner_preset; multi-timeframe setups are saved on the site.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80), conditions: z.array(z.string().min(1).max(300)).min(1).max(30), logic: z.enum(["AND", "OR"]).default("AND"), timeframe: TF.default("daily"),
      lookback_bars: z.number().int().min(0).max(100).default(0), replace: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Save a Scanner template" },
  }, (async (a: { name: string; conditions: string[]; logic: "AND" | "OR"; timeframe: "hourly" | "daily" | "weekly" | "monthly"; lookback_bars: number; replace: boolean }) => {
    const name = a.name.trim(), conditions = a.conditions.map((c) => c.trim()), timeframe = SCAN_TF[a.timeframe];
    if (!name) throw new Error("the template needs a name");
    const have = await sa<{ name: string; savedAt?: string }[]>(api, "scanner-template-actions", "listScannerTemplates", []);
    const twin = have.find((x) => same(x.name, name));
    if (twin && !a.replace) return { saved: false, already_there: { name: twin.name, saved_at: twin.savedAt ?? null }, note: "a template of this name exists: pick another name, or pass replace: true" };
    await readable((await workbook(api)).slice(0, 5).map((n) => upper(n.ticker)), conditions, a.logic, timeframe);
    // The Scanner page's own object (app/scanner/page.tsx handleSaveTemplate), one flat list of tests.
    const template = { kind: "template", name: twin?.name ?? name, conditions, combinationLogic: a.logic, enableMixedTimeframe: false, timeframeGroups: [], interGroupLogic: "AND", timeframe, lookbackDays: a.lookback_bars, savedAt: new Date().toISOString() };
    await sa<void>(api, "scanner-template-actions", "saveScannerTemplate", [template]);
    return { saved: true, name: template.name, ...(twin ? { replaced: true } : {}), tests: conditions.length, logic: a.logic, timeframe: a.timeframe, templates_now: have.length + (twin ? 0 : 1) };
  }), true);

  // ── A Scanner preset (docs/mcp-full-app-plan.md A2): the Scanner's own "Save preset", a scan with what it scans ──
  /** The Scanner's filters as the tool takes them, each the listings' own field (applyStockDatabaseFilters). */
  const PRESET_FILTERS = {
    countries: ["countries", "country"], exchanges: ["exchanges", "exchange"], economies: ["economies", "rbicsEconomy"], sectors: ["sectors", "rbicsSector"],
    subsectors: ["subsectors", "rbicsSubsector"], industry_groups: ["industryGroups", "rbicsIndustryGroup"], industries: ["industries", "rbicsIndustry"],
    subindustries: ["subindustries", "rbicsSubindustry"], issuers: ["issuers", "etfIssuer"], asset_classes: ["assetClasses", "etfAssetClass"],
    focuses: ["focuses", "etfFocus"], niches: ["niches", "etfNiche"],
  } as const satisfies Record<string, readonly [keyof StockDatabaseFiltersState, keyof FullStockMetadataRow]>;
  const RBICS_FILTERS = ["economies", "sectors", "subsectors", "industry_groups", "industries", "subindustries"], ETF_FILTERS = ["issuers", "asset_classes", "focuses", "niches"];
  type PresetFilterArgs = Partial<Record<keyof typeof PRESET_FILTERS, string[]>> & { asset_type?: AssetTypeFilter };
  const storedPresets = () => sa<SavedPreset[]>(api, "scanner-preset-actions", "listScannerPresets", []);
  /** What a stored preset scans, in a few words. */
  const presetScans = (p: Partial<SavedPreset>): Record<string, unknown> => {
    const names = (s?: string) => (s ?? "").split(/[\s,;]+/).filter(Boolean).length;
    if (p.pairMode) return p.pairSource === "portfolio" ? { pairs_of_list: p.portfolioId ?? null } : { pairs_of: names(p.ratioGroupTickers) };
    if (p.universeSource === "symbols") return { names: names(p.symbolList) };
    const f = p.filters as Partial<StockDatabaseFiltersState> | undefined;
    const on = f ? Object.entries(f).filter(([k, v]) => (k === "assetType" ? v !== "All" : Array.isArray(v) && v.length)).map(([k]) => k) : [];
    return { ...(p.portfolioId && p.portfolioId !== "All" ? { list: p.portfolioId } : {}), ...(p.universeSource === "universe" && p.universeKey ? { universe: p.universeKey } : {}), ...(on.length ? { filters: on } : {}), ...(!on.length && (p.portfolioId ?? "All") === "All" && p.universeSource !== "universe" ? { every_listing: true } : {}) };
  };

  tool("save_scanner_preset", {
    title: "Save a Scanner preset",
    description: [
      "Save a scan as a Scanner preset, as the Scanner's own \"Save preset\" does: its tests, their AND/OR, the timeframe, the look-back and what it scans, to load again from the page's presets (a template, save_scan_setup, is the tests alone).",
      "What it scans: `tickers` (the page's own symbol list), `list` (a saved list, one of the Book's or an auto basket, by name or id, as its list picker picks one), `pairs_of` (names read as a ratio group: every pair among them) or `list_pairs` (a saved list's own pairs). `filters` narrows `list`, or picks listings alone, by the alert database's own spellings (listings has them).",
      "Tests are engine comparisons, as screen takes them, read by the engine first. What isn't given is as the Scanner opens. A preset of that name is kept unless `replace: true` (the page would overwrite it); delete_saved deletes one.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(120), conditions: z.array(z.string().min(1).max(300)).min(1).max(30), logic: z.enum(["AND", "OR"]).default("AND"), timeframe: TF.default("daily"),
      lookback_bars: z.number().int().min(0).max(100).default(0).describe("also passes when the tests held on any of this many bars before the newest"),
      tickers: z.array(z.string()).min(1).max(2000).optional().describe("the names to scan, as the site spells them"),
      list: z.string().min(1).max(200).optional().describe("a saved list, the Book's (book:all, book:long, book:short) or an auto basket, by its name or id"),
      pairs_of: z.array(z.string()).min(2).max(200).optional().describe("names whose every pair is scanned as a ratio"),
      list_pairs: z.string().min(1).max(200).optional().describe("a saved list whose own pairs are scanned as ratios"),
      filters: z.object({
        ...Object.fromEntries(Object.keys(PRESET_FILTERS).map((k) => [k, z.array(z.string().min(1).max(120)).min(1).max(60)])),
        asset_type: z.enum(["All", "Stocks", "ETFs", "Futures"]),
      }).partial().strict().optional().describe(`the Scanner's filters, each a list of values as the alert database spells them: ${Object.keys(PRESET_FILTERS).join(", ")}, and asset_type (All, Stocks, ETFs or Futures; RBICS levels read stocks, the ETF fields ETFs)`),
      replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a Scanner preset" },
  }, (async (a: { name: string; conditions: string[]; logic: "AND" | "OR"; timeframe: "hourly" | "daily" | "weekly" | "monthly"; lookback_bars: number; tickers?: string[]; list?: string; pairs_of?: string[]; list_pairs?: string; filters?: PresetFilterArgs; replace: boolean }) => {
    const name = a.name.trim(), conditions = a.conditions.map((c) => c.trim()), timeframe = SCAN_TF[a.timeframe] as ScannerTimeframe;
    if (!name) throw new Error("the preset needs a name");
    const given = [a.tickers && "tickers", a.list && "list", a.pairs_of && "pairs_of", a.list_pairs && "list_pairs"].filter(Boolean) as string[];
    if (given.length > 1) throw new Error(`give one of tickers, list, pairs_of or list_pairs, not ${given.join(" and ")}`);
    if (!given.length && !a.filters) throw new Error("say what it scans: tickers, list, pairs_of, list_pairs or filters");
    if (a.filters && (a.tickers || a.pairs_of || a.list_pairs)) throw new Error("filters narrow a list or the listings: the Scanner doesn't read them on a symbol list or on pairs");
    const f = a.filters ?? {}, assetType = f.asset_type ?? SCANNER_OPENS.filters.assetType;
    const used = Object.keys(PRESET_FILTERS).filter((k) => (f as Record<string, unknown>)[k]);
    const offType = used.filter((k) => (RBICS_FILTERS.includes(k) && (assetType === "ETFs" || assetType === "Futures")) || (ETF_FILTERS.includes(k) && (assetType === "Stocks" || assetType === "Futures")));
    if (offType.length) throw new Error(`with asset_type ${assetType} the Scanner doesn't read ${offType.join(", ")}`);
    const have = await storedPresets();
    const twin = have.find((x) => same(String(x.name ?? ""), name));
    if (twin && !a.replace) return { saved: false, already_there: { name: twin.name, tests: Array.isArray(twin.conditions) ? twin.conditions.length : null, saved_at: twin.savedAt ?? null }, note: "a preset of this name exists: pick another name, or pass replace: true to write over it" };
    // The list, as the Scanner's list picker offers it (viz/lists/lists-model pickedLists): saved lists, the Book's, auto baskets.
    const pickList = async (asked: string) => {
      const lists = pickedLists(need(await api.get("/api/lists?book=1&auto=1"), "the saved lists"));
      const hits = lists.filter((l) => l.portfolioId === asked.trim()).length ? lists.filter((l) => l.portfolioId === asked.trim()) : lists.filter((l) => same(l.name, asked));
      if (!hits.length) throw new Error(`no list "${asked}": saved_lists has them (or book:all, book:long, book:short)`);
      if (hits.length > 1) throw new Error(`${hits.length} lists are called "${hits[0].name}" (${hits.map((l) => l.portfolioId).join(", ")}): give its id`);
      return hits[0];
    };
    const st = { ...SCANNER_OPENS, conditions, combinationLogic: a.logic, timeframe, lookbackDays: a.lookback_bars };
    let scans: Record<string, unknown> = {}, missing: string[] = [];
    const symbolsOf = async (names: string[]) => {
      const asked = [...new Set(names.map(upper).filter(okTicker))];
      const { symbol } = await alertSymbols(api, asked);
      missing = asked.filter((t) => !symbol.has(t));
      const out = [...new Set(asked.filter((t) => symbol.has(t)).map((t) => symbol.get(t)!))];
      if (!out.length) throw new Error(`none of these is in the alert price database: ${missing.slice(0, 20).join(", ")}`);
      return out;
    };
    if (a.tickers) {
      const syms = await symbolsOf(a.tickers);
      Object.assign(st, { universeSource: "symbols", symbolList: syms.join(", ") });
      scans = { names: syms.length };
    } else if (a.pairs_of) {
      const syms = await symbolsOf(a.pairs_of);
      if (syms.length < 2) throw new Error("a ratio group needs two names in the alert price database at least");
      Object.assign(st, { pairMode: true, pairSource: "group", ratioGroupTickers: syms.join(", ") });
      scans = { pairs_of: syms.length, pairs: (syms.length * (syms.length - 1)) / 2 };
    } else if (a.list_pairs) {
      const l = await pickList(a.list_pairs);
      if (!l.pairs.length) throw new Error(`the list "${l.name}" has no pairs with both legs in the alert price database`);
      Object.assign(st, { pairMode: true, pairSource: "portfolio", portfolioId: l.portfolioId });
      scans = { list_pairs: l.name, id: l.portfolioId, pairs: l.pairs.length };
    } else if (a.list) {
      const l = await pickList(a.list);
      Object.assign(st, { portfolioId: l.portfolioId });
      scans = { list: l.name, id: l.portfolioId, members: l.members, with_alert_symbol: l.tickers.length };
    }
    if (a.filters) {
      // Each value is one the listings hold (the page's filter menus offer only those), and the count is the page's own filter.
      const r = await sa<{ data?: FullStockMetadataRow[]; error?: string }>(api, "stock-database-actions", "getFullStockMetadata", []);
      if (!r?.data) throw new Error(`the alert database's listings didn't answer: ${r?.error ?? "no answer"}`);
      const filters: StockDatabaseFiltersState = { ...SCANNER_OPENS.filters, assetType };
      for (const k of used) {
        const [key, field] = PRESET_FILTERS[k as keyof typeof PRESET_FILTERS], want = [...new Set((f as Record<string, string[]>)[k].map((v) => v.trim()))];
        const held = new Set(r.data.map((row) => String(row[field] ?? "")).filter(Boolean));
        const off = want.filter((v) => !held.has(v));
        if (off.length) throw new Error(`no listing has ${k} ${off.map((v) => `"${v}"`).join(", ")} (listings gives the alert database's own spellings)`);
        (filters[key] as string[]) = want;
      }
      st.filters = filters;
      const picked = applyStockDatabaseFilters(r.data, filters);
      scans = { ...scans, filters: Object.fromEntries([...used.map((k) => [k, (f as Record<string, string[]>)[k].length]), ...(assetType !== "All" ? [["asset_type", assetType]] : [])]), listings_now: picked.length };
    }
    await readable((await workbook(api)).slice(0, 5).map((n) => upper(n.ticker)), conditions, a.logic, timeframe);
    // The Scanner page's own object (app/scanner/page.tsx handleSavePreset → lib/scanner-preset scannerPresetOf).
    const preset = scannerPresetOf(twin?.name ?? name, st, new Date().toISOString())!;
    await sa<void>(api, "scanner-preset-actions", "saveScannerPreset", [preset]);
    return { saved: true, name: preset.name, ...(twin ? { replaced: true } : {}), tests: conditions.length, logic: a.logic, timeframe: a.timeframe, lookback_bars: a.lookback_bars, scans, ...(missing.length ? { not_in_alert_database: missing } : {}), presets_now: have.length + (twin ? 0 : 1) };
  }), true);

  tool("save_ranking_template", {
    title: "Save a ranking template",
    description: [
      "Save a set of metrics as a template on the Ranking page, as its own \"Save template\" does: `label`, and the `metrics` it ranks on (exact names from list_metrics). `lower_is_better` names the metrics where a low value ranks first (a multiple); the rest rank high first. `weights` gives a metric a relative weight in the composite (equal unless given).",
      "`revisions_metric` also turns on the estimate-revision columns for that series. A template of that label isn't saved twice; delete_saved deletes one. save_screener_preset saves a Stock Screener preset.",
    ].join(" "),
    inputSchema: {
      label: z.string().min(1).max(80), metrics: z.array(z.string().min(1).max(80)).min(1).max(40), lower_is_better: z.array(z.string().max(80)).max(40).optional(),
      weights: z.record(z.string(), z.number().positive().max(1000)).optional(), revisions_metric: z.string().max(80).optional(),
    },
    annotations: { ...CHANGES, title: "Save a ranking template" },
  }, (async (a: { label: string; metrics: string[]; lower_is_better?: string[]; weights?: Record<string, number>; revisions_metric?: string }) => {
    const label = a.label.trim(), metrics = [...new Set(a.metrics.map((m) => m.trim()))];
    if (!label) throw new Error("the template needs a label");
    const known = new Set((await workbook(api)).flatMap((n) => n.metrics ?? []));
    const named = [...metrics, ...(a.lower_is_better ?? []), ...Object.keys(a.weights ?? {}), ...(a.revisions_metric ? [a.revisions_metric] : [])].map((m) => m.trim());
    const unknown = [...new Set(named.filter((m) => !known.has(m)))];
    if (unknown.length) throw new Error(`not a metric the workbook stores: ${unknown.join(", ")} (list_metrics has the exact names)`);
    const outside = [...(a.lower_is_better ?? []), ...Object.keys(a.weights ?? {})].map((m) => m.trim()).filter((m) => !metrics.includes(m));
    if (outside.length) throw new Error(`a direction or a weight for a metric the template doesn't rank on: ${[...new Set(outside)].join(", ")}`);
    const have = (need(await api.get("/api/ranking-templates"), "the ranking templates") ?? []) as { id: number; label: string }[];
    const twin = have.find((x) => same(x.label, label));
    if (twin) return { saved: false, already_there: { id: twin.id, label: twin.label }, note: "a template of this label exists: pick another label, or delete that one first (delete_saved)" };
    const low = new Set((a.lower_is_better ?? []).map((m) => m.trim()));
    // The page's own body (pages/Ranking.tsx handleSaveTemplate): only the metrics read lower-is-better (−1), and only
    // the weights that aren't 1; the rest are the page's defaults when it loads the template.
    const directions = Object.fromEntries(metrics.filter((m) => low.has(m)).map((m) => [m, -1]));
    const weights = Object.fromEntries(Object.entries(a.weights ?? {}).map(([m, w]) => [m.trim(), w] as const).filter(([, w]) => w !== 1));
    const made = need(await api.post("/api/ranking-templates", {
      label, metrics, showRevisions: !!a.revisions_metric, revMetric: a.revisions_metric?.trim() || undefined,
      metricWeights: Object.keys(weights).length ? weights : undefined, metricDirections: Object.keys(directions).length ? directions : undefined,
    }), "saving the template") as { id?: number };
    return { saved: true, id: made?.id ?? null, label, metrics, lower_is_better: metrics.filter((m) => low.has(m)), ...(Object.keys(weights).length ? { weights } : {}), ...(a.revisions_metric ? { revisions_metric: a.revisions_metric.trim() } : {}), templates_now: have.length + 1 };
  }), true);

  // ── The small deletes (docs/mcp-full-app-plan.md A4): one tool, each kind through its page's own delete ──
  type Saved = { id: number | string; label: string; [k: string]: unknown };
  const setupsLogs = async (): Promise<Saved[]> => ((need(await api.get("/api/setups-log"), "the Setups log")?.logs ?? []) as { id: number; name: string }[]).map((l) => ({ ...l, label: l.name }));
  const SAVED_KINDS: Record<string, { what: string; list: () => Promise<Saved[]>; del: (id: Saved["id"]) => Promise<unknown>; shown: (x: Saved) => Record<string, unknown> }> = {
    // The Book page's snapshot delete (lib/bookStore deleteBookSnapshot): the list without it, kept newest first.
    // Pair Rank's Delete (pages/PairRank.tsx deleteComposite): every composite of that name.
    pair_composite: {
      what: "a composite of judges saved on Pair Rank",
      list: async () => (await storedComposites()).map((c) => ({ ...c, label: c.name })),
      del: async (id) => {
        const have = await storedComposites(), hit = have.find((c) => c.id === id);
        return hit ? need(await api.post(COMPOSITES_PATH, { value: { composites: withoutComposite(have, hit.name) } }), "deleting the composite") : null;
      },
      shown: (x) => ({ id: x.id, name: x.label, judges: Array.isArray(x.specs) ? x.specs.length : null, combine: (x.combine as CombineCfg | undefined)?.rule ?? "mean", saved: x.savedAt ?? null }),
    },
    // The judge builder's library delete (pages/PairRank.tsx deleteLibJudge): every judge of that name.
    pair_judge: {
      what: "one of your judges saved from Pair Rank's judge builder",
      list: async () => (await storedJudges()).map((j) => ({ ...j, label: j.name })),
      del: async (id) => {
        const have = await storedJudges(), hit = have.find((j) => j.id === id);
        if (!hit) return null;
        const { withoutLibJudge } = await import("@/lib/pairRankJudgeBuild");
        return need(await api.post(JUDGES_PATH, { value: { judges: withoutLibJudge(have, hit.name) } }), "deleting the judge");
      },
      shown: (x) => {
        const pipe = x.pipe as IndicatorPipe | undefined;
        return { id: x.id, name: x.label, use: pipe?.use ?? null, source: pipe?.source?.mode ?? null, indicators: pipe?.steps?.map((st) => st.ind) ?? [], sign: x.sign ?? 1, saved: x.savedAt ?? null };
      },
    },
    book_snapshot: {
      what: "a snapshot of the Long/Short Book (its label is its day)",
      list: async () => normalizeSnapshots(need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_SNAPSHOTS_PREF)}`), "the Book's snapshots")?.value)
        .map((x) => ({ ...x, label: x.date })),
      del: async (id) => {
        const path = `/api/prefs/${encodeURIComponent(BOOK_SNAPSHOTS_PREF)}`;
        const snaps = normalizeSnapshots(need(await api.get(path), "the Book's snapshots")?.value);
        return need(await api.post(path, { value: sortSnapshots(snaps.filter((x) => x.id !== id)) }), "deleting the snapshot");
      },
      shown: (x) => ({ id: x.id, date: x.label, ...(x.note ? { note: x.note } : {}), longs: Array.isArray(x.longs) ? x.longs.length : null, shorts: Array.isArray(x.shorts) ? x.shorts.length : null }),
    },
    wall: wallKind(api, need),
    pair_template: pairTemplateKind(api, need),
    universal_screen: universalScreenKind(api, need),
    // The Workspaces menu's delete (WorkspaceManager handleDelete): one saved workspace, never the app's autosave.
    workspace: {
      what: "a workspace saved from the Workspaces menu (the whole app as it stood in a tab)",
      list: async () => savedWorkspaces(need(await api.get("/api/workspaces"), "the saved workspaces")).map((w) => ({ ...w, label: w.name })),
      del: async (id) => need(await api.post(`/api/workspaces/${id}/delete`, {}), "deleting the workspace"),
      shown: (x) => workspaceShown(x as unknown as WorkspaceRow),
    },
    // Charts' view menu's delete (ChartArea → Dashboard deleteChartViewMut): one view, by its id.
    chart_view: {
      what: "a view saved on Charts (its view menu's Custom Views)",
      list: async () => savedViews(need(await api.get("/api/chart-view-templates"), "the saved views")).map((v) => ({ ...v })),
      del: async (id) => need(await api.post(`/api/chart-view-templates/${id}/delete`, {}), "deleting the view"),
      shown: (x) => viewShown(x as unknown as SavedView),
    },
    // The Stock Screener's delete (pages/Screener.tsx deletePresetMut): one preset, by its id.
    screener_preset: {
      what: "a Stock Screener preset",
      list: async () => (need(await api.get("/api/screener-presets"), "the screener presets") ?? []) as Saved[],
      del: async (id) => need(await api.post(`/api/screener-presets/${id}/delete`, {}), "deleting the preset"),
      shown: (x) => ({ id: x.id, label: x.label, conditions: presetConditionCount({ conditions: x.conditions }), saved: x.createdAt ?? null }),
    },
    // The Ranking page's delete (pages/Ranking.tsx deleteTemplateMut).
    ranking_template: {
      what: "a Ranking page template",
      list: async () => (need(await api.get("/api/ranking-templates"), "the ranking templates") ?? []) as Saved[],
      del: async (id) => need(await api.post(`/api/ranking-templates/${id}/delete`, {}), "deleting the template"),
      shown: (x) => ({ id: x.id, label: x.label, metrics: typeof x.metrics === "string" ? (() => { try { return JSON.parse(x.metrics as string); } catch { return x.metrics; } })() : x.metrics ?? null }),
    },
    // The Scanner's delete (app/scanner/page.tsx handleDeleteTemplate → useDeleteScannerTemplate): keyed by the stored
    // name, which is its id here. The ready-made templates aren't saved, so they aren't listed.
    scanner_template: {
      what: "a Scanner template you saved (its \"Load template…\" menu; the ready-made ones can't be deleted)",
      list: async () => (await sa<{ name: string; conditions?: string[]; combinationLogic?: string; timeframe?: string; savedAt?: string }[]>(api, "scanner-template-actions", "listScannerTemplates", []))
        .map((t) => ({ ...t, id: t.name, label: t.name })),
      del: async (id) => sa<void>(api, "scanner-template-actions", "deleteScannerTemplate", [String(id)]),
      shown: (x) => ({ name: x.label, tests: Array.isArray(x.conditions) ? x.conditions.length : null, logic: x.combinationLogic ?? null, timeframe: x.timeframe ?? null, saved_at: x.savedAt ?? null }),
    },
    // The Scanner's preset delete (app/scanner/page.tsx handleDeletePreset → useDeleteScannerPreset): keyed by its name.
    scanner_preset: {
      what: "a Scanner preset (a scan with what it scans: its presets menu)",
      list: async () => (await storedPresets()).map((p) => ({ ...p, id: p.name, label: p.name })),
      del: async (id) => sa<void>(api, "scanner-preset-actions", "deleteScannerPreset", [String(id)]),
      shown: (x) => ({ name: x.label, tests: Array.isArray(x.conditions) ? x.conditions.length : null, timeframe: x.timeframe ?? null, scans: presetScans(x as Partial<SavedPreset>), saved_at: x.savedAt ?? null }),
    },
    // A Research page's Templates bar (components/PagePresets remove → lib/pagePresetList presetsWithout): the list
    // without it, written back to the page's pref. Its id is the page's key and the template's own.
    page_template: {
      what: `a template on a Research page's Templates bar (${Object.values(TEMPLATE_PAGES).map((T) => T.title).join(", ")})`,
      list: async () => (await Promise.all(Object.entries(TEMPLATE_PAGES).map(async ([page, T]) =>
        (await storedTemplates(api, need, T)).map((x) => ({ ...x, id: templateId(page, x.id), label: x.name, page: T.title }))))).flat(),
      del: async (id) => {
        const [page, ...own] = String(id).split(":");
        const T = TEMPLATE_PAGES[page];
        need(await api.post(templatePrefPath(T.key), { value: presetsWithout(await storedTemplates(api, need, T), own.join(":")) }), "deleting the template");
      },
      shown: (x) => {
        const kept = (x.universe as { tickers?: unknown } | undefined)?.tickers;
        return { id: x.id, name: x.label, page: x.page, names: Array.isArray(kept) ? kept.length : null, ...(x.dataMode && x.dataMode !== "bloomberg" ? { data_source: x.dataMode } : {}) };
      },
    },
    // The Pullback in trend builder's Delete (PullbackPresetBuilder → mtf-setup-actions.deleteMtfSetup), by its name.
    pullback_setup: {
      what: "a Pullback in trend setup (Add Alert's and the Scanner's builder: its saved setups)",
      list: async () => (await sa<SavedMtfSetup[]>(api, "mtf-setup-actions", "listMtfSetups", [])).map((x) => ({ ...x, id: x.name, label: x.name })),
      del: async (id) => sa<void>(api, "mtf-setup-actions", "deleteMtfSetup", [String(id)]),
      shown: (x) => {
        const s = x as unknown as SavedMtfSetup;
        return { name: s.name, direction: s.direction, trend: s.trendRule, trigger: s.pullbackRule, rules: s.trendRows.length + s.triggerRows.length, saved_at: s.savedAt ?? null };
      },
    },
    // Correlation › Matrix's saved list × (pages/Correlation.tsx deleteMatrixList → lib/matrixLists matrixListsWithout):
    // the lists without it, written back to the tab's pref.
    matrix_list: {
      what: "a list of series on Correlation's Matrix tab (its Saved lists)",
      list: async () => (await storedMatrixLists(api, need)).map((l) => ({ ...l, label: l.name })),
      del: async (id) => need(await api.post(templatePrefPath(MATRIX_LISTS_KEY), { value: matrixListsWithout(await storedMatrixLists(api, need), String(id)) }), "deleting the matrix list"),
      shown: (x) => ({ id: x.id, name: x.label, series: Array.isArray(x.specs) ? x.specs.length : null }),
    },
    // Daily Ranks' Remove (pages/DailyRanks.tsx → lib/dailyRanksClient deleteSetup): a DELETE. Its saved days go with it,
    // as the page's question says.
    daily_ranks_list: {
      what: "a Daily Ranks list, with its saved days",
      list: async () => ((need(await api.get("/api/daily-ranks"), "Daily Ranks")?.setups ?? []) as { id: number; name: string }[]).map((s) => ({ ...s, label: s.name })),
      del: async (id) => need(await api.delete(`/api/daily-ranks/setups/${id}`), "removing the list"),
      shown: (x) => {
        const spec = (x.spec ?? {}) as { groupLabel?: string; judging?: { label?: string } };
        return { id: x.id, name: x.label, group: spec.groupLabel ?? null, judging: spec.judging?.label ?? null, every_night: x.enabled ?? null, saved_days: x.lists ?? null, newest: x.date ?? null };
      },
    },
    // The Setups page's Delete (components/pairRank/SetupsLogView.tsx → lib/setupsLogApi deleteSetupsLog): the log and
    // every month-end it logged, as the page's question says.
    setups_log: {
      what: "a Setups log, with every month-end it logged",
      list: setupsLogs,
      del: async (id) => need(await api.post(`/api/setups-log/${id}/delete`, {}), "deleting the log"),
      shown: (x) => ({ id: x.id, name: x.label, names: Array.isArray((x.spec as { legs?: unknown[] })?.legs) ? (x.spec as { legs: unknown[] }).legs.length : null, on: x.active ?? null, month_ends: Array.isArray(x.entries) ? x.entries.length : null, from: x.startFrom ?? null }),
    },
  };
  tool("delete_saved", {
    title: "Delete something a page saved",
    description: "Delete one thing a page saved, as that page's own delete does, for good: `kind` says what (a ranking template, a Scanner template or preset, a Stock Screener preset, a view on Charts, a saved workspace, a chart wall, a Research page's template, a screen saved on the Universal Hit-Rate screener, a Pullback in trend setup, a list of series on Correlation's Matrix tab or a template on its Pairwise tab, a Daily Ranks list, a Setups log, a snapshot of the Book, a Pair Rank composite, one of your judges from Pair Rank's judge builder), `which` is its id or its exact label. Without `which` the kind's saved ones are listed and nothing changes. Only when the person asked for that one to go: there is no undo. Two of one label are told apart by id.",
    inputSchema: {
      kind: z.enum(Object.keys(SAVED_KINDS) as [string, ...string[]]).describe(Object.entries(SAVED_KINDS).map(([k, v]) => `${k}: ${v.what}`).join("; ")),
      which: z.union([z.number().int().min(1), z.string().min(1).max(120)]).optional().describe("its id, or its exact label (case aside); left out, the kind's saved ones are listed"),
    },
    annotations: { ...DELETES, title: "Delete something a page saved" },
  }, (async (a: { kind: string; which?: number | string }) => {
    const K = SAVED_KINDS[a.kind];
    const have = await K.list();
    if (a.which == null) return { kind: a.kind, saved: have.map(K.shown) };
    const w = a.which;
    const hits = typeof w === "number" ? have.filter((x) => Number(x.id) === w) : have.filter((x) => same(String(x.label ?? ""), w)).length ? have.filter((x) => same(String(x.label ?? ""), w)) : have.filter((x) => String(x.id) === w.trim());
    if (!hits.length) throw new Error(`no ${a.kind.replace(/_/g, " ")} ${typeof w === "number" ? `with id ${w}` : `"${w}"`}: ${have.length ? `the saved ones are ${have.map((x) => `${x.label} (${x.id})`).join(", ")}` : "none is saved"}`);
    if (hits.length > 1) throw new Error(`${hits.length} are labelled "${w}": give its id (${hits.map((x) => x.id).join(", ")})`);
    await K.del(hits[0].id);
    return { deleted: true, kind: a.kind, was: K.shown(hits[0]), left: have.length - 1 };
  }), true);

  tool("set_setups_log", {
    title: "Pause, resume or rename a Setups log",
    description: "Pause or resume a Setups log, or rename it, as the Setups page's own Pause and Resume do (`log`: its id or exact name, from setups_log). A paused log writes nothing at its month-ends; resuming starts it again from today, so the paused stretch stays empty, as on the page. The month-ends it has logged are kept either way. delete_saved deletes a log.",
    inputSchema: {
      log: z.union([z.number().int().min(1), z.string().min(1).max(120)]),
      on: z.boolean().optional().describe("false pauses it, true resumes it"),
      name: z.string().min(1).max(120).optional(),
    },
    annotations: { ...CHANGES, title: "Pause, resume or rename a Setups log" },
  }, (async (a: { log: number | string; on?: boolean; name?: string }) => {
    if (a.on === undefined && a.name === undefined) throw new Error("give `on` (true or false) or a new `name`");
    if (a.name !== undefined && !a.name.trim()) throw new Error("the new name is empty");
    const logs = await setupsLogs();
    const w = a.log;
    const hits = typeof w === "number" ? logs.filter((l) => l.id === w) : logs.filter((l) => same(l.label, w));
    if (!hits.length) throw new Error(`no Setups log ${typeof w === "number" ? w : `"${w}"`}: ${logs.length ? `the logs are ${logs.map((l) => `${l.label} (${l.id})`).join(", ")}` : "none is running"}`);
    if (hits.length > 1) throw new Error(`${hits.length} logs are named "${w}": give its id (${hits.map((l) => l.id).join(", ")})`);
    const was = hits[0];
    const body = { ...(a.name === undefined ? {} : { name: a.name.trim() }), ...(a.on === undefined ? {} : { active: a.on }) };
    const log = need(await api.post(`/api/setups-log/${was.id}/update`, body), "changing the log")?.log as Record<string, any> | undefined;
    const resumed = a.on === true && was.active === false;
    return {
      id: was.id, name: log?.name ?? null, on: log?.active ?? null, from: log?.startFrom ?? null, month_ends: Array.isArray(log?.entries) ? log!.entries.length : null,
      was: { name: was.label, on: was.active ?? null },
      ...(resumed ? { note: "resumed: it starts again from today, and the paused stretch stays empty" } : {}),
    };
  }), true);

  tool("log_setup", {
    title: "Start a Setups log",
    description: [
      "Start a Setups log on a group, as the Setups page's own \"Log this\" does: from now on the site writes down the pairs model's ranking and calls for these names at every month-end, before the result is known, with the page's default settings (setups_log reads what it wrote).",
      "The group is `tickers` or a saved `list`, 3 to 300 names. A log that is already running on the same names and settings is answered, not started twice. set_setups_log pauses, resumes or renames one; delete_saved deletes one. Say which names it will follow before calling this.",
    ].join(" "),
    inputSchema: { name: z.string().max(120).optional(), tickers: z.array(z.string()).max(300).optional(), list: z.string().max(120).optional() },
    annotations: { ...CHANGES, title: "Start a Setups log" },
  }, (async (a: { name?: string; tickers?: string[]; list?: string }) => {
    if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
    const names = [...new Set((a.list ? (await k.basket(api, a.list)).tickers : a.tickers!.map(upper)).filter(okTicker))];
    const { ok, unknown } = await chartable(names);
    if (unknown.length) throw new Error(`the site doesn't know ${unknown.slice(0, 20).join(", ")}: search_symbols finds the spellings`);
    // The route normalises the spec (3 to 300 names, the page's default settings) and answers a running twin.
    const r = need(await api.post("/api/setups-log", { ...(a.name?.trim() ? { name: a.name.trim() } : {}), spec: { legs: ok } }), "starting the log") as { log?: Record<string, any>; existing?: boolean; state?: Record<string, any> };
    if (!r.log) throw new Error("the site didn't answer with the log");
    return {
      started: !r.existing, ...(r.existing ? { already_running: true } : {}), id: r.log.id, name: r.log.name, names: r.log.spec?.legs?.length ?? ok.length, settings: r.log.spec?.settings ?? null,
      since: r.log.startFrom ?? null, next_month_end: r.state?.nextMonthEnd ?? null,
    };
  }), true);

  tool("exclude_names", {
    title: "Hide names from the lists",
    description: [
      "Hide names from the site's lists, or put them back, as the Universe page's own hide does: a hidden name is left out of the pickers, screens and group pages until it is restored, and nothing about it is deleted. `universe` is the workbook's names or the Global Universe's (there a name is its row id, which isn't always its price symbol).",
      "`hide` and `restore` are the names. Say which names will be hidden or restored before calling this.",
    ].join(" "),
    inputSchema: { universe: z.enum(["workbook", "global"]).default("workbook"), hide: z.array(z.string()).max(2000).optional(), restore: z.array(z.string()).max(2000).optional() },
    annotations: { ...CHANGES, title: "Hide names from the lists" },
  }, (async (a: { universe: "workbook" | "global"; hide?: string[]; restore?: string[] }) => {
    const list = (xs?: string[]) => [...new Set((xs ?? []).map(upper).filter(okTicker))];
    const hide = list(a.hide), restore = list(a.restore);
    if (!hide.length && !restore.length) throw new Error("give names to hide, to restore, or both");
    const both = hide.filter((t) => restore.includes(t));
    if (both.length) throw new Error(`asked to hide and to restore ${both.join(", ")}`);
    const base = `/api/excluded-tickers/${a.universe}`;
    const before = new Set(((need(await api.get(base), "the hidden names")?.tickers ?? []) as string[]).map(upper));
    if (a.universe === "workbook" && hide.length) {
      const have = new Set((await workbook(api)).map((n) => upper(n.ticker)));
      const not = hide.filter((t) => !have.has(t));
      if (not.length) throw new Error(`not a workbook name: ${not.join(", ")}`);
    }
    const adding = hide.filter((t) => !before.has(t)), back = restore.filter((t) => before.has(t));
    // lib/excludedTickers: one name is its own route, several the bulk one; a restore is a route a name.
    if (adding.length === 1) need(await api.post(`${base}/${seg(adding[0])}`, {}), "hiding the name");
    else if (adding.length) need(await api.post(`${base}/_bulk`, { tickers: adding }), "hiding the names");
    for (const t of back) need(await api.post(`${base}/${seg(t)}/delete`, {}), `restoring ${t}`);
    const unchanged = [...hide.filter((t) => before.has(t)).map((t) => `${t}: already hidden`), ...restore.filter((t) => !before.has(t)).map((t) => `${t}: wasn't hidden`)];
    return { universe: a.universe, hidden: adding, restored: back, ...(unchanged.length ? { unchanged } : {}), hidden_now: before.size + adding.length - back.length };
  }), true);
}
