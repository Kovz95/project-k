// Sigma Snapshot (Event Lab › Sigma, /sigma-move): each name's move in sigmas of its own volatility, moved out of
// pages/eventlab/SigmaFamily.tsx as it stood so that the page and the connector's run (server/alerts/pageRuns.ts) run
// the same code: the rows' history (workbook names, names off it, pair ratios, a group's outsiders; price or a metric;
// daily, weekly or monthly bars), the live quotes' symbols and map (a pair quoted from its legs), each row's live move,
// the live table's order and its counts.
import { computeVolAndDistribution, empiricalPercentile, gateTag, periodMoveFields, sigmaGateFor } from "@/lib/sigmaMetric";
import { ANALOG_SLOT_KEYS, type SigmaAnalogResult } from "@/lib/sigmaAnalogs";
import fetchMetricSeriesBatch from "@/lib/fetchMetricSeriesBatch";
import { getDates } from "@/lib/dataService";
import { staleSince } from "@/lib/freshness";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { loadBars, sinceForWindow } from "@/lib/yahooBars";
import { yieldMain } from "@/lib/yieldMain";
import { barKey } from "@shared/barMode";

export async function fetchYahooPrices(ticker: string): Promise<{ dates: string[]; closes: number[] }> {
  const resp = await fetch(`/api/yahoo-prices/${ticker}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${ticker}`);
  const data = await resp.json();
  return {
    dates: data.dates,
    closes: data.adjCloses ?? data.closes,
  };
}

export interface LiveRow {
  /** Weekly / monthly rows: true when the last close is in the still-forming period (undefined = daily). */
  formingTail?: boolean;
  ticker: string;
  name: string;
  sector: string;
  subindustry: string;
  closes: number[];
  last: number | null;
  previousClose: number | null;
  quoteTime: string | null;
  marketState: string | null;
  quoteError?: string | null;
  dollarChange: number | null;
  pctChange: number | null;
  logReturnToday: number | null;
  logReturnN: number | null;
  pctChangeN: number | null;
  sigmaDaily: number | null;
  sigmaAnnualized: number | null;
  sigmaEwmaDaily: number | null;
  sigmaEwmaAnnualized: number | null;
  hvWindow: number;
  sigmaMove: number | null;
  sigmaMoveEwma: number | null;
  percentile: number | null;
  percentileN: number;
  /** Past-moves analogs for today's σ-move (docs/sigma-analogs-plan.md); undefined = not computed yet. */
  analog?: SigmaAnalogResult | null;
  /** analogQueryKey the `analog` field was computed under (skip recompute when unchanged). */
  analogKey?: string;
  /** Metric run: why σ is "—" (no series for the metric / density gate), short + full text. */
  note?: string;
  noteTitle?: string;
}

export const periodFields = (row: LiveRow, w: number, lookbackDays: number, lvl?: number): LiveRow => periodMoveFields(row, w, lookbackDays, lvl);

/** A row with no σ (metric run: no series for the metric, or the density gate refused it). */
export function blankRow(ticker: string, name: string, sector: string, subindustry: string, note: string, noteTitle: string, closes: number[] = []): LiveRow {
  return {
    ticker, name, sector, subindustry, closes,
    last: null, previousClose: null, quoteTime: null, marketState: null,
    dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null,
    sigmaDaily: null, sigmaAnnualized: null, sigmaEwmaDaily: null, sigmaEwmaAnnualized: null,
    hvWindow: 0, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0,
    note, noteTitle,
  };
}

export function analogStat(r: { analog?: SigmaAnalogResult | null }, h: number, what: "median" | "cont"): number | null {
  const a = r.analog;
  if (!a || a.thin) return null;
  // h is the column's slot key (1 / 5 / 20); the result's horizons follow the bar size (stats and
  // continuation are in horizon order), so read by slot.
  const slot = (ANALOG_SLOT_KEYS as readonly number[]).indexOf(h);
  if (what === "median") return a.stats[slot]?.median ?? null;
  const c = a.continuation[slot];
  return c?.pSameSign == null ? null : c.pSameSign * 100;
}

/** What the rows are built from: the page's selection and settings. */
export interface SigmaRowsParams {
  tickerList: any[];
  customTickers: string[];
  customPairs: string[];
  lookbackDays: number;
  horizonN: number;
  distLookback: number;
  isPeriodMode: boolean;
  isEarningsMode: boolean;
  periodWindow: number;
  freq: "daily" | "weekly" | "monthly";
  groupPriceOnly: { sym: string; name: string; sector: string; subindustry: string }[];
  isMetric: boolean;
  seriesMetric: string;
  lvl?: number;
  noMetricNote: string;
  /** The metric's name (metricView's `metric`). */
  mvMetric: string;
  splitPair: (key: string) => string[];
}
/** What the page keeps between runs (the analogs' histories, the price caches) and tells the user while it loads. */
export interface SigmaRowsIO {
  stale: () => boolean;
  analogHistoryRef: { current: Map<string, { dates: string[]; closes: number[] }> };
  customHistoryCache: { current: Map<string, { dates: string[]; closes: number[] }> };
  pairLegHistoryCache: { current: Map<string, Promise<{ dates: string[]; closes: number[] }>> };
  groupStop: { current: boolean };
  needQuoteRefreshRef: { current: boolean };
  setGroupLoad: (v: { loaded: number; missing: string[]; loading: boolean; stopped?: boolean } | null) => void;
  setCustomTickerError: (v: string | null) => void;
}

/** The page's rows for a selection, before the live quotes: null when a newer run took over (`stale`). */
export async function loadSigmaRows(p: SigmaRowsParams, io: SigmaRowsIO): Promise<LiveRow[] | null> {
  const { tickerList, customTickers, customPairs, lookbackDays, horizonN, distLookback, isPeriodMode, isEarningsMode, periodWindow, freq, groupPriceOnly, isMetric, seriesMetric, lvl, noMetricNote, splitPair } = p;
  const mv = { metric: p.mvMetric };
  const { stale, analogHistoryRef, customHistoryCache, pairLegHistoryCache, groupStop, needQuoteRefreshRef, setGroupLoad, setCustomTickerError } = io;
  // Fetch only what the CURRENT settings need: the vol lookback, the active
  // period window, and the per-ticker distribution lookback. Picking a longer
  // dist lookback (e.g. 5y) re-runs this and fetches more; the default
  // settings stay light (~520 bars instead of a flat 1300).
  // Under weekly/monthly bars the settings are in BARS of that frequency,
  // but minBars gates the RAW DAILY series before downsampling — scale by
  // ~5 (weekly) / ~21 (monthly), capped at ~10y so long-history names
  // aren't filtered out when the workbook can't possibly satisfy it
  // (the math degrades gracefully on shorter distributions).
  const window = Math.max(horizonN, isPeriodMode ? Math.max(1, Math.floor(periodWindow)) : 1);
  // Earnings mode is a daily-reaction study — force daily bars there.
  const effFreq = isEarningsMode ? "daily" : freq;
  const effAnnFactor = Math.sqrt(effFreq === "monthly" ? 12 : effFreq === "weekly" ? 52 : 252);
  const dailyFactor = effFreq === "monthly" ? 21 : effFreq === "weekly" ? 5 : 1;
  // Is the history's last bar the still-forming week / month (today falls in it)? Then a live
  // N-bar move starts N + 1 bars back: the forming bar is today's period, not a closed one.
  const todayIso = new Date().toLocaleDateString("en-CA");
  const formingOf = (lastDate?: string): boolean | undefined =>
    effFreq === "daily" || !lastDate ? undefined : barKey(String(lastDate).slice(0, 10), effFreq) === barKey(todayIso, effFreq);
  const neededBars = Math.max(lookbackDays + window + 5, distLookback + window + 5, effFreq === "daily" ? 504 : 60);
  const minBars = Math.min(neededBars * dailyFactor, 2520);
  // A metric keeps short / sparse series (the density gate below says why σ is "—").
  const [batchData, axis] = await Promise.all([fetchMetricSeriesBatch(seriesMetric, isMetric ? 0 : minBars), getDates()]);
  const tickerSet = new Set(tickerList.map((t: any) => t.ticker));
  const rows: LiveRow[] = [];
  for (const item of batchData) {
    if (!tickerSet.has(item.ticker)) continue;
    if (isMetric) {
      const vals = (item.values || []).map((v: number | null) => (v == null ? NaN : v));
      if (vals.filter((v) => Number.isFinite(v)).length < 2) {
        rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", noMetricNote, `${item.ticker} has no ${mv.metric} series.`));
        continue;
      }
      // The "latest" move of a series that stopped is an old one: no reading (shared freshness rule).
      const end = staleSince((item.dates || []).map((time, i) => ({ time, value: vals[i] })), mv.metric, axis);
      if (end) {
        rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", `data ends ${end}`, `${item.ticker}'s ${mv.metric} stops at ${end}.`));
        continue;
      }
      // σ needs real moves: quarterly-or-sparser series and < 60 non-zero changes in the
      // lookback (counted on the stored points it spans) give "—" with the reason.
      const gate = sigmaGateFor(item.dates || [], vals, lookbackDays * dailyFactor);
      if (gate.verdict === "block") {
        rows.push(blankRow(item.ticker, item.name, item.sector || "", item.subindustry || "", gateTag(gate), gate.reason));
        continue;
      }
    }
    // Full daily history for the past-moves analogs (the row keeps only a slice).
    analogHistoryRef.current.set(item.ticker, {
      dates: item.dates || [],
      closes: (item.values || []).map((v: number | null) => (v == null ? NaN : v)),
    });
    let closes: number[] = (item.values || []).map((v: number | null) => v ?? NaN);
    if (effFreq !== "daily") {
      // Collapse to one close per week/month (last bar of each bucket). The period still forming is kept: the
      // live move is the period so far (formingTail); σ and the percentile history read the closed ones.
      closes = weeklyDownsamplePrices(closes, item.dates || [], effFreq, null).prices;
    }
    const tail = formingOf((item.dates || [])[(item.dates || []).length - 1]);
    const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
      closes,
      closes.length - (tail ? 2 : 1),
      lookbackDays,
      horizonN,
      lvl,
    );
    const built: LiveRow = {
      ticker: item.ticker,
      name: item.name,
      sector: item.sector || "",
      subindustry: item.subindustry || "",
      closes,
      formingTail: tail,
      last: null,
      previousClose: null,
      quoteTime: null,
      marketState: null,
      dollarChange: null,
      pctChange: null,
      logReturnToday: null,
      logReturnN: null,
      pctChangeN: null,
      sigmaDaily,
      sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
      sigmaEwmaDaily,
      sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
      hvWindow,
      sigmaMove: null,
      sigmaMoveEwma: null,
      percentile: null,
      percentileN: 0,
    };
    // A metric has no live quote: Live measures the latest stored value vs `horizonN` bars back.
    rows.push(isMetric ? periodFields(built, Math.max(1, horizonN), lookbackDays, lvl) : built);
  }
  // Custom (non-workbook) tickers: Yahoo daily closes, same math.
  const have = new Set(rows.map((r) => r.ticker));
  const failed: string[] = [];
  // Yahoo-only names (custom tickers, pair ratios, group / basket names outside the
  // workbook) have price only: on a metric run they show "no {metric}", never price.
  if (isMetric) {
    const seen = new Set(have);
    const add = (t: string, name: string, sector: string, sub: string) => {
      if (!t || seen.has(t)) return;
      seen.add(t);
      rows.push(blankRow(t, name, sector, sub, noMetricNote, `${t} is outside the workbook (price only), so it has no ${mv.metric}.`));
    };
    for (const t of customTickers) add(t.toUpperCase(), t.toUpperCase(), "Custom", "");
    for (const p of customPairs) add(p, "Pair ratio", "Pair", "");
    for (const g of groupPriceOnly) add(g.sym, g.name, g.sector, g.subindustry);
    if (!stale()) setGroupLoad(null);
    rows.sort((a, b) => a.ticker.localeCompare(b.ticker));
    needQuoteRefreshRef.current = false;
    return stale() ? null : rows;
  }
  await Promise.all(
    customTickers
      .map((t) => t.toUpperCase())
      .filter((t, i, a) => t && !have.has(t) && a.indexOf(t) === i)
      .map(async (tk) => {
        try {
          let hist = customHistoryCache.current.get(tk);
          if (!hist) {
            hist = await fetchYahooPrices(tk);
            customHistoryCache.current.set(tk, hist);
          }
          analogHistoryRef.current.set(tk, { dates: hist.dates || [], closes: hist.closes || [] });
          let closes = (hist.closes || []).slice(-minBars);
          const dates = (hist.dates || []).slice(-minBars);
          if (closes.length < 2) { failed.push(tk); return; }
          if (effFreq !== "daily") {
            closes = weeklyDownsamplePrices(closes, dates, effFreq, null).prices;
          }
          const tail = formingOf(dates[dates.length - 1]);
          const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
            closes,
            closes.length - (tail ? 2 : 1),
            lookbackDays,
            horizonN,
          );
          rows.push({
            ticker: tk,
            name: tk,
            sector: "Custom",
            subindustry: "",
            closes,
            formingTail: tail,
            last: null,
            previousClose: null,
            quoteTime: null,
            marketState: null,
            dollarChange: null,
            pctChange: null,
            logReturnToday: null,
            logReturnN: null,
            pctChangeN: null,
            sigmaDaily,
            sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
            sigmaEwmaDaily,
            sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
            hvWindow,
            sigmaMove: null,
            sigmaMoveEwma: null,
            percentile: null,
            percentileN: 0,
          });
        } catch {
          failed.push(tk);
        }
      }),
  );
  // Custom pairs: fetch both Yahoo legs, inner-join on date, and feed the
  // A/B close ratio through the exact same math as any other row.
  await Promise.all(
    customPairs
      .filter((p, i, a) => p && !have.has(p) && a.indexOf(p) === i)
      .map(async (pair) => {
        const [legA, legB] = splitPair(pair);
        if (!legA || !legB) { failed.push(pair); return; }
        try {
          const [histA, histB] = await Promise.all(
            [legA, legB].map(async (leg) => {
              let h = pairLegHistoryCache.current.get(leg);
              if (!h) {
                h = fetchYahooPrices(leg);
                pairLegHistoryCache.current.set(leg, h);
                h.catch(() => pairLegHistoryCache.current.delete(leg)); // a failed fetch must not stick
              }
              return h;
            }),
          );
          const closeByDateB = new Map<string, number>();
          (histB.dates || []).forEach((d, i) => {
            const c = histB.closes?.[i];
            if (c != null && Number.isFinite(c) && c !== 0) closeByDateB.set(d, c);
          });
          const joinedDates: string[] = [];
          const ratio: number[] = [];
          (histA.dates || []).forEach((d, i) => {
            const ca = histA.closes?.[i];
            const cb = closeByDateB.get(d);
            if (ca != null && Number.isFinite(ca) && cb != null) {
              joinedDates.push(d);
              ratio.push(ca / cb);
            }
          });
          analogHistoryRef.current.set(pair, { dates: joinedDates.slice(), closes: ratio.slice() });
          let closes = ratio.slice(-minBars);
          const dates = joinedDates.slice(-minBars);
          if (closes.length < 2) { failed.push(pair); return; }
          if (effFreq !== "daily") {
            closes = weeklyDownsamplePrices(closes, dates, effFreq, null).prices;
          }
          const tail = formingOf(dates[dates.length - 1]);
          const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(
            closes,
            closes.length - (tail ? 2 : 1),
            lookbackDays,
            horizonN,
          );
          rows.push({
            ticker: pair,
            name: "Pair ratio",
            sector: "Pair",
            subindustry: "",
            closes,
            formingTail: tail,
            last: null,
            previousClose: null,
            quoteTime: null,
            marketState: null,
            dollarChange: null,
            pctChange: null,
            logReturnToday: null,
            logReturnN: null,
            pctChangeN: null,
            sigmaDaily,
            sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
            sigmaEwmaDaily,
            sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
            hvWindow,
            sigmaMove: null,
            sigmaMoveEwma: null,
            percentile: null,
            percentileN: 0,
          });
        } catch {
          failed.push(pair);
        }
      }),
  );
  if (failed.length && !stale()) setCustomTickerError(`No price history for: ${failed.join(", ")}`);
  // Group names outside the workbook: same math, adjusted closes, bulk load.
  if (groupPriceOnly.length) {
    const have2 = new Set(rows.map((r) => r.ticker));
    const todo = groupPriceOnly.filter((g) => !have2.has(g.sym));
    const bySym = new Map(todo.map((g) => [g.sym, g]));
    let loaded = 0;
    groupStop.current = false;
    if (!stale()) setGroupLoad({ loaded: 0, missing: [], loading: true });
    const report = await loadBars(todo.map((g) => g.sym), {
      since: sinceForWindow(Math.max(minBars, 2520)),
      fields: ["closes", "adjCloses"],
      isCancelled: () => groupStop.current,
      onChunk: async (chunk, done) => {
        let k = 0;
        for (const [sym, b] of Object.entries(chunk)) {
          const g = bySym.get(sym);
          const all = b.adjCloses ?? b.closes ?? [];
          if (!g || all.length < 2) continue;
          analogHistoryRef.current.set(sym, { dates: b.dates, closes: all });
          let closes = all.slice(-minBars);
          const barDates = b.dates.slice(-minBars);
          if (effFreq !== "daily") closes = weeklyDownsamplePrices(closes, barDates, effFreq, null).prices;
          // As the workbook rows: the live move is the period so far, σ reads the closed periods.
          const tail = formingOf(barDates[barDates.length - 1]);
          const { sigmaDaily, sigmaEwmaDaily, hvWindow } = computeVolAndDistribution(closes, closes.length - (tail ? 2 : 1), lookbackDays, horizonN);
          rows.push({
            ticker: sym, name: g.name, sector: g.sector, subindustry: g.subindustry, closes, formingTail: tail,
            last: null, previousClose: null, quoteTime: null, marketState: null,
            dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null,
            sigmaDaily, sigmaAnnualized: sigmaDaily != null ? sigmaDaily * effAnnFactor : null,
            sigmaEwmaDaily, sigmaEwmaAnnualized: sigmaEwmaDaily != null ? sigmaEwmaDaily * effAnnFactor : null,
            hvWindow, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0,
          });
          loaded++;
          if (++k % 25 === 0) await yieldMain();
        }
        if (!stale()) setGroupLoad({ loaded, missing: [], loading: done < todo.length });
      },
    });
    if (!stale()) setGroupLoad({ loaded, missing: report.missing, loading: false, stopped: groupStop.current });
  } else {
    if (!stale()) setGroupLoad(null);
  }
  rows.sort((a, b) => a.ticker.localeCompare(b.ticker));
  needQuoteRefreshRef.current = true;
  return stale() ? null : rows;
}

/** The symbols the live quotes are asked for: each row's, a pair's two legs. */
export function sigmaQuoteSymbols(liveRows: LiveRow[], splitPair: (key: string) => string[]): { pairRowTickers: string[]; symbols: string[] } {
  const pairRowTickers = liveRows.map((r) => r.ticker).filter((t) => t.includes("/"));
  const symbolSet = new Set<string>();
  for (const r of liveRows) {
    if (r.ticker.includes("/")) {
      for (const leg of splitPair(r.ticker)) if (leg) symbolSet.add(leg);
    } else {
      symbolSet.add(r.ticker);
    }
  }
  const symbols = Array.from(symbolSet);
  return { pairRowTickers, symbols };
}

/** The live quotes by symbol, with each pair's quote made from its legs' (none when a leg has none). */
export function sigmaQuoteMap(data: { quotes: any[] }, pairRowTickers: string[], splitPair: (key: string) => string[]): Map<string, any> {
  const quoteMap = new Map<string, any>();
  for (const q of data.quotes) quoteMap.set(q.symbol, q);
  // Inject synthetic pair quotes; if either leg lacks a usable quote the
  // pair row simply stays history-only (same as custom tickers w/o quotes).
  for (const pair of pairRowTickers) {
    const [legA, legB] = splitPair(pair);
    const qa = quoteMap.get(legA);
    const qb = quoteMap.get(legB);
    if (!qa || !qb) continue;
    const last =
      qa.last != null && qb.last != null && qb.last !== 0 ? qa.last / qb.last : null;
    const previousClose =
      qa.previousClose != null && qb.previousClose != null && qb.previousClose !== 0
        ? qa.previousClose / qb.previousClose
        : null;
    if (last == null && previousClose == null) continue;
    quoteMap.set(pair, {
      symbol: pair,
      last,
      previousClose,
      regularMarketTime: qa.regularMarketTime ?? qb.regularMarketTime ?? null,
      marketState: qa.marketState ?? qb.marketState ?? null,
      error: qa.error || qb.error || undefined,
    });
  }
  return quoteMap;
}

/** A row with its live quote: today's (or the period so far's) move, in sigmas of each volatility, and where it falls in
 *  the row's own moves of that length. A row without a quote stays as it was. */
export function withSigmaQuote(row: LiveRow, quoteMap: Map<string, any>, horizonN: number, lookbackDays: number): LiveRow {
  const sqrtN = Math.sqrt(Math.max(1, horizonN));
  const quote = quoteMap.get(row.ticker);
  if (!quote) return row;
  const last = quote.last as number | null;
  const prevClose = quote.previousClose as number | null;
  const dollarChange = last != null && prevClose != null ? last - prevClose : null;
  const pctChange = last != null && prevClose != null && prevClose !== 0 ? (last - prevClose) / prevClose : null;
  const logReturnToday =
    last != null && prevClose != null && last > 0 && prevClose > 0
      ? Math.log(last / prevClose)
      : null;
  let logReturnN: number | null = null;
  // Weekly / monthly: the live move is week- / month-to-date over N bars, measured from the
  // close N bars before the forming one (it used to be today's 1-day move against weekly σ,
  // and N ≥ 2 counted the forming bar as a closed one).
  const back = row.formingTail === undefined ? horizonN : row.formingTail ? horizonN + 1 : horizonN;
  if (horizonN <= 1 && row.formingTail === undefined) {
    logReturnN = logReturnToday;
  } else if (last != null && last > 0 && row.closes.length >= back) {
    const prevNClose = row.closes[row.closes.length - back];
    if (prevNClose != null && Number.isFinite(prevNClose) && prevNClose > 0) {
      logReturnN = Math.log(last / prevNClose);
    }
  }
  const pctChangeN = logReturnN != null ? Math.exp(logReturnN) - 1 : null;
  const sigmaMove =
    logReturnN != null && row.sigmaDaily != null && row.sigmaDaily > 0
      ? logReturnN / (row.sigmaDaily * sqrtN)
      : null;
  const sigmaMoveEwma =
    logReturnN != null && row.sigmaEwmaDaily != null && row.sigmaEwmaDaily > 0
      ? logReturnN / (row.sigmaEwmaDaily * sqrtN)
      : null;
  let percentile: number | null = null;
  let percentileN = 0;
  if (logReturnN != null && row.closes.length > 1) {
    const { nDayReturnDistribution } = computeVolAndDistribution(
      row.closes,
      // History of CLOSED bars only: the forming week / month is today's, not a past sample.
      row.closes.length - (row.formingTail ? 2 : 1),
      lookbackDays,
      horizonN,
    );
    if (nDayReturnDistribution.length > 0) {
      percentile = empiricalPercentile(nDayReturnDistribution, logReturnN);
      percentileN = nDayReturnDistribution.length;
    }
  }
  return {
    ...row,
    last,
    previousClose: prevClose,
    quoteTime: quote.regularMarketTime,
    marketState: quote.marketState,
    quoteError: quote.error,
    dollarChange,
    pctChange,
    logReturnToday,
    logReturnN,
    pctChangeN,
    sigmaMove,
    sigmaMoveEwma,
    percentile,
    percentileN,
  };
}

/** Period mode's rows: each row's latest trailing-window move in sigmas, from the closes the live rows loaded (no quotes). */
export function sigmaPeriodRows(liveRows: LiveRow[], periodWindow: number, lookbackDays: number, lvl?: number): LiveRow[] {
  const w = Math.max(1, Math.floor(periodWindow));
  return liveRows.map((row) => periodFields(row, w, lookbackDays, lvl));
}

/** The live (and period) table's order on a column: a missing value last. */
export function sortSigmaRows(liveRows: LiveRow[], liveSort: { key: string; dir: string }): LiveRow[] {
  const rows = liveRows.slice();
  const dir = liveSort.dir === "asc" ? 1 : -1;
  return rows.sort((a, b) => {
    let va: any = null;
    let vb: any = null;
    if (liveSort.key === "ticker") { va = a.ticker; vb = b.ticker; }
    else if (liveSort.key === "last") { va = a.last; vb = b.last; }
    else if (liveSort.key === "dollarChange") { va = a.dollarChange; vb = b.dollarChange; }
    else if (liveSort.key === "pctChange") { va = a.pctChange; vb = b.pctChange; }
    else if (liveSort.key === "sigmaAnnualized") { va = a.sigmaAnnualized; vb = b.sigmaAnnualized; }
    else if (liveSort.key === "sigmaEwmaAnnualized") { va = a.sigmaEwmaAnnualized; vb = b.sigmaEwmaAnnualized; }
    else if (liveSort.key === "sigmaMove") { va = a.sigmaMove; vb = b.sigmaMove; }
    else if (liveSort.key === "sigmaMoveEwma") { va = a.sigmaMoveEwma; vb = b.sigmaMoveEwma; }
    else if (liveSort.key === "percentile") { va = a.percentile; vb = b.percentile; }
    else if (liveSort.key === "analogN") { va = a.analog ? a.analog.n : null; vb = b.analog ? b.analog.n : null; }
    else if (/^analog(C?)(\d+)$/.test(liveSort.key)) {
      const m = liveSort.key.match(/^analog(C?)(\d+)$/)!;
      const what = m[1] ? "cont" : "median", h = +m[2];
      va = analogStat(a, h, what); vb = analogStat(b, h, what);
    }
    else if (liveSort.key === "absSigmaMove") {
      va = a.sigmaMove == null ? null : Math.abs(a.sigmaMove);
      vb = b.sigmaMove == null ? null : Math.abs(b.sigmaMove);
    }
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });
}

/** The live table's counts: names with a move, beyond 1, 2 and 3σ, up and down. */
export function sigmaSummary(liveRows: LiveRow[]) {
  const rows = liveRows.filter((r) => r.sigmaMove != null);
  const total = rows.length;
  const oneSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 1).length;
  const twoSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 2).length;
  const threeSig = rows.filter((r) => Math.abs(r.sigmaMove!) >= 3).length;
  const winners = rows.filter((r) => (r.sigmaMove ?? 0) > 0).length;
  const losers = rows.filter((r) => (r.sigmaMove ?? 0) < 0).length;
  return { total, oneSig, twoSig, threeSig, winners, losers };
}
