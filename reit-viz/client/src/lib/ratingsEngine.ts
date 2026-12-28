// Ratings — the table's rows (Buy/Hold/Sell mix, Bull/Bear, Δ1M/Δ3M, 2Y
// percentile, peer-relative vs sub-industry) and its filter columns, moved
// verbatim out of pages/Ratings.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) build the same rows.
import { getMultiMetricForAllTickers, getMetricSeriesForTickers, getDates, type ClassifiedBase } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import type { FilterColumn } from "@/lib/columnFilters";
import { ratingsHead } from "@/lib/ratingsSiColumns";

export interface RatingsRow extends ClassifiedBase {
  buyCount: number | null;
  holdCount: number | null;
  sellCount: number | null;
  totalCount: number;
  buyPct: number | null;
  holdPct: number | null;
  sellPct: number | null;
  // Bull%/Bear% scaling note: stored as 0–1 decimals in the workbook. The
  // BATCH path (getMultiMetricForAllTickers → metricDisplayMult server-side)
  // pre-scales ×100, but the per-ticker getMetricSeries path does NOT —
  // RatingsChart multiplies by 100 itself. Keep that asymmetry in mind when
  // consuming these metrics anywhere new.
  bullPct: number | null;  // 0-100 (pre-scaled by the batch path)
  bearPct: number | null;  // 0-100 (pre-scaled like bullPct)
  /** Buy% change over trailing 21 / 63 obs (pp). */
  buyD1M: number | null;
  buyD3M: number | null;
  /** Net analyst-count change over trailing 63 obs. */
  anD3M: number | null;
  /** Midrank percentile of current Buy% within trailing 2Y own history. */
  pctile2Y: number | null;
  /** Buy% minus sub-industry peer-median Buy% (pp, self excluded). */
  exSub: number | null;
  spark: number[];
}

export const RATINGS_METRICS = [
  "Buy Ratings",
  "Hold Ratings",
  "Sell Ratings",
  "Bull%",
  "Bear%",
];

export const fetchRatingsRaw = () => getMultiMetricForAllTickers(RATINGS_METRICS);
export type RatingsRaw = Awaited<ReturnType<typeof fetchRatingsRaw>>;
export type RatingsHistory = Record<string, { spark: number[]; buyD1M: number | null; buyD3M: number | null; anD3M: number | null; pctile2Y: number | null }>;

/** One batch of ratings history → sparkline, Δ1M/Δ3M, net analyst change, 2Y percentile. */
export async function fetchRatingsHistory(list: string[], signal?: AbortSignal): Promise<RatingsHistory> {
  const out: RatingsHistory = {};
  const axis = await getDates().catch(() => [] as string[]);
  // One batch request for all three ratings series of every ticker (was a
  // full-record download per ticker — Δ1M / Δ3M / %ile took minutes).
  const allSeries = await getMetricSeriesForTickers(list, ["Buy Ratings", "Hold Ratings", "Sell Ratings"]);
  if (signal?.aborted) return out;
  {
    await Promise.all(
      list.map(async (tk) => {
        try {
          const buy = allSeries[tk]?.["Buy Ratings"] ?? [];
          const hold = allSeries[tk]?.["Hold Ratings"] ?? [];
          const sell = allSeries[tk]?.["Sell Ratings"] ?? [];
          const hm = new Map(hold.map((p) => [p.time, p.value]));
          const sm = new Map(sell.map((p) => [p.time, p.value]));
          // No Sell series at all (AHR, JAN, OUT, VICI): Bloomberg returns
          // nothing when no analyst rates it Sell — count it as 0, as the
          // current-row Buy% already does (else the history stayed blank).
          const noSellSeries = sell.length === 0 && buy.length > 0 && hold.length > 0;
          const buyPct: number[] = [], totals: number[] = [];
          let lastTime = "";
          for (const p of buy) {
            const hv = hm.get(p.time), sv = noSellSeries ? 0 : sm.get(p.time);
            if (!Number.isFinite(p.value) || hv == null || sv == null || !Number.isFinite(hv) || !Number.isFinite(sv)) continue;
            const tot = p.value + hv + sv;
            if (tot <= 0) continue;
            buyPct.push((p.value / tot) * 100);
            totals.push(tot);
            lastTime = p.time;
          }
          if (buyPct.length < 2) return;
          const spark: number[] = [];
          for (let j = Math.max(0, buyPct.length - 260); j < buyPct.length; j += 5) spark.push(buyPct[j]);
          // Coverage that stopped updating has no current Δ / percentile
          // (shared freshness rule) — the sparkline keeps its history.
          if (!isFreshTime("Buy Ratings", lastTime, axis)) {
            out[tk] = { spark, buyD1M: null, buyD3M: null, anD3M: null, pctile2Y: null };
            return;
          }
          const last = buyPct.length - 1;
          const delta = (arr: number[], lb: number) => (last - lb >= 0 ? arr[last] - arr[last - lb] : null);
          const win = buyPct.slice(Math.max(0, buyPct.length - 504));
          let pctile2Y: number | null = null;
          if (win.length >= 60) {
            const cur = win[win.length - 1];
            let below = 0, equal = 0;
            for (const v of win) { if (v < cur) below++; else if (v === cur) equal++; }
            pctile2Y = ((below + 0.5 * equal) / win.length) * 100;
          }
          out[tk] = { spark, buyD1M: delta(buyPct, 21), buyD3M: delta(buyPct, 63), anD3M: delta(totals, 63), pctile2Y };
        } catch {}
      })
    );
  }
  return out;
}

/** Table rows for `scoped` (peer medians over the FULL `rawData` roster,
 *  minus `excluded` names — hidden tickers aren't peers). */
export function buildRatingsRows(rawData: RatingsRaw, scoped: RatingsRaw, ratingsHistory?: RatingsHistory | null, excluded?: Set<string>): RatingsRow[] {
  const classFiltered = scoped;

  const buyPctOf = (t: (typeof rawData)[number]): number | null => {
    const buy = t.values["Buy Ratings"], hold = t.values["Hold Ratings"], sell = t.values["Sell Ratings"];
    const total = (buy ?? 0) + (hold ?? 0) + (sell ?? 0);
    return total > 0 && buy != null ? (buy / total) * 100 : null;
  };
  // Sub-industry Buy% values over the FULL roster (stable as filters change);
  // under Bloomberg BICS subsector only repeats the industry group (one REIT-wide
  // group), so peers are the narrowest level.
  // each row compares against the median of its peers EXCLUDING itself.
  const bySub = new Map<string, number[]>();
  for (const t of rawData) {
    if (excluded?.has(t.ticker.toUpperCase())) continue;
    const v = buyPctOf(t);
    const sub = t.subindustry || t.subsector || "";
    if (!sub || v == null) continue;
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

  return classFiltered
    .map((t) => {
      const buy = t.values["Buy Ratings"];
      const hold = t.values["Hold Ratings"];
      // No Sell series (no analyst rates it Sell) → 0, so Sell% / Bull% / Bear% fill in.
      const sell = t.values["Sell Ratings"] ?? (buy != null && hold != null ? 0 : null);
      const total =
        (buy ?? 0) + (hold ?? 0) + (sell ?? 0);
      const buyPct = total > 0 && buy != null ? (buy / total) * 100 : null;
      const holdPct =
        total > 0 && hold != null ? (hold / total) * 100 : null;
      const sellPct =
        total > 0 && sell != null ? (sell / total) * 100 : null;
      const bullRaw = t.values["Bull%"];
      const bearRaw = t.values["Bear%"];
      const med = buyPct != null ? peerMedian(t.subindustry || t.subsector || "", buyPct) : undefined;
      const hist = ratingsHistory?.[t.ticker];

      return {
        ticker: t.ticker,
        name: t.name,
        economy: t.economy,
        sector: t.sector,
        subsector: t.subsector,
        industryGroup: t.industryGroup,
        industry: t.industry,
        subindustry: t.subindustry,
        buyCount: buy,
        holdCount: hold,
        sellCount: sell,
        totalCount: total,
        buyPct,
        holdPct,
        sellPct,
        // Stored Bull% / Bear% (0-100 here) are buy ÷ total and (hold + sell) ÷ total;
        // names without a stored series get the same split from the counts.
        bullPct: bullRaw ?? (buyPct ?? null),
        bearPct: bearRaw ?? (total > 0 && hold != null && sell != null ? ((hold + sell) / total) * 100 : null),
        buyD1M: hist?.buyD1M ?? null,
        buyD3M: hist?.buyD3M ?? null,
        anD3M: hist?.anD3M ?? null,
        pctile2Y: hist?.pctile2Y ?? null,
        exSub: buyPct != null && med !== undefined ? buyPct - med : null,
        spark: hist?.spark ?? [],
      } as RatingsRow;
    })
    .filter((r) => r.totalCount > 0);
}

/** The table's filter columns ("group" follows the active groupBy). */
export function ratingsFilterColumns(groupBy: string): FilterColumn<RatingsRow>[] {
  // Labels = the table headers (lib/ratingsSiColumns, plan §D12); keys never change.
  const L = (key: string) => ratingsHead(key).filterLabel;
  const num = (key: string): FilterColumn<RatingsRow> =>
    ({ key, type: "num", label: L(key), get: (r) => (r as any)[key] });
  return [
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    ...(groupBy !== "none"
      ? [{ key: "group", type: "cat", label: L("group"), get: (r: RatingsRow) => (r as any)[groupBy] || "Other" } as FilterColumn<RatingsRow>]
      : []),
    num("buyPct"), num("buyD1M"), num("buyD3M"), num("pctile2Y"),
    num("exSub"), num("holdPct"), num("sellPct"), num("totalCount"),
    num("anD3M"), num("bullPct"), num("bearPct"),
  ];
}

// ── The page's "Alert me" (the nightly screen `ratings`, server/alerts/adapters.ts), moved out of pages/Ratings.tsx
// as it stood, so the connector's nightly screen (server/mcp/pageScreens.ts) saves the page's own. ──

/** Its name on Nightly Screens: the active column filters' labels (the table's `active`). */
export const ratingsScreenName = (labels: string[]): string => `Ratings · ${labels.join(", ") || "filters"}`;

/** The spec it saves: the names in scope (the page's rows, before its column filters) through the column filters;
 *  `active` = how many of them are set on a column shown. */
export function ratingsScreenSpec(active: number, tickers: string[], colFilters: Record<string, string | string[]>, groupBy: string):
  { error: string } | { spec: { tickers: string[]; colFilters: Record<string, string | string[]>; groupBy: string }; summary: string } {
  if (active === 0) return { error: "Set at least one column filter (e.g. Δ3M ≥ 10) — the alert reports names that newly pass them." };
  if (tickers.length === 0) return { error: "Nothing in scope." };
  return {
    spec: { tickers, colFilters, groupBy },
    summary: `Every night: rebuild the ratings table for ${tickers.length} names and report names that newly pass ${active === 1 ? "the column filter" : `all ${active} column filters`}.`,
  };
}
