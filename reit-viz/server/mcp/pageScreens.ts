// The nightly screens of the pages outside Research (docs/mcp-full-app-plan.md, A3's last kinds, and B4's MTF Setups
// and wall scan): what each page's "Alert me" saves, through the connector.
//
//   page_screen        a page's screen on settings given, run once by the page's code: what it finds now (a read)
//   save_page_screen   the same screen saved to run every night, as the page's "Alert me" saves it (a write)
//
// A screen joins with one entry in PAGE_SCREENS: its nightly kind (server/alerts/adapters.ts), its page, its settings
// as a strict object whose defaults are the page's, and how its spec is built. The spec is always the page's own: its
// "Alert me" builder, moved out of the component as it stood, called by the page and here. Where the page's scope
// reads its data (which names it holds a row for), the spec is built in the screens' worker by the page's own code
// (server/alerts/pageScreenSpecs.ts, `research-screen-<kind>`); either way the connector then tries it on the nightly
// kind once, as run_screen does, and a save posts what the page's "Alert me" posts (components/AlertMeButton).
import { z } from "zod";
import type { Ctx } from "./tools";
import { tryKit, type Kit } from "./siteTools";
import { ANALOG_CONDITION, DISLOC_SETTINGS, REGIME_FIELDS, SEASONAL_SCAN_FIELDS, WALL_SCAN_FIELDS, choiceOf, regimeSpecOf, settingOf, wallScanAsk } from "./settingDoc";
import { storedWalls, wallNamed } from "./wallTools";
import { RANK_OPTIONS, SEASONAL_POOL, SEASONAL_SETTINGS_DEFAULTS as SEASONAL } from "@/lib/seasonalSettings";
import type { SeasonalRankBy } from "@/lib/seasonalWindows";
import { LOOKAHEAD_OPTIONS, SEASONAL_ALERT_KEY, UPCOMING_DEFAULTS, UPCOMING_DIRS, type UpcomingDir } from "@/lib/seasonalUpcomingDefaults";
import { DEFAULT_MTF_SETTINGS as MTF, MTF_ALERT_KEY, PAIR_DEFAULT_TARGET, defaultsForBase, horizonsForBase, targetOnScope, type MtfBase } from "@/lib/mtfDefaults";
import { isPriceMetric } from "@shared/metricChange";
import { REGIME_ALERT_KEY, REGIME_CFG_DEFAULTS } from "@/lib/regimeAlert";
import {
  EARNINGS_DEFAULTS as ER, EARNINGS_MINS as ER_MINS, HORIZON_CHOICES as ER_HORIZONS, POOLS as ER_POOLS, REPORTED_SURPRISE_METRICS, RUNUP_WINDOWS, SURPRISES as ER_SURPRISES,
  SURPRISE_BARS, SURPRISE_BASES as ER_BASES, SURPRISE_METRICS, YEARS_CHOICES as ER_YEARS, withSurpriseBasis, type Pool, type Surprise, type SurpriseBasis,
} from "@/lib/earningsReactionDefaults";
import { FUNDAMENTAL_PRINTS_NAME, fundamentalPrintsScreen } from "@/lib/fundamentalPrintScreen";
import { CLASSIFICATION_KEYS } from "@/lib/classificationKeys";
import { LOOKBACKS as VRR_LOOKBACKS, VRR_DEFAULTS as VRR, VRR_BASES, VRR_IND_BASES, VRR_LEVEL_MODES } from "@/lib/vrrDefaults";
import { MA_TYPES } from "@/lib/maEngine";
import { TREND_PARAM_BOUNDS as TT_BOUNDS, TREND_TEMPLATE_DEFAULTS as TT } from "@/lib/trendTemplate";
import { SETUPS_SCREEN_CHOICES as ST_CHOICES, SETUPS_SCREEN_DEFAULTS as ST } from "@/lib/setupsScreenDefaults";
import { algoKeys, defaultFeatures as SS_FEATURES, featurePresets } from "@/lib/similarSetupsAlgorithms";
import { buildHarsiDecilesAlertSpec, harsiCellAlertCfg, harsiDecilesAlertLabel, normalizeHarsiDecilesAlert } from "@/lib/harsiDecilesAlert";
import { normalizeDecilesCfg } from "@/lib/harsiDecilesCfg";
import { PAIR_SCREENER_BOUNDS as PSB, PAIR_SCREENER_DEFAULTS as PSD, pairScreenerScreenName, pairScreenerScreenSpec } from "@/lib/pairScreenerAlert";
import { exactPinOf } from "@/lib/templateUniverse";
import { DISLOC_DEFAULTS, DISLOC_MODES } from "@/lib/correlationRuns";
import { PAIR_RANK_CAUTION, PAIR_RANK_INPUTS, PAIR_RANK_LADDER, pairRankCfg, pairRankChecks, pairRankLadderChecks, withLadder } from "./pairRankAsk";

type Row = Record<string, any>;
type TryRun = ReturnType<typeof tryKit>["tryRun"];

/** What a screen's spec is built from: the call's names (none where the screen takes none, or where none were given
 *  and its page's whole scope is meant), and the try, for a spec the page's own code builds in the worker. */
interface Build { k: Kit; ctx: Ctx; names: string[]; tryRun: TryRun; fresh: boolean }
/** What the page's "Alert me" would save, as server/alerts/pageScreenSpecs.ts ScreenBuilt answers it. */
interface Built {
  spec: Row; summary?: string; name: string; config: Row | null; asked: Row;
  /** How many names the screen runs on, and those asked for that the page holds no row for. */
  names?: number; left_out?: string[];
  /** The address its Inbox cards open, where it isn't the page's own (a wall's). */
  route?: string;
}

export interface PageScreen {
  /** page_screen's `screen`. */
  screen: string;
  /** The nightly kind that runs it. */
  kind: string;
  /** The page, as the site's menu names it, and its address. */
  page: string; at: string;
  /** What a hit is, in a sentence (page_runs lists it). */
  does: string;
  /** How to read it and its settings (page_runs with the screen). */
  about: string;
  /** Names: given (`required`), given or the page's whole scope (`optional`), or none: what it runs on instead. */
  names: "required" | "optional" | { none: string };
  /** The kind of its saved screens' reopen state (lib/alerts), as the page's "Alert me" passes it: null, none. */
  presetKey: string | null;
  /** How a saved one reopens its page, said with the save. */
  reopens: string;
  settings: z.ZodObject<z.ZodRawShape>;
  build(s: Row, x: Build): Promise<Built | { running: Row }>;
}
/** An entry, its builder typed by its own settings. */
function screen<S extends z.ZodRawShape>(t: Omit<PageScreen, "settings" | "build"> & { settings: S; build(s: z.infer<z.ZodObject<S>>, x: Build): Promise<Built | { running: Row }> }): PageScreen {
  return { ...t, settings: z.object(t.settings).strict(), build: t.build as PageScreen["build"] };
}

/** A spec the page's own code builds in the worker (server/alerts/pageScreenSpecs.ts): what was asked, as that run
 *  reads it, and the names. A screen the page would refuse to save is refused here in the page's words. */
/** MTF Setups' base switch, in the words the tool takes. */
const MTF_BASE_WORD: Record<MtfBase, "hourly" | "daily" | "weekly" | "monthly"> = { H: "hourly", D: "daily", W: "weekly", M: "monthly" };

const onPage = (kind: string, specOf: (s: Row) => Row) => async (s: Row, x: Build): Promise<Built | { running: Row }> => {
  const t = await x.tryRun(`research-screen-${kind}`, { ...specOf(s), tickers: x.names }, x.fresh, x.ctx);
  if (t.status === "running") return { running: t };
  const d = t.data as Row;
  if (d?.refused) throw new Error(`the page wouldn't save this screen: ${d.refused}`);
  return d as Built;
};

export const PAGE_SCREENS: PageScreen[] = [
  // ── Fundamentals' tear sheet (Data Management): its "Alert me" has no choices. ──
  screen({
    screen: "fundamental_prints", kind: "fundamentals-print", page: "Data Management › Fundamentals", at: "/data",
    does: "a company whose new quarter or fiscal year printed, with the headline numbers and their YoY",
    about: "The tear sheet's \"Alert me\": every company with uploaded fundamentals, new uploads included, a hit the night a new quarter or fiscal year prints (the last 7 days on a try). It has no settings.",
    names: { none: "it reads every company with uploaded fundamentals" }, presetKey: null,
    reopens: "its Inbox cards open Data Management as it stands: the tear sheet's own saved screen carries no state either",
    settings: {},
    async build(_s, { k }) {
      const periods = k.need(await k.api.get("/api/fundamentals/periods"), "the fundamentals' periods");
      const covered = Object.keys(periods?.tickers ?? {}).length;
      const { spec, summary } = fundamentalPrintsScreen(covered);
      return { spec, summary, name: FUNDAMENTAL_PRINTS_NAME, config: null, asked: {}, names: covered };
    },
  }),
  // ── Ranking (/ranking), its Table. ──
  screen({
    screen: "ranking", kind: "ranking", page: "Ranking", at: "/ranking",
    does: "a name entering the top or bottom of a composite of metrics",
    about: [
      "The Table's \"Alert me\": every night the composite of the metrics (each name's cross-sectional z over the whole workbook, weighted and signed, as on the page) is read again,",
      "and a name entering the top or bottom N of the names ranked is a hit (N is a third of them, at most 10). A try answers today's top and bottom.",
      "Rank by a template from the page's menu or one saved on it, or by metrics; metrics, weights and signs given replace the template's (run_page's ranking takes the same).",
      "The names are tickers or a saved list, of which the page ranks those with a value; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:ranking",
    reopens: "its Inbox cards open Ranking with these metrics, their average, weights and signs, on the page's own scope (its typed names add to the scope, they don't narrow it)",
    settings: {
      template: z.string().min(1).max(120).optional().describe("a template's name: one of the page's or a saved one"),
      metrics: z.array(z.string().min(1).max(120)).min(1).max(40).optional().describe("the metrics ranked, by the page's names"),
      weights: z.record(z.number().min(0)).optional().describe("a metric's weight (1 when not given)"),
      lower_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose lower values rank better"),
      higher_is_better: z.array(z.string().min(1).max(120)).optional().describe("metrics whose higher values rank better (the default)"),
      avg_days: z.number().int().min(0).max(5000).default(0).describe("average each value over this many days (0: the day's own); the page's menu has 5, 10, 20, 60, 120 and 250, and any other as Custom"),
    },
    build: async (s, x) => {
      if (!s.template && !s.metrics?.length) throw new Error("ranking's settings: give a template or metrics");
      return onPage("ranking", () => ({ template: s.template, metrics: s.metrics, weights: s.weights, lowerIsBetter: s.lower_is_better, higherIsBetter: s.higher_is_better, avgDays: s.avg_days }))(s, x);
    },
  }),
  // ── Heatmap (/heatmap), its Metrics view. ──
  screen({
    screen: "heatmap_conviction", kind: "heatmap-conviction", page: "Heatmap", at: "/heatmap",
    does: "a name entering the cheapest or richest on Conviction",
    about: [
      "The Metrics view's \"Alert me\": every night each name's Conviction (its valuation columns' z, + = cheap) is read again against its peers or its own history,",
      "and a name entering the N cheapest or N richest of the names in scope is a hit (N is a third of them, at most 10). A try answers today's.",
      "The page's opening columns, none added. min_z keeps only names whose strongest single |z| reaches it (the page's |z|≥ buttons). The names are tickers or a saved list; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:heatmap",
    reopens: "its Inbox cards open the Heatmap's Metrics view on these settings, pinned to the names asked (the page's own scope when none were)",
    settings: {
      reference: z.enum(["peers", "history"]).default("peers").describe("Conviction against the name's peers, or against its own history"),
      group_by: z.enum(["none", ...CLASSIFICATION_KEYS]).default("subindustry").describe("the peer group, for reference peers"),
      peer_scope: z.enum(["group", "universe"]).default("group").describe("peers within the group, or the whole universe"),
      trailing_days: z.number().int().min(5).max(5000).default(250).describe("for reference history: the days judged against (the page's 6M 125, 1Y 250, 3Y 750, 5Y 1260, or any from 5)"),
      min_z: z.union([z.literal(0), z.literal(1), z.literal(1.5), z.literal(2)]).default(0).describe("keep names whose strongest |z| reaches this (0: off)"),
    },
    build: (s, x) => onPage("heatmap-conviction", () => ({ reference: s.reference, groupBy: s.group_by, peerScope: s.peer_scope, trailingDays: s.trailing_days, minZ: s.min_z }))(s, x),
  }),
  // ── Re-rate and Residence (/val-rerate), its names table (single mode). ──
  screen({
    screen: "val_rerate", kind: "val-rerate", page: "Re-rate and Residence", at: "/val-rerate",
    does: "a name and metric entering the rich (≥ 90) or cheap (≤ 10) tail of its own history",
    about: [
      "The names table's \"Alert me\": every night each name's richness on each metric (0-100 against its own history, 100 = the richest, by the metric's orientation) is read again,",
      "and a cell entering the rich tail (90 or more) or the cheap tail (10 or less) is a hit. A try answers what is in a tail today.",
      "The settings are the cells' own, as run_page's val_rerate takes them. The names are tickers or a saved list, of which the page holds those with a reading; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:val-rerate",
    reopens: "its Inbox cards open Re-rate and Residence's names table on these metrics and settings, pinned to the names asked (the page's own scope when none were)",
    settings: {
      metrics: z.array(z.string().min(1).max(120)).min(1).max(12).default(VRR.metricKeys).describe("metrics by the page's names (any the workbook holds)"),
      anchor: z.enum(VRR_LEVEL_MODES).default(VRR.levelMode).describe("the scenario: a fixed % move, the nearest critical levels, or a moving average"),
      move: z.number().gt(-100).default(VRR.pctMove).describe("the % move, for anchor percent"),
      ma_type: z.enum(MA_TYPES as [string, ...string[]]).default(VRR.indMaType).describe("for anchor indicator"),
      ma_period: z.number().int().min(2).default(VRR.indMaPeriod).describe("bars, for anchor indicator"),
      ma_on: z.enum(VRR_IND_BASES).default(VRR.indBasis).describe("the average of the price or of the metric itself"),
      lookback: z.union([z.enum(VRR_LOOKBACKS.map((l) => l.label) as [string, ...string[]]), z.number().int().min(20)])
        .default(VRR_LOOKBACKS.find((l) => l.days === VRR.lookbackDays)!.label).describe("the history judged against: a preset or days"),
      basis: z.enum(VRR_BASES).default(VRR.basis).describe("each day against the lookback before it, or against all history before it"),
    },
    build: (s, x) => onPage("val-rerate", () => ({ metrics: s.metrics, anchor: s.anchor, move: s.move, maType: s.ma_type, maPeriod: s.ma_period, maOn: s.ma_on, lookback: s.lookback, basis: s.basis }))(s, x),
  }),
  // ── Ratings (/ratings). ──
  screen({
    screen: "ratings", kind: "ratings", page: "Ratings", at: "/ratings",
    does: "a name newly passing every column filter set on the ratings table",
    about: [
      "The page's \"Alert me\": every night the ratings table (Buy %, its changes over 1M and 3M, its 2Y percentile, Buy % against the sub-industry and the rest) is built again,",
      "and a name that newly passes every column filter is a hit. A try answers every name passing now. At least one filter is needed, as on the page.",
      "filters: a column, by its key or its label, and its filter written as the column's box takes it (>10, >=5, 1-3, blank; text office|retail; the group column a list of groups). A column the page lacks is refused with its list.",
      "The names are tickers or a saved list, of which the page holds those with analysts; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:ratings",
    reopens: "its Inbox cards open Ratings with this grouping and these column filters, on the page's own scope (its typed names add to the scope, they don't narrow it)",
    settings: {
      filters: z.record(z.union([z.string().max(200), z.array(z.string().max(200)).max(200)])).describe("column → its filter, as the column's box takes it"),
      group_by: z.enum(["none", ...CLASSIFICATION_KEYS]).default("subindustry").describe("the page's grouping (the group column filters on it)"),
    },
    build: (s, x) => onPage("ratings", () => ({ filters: s.filters, groupBy: s.group_by }))(s, x),
  }),
  // ── Short Interest (/short-interest), its table. ──
  screen({
    screen: "short_interest", kind: "short-interest", page: "Short Interest", at: "/short-interest",
    does: "a name newly passing every column filter set on the short-interest table",
    about: [
      "The table's \"Alert me\": every night the short-interest table (SI %, its 3Y percentile and z, against the sub-industry, its changes over 1W to 6M; FINRA's adds days to cover and shares short) is built again,",
      "and a name that newly passes every column filter is a hit. A try answers every name passing now. At least one filter is needed, as on the page.",
      "filters: a column, by its key or its label, and its filter written as the column's box takes it (>5, >=80, 1-3, blank). A column the page lacks is refused with its list.",
      "The names are tickers or a saved list; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: "page:short-interest",
    reopens: "its Inbox cards open Short Interest's table on this source with these column filters, on the page's own scope",
    settings: {
      filters: z.record(z.union([z.string().max(200), z.array(z.string().max(200)).max(200)])).describe("column → its filter, as the column's box takes it"),
      source: z.enum(["workbook", "finra"]).default("workbook").describe("the workbook's short interest, or FINRA's consolidated figures"),
    },
    build: (s, x) => onPage("short-interest", () => ({ filters: s.filters, source: s.source }))(s, x),
  }),
  // ── Trend Template (/trend-template). ──
  screen({
    screen: "trend_template", kind: "trend-template", page: "Trend Template", at: "/trend-template",
    does: "a name newly passing the eight Trend Template criteria (or seven of them)",
    about: [
      "The page's \"Alert me\": every night each name is graded on the eight criteria (price above its rising averages, near its high, well off its low, RS from the site's nightly table) on frame bars,",
      "and a name that newly passes all 8 (quick any or all) or at least 7 (quick near or six, the page's 7 of 8 and 6+ views) is a hit. A try answers every name passing now.",
      "Graded on price, as alerts are. The thresholds are the page's inputs, held to their bounds. The names are tickers or a saved list on the workbook; none = the whole workbook.",
    ].join(" "),
    names: "optional", presetKey: null,
    reopens: "its Inbox cards open the Trend Template as it stands: the page's own screens carry its state (these names typed into its scope, the frame, thresholds and quick view) but no preset kind, so nothing is applied",
    settings: {
      frame: z.enum(["daily", "weekly", "monthly"]).default("daily").describe("the bars graded (monthly is the page's experimental frame)"),
      quick: z.enum(["any", "all", "near", "six"]).default("any").describe("the page's quick view: any or all report all 8 passed; near or six at least 7 of 8"),
      above_low_pct: z.number().min(TT_BOUNDS.aboveLowPct[0]).max(TT_BOUNDS.aboveLowPct[1]).default(TT.aboveLowPct).describe("C6: at least this % above the 52-week low"),
      within_high_pct: z.number().min(TT_BOUNDS.withinHighPct[0]).max(TT_BOUNDS.withinHighPct[1]).default(TT.withinHighPct).describe("C7: at most this % below the 52-week high"),
      rs_min: z.number().int().min(TT_BOUNDS.rsMin[0]).max(TT_BOUNDS.rsMin[1]).default(TT.rsMin).describe("C8: the least RS rating"),
      slope_months: z.number().int().min(TT_BOUNDS.slopeMonths[0]).max(TT_BOUNDS.slopeMonths[1]).default(TT.slopeMonths).describe("C3: months the slow average must have been rising"),
    },
    build: (s, x) => onPage("trend-template", () => ({
      frame: s.frame, quick: s.quick, params: { aboveLowPct: s.above_low_pct, withinHighPct: s.within_high_pct, rsMin: s.rs_min, slopeMonths: s.slope_months },
    }))(s, x),
  }),
  // ── Setups Screener (/setups-screener). ──
  screen({
    screen: "setups_screener", kind: "setups-screener", page: "Setups Screener", at: "/setups-screener",
    does: "a name entering the top 10 by composite, or newly passing every column filter set",
    about: [
      "The page's \"Alert me\": every night the analog screen runs again (Similar Setups' search on each name, then the page's composite at the horizon),",
      "and a name entering the top 10 by composite is a hit; with filters, a name newly passing every one instead. A try answers today's. The settings are run_page setups_screen's.",
      "filters: a column, by its key or its label, and its filter as the column's box takes it (>0.5, 1-3, blank). The names are tickers or a saved list on the workbook; none = the whole workbook.",
      "No composite has been shown to predict returns.",
    ].join(" "),
    names: "optional", presetKey: "reit-viz:setups-screener:presets",
    reopens: "its Inbox cards open the Setups Screener on these settings and filters, pinned to the names asked (the whole workbook when none were)",
    settings: {
      features: z.array(z.string().min(1).max(80)).min(1).max(40).optional().describe(`the page's feature keys (default ${SS_FEATURES.join(", ")}; page_runs { run: "similar_setups" } lists them)`),
      algorithm: z.enum(algoKeys as [string, ...string[]]).default(ST.algo),
      neighbors: choiceOf(ST_CHOICES.n, ST.n), exclude_last: choiceOf(ST_CHOICES.exclusion, ST.exclusion).describe("bars before today left out of the search"),
      dtw_window: choiceOf(ST_CHOICES.dtwWindow, ST.dtwWindow), kernel_h: choiceOf(ST_CHOICES.kernelH, ST.kernelH).describe("0 = auto"), regime_k: choiceOf(ST_CHOICES.regimeK, ST.regimeK),
      bars: z.enum(ST_CHOICES.bars).default(ST.bars), horizon: z.enum(ST_CHOICES.horizon).default(ST.horizon),
      consensus: z.boolean().default(false),
      presets: z.array(z.enum(Object.keys(featurePresets) as [string, ...string[]])).min(1).max(20).optional().describe("the consensus' presets (default all but Classic (6))"),
      filters: z.record(z.union([z.string().max(200), z.array(z.string().max(200)).max(200)])).optional().describe("column → its filter, as the column's box takes it (none: the top 10)"),
    },
    build: (s, x) => onPage("setups-screener", () => ({
      features: s.features, algo: s.algorithm, n: s.neighbors, exclusion: s.exclude_last, dtwWindow: s.dtw_window, kernelH: s.kernel_h, regimeK: s.regime_k,
      bars: s.bars, horizon: s.horizon, consensus: s.consensus, presets: s.presets, filters: s.filters,
    }))(s, x),
  }),
  // ── Analogs (/analogs). ──
  screen({
    screen: "analogs", kind: "analogs", page: "Analogs", at: "/analogs",
    does: "a name (or a pair's ratio) back inside today's bands on every condition together",
    about: [
      "The page's \"Alert me\": today's reading on each condition sets its band (near today's, a percentile, a range…), fixed from then on,",
      "and every night the name is a hit when its readings are back inside all the bands together, on the same bars. A try answers whether it is inside them now.",
      "Conditions as run_page analogs takes them (default: RSI(14) and the % distance from the 200-bar moving average, each near today's). Workbook metrics don't apply to a pair.",
    ].join(" "),
    names: { none: "it reads one name (ticker), or a pair's ratio (ticker ÷ pair_with)" }, presetKey: "reit-viz:analogs:presets",
    reopens: "its Inbox cards open Analogs on this name, these bars and these conditions",
    settings: {
      ticker: z.string().min(1).max(40), pair_with: z.string().max(40).optional().describe("the page's pair: ticker ÷ this"),
      frequency: z.enum(["daily", "weekly", "monthly"]).default("daily"), conditions: z.array(ANALOG_CONDITION).min(1).max(8).optional(),
    },
    build: async (s, x) => {
      for (const t of [s.ticker, s.pair_with]) if (t && !x.k.okTicker(t)) throw new Error(`not a ticker: ${t}`);
      return onPage("analogs", () => ({ ticker: x.k.upper(s.ticker), pairB: s.pair_with ? x.k.upper(s.pair_with) : undefined, freq: s.frequency, conditions: s.conditions }))(s, x);
    },
  }),
  // ── HARSI Optimizer › MTF Deciles (/harsi-optimizer): its grid cell's "Alert me". ──
  screen({
    screen: "harsi_deciles", kind: "harsi-deciles", page: "HARSI Optimizer › MTF Deciles", at: "/harsi-optimizer",
    does: "a name entering one cell of the HARSI decile grid (weekly × daily, or monthly)",
    about: [
      "The grid cell's \"Alert me\": every night each name's HARSI RSI on the two timeframes is placed in a decile of each (own = its own history, fixed = RSI 0–10 … 90–100),",
      "and a name whose cell becomes this one (it wasn't the bar before) is a hit. A try answers the names entering it on the newest bar.",
      "row and col are the deciles 1–10 (own D1–D10, fixed 1 = RSI 0–10 … 10 = 90–100) on axes wd (weekly rows × daily columns), md (monthly × daily) or mw (monthly × weekly).",
      "weekly_mode live reads the week in progress (wd only); metric runs the HARSI on a workbook metric. The names are tickers or a saved list.",
    ].join(" "),
    names: "required", presetKey: null,
    reopens: "its Inbox cards open the HARSI Optimizer as it stands: the page's own screens carry the study's settings but no preset kind, so nothing is applied",
    settings: {
      mode: z.enum(["own", "fixed"]).default("own").describe("deciles of the name's own history, or fixed RSI levels"),
      row: z.number().int().min(1).max(10).describe("the row's decile (weekly on wd, monthly on md and mw)"),
      col: z.number().int().min(1).max(10).describe("the column's decile (daily on wd and md, weekly on mw)"),
      axes: z.enum(["wd", "md", "mw"]).default("wd"), weekly_mode: z.enum(["completed", "live"]).default("completed"),
      metric: z.string().min(1).max(80).optional().describe("a workbook metric the HARSI reads instead of price"),
    },
    async build(s, { names }) {
      const alertCfg = harsiCellAlertCfg(names, { mode: s.mode, w: s.row - 1, d: s.col - 1 }, s.weekly_mode, s.axes, s.metric ?? "");
      const n = normalizeHarsiDecilesAlert(alertCfg), b = buildHarsiDecilesAlertSpec(alertCfg);
      if ("error" in b) throw new Error(`the page wouldn't save this screen: ${b.error}`);
      return {
        spec: b.spec as unknown as Row, summary: b.summary, name: "error" in n ? "HARSI deciles alert" : harsiDecilesAlertLabel(n),
        config: normalizeDecilesCfg({ weeklyMode: s.weekly_mode, axes: s.axes, ...(s.metric ? { signalMetric: s.metric } : {}) }) as unknown as Row,
        asked: { mode: s.mode, cell: b.spec.cells.map((c) => `${c.w + 1} × ${c.d + 1}`)[0], axes: s.axes, weekly_mode: b.spec.weeklyMode, ...(b.spec.metric ? { metric: b.spec.metric } : {}) },
        names: b.spec.tickers.length,
      };
    },
  }),
  // ── Pair Rank (/pair-rank): the page's "Alert me" on its run's settings. ──
  screen({
    screen: "pair_rank", kind: "pair-rank", page: "Pair Rank", at: "/pair-rank",
    does: "a name entering the top or bottom of the names ranked by judging every pair",
    about: [
      "The page's \"Alert me\": every night the names are ranked 1…N again as run_page's pair_rank ranks them (every pair judged on the chart of one against the other),",
      "and a name entering the top or bottom (a third of them, at most 5; with `within`, of its group) is a hit. A try answers today's top and bottom.",
      "Takes pair_rank's settings: a preset, judges or a saved composite, the basis, the bars or a ladder, within a classification level. 3 names at least (a group of 2 with within), 100 at most.",
      PAIR_RANK_CAUTION,
    ].join(" "),
    names: "required", presetKey: "reit-viz:pair-rank:presets",
    reopens: "its Inbox cards open Pair Rank with these judges and settings, on the page's own names (the screen keeps its own)",
    settings: { ...PAIR_RANK_INPUTS, ...PAIR_RANK_LADDER },
    async build(s, x) {
      pairRankChecks(s);
      pairRankLadderChecks(s);
      if (x.names.length > 100) throw new Error(`${x.names.length} names: Pair Rank's screen takes 100 at most, as its run does`);
      const { cfg } = await pairRankCfg(x.k, s);
      return onPage("pair-rank", () => ({ cfg: withLadder(cfg, s) }))(s, x);
    },
  }),
  // ── Pair Screener (/pair-screener): the page's "Alert me", built here from its pure module. ──
  screen({
    screen: "pair_screener", kind: "pair-screener", page: "Pair Screener", at: "/pair-screener",
    does: "a pair of the names newly passing the cointegration screen",
    about: [
      "The page's \"Alert me\": every night every pair of the names is tested as the page tests it (cointegration p on the whole history and the recent window,",
      "the spread's half-life, its z, a backtest of past entries), and a pair newly passing the screen is a hit, with which side is rich. A try answers the pairs passing now.",
      "The settings are the page's fields: model ols (residual of ln A on ln B) or ratio (1:1 log ratio), the windows in days, the filters (p ≤ p_max, half-life between the two, |z| ≥ min_abs_z, the backtest's win rate). bars weekly reads completed weeks.",
      "A large group stops on its time budget, says how far it got, and carries on the next night (a try too).",
    ].join(" "),
    names: "required", presetKey: "reit-viz:pair-screener:presets",
    reopens: "its Inbox cards open the Pair Screener on these settings, pinned to the names asked",
    settings: {
      model: z.enum(["ols", "ratio"]).default(PSD.model),
      ols_resid_window: z.number().int().min(PSB.olsResidWindow[0]).max(PSB.olsResidWindow[1]).default(PSD.olsResidWindow).describe("days of the OLS residual's z"),
      beta_lookback: z.number().int().min(PSB.betaLookback[0]).max(PSB.betaLookback[1]).default(PSD.betaLookback).describe("days of the rolling hedge ratio"),
      verify_days: z.number().int().min(PSB.verifyDays[0]).max(PSB.verifyDays[1]).default(PSD.verifyDays).describe("days of the recent cointegration test"),
      p_max: z.number().min(PSB.pMax[0]).max(PSB.pMax[1]).default(PSD.pMax),
      half_life_min: z.number().int().min(PSB.hlMin[0]).max(PSB.hlMin[1]).default(PSD.hlMin).describe("days"),
      half_life_max: z.number().int().min(PSB.hlMax[0]).max(PSB.hlMax[1]).default(PSD.hlMax).describe("days"),
      min_abs_z: z.number().min(PSB.absZMin[0]).max(PSB.absZMin[1]).default(PSD.absZMin),
      stable_only: z.boolean().default(PSD.stableOnly).describe("only pairs whose recent test passes too"),
      min_win_pct: z.number().min(PSB.minWinRatePct[0]).max(PSB.minWinRatePct[1]).default(PSD.minWinRate * 100).describe("the backtest's win rate, %"),
      backtest_residual: z.enum(["rolling", "insample"]).default(PSD.btResidMode), backtest_window: z.number().int().min(PSB.btRollingWindow[0]).max(PSB.btRollingWindow[1]).default(PSD.btRollingWindow),
      bars: z.enum(["daily", "weekly"]).default(PSD.bars),
    },
    async build(s, { names }) {
      const st = {
        model: s.model, olsResidWindow: s.ols_resid_window, betaLookback: s.beta_lookback, verifyDays: s.verify_days, pMax: s.p_max, hlMin: s.half_life_min, hlMax: s.half_life_max,
        absZMin: s.min_abs_z, stableOnly: s.stable_only, minWinRate: s.min_win_pct / 100, btResidMode: s.backtest_residual, btRollingWindow: s.backtest_window, bars: s.bars,
      };
      const b = pairScreenerScreenSpec(names, "", st);
      if ("error" in b) throw new Error(`the page wouldn't save this screen: ${b.error}`);
      return {
        spec: b.spec, summary: b.summary, name: pairScreenerScreenName(st.model, names.length),
        // components/screener/PairsCointegrationScreener.tsx restoreWorkspaceState's keys: the fields, no as-of day, the names pinned.
        config: { ...st, asOf: "", universePin: exactPinOf(names) },
        asked: { model: st.model, settings: b.spec.settings, filters: b.spec.filters }, names: names.length,
      };
    },
  }),
  // ── Correlation › Dislocations (/correlation): the tab's "Alert me". ──
  screen({
    screen: "corr_dislocation", kind: "corr-dislocation", page: "Correlation › Dislocations", at: "/correlation",
    does: "a pair (or, in idio, a name) newly entering the top 50 of the dislocation scan",
    about: [
      "The Dislocations tab's \"Alert me\": every night the tab's scan runs on the names as run_page's dislocation_scan runs it (pairs whose correlation broke from its own normal, ranked),",
      "and a pair (a name in idio) newly entering the top 50 is a hit. A try answers today's top 50.",
      `Modes: ${DISLOC_MODES.join(", ")} (default ${DISLOC_DEFAULTS.mode}); window in bars, z, anchor and min_baseline as the tab's fields; base weekly for breakdown, spreadZ and recoupling.`,
      "Past 8,000 pairs or with names off the workbook it is the page's group run, on daily closes. 2 names at least, 300 at most.",
    ].join(" "),
    names: "required", presetKey: "page:disloc",
    reopens: "its Inbox cards open Correlation's Dislocations tab on these settings, the names typed into its scope (the page reads a saved scope's typed names as additions to the whole workbook, so they don't narrow it)",
    settings: {
      mode: DISLOC_SETTINGS.mode.default(DISLOC_DEFAULTS.mode), window: DISLOC_SETTINGS.window.default(Number(DISLOC_DEFAULTS.window)),
      z: DISLOC_SETTINGS.z.default(Number(DISLOC_DEFAULTS.zTh)), anchor: DISLOC_SETTINGS.anchor.default(Number(DISLOC_DEFAULTS.anchorTh)),
      min_baseline: DISLOC_SETTINGS.min_baseline.default(Number(DISLOC_DEFAULTS.minBase)), base: DISLOC_SETTINGS.base.default(DISLOC_DEFAULTS.base),
    },
    async build(s, x) {
      if (x.names.length > 300) throw new Error(`${x.names.length} names: the dislocation screen takes 300 at most, as its run does`);
      // Each name's workbook row and subindustry, as dislocation_scan reads them.
      const book = new Map((await x.k.workbook(x.k.api)).map((m: Row) => [x.k.upper(m.ticker), m]));
      const names = x.names.map((t) => ({ ticker: t, inWorkbook: book.has(t), subindustry: book.get(t)?.subindustry }));
      const t = await x.tryRun("research-screen-corr-dislocation", { names, mode: s.mode, window: s.window, zTh: s.z, anchorTh: s.anchor, minBase: s.min_baseline, base: s.base }, x.fresh, x.ctx);
      if (t.status === "running") return { running: t };
      const d = t.data as Row;
      if (d?.refused) throw new Error(`the page wouldn't save this screen: ${d.refused}`);
      return d as Built;
    },
  }),
  // ── Performance › Regimes (/performance): the view's "Alert me" (lib/regimeAlert). ──
  screen({
    screen: "regime_flip", kind: "macro-regime-flip", page: "Event Lab › Performance › Regimes", at: "/performance",
    does: "the regime entering a new state, with the names that did best and worst in that state before",
    about: [
      "Regimes' \"Alert me\": a regime as macro_regimes takes it (a preset, or a driver read one way, any setting not given at the page's default for that driver), crossed with a second if `cross` is given.",
      "Every night it labels today's state and posts when it changes, with the five workbook names that ranked best in that state before and the three weakest,",
      "against their sub-industry (`basis: rel`, the page's default) or alone (`abs`), on price or a workbook metric (`outcome`, `change`), on the page's bars. A try answers the state that holds now and since when.",
    ].join(" "),
    names: { none: "it ranks every workbook name" }, presetKey: REGIME_ALERT_KEY,
    reopens: "Performance on its Regimes view with the regime, the cross, the basis, the outcome metric and the bars; the view's other settings at their defaults",
    settings: {
      ...REGIME_FIELDS,
      cross: z.object(REGIME_FIELDS).strict().optional().describe("a second regime, given as the first is: the page's Cross"),
      basis: z.enum(["rel", "abs"]).default(REGIME_CFG_DEFAULTS.basis),
      outcome: z.string().min(1).max(80).optional().describe("a workbook metric instead of price: what the names are ranked on"),
      change: z.enum(["pct", "level"]).optional().describe("the outcome's change: % or in its unit"),
      bars: z.enum(["daily", "weekly", "monthly"]).default("daily"),
    },
    async build(s, x) {
      if (s.preset && s.driver) throw new Error("give a preset or a driver, one of the two");
      if (!s.preset && !s.driver) throw new Error("give the regime: a preset or a driver (macro_regimes lists them)");
      if (s.cross && s.cross.preset && s.cross.driver) throw new Error("cross: give a preset or a driver, one of the two");
      if (s.cross && !s.cross.preset && !s.cross.driver) throw new Error("cross: give the second regime's preset or driver");
      if (s.change && !s.outcome) throw new Error("change is for an outcome metric: price moves are % changes");
      // The page keeps the preset a regime came from until one of its settings is edited.
      const edited = Object.keys(REGIME_FIELDS).some((f) => f !== "preset" && (s as Row)[f] !== undefined);
      const spec = regimeSpecOf(s), spec2 = s.cross ? regimeSpecOf(s.cross) : null;
      return onPage("macro-regime-flip", () => ({ spec, spec2, preset: s.preset && !edited ? s.preset : null, basis: s.basis, metric: s.outcome ?? "close", change: s.change, bar: s.bars }))(s, x);
    },
  }),
  // ── Event Lab › Earnings reaction (/earnings-reaction): the Screen view's "Alert me" (lib/earningsReactionDefaults). ──
  screen({
    screen: "earnings_reaction", kind: "earnings-reaction", page: "Event Lab › Earnings reaction", at: "/earnings-reaction",
    does: "a name (or a pair whose top leg) that just reported, whose past prints with a reaction like this one say Follow or Fade",
    about: [
      "The Screen view's \"Alert me\": every night, each name that reported in the last `last_days` trading days has its reaction matched with its past prints within ± `band` pp",
      "(with the surprise sign and size asked, on the surprise basis asked, after a run-up in a band if `run_up` is given, pooled with its peers if `pool`), and it is posted when those prints' `horizon`-day history says Follow or Fade, with n ≥ `min_n`.",
      "Names, or `pairs` (\"A/B\", the page's pair set: each pair's ratio on leg A's prints, or either leg's with `pair_prints: either`), none given = every workbook name. On price, as the page's alert is.",
    ].join(" "),
    names: "optional", presetKey: "reit-viz:earnings-reaction:presets",
    reopens: "Event Lab's Earnings reaction with these settings and the pair set; names typed into its scope join the whole workbook (the page adds typed names), so they don't narrow it",
    settings: {
      pairs: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).min(1).max(200).optional().describe("\"A/B\": the page's pair set, in place of names"),
      pair_prints: z.enum(["a", "either"]).default(ER.pairPrints).describe("pairs: rows on leg A's prints, or on either leg's (the reporter on top)"),
      band: z.number().min(ER_MINS.band).default(ER.band).describe("± pp around the reaction"),
      years: z.number().int().refine((y) => (ER_YEARS as readonly number[]).includes(y), `years is one of ${ER_YEARS.join(", ")} (0 = all)`).default(ER.years),
      horizon: z.number().int().refine((h) => ER_HORIZONS.includes(h), `horizon is one of ${ER_HORIZONS.join(", ")} trading days`).default(ER.primaryH),
      min_n: z.number().int().min(ER_MINS.minN).default(ER.minN), pool: z.enum(ER_POOLS as [Pool, ...Pool[]]).default(ER.pool),
      last_days: z.number().int().min(ER_MINS.lastDays).default(ER.lastDays),
      surprise: z.enum(ER_SURPRISES as [Surprise, ...Surprise[]]).default(ER.surprise), surprise_basis: z.enum(ER_BASES as [SurpriseBasis, ...SurpriseBasis[]]).default(ER.surpriseBasis),
      surprise_metric: z.enum(SURPRISE_METRICS.map((m) => m.key) as [string, ...string[]]).optional().describe(`the revision or reported basis's metric (${ER.surpriseMetric}; reported: one with uploaded fundamentals, else auto)`),
      surprise_bars: z.number().int().refine((b) => (SURPRISE_BARS as readonly number[]).includes(b), `surprise_bars is one of ${SURPRISE_BARS.join(", ")}`).default(ER.surpriseBars),
      surprise_min: z.number().min(ER_MINS.surpriseMin).default(ER.surpriseMin).describe("with a surprise sign: |surprise| at least this many %"),
      run_up: z.object({
        bars: z.number().int().refine((b) => (RUNUP_WINDOWS as readonly number[]).includes(b), `bars is one of ${RUNUP_WINDOWS.join(", ")}`).default(ER.runUpBars),
        lo: z.number().default(ER.runUpLo), hi: z.number().default(ER.runUpHi),
      }).strict().optional().describe("only prints after a run-up between lo and hi % over bars; absent = off"),
    },
    async build(s, x) {
      if (s.pairs && x.names.length) throw new Error("give names or pairs, one of the two");
      if (!s.pairs && s.pair_prints !== ER.pairPrints) throw new Error("pair_prints goes with pairs");
      if (s.surprise_basis === "fmp" && s.surprise_metric) throw new Error("the FMP basis is GAAP EPS: leave surprise_metric out");
      if (s.surprise_basis === "reported" && s.surprise_metric && !REPORTED_SURPRISE_METRICS.some((m) => m.key === s.surprise_metric)) throw new Error(`the reported basis reads ${REPORTED_SURPRISE_METRICS.map((m) => m.key).join(", ")}`);
      // The page's own switch of basis: the reported basis keeps a metric it can read, else "auto".
      const based = withSurpriseBasis({ ...ER, surpriseMetric: s.surprise_metric ?? ER.surpriseMetric }, s.surprise_basis);
      const settings = {
        band: s.band, years: s.years, primaryH: s.horizon, minN: s.min_n, pool: s.pool, lastDays: s.last_days, pairPrints: s.pair_prints,
        surprise: s.surprise, surpriseBasis: based.surpriseBasis, surpriseMetric: based.surpriseMetric, surpriseBars: s.surprise_bars, surpriseMin: s.surprise_min,
        ...(s.run_up ? { runUpOn: true, runUpBars: s.run_up.bars, runUpLo: s.run_up.lo, runUpHi: s.run_up.hi } : {}),
      };
      return onPage("earnings-reaction", () => ({ settings, pairs: s.pairs?.map((p: string) => x.k.upper(p)) }))(s, x);
    },
  }),
  // ── Event Lab › Performance › Seasonal Patterns: the Upcoming panel's "Alert me" (lib/seasonalUpcomingAlert). ──
  screen({
    screen: "seasonal_upcoming", kind: "seasonal-upcoming", page: "Event Lab › Performance › Seasonal Patterns", at: "/performance",
    does: "a name's seasonal window (bullish or bearish) that is live or starts within the look-ahead",
    about: [
      "The Upcoming panel's \"Alert me\": each name's strongest recurring windows of the year, found by the page's scan (`min_days` to `max_days` long in `lengths` steps, starting on the `starts` grid, over `min_years` years at least),",
      "each side cut to its `show_n` best by `rank_by` with |t| at least `min_abs_t`; every night a window that has gone live or starts within `lookahead_days` is a hit (`direction` keeps one side).",
      "On price or a workbook metric (`outcome`, `change`), on the page's bars (monthly: whole months from the 1st, as the page scans them). None given = every workbook name. The page's window column filters aren't taken.",
    ].join(" "),
    names: "optional", presetKey: SEASONAL_ALERT_KEY,
    reopens: "Performance on Seasonal Patterns, its Upcoming panel with the look-ahead and direction, on the metric and bars; the scan settings are the page's own (the panel's alert keeps none of them)",
    settings: {
      min_days: SEASONAL_SCAN_FIELDS.min_days.default(SEASONAL.minDays), max_days: SEASONAL_SCAN_FIELDS.max_days.default(SEASONAL.maxDays),
      lengths: SEASONAL_SCAN_FIELDS.lengths.default(SEASONAL.steps), starts: SEASONAL_SCAN_FIELDS.starts.default(SEASONAL.grid),
      min_years: SEASONAL_SCAN_FIELDS.min_years.default(SEASONAL.minYears), distinct: SEASONAL_SCAN_FIELDS.distinct.default(SEASONAL.distinct),
      show_n: z.number().int().min(1).max(SEASONAL_POOL).default(SEASONAL.showN).describe("windows kept per name and side"),
      rank_by: z.enum(RANK_OPTIONS.map((r) => r.key) as [SeasonalRankBy, ...SeasonalRankBy[]]).default(SEASONAL.rankBy).describe(RANK_OPTIONS.map((r) => `${r.key}: ${r.label}`).join(", ")),
      min_abs_t: z.number().min(0).max(10).default(SEASONAL.minAbsT).describe("hide windows with |t-stat| below this (0 = none)"),
      lookahead_days: z.number().int().refine((d) => LOOKAHEAD_OPTIONS.some((o) => o.days === d), `lookahead_days is one of ${LOOKAHEAD_OPTIONS.map((o) => o.days).join(", ")}`).default(UPCOMING_DEFAULTS.lookaheadDays),
      direction: z.enum(UPCOMING_DIRS as [UpcomingDir, ...UpcomingDir[]]).default(UPCOMING_DEFAULTS.dirFilter),
      outcome: z.string().min(1).max(80).optional().describe("a workbook metric instead of price"),
      change: z.enum(["pct", "level"]).optional().describe("the outcome's change: % or in its unit"),
      bars: z.enum(["daily", "weekly", "monthly"]).default("daily"),
    },
    async build(s, x) {
      if (s.change && !s.outcome) throw new Error("change is for an outcome metric: price moves are % changes");
      // The page's two day fields swap when crossed.
      const [lo, hi] = s.min_days <= s.max_days ? [s.min_days, s.max_days] : [s.max_days, s.min_days];
      const settings = { minDays: lo, maxDays: hi, steps: s.lengths, grid: s.starts, minYears: s.min_years, distinct: s.distinct, showN: s.show_n, rankBy: s.rank_by, minAbsT: s.min_abs_t };
      return onPage("seasonal-upcoming", () => ({ settings, lookaheadDays: s.lookahead_days, dirFilter: s.direction, metric: s.outcome ?? "close", change: s.change, bar: s.bars }))(s, x);
    },
  }),
  // ── MTF Setups: the scan's "Alert me" (lib/mtfDefaults mtfScreenSpec) on the page's scopes. ──
  screen({
    screen: "mtf_setups", kind: "mtf-setups", page: "MTF Setups", at: "/mtf-setups",
    does: "a name (or pair) where a qualified multi-timeframe setup switched on at the latest bar",
    about: [
      "The scan's \"Alert me\": every night each name or pair is scanned as the page scans it (every pair, and with `deep_scan` triple, of conditions across hourly, daily, weekly and monthly bars, each backtested on the base's bars:",
      "it qualifies with at least `min_occurrences` turns, `freq_floor` a year, and a hit rate above `hit_rate_pct` reaching `target_pct` within `horizon`), and a qualified setup that switched on at the latest bar is a hit (the best per name and side).",
      "Names: one = the page's Single scope, several = Ticker list; `pairs` (\"A/B\", the ratio) one = Pair, several = Pair combos; none = Universe, every workbook name. `base` sets the bar the scan steps on and, as the page's switch does, its cooldown, horizon, floor and Min N, which the fields given then replace.",
      "On pairs the target opens at 1.5%, as the page's does. `metric`: conditions on a workbook metric (single names, daily base and up), returns on price.",
    ].join(" "),
    names: "optional", presetKey: MTF_ALERT_KEY,
    reopens: "MTF Setups on the scope, its names or pairs, and these settings",
    settings: {
      pairs: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).min(1).max(200).optional().describe("\"A/B\": pairs' ratios, in place of names"),
      base: z.enum(["hourly", "daily", "weekly", "monthly"]).default(MTF_BASE_WORD[MTF.baseTf]).describe("the bars the scan steps on"),
      target_pct: z.number().min(0).max(100).optional().describe(`the move a setup must reach, % (${MTF.targetPct}, or ${PAIR_DEFAULT_TARGET} on pairs)`),
      min_occurrences: z.number().int().min(1).max(1000).optional().describe("Min N: the fewest turns a setup qualifies on (by base)"),
      hit_rate_pct: z.number().min(0).max(100).default(MTF.hitRateThreshold * 100).describe("Hit% >: the share of turns reaching the target within the horizon"),
      horizon: z.string().optional().describe(`the horizon the hit rate is read at, one of the base's: ${(["H", "D", "W", "M"] as const).map((b) => `${MTF_BASE_WORD[b]} ${horizonsForBase(b).map((h) => h.label).join("/")}`).join("; ")}`),
      cooldown_bars: z.number().int().min(0).max(1000).optional().describe("base bars skipped after a turn (by base)"),
      freq_floor: z.number().min(0).max(52).optional().describe("the fewest turns a year a setup must average (by base)"),
      deep_scan: z.boolean().default(MTF.deepScan).describe("triples, seeded from the qualified pairs"),
      metric: z.string().min(1).max(80).optional().describe("conditions on this workbook metric instead of price"),
    },
    async build(s, x) {
      if (s.pairs && x.names.length) throw new Error("give names or pairs, one of the two");
      const baseTf = (Object.keys(MTF_BASE_WORD) as MtfBase[]).find((b) => MTF_BASE_WORD[b] === s.base)!;
      if (s.metric && s.pairs) throw new Error("metric is for single names: the page reads a pair's ratio on price");
      if (s.metric && baseTf === "H") throw new Error("metric needs a daily base or longer: the page reads a metric on daily bars and up");
      // The page's switches in order: the scope (pairs swap the default target), the base (its density defaults), then each field.
      let st = targetOnScope({ ...MTF, ...defaultsForBase(baseTf), baseTf }, "single", s.pairs ? (s.pairs.length === 1 ? "pair" : "combos") : "single");
      const horizons = horizonsForBase(baseTf).map((h) => h.label);
      if (s.horizon != null && !horizons.includes(s.horizon)) throw new Error(`horizon on a ${s.base} base is one of ${horizons.join(", ")}`);
      st = {
        ...st, hitRateThreshold: s.hit_rate_pct / 100, deepScan: s.deep_scan,
        ...(s.target_pct != null ? { targetPct: s.target_pct } : {}), ...(s.min_occurrences != null ? { minOccurrences: s.min_occurrences } : {}),
        ...(s.horizon != null ? { horizonLabel: s.horizon } : {}), ...(s.cooldown_bars != null ? { cooldownBars: s.cooldown_bars } : {}),
        ...(s.freq_floor != null ? { freqFloorPerYear: s.freq_floor } : {}), ...(s.metric && !isPriceMetric(s.metric) ? { condMetric: s.metric } : {}),
      };
      const pairs = s.pairs?.map((p: string) => p.split("/").map((t) => x.k.upper(t)));
      return onPage("mtf-setups", () => ({ settings: st, ...(pairs ? { pairs } : {}) }))(s, x);
    },
  }),
  // ── Walls › Scan wall: the scan panel's "Alert me" (lib/wallScanChoices wallScanScreenSpec). ──
  screen({
    screen: "wall_scan", kind: "wall-scan", page: "Walls › Scan wall", at: "/wall",
    does: "a name on the wall newly in a setup: a pattern breakout, a trendline touch or break, an S/R break",
    about: [
      "A wall's scan panel's \"Alert me\": every night the wall's names as the wall is then (it follows edits) are scanned as run_page's wall_scan scans them,",
      "and a pattern, trendline touch or break or S/R break within `recent_bars` is a hit (intact lines are status, never alerted), the kinds and side asked.",
      "The wall by its id or name (a saved wall: one the Walls page only shows as a starter can't be read at night). Its Inbox cards open the wall.",
    ].join(" "),
    names: { none: "it scans the wall's own names" }, presetKey: null,
    reopens: "the wall (its cards open /wall/<id>); the panel's settings aren't reopened, as the page's alert keeps none",
    settings: { wall: z.string().min(1).max(200).describe("the wall, by its id or its name"), ...WALL_SCAN_FIELDS },
    async build(s, x) {
      const wall = wallNamed(await storedWalls(x.k.api, x.k.need, false), s.wall);
      const t = await x.tryRun("research-screen-wall-scan", { wallId: wall.id, wallName: wall.name, ...wallScanAsk(s) }, x.fresh, x.ctx);
      if (t.status === "running") return { running: t };
      const d = t.data as Row;
      if (d?.refused) throw new Error(`the page wouldn't save this screen: ${d.refused}`);
      return d as Built;
    },
  }),
];

export const PAGE_SCREEN_IDS = PAGE_SCREENS.map((p) => p.screen) as [string, ...string[]];

/** A screen as page_runs lists it, and with its settings. */
export const screenListed = (p: PageScreen) => ({ screen: p.screen, page: p.page, at: p.at, finds: p.does });
export const screenShown = (p: PageScreen) => ({
  ...screenListed(p), kind: p.kind, about: p.about,
  names: p.names === "required" ? "tickers or a saved list" : p.names === "optional" ? "tickers or a saved list; none = the page's whole scope" : `none: ${p.names.none}`,
  settings: Object.fromEntries(Object.entries(p.settings.shape).map(([n, s]) => [n, settingOf(s as z.ZodTypeAny)])),
  try_with: "page_screen", save_with: "save_page_screen", reopens: p.reopens,
});

/** The screens by page, for the tools' descriptions. */
const screensByPage = () => PAGE_SCREENS.map((p) => `${p.page.split(" › ")[0]} (${p.screen})`).join(", ");

interface ScreenCall { screen: string; tickers?: string[]; list?: string; settings?: Record<string, unknown> }

const NAMES_IN = { tickers: z.array(z.string()).max(3000).optional(), list: z.string().max(120).optional() };

/** What the try and the save share: one reading of a call, and the answer's head. */
function screenKit(k: Kit) {
  const { tryRun } = tryKit(k);
  const byId = new Map(PAGE_SCREENS.map((p) => [p.screen, p]));

  /** What a call asks for: the screen, its settings read strictly, and its names. */
  const readCall = async (a: ScreenCall, ctx: Ctx) => {
    const p = byId.get(a.screen);
    if (!p) throw new Error(`no screen "${a.screen}": one of ${PAGE_SCREEN_IDS.join(", ")}`);
    const parsed = p.settings.safeParse(a.settings ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues.map((i) => (i.code === "unrecognized_keys" ? `no setting ${(i as { keys: string[] }).keys.map((x) => `"${x}"`).join(", ")}` : `${i.path.join(".") || "settings"}: ${i.message}`)).join("; ");
      throw new Error(`${p.screen}'s settings: ${why}. Its settings are ${Object.keys(p.settings.shape).join(", ") || "none"} (page_runs screen: "${p.screen}")`);
    }
    let names: string[] = [], list: string | undefined;
    if (typeof p.names === "object") {
      if (a.tickers?.length || a.list) throw new Error(`${p.screen} takes no names: ${p.names.none}`);
    } else if (a.tickers?.length && a.list) throw new Error("give tickers or a saved list, one of the two");
    else if (a.tickers?.length || a.list) {
      const b = a.list ? await k.basket(k.api, a.list) : null;
      list = b?.name;
      names = k.tickersOf(b ? b.tickers : a.tickers!, 1500, ctx);
    } else if (p.names === "required") throw new Error(`${p.screen} runs on names: give tickers or a saved list`);
    return { p, s: parsed.data as Row, names, list };
  };
  const running = (t: Row, what: string) => ({ running: true, seconds_so_far: Math.round(t.ms / 1000), note: `${what}, and it carries on: call again with the same arguments to read it (or start_job, which waits)` });
  const headOf = (p: PageScreen, b: Built, list?: string) => ({
    screen: p.screen, page: p.page, name: b.name, asked: b.asked, ...(list ? { list } : {}), ...(b.names != null ? { names: b.names } : {}),
    ...(b.left_out?.length ? { left_out: b.left_out, left_out_why: "the page holds no row for them on these settings" } : {}), ...(b.summary ? { what_it_does: b.summary } : {}),
  });

  return { tryRun, readCall, running, headOf };
}

export function pageScreenTool(k: Kit): void {
  const { tool, READ_ONLY } = k;
  const { tryRun, readCall, running, headOf } = screenKit(k);

  tool("page_screen", {
    title: "A page's nightly screen, tried",
    description: [
      "What a page's nightly screen finds now, on settings given: the screen its own \"Alert me\" saves, built by the page's own code and run once as the nightly run runs it. Nothing is saved, recorded or posted.",
      `The screens, by page: ${screensByPage()}. page_runs (\`screen\`) gives each one's settings and the page's defaults; save_page_screen saves one to run every night.`,
      "A hit is what the nightly run would post as new if it were the first night; each row says what was found. If this answers `running`, call again with the same arguments.",
    ].join(" "),
    inputSchema: {
      screen: z.enum(PAGE_SCREEN_IDS), ...NAMES_IN, settings: z.record(z.string(), z.unknown()).optional(),
      fresh: z.boolean().default(false), side: z.enum(["long", "short"]).optional(), find: z.string().max(40).optional(), limit: z.number().int().min(1).max(1000).default(200),
    },
    annotations: { ...READ_ONLY, title: "A page's nightly screen, tried" },
  }, (async (a: ScreenCall & { fresh: boolean; side?: "long" | "short"; find?: string; limit: number }, ctx: Ctx) => {
    const { p, s, names, list } = await readCall(a, ctx);
    const b = await p.build(s, { k, ctx, names, tryRun, fresh: a.fresh });
    if ("running" in b) return { screen: p.screen, ...running(b.running, "the page is still building the screen") };
    const t = await tryRun(p.kind, b.spec, a.fresh, ctx);
    const head = headOf(p, b, list);
    if (t.status === "running") return { ...head, ...running(t, "still running") };
    const all = (t.hits ?? []) as Row[];
    const q = a.find?.trim().toUpperCase();
    const kept = all.filter((h) => (!a.side || h.direction === (a.side === "long" ? 1 : -1)) && (!q || String(h.subject ?? "").toUpperCase().includes(q)));
    return {
      ...head, data_to: t.dataDate, seconds: Math.round(t.ms / 1000), ...(t.partial ? { partial: true } : {}), ...(t.note ? { note: t.note } : {}),
      hits: all.length, long: all.filter((h) => h.direction === 1).length, short: all.filter((h) => h.direction === -1).length,
      ...(kept.length !== all.length ? { matching: kept.length } : {}), shown: Math.min(kept.length, a.limit),
      rows: kept.slice(0, a.limit).map((h) => ({ subject: h.subject, label: h.label, ...(h.direction === 1 ? { side: "long" } : h.direction === -1 ? { side: "short" } : {}), ...(h.date ? { date: h.date } : {}), ...(h.detail ? { detail: h.detail } : {}) })),
      saved: "nothing: no nightly screen was made, and the Inbox is as it was",
    };
  }));

}

/** The same screen saved to run every night: registered only for a connection allowed to make changes (tools.ts). */
export function pageScreenSaveTool(k: Kit): void {
  const { tool } = k;
  const { tryRun, readCall, running, headOf } = screenKit(k);
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();

  tool("save_page_screen", {
    title: "Save a page's nightly screen",
    description: [
      "Save a page's screen to run every night, as its own \"Alert me\" saves it: the site then runs it after the close and posts what it newly finds to the Inbox, never to Discord.",
      "It takes what page_screen takes (`screen`, `settings`, and `tickers` or a saved `list` where the screen takes names, as they are today) and runs the screen once first: nothing is saved unless it runs. Read it with page_screen before saving it.",
      "By default it posts only what is new (its first run only notes what it finds already); `every_run` posts every hit every night. `name` is its name on Nightly Screens (the page's own unless given).",
      "It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted (delete_nightly_scan); the answer says what its Inbox cards reopen.",
    ].join(" "),
    inputSchema: {
      screen: z.enum(PAGE_SCREEN_IDS), ...NAMES_IN, settings: z.record(z.string(), z.unknown()).optional(),
      name: z.string().min(1).max(120).optional(), every_run: z.boolean().default(false),
    },
    annotations: { ...CHANGES, title: "Save a page's nightly screen" },
  }, (async (a: ScreenCall & { name?: string; every_run: boolean }, ctx: Ctx) => {
    const { p, s, names, list } = await readCall(a, ctx);
    const b = await p.build(s, { k, ctx, names, tryRun, fresh: false });
    if ("running" in b) return { screen: p.screen, saved: false, ...running(b.running, "the page is still building the screen, and nothing is saved until it has run") };
    const head = headOf(p, b, list);
    const name = (a.name?.trim() || b.name).slice(0, 120);
    const existing: Row[] = k.need(await k.api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === p.kind && same(x.name, name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly screen of this page has this name: give another `name`, or delete that one first" };
    // The page offers "Alert me" only on what it shows: a screen that can't run is never saved.
    const t = await tryRun(p.kind, b.spec, false, ctx);
    if (t.status === "running") return { ...head, saved: false, ...running(t, "the screen is still on its first run, and nothing is saved until it has run") };
    // What the page's "Alert me" posts (components/AlertMeButton): the nightly kind, the page to reopen, its reopen
    // state's kind and the state, the spec the nightly run repeats, and whether it posts what is new or every hit.
    const made = k.need(await k.api.post("/api/alerts", {
      name, screenId: p.kind, route: b.route ?? p.at, presetKey: p.presetKey, config: b.config, spec: b.spec, mode: a.every_run ? "every" : "new",
    }), "saving the nightly screen")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved screen");
    return {
      saved: true, id: made.id, ...head, name: made.name, finds_now: ((t.hits ?? []) as Row[]).length,
      runs: a.every_run ? "every night after the close, posting every hit" : "every night after the close; the first run only notes what it finds already, then it posts what is new",
      reopens: p.reopens,
    };
  }), true);
}
