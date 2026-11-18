// Short Interest — the table's rows (latest SI + deltas, trailing-3Y
// percentile / z, peer-relative vs sub-industry), moved verbatim out of
// pages/ShortInterest.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) build the same rows.
import { getDates, getMetricSeriesForTickers, getLatestMetricForAllTickers } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import type { FilterColumn } from "@/lib/columnFilters";
import { siHead } from "@/lib/ratingsSiColumns";

export const SI_METRIC = "Short Interest%";

/** Where the table's numbers come from (docs/finra-short-interest-plan.md).
 *  "workbook" = the uploaded workbook's Short Interest% (the default, unchanged);
 *  "finra" = FINRA consolidated short interest (server/finraShortInterest.ts). */
export type SiSource = "workbook" | "finra";
export const SI_SOURCES: Record<SiSource, { label: string; level: string; d1W: string; d1M: string; d3M: string; d6M: string; dtc?: string; shares?: string }> = {
  workbook: { label: "Workbook", level: "Short Interest%", d1W: "SI Δ Last Report", d1M: "SI Δ 1M", d3M: "SI Δ 3M", d6M: "SI Δ 6M" },
  finra: {
    label: "FINRA", level: "Short Interest% (FINRA)", d1W: "SI Δ Last Report (FINRA)", d1M: "SI Δ 1M (FINRA)", d3M: "SI Δ 3M (FINRA)", d6M: "SI Δ 6M (FINRA)",
    dtc: "Days to Cover (FINRA)", shares: "Shares Short (FINRA)",
  },
};
export const isSiSource = (v: unknown): v is SiSource => v === "workbook" || v === "finra";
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

/** Latest SI% and SI deltas for every ticker (+ days to cover / shares short for FINRA). */
export async function fetchSiMetrics(source: SiSource = "workbook"): Promise<SiMetrics> {
  const src = SI_SOURCES[source];
  const [siPctData, d1WData, d1MData, d3MData, d6MData, dtcData, sharesData] = await Promise.all([
    getLatestMetricForAllTickers(src.level),
    getLatestMetricForAllTickers(src.d1W),
    getLatestMetricForAllTickers(src.d1M),
    getLatestMetricForAllTickers(src.d3M),
    getLatestMetricForAllTickers(src.d6M),
    src.dtc ? getLatestMetricForAllTickers(src.dtc) : Promise.resolve(null),
    src.shares ? getLatestMetricForAllTickers(src.shares) : Promise.resolve(null),
  ]);
  const toMap = (arr: any[]) => {
    const map: Record<string, number> = {};
    for (const item of arr) map[item.ticker] = item.value;
    return map;
  };
  return {
    siPct: toMap(siPctData),
    d1W: toMap(d1WData),
    d1M: toMap(d1MData),
    d3M: toMap(d3MData),
    d6M: toMap(d6MData),
    ...(dtcData ? { dtc: toMap(dtcData) } : {}),
    ...(sharesData ? { shares: toMap(sharesData) } : {}),
  };
}

/** One batch of SI history → 1Y sparkline + trailing-3Y percentile / z. */
export async function fetchSiHistory(siTickers: any[], signal?: AbortSignal, source: SiSource = "workbook"): Promise<SiHistory> {
  const level = siLevelMetric(source);
  const result: Record<string, { spark: number[]; pctile3Y: number | null; z3Y: number | null }> = {};
  const axis = await getDates();
  // One batch request for every ticker's SI history (was a full-record
  // download per ticker — the history columns took minutes to fill).
  const siAll = await getMetricSeriesForTickers((siTickers as any[]).map((t: any) => t.ticker), [level]);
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
