// Price Action (Event Lab › Price action, /price-action): what followed each time a set of conditions fired, moved out
// of pages/eventlab/StudyFamily.tsx as it stood so that the page and the connector's run (server/alerts/pageRuns.ts) run
// the same code. The study itself was already lib/eventStudyRun's computeStudy; here is what the page did around it: a
// name's series (the workbook's, a basket's, or the price store's), the calendar, fundamental and metric inputs, one
// name's or one pair's study, a group's run (the workbook's names, then the names off it in bulk), a pair set's run,
// the group table's order and its pooled summary.
import { API_BASE } from "@/lib/queryClient";
import { getMetricSeries, getTickerSlim } from "@/lib/dataService";
import { isBasketTicker } from "@/lib/basketUtils";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { legsOf } from "@/lib/pairSet";
import { splitPairKey } from "@/lib/wallPairs";
import { mapPool } from "@/lib/pairLegSeries";
import { loadBars } from "@/lib/yahooBars";
import { yieldMain } from "@/lib/yieldMain";
import { mean, percentile, extractColumn, type EventBundle, type EventEntry, type HorizonStats, type StudyBarMode } from "@/lib/eventStudy";
import { fetchCalendarDates, fundSeriesKey, fundSeriesMetric, isCalendarType, metricCondParams, type StudyCondition } from "@/lib/eventSources";
import { computeStudy, type FundPts, type MetricPts, type StudyOutcome, type StudyRunResult } from "@/lib/eventStudyRun";
import { fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { metricView, type MetricView } from "@/lib/metricView";

export interface CrossTickerResult {
  ticker: string;
  name: string;
  events: number;
  stats: HorizonStats[];
  baseline: HorizonStats[];
  eventRows: EventEntry[];
  /** Metric outcome run, and this name has no series for the metric ("no {metric}"). */
  noMetric?: boolean;
  /** Metric conditions the density gate refused for this name (reasons). */
  mcBlocked?: string[];
}

/** These read workbook dates or uploads, so they can't fire for a Yahoo-only name. */
export const WORKBOOK_ONLY_CONDITIONS = new Set<string>(["fundamental", "earnings", "ex_dividend", "metric"]);

/** The resolved outcome for a view: null on price. */
export function outcomeOf(v: MetricView): StudyOutcome | null {
  return v.isPrice ? null : { metric: v.metric, mode: v.mode, scale: v.spec.scale, unit: v.unit };
}

export type StudySeries = { dates: string[]; closes: (number | null)[]; opens: (number | null)[]; external: boolean };

/** The A ÷ B bundle a pair study runs on. */
export function ratioBundle(A: StudySeries, B: StudySeries, dates: string[]): EventBundle {
  if (!A.external && !B.external) {
    // Both workbook legs share the global axis — keep the original
    // index-aligned ratio path (exact parity with the old page).
    const n = Math.min(A.closes.length, B.closes.length);
    const ratioClose: (number | null)[] = new Array(n), ratioOpen: (number | null)[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = A.closes[i], b = B.closes[i];
      ratioClose[i] = (a != null && b != null && b > 0) ? a / b : null;
      const oa = A.opens[i], ob = B.opens[i];
      ratioOpen[i] = (oa != null && ob != null && ob > 0) ? oa / ob : null;
    }
    return { dates, closes: ratioClose, opens: ratioOpen };
  }
  // Mixed/external legs live on different axes — inner-join on dates.
  const idxB = new Map(B.dates.map((d, i) => [d, i]));
  const dts: string[] = [], ratioClose: (number | null)[] = [], ratioOpen: (number | null)[] = [];
  for (let i = 0; i < A.dates.length; i++) {
    const j = idxB.get(A.dates[i]);
    if (j === undefined) continue;
    const a = A.closes[i], b = B.closes[j];
    dts.push(A.dates[i]);
    ratioClose.push(a != null && b != null && b > 0 ? a / b : null);
    const oa = A.opens[i], ob = B.opens[j];
    ratioOpen.push(oa != null && ob != null && ob > 0 ? oa / ob : null);
  }
  return { dates: dts, closes: ratioClose, opens: ratioOpen };
}

/** Inputs a run needs beyond the trigger bundle: trigger-metric points (metric
 *  conditions) and the outcome metric's points. Both read the stored series through
 *  getMetricSeries (client units: decimal-percent metrics ×100), never price. */
export interface MetricInputs { metricPts: MetricPts | null; metricLevel: Record<string, number | undefined>; outcomePts: { time: string; value: number }[] | null }

export async function fetchMetricInputs(symbol: string, conditions: StudyCondition[], outcome: StudyOutcome | null): Promise<MetricInputs> {
  const metrics = [...new Set(conditions.filter((c) => c?.type === "metric").map((c) => metricCondParams(c).metric))];
  const load = async (m: string) => {
    try {
      const pts = await getMetricSeries(symbol, m, { slim: true });
      return (pts ?? []).filter((p) => Number.isFinite(p.value));
    } catch { return []; }
  };
  const [ptsList, outcomePts] = await Promise.all([
    Promise.all(metrics.map(load)),
    outcome ? load(outcome.metric) : Promise.resolve(null),
  ]);
  const metricPts: MetricPts = {};
  const metricLevel: Record<string, number | undefined> = {};
  metrics.forEach((m, i) => {
    metricPts[m] = ptsList[i];
    // σ moves in the trigger metric's change unit: level × client scale, or % change.
    const v = metricView(m);
    metricLevel[m] = v.mode === "level" ? v.spec.scale : undefined;
  });
  return { metricPts: metrics.length ? metricPts : null, metricLevel, outcomePts: outcome ? (outcomePts as { time: string; value: number }[]) : null };
}

export function needsCalendar(conditions: StudyCondition[]): boolean {
  return conditions.some(c => isCalendarType(c.type));
}

/** Fetch the sparse fundamental prints the conditions gate on: the market
 *  workbook's guidance-at-issuance gap (first guidance family with data) and /
 *  or the reported concept series ("Reported · …", resolved per company through
 *  the concept map); null when the study has no fundamental condition. A symbol
 *  without the series simply yields no events for that condition. */
export async function fetchFundPts(symbol: string, conditions: StudyCondition[]): Promise<FundPts | null> {
  const fund = conditions.filter(c => c?.type === "fundamental");
  if (!fund.length) return null;
  const out: FundPts = {};
  for (const c of fund) {
    const key = fundSeriesKey(c);
    if (out[key]) continue;
    try {
      const metric = fundSeriesMetric(c);
      const pts = metric ? await getMetricSeries(symbol, metric, { slim: true }) : await fetchGuidanceIssuePts(symbol);
      const clean = (pts ?? []).filter(p => Number.isFinite(p.value));
      if (clean.length > 0) out[key] = clean;
    } catch { /* no such series for this symbol — condition yields no events */ }
  }
  return out;
}

/** What a study is asked: its subject(s), conditions and how they combine, the bar size and the outcome (none = price). */
export interface StudyAsk {
  symbol: string;
  symbolB?: string;
  conditions: StudyCondition[];
  combinator: "AND" | "OR";
  barMode: StudyBarMode;
  outcome?: StudyOutcome | null;
}
type Calendar = Awaited<ReturnType<typeof fetchCalendarDates>> | null;
export type LoadSeries = (symbol: string) => Promise<StudySeries | null>;

/** Any name's daily series: a BASKET: id's composite closes, a workbook name's on the date axis, else the price store's
 *  (its own axis; adjusted closes and opens, so every condition type works). */
export async function loadStudySeries(symbol: string, dates: string[], baskets: any[]): Promise<StudySeries | null> {
  // BASKET: synthetic legs — equal/scheme-weighted composite closes from the
  // basket OHLC endpoint (close-only, own axis: gap conditions yield 0 hits).
  if (isBasketTicker(symbol)) {
    const id = symbol.slice("BASKET:".length);
    const basket = (baskets as any[]).find((b) => b.id === id);
    if (!basket) return null;
    const ohlc = await getBasketOhlc(basket).catch(() => null);
    if (!ohlc?.closes?.length) return null;
    return { dates: ohlc.priceDates, closes: ohlc.closes, opens: [], external: true };
  }
  try {
    const raw = await getTickerSlim(symbol, ["close", "open"]);
    const closes = extractColumn(raw, "close", dates.length);
    if (closes.length) return { dates, closes, opens: extractColumn(raw, "open", dates.length), external: false };
  } catch { /* fall through to the proxy */ }
  try {
    const resp = await fetch(`${API_BASE}/api/yahoo-prices/${encodeURIComponent(symbol)}`);
    if (!resp.ok) return null;
    const j = await resp.json();
    const closes: number[] = (j.adjCloses?.length ? j.adjCloses : j.closes) ?? [];
    if (!j.dates?.length || !closes.length) return null;
    return { dates: j.dates, closes, opens: j.opens ?? [], external: true };
  } catch { return null; }
}

/** One name's inputs: its series, and the calendar, fundamental prints and metric points its conditions and outcome read. */
export async function loadSingleInputs(runConfig: StudyAsk, loadAnySeries: LoadSeries): Promise<{ series: StudySeries | null; calendar: Calendar; fundPts: FundPts | null; metricIn: MetricInputs | null }> {
    const outcome = runConfig.outcome ?? null;
  const needMetric = !!outcome || runConfig.conditions.some((c) => c.type === "metric");
  const [series, calendar, fundPts, metricIn] = await Promise.all([
    loadAnySeries(runConfig.symbol),
    needsCalendar(runConfig.conditions) ? fetchCalendarDates(runConfig.symbol) : Promise.resolve(null),
    fetchFundPts(runConfig.symbol, runConfig.conditions),
    needMetric ? fetchMetricInputs(runConfig.symbol, runConfig.conditions, outcome) : Promise.resolve(null),
  ]);
  return { series, calendar, fundPts, metricIn };
}

/** One name's study on its inputs. */
export function singleStudy(runConfig: StudyAsk, singleData: { series: StudySeries; calendar: Calendar; fundPts: FundPts | null; metricIn: MetricInputs | null }): StudyRunResult {
  const s = singleData.series;
  const bundle: EventBundle = { dates: s.dates, closes: s.closes, opens: s.opens };
  const mi = singleData.metricIn;
  return computeStudy(bundle, runConfig.conditions, runConfig.combinator, singleData.calendar, runConfig.barMode, singleData.fundPts,
    mi || runConfig.outcome ? { metricPts: mi?.metricPts, metricLevel: mi?.metricLevel, outcome: runConfig.outcome ?? null, outcomePts: mi?.outcomePts ?? null } : undefined);
}

/** A pair's inputs: both legs' series, and leg A's calendar, prints and metric points. */
export async function loadPairInputs(runConfig: StudyAsk & { symbolB: string }, loadAnySeries: LoadSeries): Promise<{ a: StudySeries | null; b: StudySeries | null; calendar: Calendar; fundPts: FundPts | null; metricIn: MetricInputs | null }> {
  const needMetric = runConfig.conditions.some((c) => c.type === "metric");
  const [a, b, calendar, fundPts, metricIn] = await Promise.all([
    loadAnySeries(runConfig.symbol),
    loadAnySeries(runConfig.symbolB),
    needsCalendar(runConfig.conditions) ? fetchCalendarDates(runConfig.symbol) : Promise.resolve(null),
    // Like the calendar, guidance prints come from leg A.
    fetchFundPts(runConfig.symbol, runConfig.conditions),
    // Metric conditions read leg A too; pair outcomes stay on the price ratio.
    needMetric ? fetchMetricInputs(runConfig.symbol, runConfig.conditions, null) : Promise.resolve(null),
  ]);
  return { a, b, calendar, fundPts, metricIn };
}

/** A pair's study: on the ratio of its legs (an outcome stays the ratio's price). */
export function pairStudy(runConfig: StudyAsk, pairsData: { a: StudySeries; b: StudySeries; calendar: Calendar; fundPts: FundPts | null; metricIn: MetricInputs | null }, dates: string[]): StudyRunResult {
  const bundle = ratioBundle(pairsData.a, pairsData.b, dates);
  const mi = pairsData.metricIn;
  return computeStudy(bundle, runConfig.conditions, runConfig.combinator, pairsData.calendar, runConfig.barMode, pairsData.fundPts,
    mi ? { metricPts: mi.metricPts, metricLevel: mi.metricLevel } : undefined);
}

/** A group's run: every workbook name 8 at a time, then the names off it in bulk on their own calendars (or why not).
 *  null when a newer run took over (`stale`). */
export async function runCrossRows(
  cfg: { tickers: Array<{ ticker: string; name: string; priceOnly?: boolean }>; conditions: StudyCondition[]; combinator: "AND" | "OR"; barMode: StudyBarMode; outcome?: StudyOutcome | null },
  dates: string[],
  io: {
    stale: () => boolean;
    crossStopRef: { current: boolean };
    setCrossProgress: (v: { done: number; total: number } | null | ((p: { done: number; total: number } | null) => { done: number; total: number } | null)) => void;
    setGroupLoad: (v: { total: number; loaded: number; missing: string[]; skippedWhy: string | null; stopped?: boolean } | null) => void;
  },
): Promise<CrossTickerResult[] | null> {
  const { stale, crossStopRef, setCrossProgress, setGroupLoad } = io;
  const needsCal = needsCalendar(cfg.conditions);
  const outcome = cfg.outcome ?? null;
  const needMetric = !!outcome || cfg.conditions.some((c) => c.type === "metric");
  const results: CrossTickerResult[] = [];
  const batchSize = 8;
  const workbookNames = cfg.tickers.filter((t) => !t.priceOnly);
  const priceOnly = cfg.tickers.filter((t) => t.priceOnly);
  const halted = () => crossStopRef.current || stale();
  let i = 0;
  async function worker() {
    while (i < workbookNames.length && !halted()) {
      const idx = i++;
      const t = workbookNames[idx];
      try {
        // Per-ticker calendar fetch is cheap: macro dates are shared/cached by dataService.
        const [raw, calendar, fundPts, metricIn] = await Promise.all([
          getTickerSlim(t.ticker, ["close", "open"]),
          needsCal ? fetchCalendarDates(t.ticker) : Promise.resolve(null),
          fetchFundPts(t.ticker, cfg.conditions),
          needMetric ? fetchMetricInputs(t.ticker, cfg.conditions, outcome) : Promise.resolve(null),
        ]);
        const close = extractColumn(raw, "close", dates.length);
        const open = extractColumn(raw, "open", dates.length);
        // No manual progress bump here — the finally below increments once
        // per ticker (the old page double-counted no-data tickers).
        if (!close.length) continue;
        const bundle: EventBundle = { dates, closes: close, opens: open };
        const res = computeStudy(bundle, cfg.conditions, cfg.combinator, calendar, cfg.barMode, fundPts,
          metricIn ? { metricPts: metricIn.metricPts, metricLevel: metricIn.metricLevel, outcome, outcomePts: metricIn.outcomePts } : undefined);
        // A metric outcome never falls back to price: a name without the series says so.
        results.push({
          ticker: t.ticker, name: t.name, events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events,
          ...(res.noOutcome ? { noMetric: true } : {}), ...(res.mcBlocked?.length ? { mcBlocked: res.mcBlocked } : {}),
        });
      } catch {} finally {
        if (!stale()) setCrossProgress(p => p ? { ...p, done: p.done + 1 } : null);
      }
    }
  }
  await Promise.all(Array.from({ length: batchSize }, () => worker()));
  if (stale()) return null;
  // Names outside the workbook: bulk Yahoo bars, studied on their own calendar.
  // Conditions built on workbook data can't fire for them, and that's said out loud.
  setGroupLoad(null);
  if (priceOnly.length && !crossStopRef.current) {
    const blocked = cfg.conditions.find((c) => WORKBOOK_ONLY_CONDITIONS.has(c.type));
    if (outcome) {
      // Yahoo bars carry price only: never study their price under a metric outcome.
      setGroupLoad({ total: priceOnly.length, loaded: 0, missing: [], skippedWhy: `no ${outcome.metric} outside the workbook (price only)` });
    } else if (blocked) {
      setGroupLoad({ total: priceOnly.length, loaded: 0, missing: [], skippedWhy: `"${blocked.type}" conditions need workbook data` });
    } else {
      const names = new Map(priceOnly.map((t) => [t.ticker.toUpperCase(), t.name]));
      let loaded = 0;
      const { missing } = await loadBars([...names.keys()], {
        fields: ["opens", "closes", "adjCloses"],
        isCancelled: () => halted(),
        onChunk: async (rows) => {
          let k = 0;
          for (const [sym, r] of Object.entries(rows)) {
            try {
              const adj = r.adjCloses ?? r.closes ?? [];
              const raw = r.closes ?? adj;
              // Adjust opens too, so a gap isn't a dividend.
              const opens = (r.opens ?? []).map((o, j) => (raw[j] > 0 ? (o * adj[j]) / raw[j] : o));
              const calendar = needsCal ? await fetchCalendarDates(sym).catch(() => null) : null;
              const res = computeStudy({ dates: r.dates, closes: adj, opens }, cfg.conditions, cfg.combinator, calendar, cfg.barMode, null);
              results.push({ ticker: sym, name: names.get(sym) ?? "", events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events });
              loaded++;
            } catch { /* reported as not loaded */ }
            if (++k % 10 === 0) await yieldMain();
          }
          if (!stale()) setCrossProgress({ done: workbookNames.length + loaded, total: cfg.tickers.length });
        },
      });
      if (stale()) return null;
      setGroupLoad({ total: priceOnly.length, loaded, missing, skippedWhy: null, stopped: crossStopRef.current });
    }
  }
  if (stale()) return null;
  return results;
}

/** A pair set's run: each leg loaded once, each pair's study on its ratio (calendar, prints and metric conditions read
 *  leg A); the pairs it couldn't load are `skipped`. null when a newer run took over. */
export async function runPairSetRows(
  cfg: { pairs: string[]; legs: string[]; conditions: StudyCondition[]; combinator: "AND" | "OR"; barMode: StudyBarMode },
  dates: string[],
  loadAnySeries: LoadSeries,
  io: {
    stale: () => boolean;
    crossStopRef: { current: boolean };
    setCrossProgress: (v: { done: number; total: number } | null | ((p: { done: number; total: number } | null) => { done: number; total: number } | null)) => void;
  },
): Promise<{ results: CrossTickerResult[]; skipped: string[] } | null> {
  const { stale, crossStopRef, setCrossProgress } = io;
  const legSet = new Set(cfg.legs);
  const needsCal = needsCalendar(cfg.conditions);
  const series = new Map<string, StudySeries | null>();
  await mapPool(legsOf(cfg.pairs, legSet), 8, async (sym) => {
    if (!crossStopRef.current) series.set(sym, await loadAnySeries(sym).catch(() => null));
  });
  const needMetric = cfg.conditions.some((c) => c.type === "metric");
  const legAInputs = new Map<string, Promise<[Awaited<ReturnType<typeof fetchCalendarDates>> | null, FundPts | null, MetricInputs | null]>>();
  const inputsFor = (sym: string) => {
    let p = legAInputs.get(sym);
    if (!p) {
      p = Promise.all([
        needsCal ? fetchCalendarDates(sym) : Promise.resolve(null),
        fetchFundPts(sym, cfg.conditions),
        // Metric conditions read leg A (the single-pair convention); outcomes stay on the ratio's price.
        needMetric ? fetchMetricInputs(sym, cfg.conditions, null) : Promise.resolve(null),
      ]);
      legAInputs.set(sym, p);
    }
    return p;
  };
  const results: CrossTickerResult[] = [];
  const skipped: string[] = [];
  for (let i = 0; i < cfg.pairs.length && !crossStopRef.current && !stale(); i++) {
    const pair = cfg.pairs[i];
    try {
      const ab = splitPairKey(pair, legSet);
      const A = ab ? series.get(ab[0]) : null;
      const B = ab ? series.get(ab[1]) : null;
      if (!ab || !A || !B) { skipped.push(pair); continue; }
      const [calendar, fundPts, mi] = await inputsFor(ab[0]);
      const res = computeStudy(ratioBundle(A, B, dates), cfg.conditions, cfg.combinator, calendar, cfg.barMode, fundPts,
        mi ? { metricPts: mi.metricPts, metricLevel: mi.metricLevel } : undefined);
      results.push({ ticker: pair, name: "Pair ratio", events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events,
        ...(res.mcBlocked?.length ? { mcBlocked: res.mcBlocked } : {}) });
    } catch {
      skipped.push(pair);
    } finally {
      if (!stale()) setCrossProgress((p) => (p ? { ...p, done: p.done + 1 } : null));
      if (i % 8 === 7) await yieldMain(); // keep the tab responsive across hundreds of pairs
    }
  }
  if (stale()) return null;
  return { results, skipped };
}

/** The group table's order on a column at the ranking horizon. */
export function sortCrossRows(filteredCrossResults: CrossTickerResult[], sortKey: string, sortDir: "asc" | "desc", effRankHorizon: number): CrossTickerResult[] {
  const sorted = filteredCrossResults.slice();
  sorted.sort((a, b) => {
    const sk = a.stats.find(x => x.horizon === effRankHorizon)!;
    const mk = b.stats.find(x => x.horizon === effRankHorizon)!;
    const bk = a.baseline.find(x => x.horizon === effRankHorizon)!;
    const bm = b.baseline.find(x => x.horizon === effRankHorizon)!;
    const dir = sortDir === "asc" ? 1 : -1;
    if (sortKey === "ticker") return dir * a.ticker.localeCompare(b.ticker);
    if (sortKey === "name") return dir * a.name.localeCompare(b.name);
    if (sortKey === "events") return (a.events - b.events) * dir;
    if (sortKey === "mean") return ((Number.isFinite(sk.mean) ? sk.mean : -Infinity) - (Number.isFinite(mk.mean) ? mk.mean : -Infinity)) * dir;
    if (sortKey === "median") return ((Number.isFinite(sk.median) ? sk.median : -Infinity) - (Number.isFinite(mk.median) ? mk.median : -Infinity)) * dir;
    if (sortKey === "pUp") return ((Number.isFinite(sk.pUp) ? sk.pUp : -Infinity) - (Number.isFinite(mk.pUp) ? mk.pUp : -Infinity)) * dir;
    if (sortKey === "baseMean") return ((Number.isFinite(bk.mean) ? bk.mean : -Infinity) - (Number.isFinite(bm.mean) ? bm.mean : -Infinity)) * dir;
    if (sortKey === "edge") {
      const ea = Number.isFinite(sk.mean) && Number.isFinite(bk.mean) ? sk.mean - bk.mean : -Infinity;
      const eb = Number.isFinite(mk.mean) && Number.isFinite(bm.mean) ? mk.mean - bm.mean : -Infinity;
      return (ea - eb) * dir;
    }
    return 0;
  });
  return sorted;
}

/** The group's pooled summary at each horizon, over the names with at least one event (null when none had one). */
export function crossAggregateOf(crossResults: CrossTickerResult[], horizons: number[]) {
  const withEvents = crossResults.filter(t => t.events > 0);
  if (!withEvents.length) return null;
  return horizons.map(h => {
    const means = withEvents.map(t => t.stats.find(x => x.horizon === h)?.mean).filter((v): v is number => Number.isFinite(v as number));
    const pUps = withEvents.map(t => t.stats.find(x => x.horizon === h)?.pUp).filter((v): v is number => Number.isFinite(v as number));
    const edges = withEvents.map(t => {
      const s = t.stats.find(x => x.horizon === h);
      const b = t.baseline.find(x => x.horizon === h);
      return s && b && Number.isFinite(s.mean) && Number.isFinite(b.mean) ? s.mean - b.mean : NaN;
    }).filter(v => Number.isFinite(v));
    const posEdge = edges.filter(e => e > 0).length;
    return {
      horizon: h, nTickers: withEvents.length,
      avgMean: means.length ? mean(means) : NaN,
      medMean: means.length ? percentile(means.slice().sort((a, b) => a - b), 0.5) : NaN,
      avgPup: pUps.length ? mean(pUps) : NaN,
      avgEdge: edges.length ? mean(edges) : NaN,
      posEdgeFraction: edges.length ? posEdge / edges.length : NaN,
    };
  });
}
