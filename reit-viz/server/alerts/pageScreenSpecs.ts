// The nightly screens of the pages outside Research, built as each page's "Alert me" builds them
// (docs/mcp-full-app-plan.md, A3's last kinds): what the connector's page_screen tries and save_page_screen saves
// (server/mcp/pageScreens.ts).
//
// Each run takes what the connector was asked, reads the names the page would hold in scope from the page's own data,
// and calls the page's own builder (moved out of the component as it stood) for the spec its "Alert me" saves, with
// the state a saved screen reopens the page in. Nothing is screened here: the connector then tries the spec on the
// page's nightly kind (./tryRun.ts). The ids start "research-", so none can be saved as a screen.
import type { ResearchRun } from "./research";
import type { ColumnFilterState, FilterColumn } from "@/lib/columnFilters";
import { analogsAsked, pairRankSetup, rankingAsked, setupsAsked, vrrAsked } from "./pageRuns";
import { exactPinOf } from "@/lib/templateUniverse";

const upper = (t: unknown) => String(t ?? "").trim().toUpperCase();
/** The names asked for, once each, in the site's spelling (none: the page's whole scope). */
const askedNames = (spec: Record<string, any>): string[] => [...new Set<string>((Array.isArray(spec.tickers) ? spec.tickers : []).map(upper).filter(Boolean))];

/** The scope a page opens on with no universe filter: the workbook's names without the hidden ones
 *  (lib/fetchWorkbookTickers), as the page runs read it; the names asked for narrow it. */
async function scopeOf(spec: Record<string, any>): Promise<{ asked: string[]; inScope: (ticker: string) => boolean }> {
  const { fetchWorkbookTickers } = await import("@/lib/fetchWorkbookTickers");
  const visible = new Set((await fetchWorkbookTickers()).map((t) => upper(t.ticker)));
  const asked = askedNames(spec);
  const want = asked.length ? new Set(asked) : null;
  return { asked, inScope: (t) => visible.has(upper(t)) && (!want || want.has(upper(t))) };
}
const leftOut = (asked: string[], kept: string[]) => {
  const k = new Set(kept.map(upper));
  return asked.length ? { left_out: asked.filter((t) => !k.has(t)) } : {};
};
/** A template's exact list (lib/universePin), for a page that reopens on exactly the names asked. */
const pinOf = exactPinOf;

/** Column filters asked for, by a column's key or its label (either case), as the table's own filter boxes set them
 *  (lib/columnFilters withFilter: the display-units stamp included): each one must be a filter the column reads. */
async function filtersAsked<T>(columns: FilterColumn<T>[], asked: unknown): Promise<{ state: ColumnFilterState; labels: string[]; active: number }> {
  const CF = await import("@/lib/columnFilters");
  if (!asked || typeof asked !== "object" || Array.isArray(asked)) throw new Error("filters: an object of a column and its filter");
  const listed = columns.map((c) => `${c.key}${c.label && c.label !== c.key ? ` (${c.label})` : ""}`).join(", ");
  let state: ColumnFilterState = {};
  for (const [name, raw] of Object.entries(asked as Record<string, unknown>)) {
    const n = name.trim().toLowerCase();
    const col = columns.find((c) => c.key.toLowerCase() === n) ?? columns.find((c) => (c.label ?? "").toLowerCase() === n);
    if (!col) throw new Error(`filters: no column "${name}". The page's are ${listed}`);
    const label = col.label ?? col.key;
    if (col.type === "cat" ? !(typeof raw === "string" || (Array.isArray(raw) && raw.every((x) => typeof x === "string"))) : typeof raw !== "string")
      throw new Error(`filters: ${label} takes ${col.type === "cat" ? "a list of its values" : "a filter written as the column's box takes it"}`);
    const value = col.type === "cat" && typeof raw === "string" ? [raw] : (raw as string | string[]);
    if (!CF.isActive(value)) continue;
    if (!CF.compileFilter(col.type, value, col.scale ?? 1)) throw new Error(`filters: ${label} doesn't read "${String(value)}" (${col.type === "num" ? "a number filter: >5, >=5, <0.5, 1-3, |>2|, blank, !blank" : col.type === "bool" ? "yes or no" : "text: office, office|retail, !office, =O"})`);
    state = CF.withFilter(state, col.key, value);
  }
  const active = CF.activeFiltersOf(state, new Map(columns.map((c) => [c.key, c])));
  return { state, labels: active.map((f) => f.label), active: active.length };
}

/** What every run answers: the spec and the screen's name as the page's "Alert me" makes them, the page's state to
 *  reopen with (null: its "Alert me" passes none), the settings as read, and the names asked for that the page holds
 *  no row for. A screen the page would refuse to save answers `refused` with the page's own words. */
/** `names`: how many names it runs on (none for a screen that takes none, which reads every name its page holds). */
export type ScreenBuilt =
  | { spec: Record<string, unknown>; summary: string; name: string; config: Record<string, unknown> | null; asked: Record<string, unknown>; names?: number; left_out?: string[]; route?: string }
  | { refused: string };

// ── Ranking › Table (/ranking): the names the page ranks (a value for one metric or more, among the names given; none
// given = the whole workbook), the page's "Alert me" on them (lib/rankingTable rankingScreenSpec). Reopens with the
// metrics, their average, weights and signs; the page's scope is its own (typed names add to it, they don't narrow it).
const rankingScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [T, DS] = await Promise.all([import("@/lib/rankingTable"), import("@/lib/dataService")]);
  const { metrics, weights, dirs, template, avgDays } = await rankingAsked(spec);
  const rawRows = await DS.getMultiMetricForAllTickers(metrics, undefined, avgDays);
  const { asked, inScope } = await scopeOf(spec);
  const base = rawRows.filter((r) => metrics.some((m) => r.values[m] !== null) && inScope(r.ticker));
  const alert = T.rankingScreenSpec(base.map((r) => r.ticker), metrics, avgDays, weights, dirs);
  if ("error" in alert) return { refused: alert.error };
  const preset = T.AVG_PRESETS.some((p) => p.value === String(avgDays));
  return {
    spec: alert.spec, summary: alert.summary, name: T.rankingScreenName(metrics),
    config: { metrics, avgDays: preset ? String(avgDays) : "custom", ...(preset ? {} : { customDays: String(avgDays) }), metricWeights: weights, metricDirections: dirs },
    asked: { ...(template ? { template } : {}), metrics: metrics.map((m) => ({ metric: m, weight: weights[m] !== undefined ? weights[m] : 1, sign: dirs[m] === -1 ? "lower is better" : "higher is better" })), avg_days: avgDays },
    names: base.length, ...leftOut(asked, base.map((r) => r.ticker)),
  };
};

// ── Heatmap › Metrics (/heatmap): Conviction against peers or own history. The page's rows (lib/heatmapEngine, over
// its opening columns), the names in scope, those whose strongest |z| reaches min_z (the page's |z|≥ buttons), then
// the page's "Alert me" on them (heatmapScreenSpec). Reopens on these settings, pinned to the names asked.
const heatmapScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [eng, mc] = await Promise.all([import("@/lib/heatmapEngine"), import("@/lib/metricCategories")]);
  const reference = spec.reference === "history" ? "history" : "peers";
  const groupBy = (eng.GROUP_LEVELS.some((g) => g.value === spec.groupBy) ? spec.groupBy : "subindustry") as import("@/lib/heatmapEngine").GroupLevel;
  const peerScope = spec.peerScope === "universe" ? "universe" : "group";
  const trailingDays = Number(spec.trailingDays ?? 250), minZ = Number(spec.minZ ?? 0);
  const [snapshot, trailing] = await Promise.all([eng.fetchHeatmapSnapshot(), eng.fetchHeatmapTrailing(trailingDays)]);
  // The page's columns with none added (its COLUMNS), as the nightly kind reads them.
  const columns = eng.ALL_COLUMNS.filter((c) => !mc.isMetricUnavailable(c.metric));
  const rows = eng.enrichHeatmapRows(eng.buildHeatmapRows(snapshot as any[]), { columns, reference, trailingMap: eng.buildTrailingMap(trailing), groupBy, peerScope, asOfIdx: null });
  const { asked, inScope } = await scopeOf(spec);
  const scope = rows.filter((r) => inScope(r.ticker));
  const base = minZ > 0 ? scope.filter((r) => r.maxAbsZ >= minZ) : scope;
  const alert = eng.heatmapScreenSpec(base.map((r) => r.ticker), reference, groupBy, peerScope, trailingDays);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: eng.heatmapScreenName(reference, peerScope, groupBy),
    config: { viewMode: "metrics", reference, groupBy, peerScope, trailingDays, minZ, ...(asked.length ? { universePin: pinOf(scope.map((r) => r.ticker)) } : {}) },
    asked: { reference, group_by: groupBy, peer_scope: peerScope, trailing_days: trailingDays, min_z: minZ },
    names: base.length, ...leftOut(asked, scope.map((r) => r.ticker)),
  };
};

// ── Re-rate and Residence (/val-rerate), its names table: each name's cells by the page's own code (lib/vrrTable
// vrrSingleRows; a name with no cell has no row), then the page's "Alert me" on the rows (vrrScreenSpec). The settings
// are read as the table's run reads them (vrrAsked). Reopens on them, pinned to the names asked.
const vrrScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [T, D, { fetchWorkbookTickers }] = await Promise.all([import("@/lib/vrrTable"), import("@/lib/vrrDefaults"), import("@/lib/fetchWorkbookTickers")]);
  const { metricKeys, settings } = await vrrAsked(spec);
  const { asked, inScope } = await scopeOf(spec);
  // The page's tickers: each workbook name's classification, as its table holds it.
  const names = (await fetchWorkbookTickers()).filter((t) => inScope(t.ticker)).map((t) => ({
    ticker: t.ticker, name: t.name, economy: t.economy, sector: t.sector, subsector: t.subsector,
    industryGroup: t.industryGroup, industry: t.industry, subindustry: t.subindustry,
  })) as import("@/lib/rerateEngine").TickerMetaLite[];
  const rows = names.length ? await T.vrrSingleRows(names, metricKeys, settings) : [];
  const alert = D.vrrScreenSpec(rows.filter((r) => !r.meta.legA).map((r) => r.meta), metricKeys, settings);
  if ("error" in alert) return { refused: alert.error };
  const lb = D.LOOKBACKS.find((l) => l.days === settings.lookbackDays);
  return {
    spec: alert.spec, summary: alert.summary, name: D.vrrScreenName(metricKeys),
    config: { metricKeys, ...settings, pairMode: false, ...(asked.length ? { universePin: pinOf(names.map((t) => t.ticker)) } : {}) },
    asked: { metrics: metricKeys, anchor: settings.levelMode, move: settings.pctMove, ma_type: settings.indMaType, ma_period: settings.indMaPeriod, ma_on: settings.indBasis, basis: settings.basis, lookback: lb ? lb.label : settings.lookbackDays },
    names: rows.length, ...leftOut(asked, rows.map((r) => r.meta.ticker)),
  };
};

// ── Ratings (/ratings): the page's rows in scope (a name with analysts; lib/ratingsEngine buildRatingsRows, whose
// membership reads no history) and the column filters, as its boxes take them, then its "Alert me" (ratingsScreenSpec).
// Reopens with the grouping and the filters; the page's scope is its own (typed names add to it, they don't narrow it).
const ratingsScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const eng = await import("@/lib/ratingsEngine");
  const groupBy = String(spec.groupBy ?? "subindustry");
  const { state, labels, active } = await filtersAsked(eng.ratingsFilterColumns(groupBy), spec.filters);
  const raw = await eng.fetchRatingsRaw();
  const { asked, inScope } = await scopeOf(spec);
  const rows = eng.buildRatingsRows(raw, raw.filter((t) => inScope(t.ticker)), null);
  const alert = eng.ratingsScreenSpec(active, rows.map((r) => r.ticker), state, groupBy);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: eng.ratingsScreenName(labels),
    config: { groupBy, colFilters: state },
    asked: { group_by: groupBy, filters: Object.fromEntries(Object.entries(state).filter(([k]) => k !== "__units")) },
    names: rows.length, ...leftOut(asked, rows.map((r) => r.ticker)),
  };
};

// ── Short Interest (/short-interest), its table: every roster name in scope is a row (lib/shortInterestEngine
// buildSiRows), through the column filters, on the workbook's or FINRA's numbers; its "Alert me" (siScreenSpec).
// Reopens on the table with the source and the filters; the page's scope is its own.
const siScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [eng, DS] = await Promise.all([import("@/lib/shortInterestEngine"), import("@/lib/dataService")]);
  const source = eng.isSiSource(spec.source) ? spec.source : "workbook";
  const { state, labels, active } = await filtersAsked(eng.SI_COLUMNS, spec.filters);
  const { asked, inScope } = await scopeOf(spec);
  const tickers = (await DS.getTickers()).map((t) => String(t.ticker)).filter(inScope);
  const alert = eng.siScreenSpec(active, tickers, state, source);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: eng.siScreenName(labels),
    config: { viewMode: "table", colFilters: state, source },
    asked: { source, filters: Object.fromEntries(Object.entries(state).filter(([k]) => k !== "__units")) },
    names: tickers.length, ...leftOut(asked, tickers),
  };
};

// ── Trend Template (/trend-template): the workbook's names in scope (none given = all of them), graded on price; the
// page's "Alert me" on them (lib/trendTemplate trendTemplateScreenSpec), each name as the page's scope lists it
// (lib/boundedRun scopeTargets), the thresholds held to the page's inputs' bounds. Its state is the page's keys (those
// names typed into its scope, none given: every workbook name; the frame, thresholds and quick view), which the page,
// saving its screens with no preset kind, doesn't apply when one is opened.
const trendTemplateScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [T, B, S, W] = await Promise.all([import("@/lib/trendTemplate"), import("@/lib/boundedRun"), import("@/lib/scanScopeDefaults"), import("@/lib/fetchWorkbookTickers")]);
  const frame = String(spec.frame ?? "daily") as import("@/lib/trendTemplate").TrendFrame;
  if (!(frame in T.TREND_FRAMES)) throw new Error("frame is daily, weekly or monthly");
  const quick = String(spec.quick ?? "any") as import("@/lib/trendTemplate").TrendQuick;
  if (!["any", "all", "near", "six"].includes(quick)) throw new Error("quick is any, all, near or six");
  const params = { ...T.TREND_TEMPLATE_DEFAULTS };
  for (const k of Object.keys(params) as (keyof typeof params)[]) {
    const v = spec.params?.[k];
    if (v === undefined || v === null) continue;
    if (!Number.isFinite(Number(v))) throw new Error(`params.${k} is a number`);
    const [min, max] = T.TREND_PARAM_BOUNDS[k];
    params[k] = Math.min(max, Math.max(min, Number(v)));
  }
  const { asked, inScope } = await scopeOf(spec);
  const rows = (await W.fetchWorkbookTickers()).map((t) => ({ ...t, inWorkbook: true })) as unknown as import("@/lib/groupScope").ScopeRow[];
  const targets = B.scopeTargets(rows, { inScope, manual: new Set() });
  const alert = T.trendTemplateScreenSpec(targets, frame, params, quick, null);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: T.trendTemplateScreenName(frame, quick),
    config: { groupScope: asked.length ? S.typedNamesScope(targets.map((t) => t.ticker)) : S.wholeWorkbookScope(), frame, params, quick },
    asked: { frame, quick, passing: alert.spec.mode === "near" ? "at least 7 of 8" : "all 8", params },
    names: targets.length, ...leftOut(asked, targets.map((t) => t.ticker)),
  };
};

// ── Setups Screener (/setups-screener): the workbook's names in scope (none given = all of them) and the page's settings,
// read as its table's run reads them (./pageRuns setupsAsked); the page's "Alert me" on them
// (lib/setupsScreenDefaults setupsScreenSpec), with its column filters if any is set, else its top 10. Reopens on
// those settings and filters, pinned to the names asked (none given: the whole workbook, no filter picked).
const setupsScreenScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [SD, E, W] = await Promise.all([import("@/lib/setupsScreenDefaults"), import("@/lib/setupsScreenEngine"), import("@/lib/fetchWorkbookTickers")]);
  const s = await setupsAsked(spec);
  const fl = spec.filters && Object.keys(spec.filters).length
    ? await filtersAsked(E.setupsColumns(s.horizon as import("@/lib/setupsScreenEngine").Horizon, s.consensus), spec.filters)
    : { state: {} as ColumnFilterState, labels: [] as string[], active: 0 };
  const { asked, inScope } = await scopeOf(spec);
  const names = (await W.fetchWorkbookTickers()).map((t) => String(t.ticker)).filter(inScope);
  const alert = SD.setupsScreenSpec({
    asOf: "", universeTickers: names, consensusMode: s.consensus, consensusPresets: s.presets, algo: s.algo, exclusion: s.exclusion, selectedHorizon: s.horizon,
    setupsBars: s.bars, enabledFeatures: s.enabled, nNeighbors: s.algoParams.n, dtwWindow: s.algoParams.dtwWindow, kernelH: s.algoParams.kernelH, regimeK: s.algoParams.regimeK,
    active: fl.active, filters: fl.state,
  });
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: SD.setupsScreenName(s.consensus, s.algo, s.horizon, fl.active),
    config: {
      universeMode: "all", algo: s.algo, dtwWindow: s.algoParams.dtwWindow, kernelH: s.algoParams.kernelH, regimeK: s.algoParams.regimeK, nNeighbors: s.algoParams.n,
      exclusion: s.exclusion, ...(s.bars === "weekly" ? { setupsBars: "weekly" } : {}), enabledFeatures: [...s.enabled], selectedHorizon: s.horizon, consensusMode: s.consensus,
      consensusPresets: [...s.presets], asOf: "", classFilters: {}, classSearch: "", manualTickers: [], geoNations: [], geoExchanges: [], colFilters: fl.state,
      universePin: asked.length ? pinOf(names) : null,
    },
    asked: {
      algorithm: s.algo, ...s.algoParams, exclusion: s.exclusion, bars: s.bars, horizon: s.horizon,
      ...(s.consensus ? { consensus: true, presets: [...s.presets] } : { features: [...s.enabled] }), ...(fl.active ? { filters: fl.labels } : { top: 10 }),
    },
    names: names.length, ...leftOut(asked, names),
  };
};

// ── Analogs (/analogs): one name, or a pair's ratio, and its conditions, read as the page's run reads them
// (./pageRuns analogsAsked); today's readings on the page's bars (lib/analogsRun loadAnalogBars, loadAnalogExtra,
// lib/analogEngine readToday, as the page reads them), then the page's "Alert me" (lib/analogsRun analogsScreenSpec):
// each band fixed where today's readings set it. Reopens on the name, the bars and the conditions.
const analogsScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [C, E, M] = await Promise.all([import("@/lib/analogsRun"), import("@/lib/analogEngine"), import("@/lib/analogMeasures")]);
  const { ticker, pairB, freq, conditions } = await analogsAsked(spec);
  const cfg = { ticker, pairB, freq, asOf: "", bench: "", conditions };
  const series = await C.loadAnalogBars(cfg);
  if (series.error) throw new Error(series.error);
  if (!series.bars.length) throw new Error(`no ${freq} bars for ${pairB ? `${ticker}/${pairB}` : ticker}`);
  const extra = await C.loadAnalogExtra(conditions, ticker, series.bars.map((b) => String(b.time)));
  const readings = E.readToday(series.bars, conditions, extra);
  const alert = C.analogsScreenSpec(cfg, pairB, readings);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: C.analogsScreenName(cfg, pairB),
    config: { ticker, ...(pairB ? { pairB } : {}), freq, asOf: "", bench: "", conditions },
    asked: {
      subject: pairB ? `${ticker}/${pairB}` : ticker, freq,
      conditions: conditions.map((c, i) => {
        const r = readings.find((x) => x.id === c.id) ?? readings[i];
        return { measure: c.measure, name: M.measureName(M.MEASURE_BY_ID.get(c.measure)!, c.params), mode: c.mode, direction: c.direction, today: r?.today ?? null, band: [r?.lo ?? null, r?.hi ?? null], band_is_percentile: !!r?.inPercentile, ...(r?.error ? { error: r.error } : {}) };
      }),
    },
    names: 1,
  };
};

// ── Pair Rank (/pair-rank): its settings as its run works them out (./pageRuns pairRankSetup: the page's defaults under
// what was asked, the workbook's classification and its reclassifications for the within-group scope, the judges'
// series for the basis), then the page's "Alert me" (lib/pairRankSettings pairRankScreenSpec). Reopens on these
// settings; the names stay the page's own (the alert keeps its own).
const pairRankScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const { S, cfg, pairing, within, levelLabel, legsAll, scope, presetLabel, specs, judges, settings } = await pairRankSetup({ legs: askedNames(spec), cfg: spec.cfg });
  const alert = S.pairRankScreenSpec({ cfg, within, canRun: S.canRunOf(cfg, scope, within), levelLabel, scope, specs, presetLabel, pairing });
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: S.pairRankScreenName(presetLabel, scope.legs.length), config: { cfg },
    asked: { judged_by: presetLabel, judges, settings }, names: scope.legs.length, ...leftOut(legsAll, scope.legs),
  };
};

// ── Correlation › Dislocations (/correlation): the tab's "Alert me" (lib/correlationRuns dislocScreenSpec) on the names
// as the connector reads them (each one's workbook row and subindustry, as dislocation_scan reads them), with the
// group run's history (lib/dislocGroupScan groupHistoryLabel). Reopens on the tab's settings, the names typed into
// its scope.
const dislocScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [C, { groupHistoryLabel }] = await Promise.all([import("@/lib/correlationRuns"), import("@/lib/dislocGroupScan")]);
  const D = C.DISLOC_DEFAULTS;
  const names = (Array.isArray(spec.names) ? spec.names : []) as Array<{ ticker: string; inWorkbook: boolean; subindustry?: string }>;
  const mode = spec.mode ?? D.mode;
  if (!C.DISLOC_MODES.includes(mode)) throw new Error(`no mode "${mode}": the page's modes are ${C.DISLOC_MODES.join(", ")}`);
  const f = { mode, window: String(spec.window ?? D.window), zTh: String(spec.zTh ?? D.zTh), anchorTh: String(spec.anchorTh ?? D.anchorTh), minBase: String(spec.minBase ?? D.minBase), base: (spec.base === "weekly" ? "weekly" : D.base) as "daily" | "weekly" };
  const alert = C.dislocScreenSpec(names, f, groupHistoryLabel);
  if ("error" in alert) return { refused: alert.error };
  const params = C.dislocParams(f);
  return {
    spec: alert.spec, summary: alert.summary, name: C.dislocScreenName(mode, "universe", names.length),
    // pages/Correlation.tsx currentConfig's keys: the tab's fields as it keeps them, a workbook scope with the names typed.
    config: {
      mode, scope: "universe", basketId: "", window_: f.window, zTh: f.zTh, anchorTh: f.anchorTh, minBase: f.minBase, ...(params.baseTf ? { baseTf: "weekly" } : {}),
      clsFilters: {}, nations: [], exchanges: [], source: "workbook", manual: names.map((m) => m.ticker), limit: null,
    },
    asked: { mode, window: params.window, z: params.zThreshold, anchor: params.anchorThreshold, min_baseline: params.minBaselineCorr, base: params.baseTf ?? "daily", group_run: !("tickers" in alert.spec) },
    names: names.length,
  };
};

// ── Performance › Regimes (pages/eventlab/RegimesSection.tsx): its "Alert me" (lib/regimeAlert) on the regime asked,
// on Performance's own outcome metric (PerfFamily's metricMv: lib/metricView on the bars), the view's other settings
// at their defaults. Built here for the metric's label and default change, which are the client's.
const regimeFlipScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [R, MV, mr, bm] = await Promise.all([import("@/lib/regimeAlert"), import("@/lib/metricView"), import("@shared/macroRegimes"), import("@shared/barMode")]);
  const s1 = mr.normalizeSpec(spec.spec), s2 = spec.spec2 ? mr.normalizeSpec(spec.spec2) : null;
  const bar = bm.parseBarMode(spec.bar);
  const mv = MV.withBar(MV.metricView(typeof spec.metric === "string" ? spec.metric : "close", spec.change === "pct" || spec.change === "level" ? spec.change : undefined), bar);
  const cfg = R.hydrateRegimeCfg({ ...R.REGIME_CFG_DEFAULTS, spec: s1, spec2: s2, preset: spec.preset ?? null, basis: spec.basis });
  const alert = R.regimeScreenSpec(cfg.spec, cfg.spec2, cfg.basis, mv, bar);
  return {
    spec: alert.spec, summary: alert.summary, name: R.regimeScreenName(cfg.spec, cfg.spec2, mv), config: R.regimeScreenConfig(cfg, mv, bar),
    asked: { regime: mr.specLabel(cfg.spec), cross: cfg.spec2 ? mr.specLabel(cfg.spec2) : null, basis: cfg.basis, outcome: mv.isPrice ? "price" : mv.metric, ...(mv.isPrice ? {} : { change: mv.mode }), bars: bar },
  };
};

// ── Event Lab › Earnings reaction (/earnings-reaction), its Screen view: the workbook's names in scope (none given = all
// of them, each with the page's own row for its group), or a pair set's ratios (lib/earningsReactionDefaults
// pairSubjects), on the page's settings; its "Alert me" (earningsReactionScreenSpec) on price. Reopens with the settings
// and the pair set; typed names join the page's whole workbook (its scope adds them), so they don't narrow it.
const earningsReactionScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [E, DS, CF, G] = await Promise.all([import("@/lib/earningsReactionDefaults"), import("@/lib/dataService"), import("@/lib/classFilterCore"), import("@/lib/scanScopeDefaults")]);
  const settings = { ...E.EARNINGS_DEFAULTS, ...(spec.settings ?? {}) };
  const pairs = Array.isArray(spec.pairs) ? (spec.pairs as string[]) : [];
  const pairMode = pairs.length > 0;
  const { asked, inScope } = await scopeOf(spec);
  const rows = pairMode ? [] : ((await DS.getTickers()) as Array<{ ticker: string; subsector?: string; sector?: string }>).filter((t) => inScope(String(t.ticker)));
  const subjects = pairMode ? E.pairSubjects(pairs, [], settings.pairPrints) : rows;
  const alert = E.earningsReactionScreenSpec(subjects, pairMode, settings, true);
  if ("error" in alert) return { refused: alert.error };
  const { tickers: _t, groups: _g, pairs: _p, ...read } = alert.spec;
  return {
    spec: alert.spec, summary: alert.summary, name: E.earningsReactionScreenName(subjects.length, pairMode, settings.primaryH),
    // pages/eventlab/EarningsFamily.tsx presetConfig's keys, on price.
    config: {
      settings, pairSet: { legs: [], explicit: pairs, flipped: [], excluded: [] }, classFilters: CF.serializeClassFilters(CF.emptyClassFilters()), search: "",
      manualTickers: asked.length ? rows.map((r) => String(r.ticker)) : [], basketId: "", groupScope: G.wholeWorkbookScope(),
    },
    asked: { ...(pairMode ? { pairs: pairs.length, pair_prints: settings.pairPrints } : {}), settings: read },
    names: subjects.length, ...(pairMode ? {} : leftOut(asked, rows.map((r) => r.ticker))),
  };
};

// ── Event Lab › Performance › Seasonal Patterns, its Upcoming panel: the workbook's names in scope (none given = all of
// them) scanned as the page scans them (lib/seasonalSettings seasonalScanOf / seasonalScanOnBars, the page's fetcher on
// Performance's metric view; a name outside the workbook scanned on its own, as the page scans its scope's, by
// lib/perfGroupRows), each side cut to the view's ranked top N (no column filters), and the panel's "Alert me"
// (lib/seasonalUpcomingAlert) with its look-ahead and direction. Reopens the panel's controls and the metric; the scan
// settings are the page's own (the panel's alert keeps none of them).
const seasonalUpcomingScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [SS, SU, SA, SW, MV, PF, bm, PG] = await Promise.all([
    import("@/lib/seasonalSettings"), import("@/lib/seasonalUpcomingDefaults"), import("@/lib/seasonalUpcomingAlert"), import("@/lib/seasonalWindows"),
    import("@/lib/metricView"), import("@/lib/fetchSeasonalPatterns"), import("@shared/barMode"), import("@/lib/perfGroupRows"),
  ]);
  const settings = { ...SS.SEASONAL_SETTINGS_DEFAULTS, ...(spec.settings ?? {}) };
  const bar = bm.parseBarMode(spec.bar);
  const mv = MV.withBar(MV.metricView(typeof spec.metric === "string" ? spec.metric : "close", spec.change === "pct" || spec.change === "level" ? spec.change : undefined), bar);
  const scan = SS.seasonalScanOnBars(SS.seasonalScanOf(settings), bar);
  const { asked, inScope } = await scopeOf(spec);
  const rows = ((await PF.fetchSeasonalPatterns(scan.minYears, scan.minDays, scan.maxDays, { steps: scan.steps, grid: scan.grid, top: scan.top, distinct: scan.distinct, ...mv.params })) as Array<{ ticker: string }>)
    .filter((r) => inScope(String(r.ticker)));
  const have = new Set(rows.map((r) => String(r.ticker)));
  const outside = asked.filter((t) => !have.has(t));
  if (outside.length) rows.push(...((await PG.loadPerfGroupRows("seasonal", outside.map((ticker) => ({ ticker, name: ticker })), { ...scan, ...mv.params })).rows as Array<{ ticker: string }>));
  const view = { showN: settings.showN, rankBy: settings.rankBy, minAbsT: settings.minAbsT, bullFilters: {}, bearFilters: {} };
  const visible = SW.visibleSeasonalRows(rows as never[], view);
  const dir = SU.UPCOMING_DIRS.includes(spec.dirFilter) ? spec.dirFilter : SU.UPCOMING_DEFAULTS.dirFilter;
  const panel = { ...SU.UPCOMING_DEFAULTS, lookaheadDays: Number(spec.lookaheadDays ?? SU.UPCOMING_DEFAULTS.lookaheadDays), dirFilter: dir, colFilters: {} };
  const alert = SA.seasonalUpcomingScreenSpec(visible, scan, view, panel.lookaheadDays, panel.dirFilter, mv);
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: SA.seasonalUpcomingScreenName(mv, panel.dirFilter, panel.lookaheadDays), config: SA.seasonalUpcomingScreenConfig(panel, mv),
    asked: {
      scan: { min_days: scan.minDays, max_days: scan.maxDays, lengths: scan.steps, starts: scan.grid, min_years: scan.minYears, distinct: scan.distinct },
      show_n: view.showN, rank_by: view.rankBy, min_abs_t: view.minAbsT, lookahead_days: panel.lookaheadDays, direction: panel.dirFilter,
      outcome: mv.isPrice ? "price" : mv.metric, ...(mv.isPrice ? {} : { change: mv.mode }), bars: bar,
    },
    names: alert.spec.tickers.length, ...leftOut(asked, rows.map((r) => r.ticker)),
  };
};

// ── MTF Setups (/mtf-setups): the page's scan scopes as names or pairs are given (one name = Single, several = Ticker
// list, one pair = Pair, several = Pair combos as explicit pairs, none = Universe on the whole workbook without its
// hidden names), and its "Alert me" (lib/mtfDefaults mtfScreenSpec) on the settings sent, which the tool has read as the
// page's fields set them. Reopens the page's serialize: the scope, its names or pairs, and the settings.
/** MTF Setups' scope from what was asked (its screen and run_page's mtf_setups): the scope, its names or pairs, the targets. */
export async function mtfScopeOf(spec: Record<string, any>) {
  const W = await import("@/lib/fetchWorkbookTickers");
  const pairs: [string, string][] = Array.isArray(spec.pairs) ? spec.pairs.map((p: string[]) => [upper(p[0]), upper(p[1])]) : [];
  const asked = askedNames(spec);
  const names = pairs.length || asked.length ? asked : (await W.fetchWorkbookTickers()).map((t) => upper(t.ticker));
  const scope: import("@/lib/mtfDefaults").ScanScope = pairs.length ? (pairs.length === 1 ? "pair" : "combos") : asked.length === 1 ? "single" : asked.length ? "list" : "universe";
  const targets: import("@/lib/mtfDefaults").ScanTarget[] = pairs.length ? pairs.map(([a, b]) => ({ kind: "pair" as const, a, b })) : names.map((ticker) => ({ kind: "ticker" as const, ticker }));
  return { pairs, names, scope, targets };
}
const mtfSetupsScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [M, S] = await Promise.all([import("@/lib/mtfDefaults"), import("@/lib/scanScopeDefaults")]);
  const { pairs, names, scope, targets } = await mtfScopeOf(spec);
  const settings = M.mtfSettingsOf(spec.settings ?? {});
  const alert = M.mtfScreenSpec(targets, settings, "");
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: M.mtfScreenName(scope, targets),
    config: {
      ticker: scope === "single" ? names[0] : "", settings, customLegs: ["", "", ""], customDir: "long", onlyActive: false, gridOpen: false,
      scope, listTickers: scope === "list" ? names : [], pairA: scope === "pair" ? pairs[0][0] : "", pairB: scope === "pair" ? pairs[0][1] : "",
      groupScope: S.wholeWorkbookScope(),
      combo: { legs: [], pairs: scope === "combos" ? pairs.map(([a, b]) => ({ tickerA: a, tickerB: b, a, b, label: `${a}/${b}`, id: `${a}/${b}`, kind: "pair" })) : [] },
      colFilters: {}, universePin: null,
    },
    asked: { scope: M.SCOPE_LABEL[scope], ...(pairs.length ? { pairs: pairs.map((p) => p.join("/")) } : {}), settings },
    names: targets.length,
  };
};

// ── Walls › Scan wall: the panel's "Alert me" (lib/wallScanChoices wallScanScreenSpec) on its options, the panel's
// opening ones (lib/wallScan DEFAULT_WALL_SCAN) under those asked, as its restore merges them. The wall is read again
// every night by its id; its Inbox cards open the wall. spec: { wallId, wallName, opts, seriesMode, kinds (null =
// all), dir }.
const wallScanScreen: ResearchRun = async (spec): Promise<ScreenBuilt> => {
  const [WS, WC] = await Promise.all([import("@/lib/wallScan"), import("@/lib/wallScanChoices")]);
  const opts = { ...WS.DEFAULT_WALL_SCAN, ...(spec.opts ?? {}) };
  const kinds = { ...WC.WALL_SCAN_KINDS_ON, ...(spec.kinds ?? {}) };
  const alert = WC.wallScanScreenSpec(String(spec.wallId), opts, spec.seriesMode === "close" ? "close" : "tile", kinds, spec.dir === "bull" || spec.dir === "bear" ? spec.dir : "all");
  if ("error" in alert) return { refused: alert.error };
  return {
    spec: alert.spec, summary: alert.summary, name: WC.wallScanScreenName(String(spec.wallName)), config: null, route: WC.wallScanRoute(String(spec.wallId)),
    asked: { wall: spec.wallName, opts, series: alert.spec.seriesMode, kinds: Object.keys(kinds).filter((k) => kinds[k as keyof typeof kinds]), direction: alert.spec.dir },
  };
};

export const SCREEN_SPECS: Record<string, ResearchRun> = {
  "research-screen-ranking": rankingScreen,
  "research-screen-heatmap-conviction": heatmapScreen,
  "research-screen-val-rerate": vrrScreen,
  "research-screen-ratings": ratingsScreen,
  "research-screen-short-interest": siScreen,
  "research-screen-trend-template": trendTemplateScreen,
  "research-screen-setups-screener": setupsScreenScreen,
  "research-screen-analogs": analogsScreen,
  "research-screen-pair-rank": pairRankScreen,
  "research-screen-corr-dislocation": dislocScreen,
  "research-screen-macro-regime-flip": regimeFlipScreen,
  "research-screen-earnings-reaction": earningsReactionScreen,
  "research-screen-seasonal-upcoming": seasonalUpcomingScreen,
  "research-screen-mtf-setups": mtfSetupsScreen,
  "research-screen-wall-scan": wallScanScreen,
};
