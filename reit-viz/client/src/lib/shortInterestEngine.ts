// Short Interest — the table's rows (latest SI + deltas, trailing-3Y
// percentile / z, peer-relative vs sub-industry), moved verbatim out of
// pages/ShortInterest.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) build the same rows.
import { getDates, getMetricSeriesForTickers, getLatestMetricsForAllTickers, batchGetMetricSeries } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import type { FilterColumn } from "@/lib/columnFilters";
import { siHead } from "@/lib/ratingsSiColumns";

export const SI_METRIC = "Short Interest%";

/** Where the table's numbers come from: shared/shortInterestSources.ts
 *  (the server keeps the tab's scans warm from the same list). */
import { SI_SOURCES, SI_LATEST_METRICS, isSiSource, type SiSource } from "@shared/shortInterestSources";
export { SI_SOURCES, isSiSource, type SiSource };
/** The level series a source reads ("Short Interest%" for the workbook). */
export const siLevelMetric = (source: SiSource = "workbook"): string => SI_SOURCES[source].level;

export interface SIRow {
  ticker: string;
  name: string;
  economy: string;
  sector: string;
  subsector: string;
  industryGroup: string;
  industry: string;
  subindustry: string;
  siPct: number | null;
  /** Percentile of current SI within the name's own trailing 3Y history. */
  pctile3Y: number | null;
  /** Z-score of current SI vs the trailing 3Y mean/std. */
  z3Y: number | null;
  /** SI minus the sub-industry median SI (pp) — peer-relative crowding. */
  exSub: number | null;
  delta1W: number | null;
  delta1M: number | null;
  delta3M: number | null;
  delta6M: number | null;
  /** FINRA source only (null under the workbook source). */
  dtc: number | null;
  sharesShort: number | null;
  sparkline: number[];
}

export const siNum = (key: keyof SIRow, label: string): FilterColumn<SIRow> => ({ key, type: "num", label, get: (r) => r[key] });
// Labels = the table headers (lib/ratingsSiColumns, plan §D12); keys never change.
const siL = (key: keyof SIRow) => siHead(key).filterLabel;
export const SI_COLUMNS: FilterColumn<SIRow>[] = [
  { key: "ticker", type: "text", label: siL("ticker"), get: (r) => r.ticker },
  { key: "name", type: "text", label: siL("name"), get: (r) => r.name },
  siNum("siPct", siL("siPct")), siNum("pctile3Y", siL("pctile3Y")), siNum("z3Y", siL("z3Y")), siNum("exSub", siL("exSub")),
  siNum("delta1W", siL("delta1W")), siNum("delta1M", siL("delta1M")), siNum("delta3M", siL("delta3M")), siNum("delta6M", siL("delta6M")),
  // FINRA source only (blank under the workbook source)
  siNum("dtc", siL("dtc")), siNum("sharesShort", siL("sharesShort")),
];

export interface SiMetrics { siPct: Record<string, number>; d1W: Record<string, number>; d1M: Record<string, number>; d3M: Record<string, number>; d6M: Record<string, number>; dtc?: Record<string, number>; shares?: Record<string, number> }
export type SiHistory = Record<string, { spark: number[]; pctile3Y: number | null; z3Y: number | null }>;

/** Every latest value the tab shows, both sources: { metric: { ticker: value } }, finite values only. */
export type SiLatest = Record<string, Record<string, number>>;

/** Both sources' latest values in ONE scan (SI_LATEST_METRICS): switching source needs no new request. */
export function fetchSiLatest(): Promise<SiLatest> {
  return getLatestMetricsForAllTickers(SI_LATEST_METRICS);
}

/** One source's columns out of fetchSiLatest's answer. */
export function siMetricsFor(latest: SiLatest, source: SiSource = "workbook"): SiMetrics {
  const src = SI_SOURCES[source];
  const of = (m: string) => latest[m] ?? {};
  return {
    siPct: of(src.level),
    d1W: of(src.d1W),
    d1M: of(src.d1M),
    d3M: of(src.d3M),
    d6M: of(src.d6M),
    ...(src.dtc ? { dtc: of(src.dtc) } : {}),
    ...(src.shares ? { shares: of(src.shares) } : {}),
  };
}

/** Latest SI% and SI deltas for every ticker (+ days to cover / shares short for FINRA). */
export async function fetchSiMetrics(source: SiSource = "workbook"): Promise<SiMetrics> {
  return siMetricsFor(await fetchSiLatest(), source);
}

/** What the FINRA source covers, for the page's coverage line: names with a
 *  report, and those whose % is missing (no cached market cap to divide by). */
export function finraCoverage(m: SiMetrics, tickers: string[]): { names: number; withShares: number; withPct: number; noPct: string[] } {
  const shares = m.shares ?? {};
  const withShares = tickers.filter((t) => shares[t] != null);
  return {
    names: tickers.length,
    withShares: withShares.length,
    withPct: tickers.filter((t) => m.siPct[t] != null).length,
    noPct: withShares.filter((t) => m.siPct[t] == null),
  };
}

/** One batch of SI history → 1Y sparkline + trailing-3Y percentile / z. */
export async function fetchSiHistory(siTickers: any[], signal?: AbortSignal, source: SiSource = "workbook"): Promise<SiHistory> {
  const level = siLevelMetric(source);
  const result: Record<string, { spark: number[]; pctile3Y: number | null; z3Y: number | null }> = {};
  const axis = await getDates();
  // One batch request for every ticker's SI history (was a full-record
  // download per ticker — the history columns took minutes to fill).
  // A name the batch left out has no stored series of this metric: asking for it
  // one by one would download its whole ticker file for nothing (23 names × ~5 MB
  // under FINRA locally, ~9 s), so only the names the batch returned are asked for.
  const batch = await batchGetMetricSeries([level]);
  const names = (siTickers as any[]).map((t: any) => t.ticker).filter((t: string) => !batch || !!batch[t]);
  const siAll = await getMetricSeriesForTickers(names, [level]);
  if (signal?.aborted) return result;
  {
    const chunk = siTickers as any[];
    await Promise.all(
      chunk.map(async (t: any) => {
        try {
          const series = siAll[t.ticker]?.[level] ?? [];
          if (!series || series.length === 0) return;
          const spark: number[] = [];
          const sparkStart = Math.max(0, series.length - 260);
          for (let j = sparkStart; j < series.length; j += 5) {
            const pt = series[j];
            if (pt && pt.value !== null && pt.value !== undefined) spark.push(pt.value);
          }
          // Trailing-3Y window of finite values for percentile / z.
          const all = series.map((p: any) => p.value).filter((v: any) => Number.isFinite(v)) as number[];
          const win = all.slice(Math.max(0, all.length - 756));
          let pctile3Y: number | null = null, z3Y: number | null = null;
          // Stale SI (stopped reporting) has no current reading to rank —
          // shared freshness rule; the sparkline keeps its history.
          const fresh = isFreshTime(level, series[series.length - 1].time, axis);
          if (win.length >= 60 && fresh) {
            const cur = win[win.length - 1];
            // Midrank percentile: SI is step-held between exchange reports,
            // so ties are pervasive — counting equals fully would read a
            // flat series as "100th percentile". Midrank reads it as 50.
            let below = 0, equal = 0;
            for (const v of win) { if (v < cur) below++; else if (v === cur) equal++; }
            pctile3Y = ((below + 0.5 * equal) / win.length) * 100;
            const mean = win.reduce((a, b) => a + b, 0) / win.length;
            const std = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / (win.length - 1));
            z3Y = std > 1e-9 ? (cur - mean) / std : null;
          }
          if (spark.length > 1 || pctile3Y !== null) {
            result[t.ticker] = { spark, pctile3Y, z3Y };
          }
        } catch {}
      })
    );
  }
  return result;
}

/** Table rows over the FULL roster (peer medians use every name except
 *  `excluded` ones — hidden tickers aren't peers). */
export function buildSiRows(siTickers: any[], siMetrics: SiMetrics, siHistory?: SiHistory | null, excluded?: Set<string>): SIRow[] {
  // Sub-industry SI values across the FULL roster (BICS subsector only repeats
  // the industry group) (so the peer-relative column
  // doesn't shift as filters change). Each row compares against the median
  // of its peers EXCLUDING itself (self-inclusion compresses small groups
  // toward zero — same lesson as the premium/discount peer aggregate).
  const bySub = new Map<string, number[]>();
  for (const t of siTickers as any[]) {
    if (excluded?.has(String(t.ticker).toUpperCase())) continue;
    const v = siMetrics.siPct[t.ticker];
    const sub = t.subindustry || t.subsector || "";
    if (!sub || v == null || !Number.isFinite(v)) continue;
    const arr = bySub.get(sub) ?? [];
    arr.push(v);
    bySub.set(sub, arr);
  }
  const peerMedian = (sub: string, own: number): number | undefined => {
    const vals = bySub.get(sub);
    if (!vals) return undefined;
    const others = [...vals];
    const i = others.indexOf(own);
    if (i >= 0) others.splice(i, 1);
    if (others.length < 2) return undefined;
    others.sort((a, b) => a - b);
    const m = others.length >> 1;
    return others.length % 2 ? others[m] : (others[m - 1] + others[m]) / 2;
  };
  return (siTickers as any[]).map((t: any) => {
    const siPct = siMetrics.siPct[t.ticker] ?? null;
    const med = siPct != null ? peerMedian(t.subindustry || t.subsector || "", siPct) : undefined;
    const hist = siHistory?.[t.ticker];
    return {
      ticker: t.ticker,
      name: t.name,
      economy: t.economy || "",
      sector: t.sector || "",
      subsector: t.subsector || "",
      industryGroup: t.industryGroup || "",
      industry: t.industry || "",
      subindustry: t.subindustry || "",
      siPct,
      pctile3Y: hist?.pctile3Y ?? null,
      z3Y: hist?.z3Y ?? null,
      exSub: siPct != null && med !== undefined ? siPct - med : null,
      delta1W: siMetrics.d1W[t.ticker] ?? null,
      delta1M: siMetrics.d1M[t.ticker] ?? null,
      delta3M: siMetrics.d3M[t.ticker] ?? null,
      delta6M: siMetrics.d6M[t.ticker] ?? null,
      dtc: siMetrics.dtc?.[t.ticker] ?? null,
      sharesShort: siMetrics.shares?.[t.ticker] ?? null,
      sparkline: hist?.spark || [],
    };
  });
}

// ── The page's "Alert me" (the nightly screen `short-interest`, server/alerts/adapters.ts), moved out of
// pages/ShortInterest.tsx as it stood, so the connector's nightly screen (server/mcp/pageScreens.ts) saves the
// page's own. ──

/** Its name on Nightly Screens: the active column filters' labels (the table's `active`). */
export const siScreenName = (labels: string[]): string => `Short Interest · ${labels.map((l) => `${l}`).join(", ") || "filters"}`;

/** The spec it saves: the names in scope (the page's baseRows) through the column filters, on its source (named only
 *  when FINRA's: a spec without one reads the workbook's); `active` = how many filters are set on a column shown. */
export function siScreenSpec(active: number, tickers: string[], colFilters: Record<string, string | string[]>, source: SiSource):
  { error: string } | { spec: { tickers: string[]; colFilters: Record<string, string | string[]>; source?: SiSource }; summary: string } {
  const isFinra = source === "finra";
  if (active === 0) return { error: "Set at least one column filter (e.g. SI vs own 3Y (%ile) ≥ 80) — the alert reports names that newly pass them." };
  if (tickers.length === 0) return { error: "Nothing in scope." };
  return {
    spec: { tickers, colFilters, ...(isFinra ? { source } : {}) },
    summary: `Every night: rebuild the ${isFinra ? "FINRA " : ""}short-interest table for ${tickers.length} names and report names that newly pass ${active === 1 ? "the column filter" : `all ${active} column filters`}.`,
  };
}
