// Ranking › Table: what the page (pages/Ranking.tsx) does to make its table, moved out of the component as it
// stood so that the connector's run (server/alerts/pageRuns.ts, research-ranking) is the page's own code: each
// name's cross-sectional z per metric and the weighted composite, the group and own-history readings, the trails
// those read, and the table's order.
import type { ClassifiedBase, MetricTrail, RevisionData } from "@/lib/dataService";
import { getMetricTrailingForTickers } from "@/lib/dataService";
import type { AttributionRow } from "@/lib/attribution";
import { compositeZAt, crossSectionalZ } from "@/lib/rankingEngine";
import { historyContext, ownHistorySample } from "@/lib/valuationContext";

// Classification levels for group percentiles/z-scores
export const CLASS_LEVELS = [
  { key: "economy", label: "Econ", fullLabel: "Economy" },
  { key: "sector", label: "Sect", fullLabel: "Sector" },
  { key: "subsector", label: "SubS", fullLabel: "Subsector" },
  { key: "industryGroup", label: "IndG", fullLabel: "Industry Group" },
  { key: "industry", label: "Ind", fullLabel: "Industry" },
  { key: "subindustry", label: "SubI", fullLabel: "Subindustry" },
] as const;

export type ClassLevelKey = typeof CLASS_LEVELS[number]["key"];

// Percentile rank (0-100)
function computePercentileRank(value: number, allValues: number[]): number {
  if (allValues.length <= 1) return 50;
  return (allValues.reduce((acc, v) => acc + (v < value ? 1 : 0), 0) / (allValues.length - 1)) * 100;
}

export interface CompositeRow extends ClassifiedBase {
  values: Record<string, number | null>;
  zScores: Record<string, number | null>;
  compositeZ: number | null;
  /** Percentile within each classification group: groupPctile[metric][levelKey] */
  groupPctile: Record<string, Record<ClassLevelKey, number | null>>;
  /** Z-score within each classification group: groupZScore[metric][levelKey] */
  groupZScore: Record<string, Record<ClassLevelKey, number | null>>;
  histPctile: Record<string, number | null>;
  /** Historical z-score: (current - trailingMean) / trailingStd */
  histZScore: Record<string, number | null>;
  sparklineData: Record<string, MetricTrail | undefined>;
}

export type RankingRawRow = ClassifiedBase & { values: Record<string, number | null> };

/** Each name's row: the cross-sectional z of every metric over all the rows (the whole workbook, before any scope),
 *  the composite (Σ sign·weight·z / Σ weight), the group percentile and z at every level, and the own-history
 *  percentile and z on its trail. */
export function compositeRowsOf(
  effectiveRawRows: RankingRawRow[], activeMetrics: string[], sparklineMap: Record<string, Record<string, MetricTrail>>,
  metricWeights: Record<string, number>, metricDirections: Record<string, number>,
): CompositeRow[] {
  if (effectiveRawRows.length === 0) return [];
  const rawRows = effectiveRawRows;
  const metrics = activeMetrics;

  // Cross-sectional z-scores for each metric (across all tickers)
  const zScoresByMetric = crossSectionalZ(rawRows, metrics);

  // Build group value maps for all 6 classification levels
  // groupValuesMap[metric][levelKey][groupName] = array of values
  const groupValuesMap: Record<string, Record<ClassLevelKey, Record<string, number[]>>> = {};
  for (const metric of metrics) {
    groupValuesMap[metric] = {} as any;
    for (const lv of CLASS_LEVELS) {
      groupValuesMap[metric][lv.key] = {};
    }
    for (const r of rawRows) {
      const val = r.values[metric];
      if (val !== null) {
        for (const lv of CLASS_LEVELS) {
          const groupName = (r as any)[lv.key] as string;
          if (!groupValuesMap[metric][lv.key][groupName]) groupValuesMap[metric][lv.key][groupName] = [];
          groupValuesMap[metric][lv.key][groupName].push(val);
        }
      }
    }
  }

  return rawRows.map((r, idx) => {
    const zScores: Record<string, number | null> = {};
    const groupPctileMap: Record<string, Record<ClassLevelKey, number | null>> = {};
    const groupZScoreMap: Record<string, Record<ClassLevelKey, number | null>> = {};
    const histPctileMap: Record<string, number | null> = {};
    const histZScoreMap: Record<string, number | null> = {};
    const sparkData: CompositeRow["sparklineData"] = {};

    for (const metric of metrics) {
      const z = zScoresByMetric[metric][idx];
      zScores[metric] = z;

      const val = r.values[metric];

      // Group percentiles and z-scores for all 6 levels
      groupPctileMap[metric] = {} as Record<ClassLevelKey, number | null>;
      groupZScoreMap[metric] = {} as Record<ClassLevelKey, number | null>;
      for (const lv of CLASS_LEVELS) {
        const groupName = (r as any)[lv.key] as string;
        const groupVals = groupValuesMap[metric]?.[lv.key]?.[groupName] || [];
        if (val !== null && groupVals.length > 1) {
          groupPctileMap[metric][lv.key] = computePercentileRank(val, groupVals);
          // Group z-score: (val - groupMean) / groupStd
          const gMean = groupVals.reduce((s, v) => s + v, 0) / groupVals.length;
          const gStd = groupVals.length > 1 ? Math.sqrt(groupVals.reduce((s, v) => s + (v - gMean) ** 2, 0) / (groupVals.length - 1)) : 0;
          groupZScoreMap[metric][lv.key] = gStd > 0 ? (val - gMean) / gStd : 0;
        } else {
          groupPctileMap[metric][lv.key] = null;
          groupZScoreMap[metric][lv.key] = null;
        }
      }

      // Historical percentile + historical z-score
      const trail = sparklineMap[r.ticker]?.[metric];
      const trailing = trail?.values ?? [];
      sparkData[metric] = trail;
      // A print series (parsed fundamentals) is judged on its PRINTS — at
      // least 4 of them (plan P11); a daily metric keeps the > 5 bars gate.
      const own = ownHistorySample(metric, trailing, 6);
      if (val !== null && own.enough) {
        // Own-history convention shared app-wide (lib/valuationContext):
        // sample σ, percentile = strictly-below / (n−1) — what this page
        // always used, so nothing moves here.
        const h = historyContext(own.sample, val);
        histPctileMap[metric] = h ? h.pct : null;
        histZScoreMap[metric] = h && Number.isFinite(h.z) ? h.z : 0;
      } else {
        histPctileMap[metric] = null;
        histZScoreMap[metric] = null;
      }
    }

    return {
      ticker: r.ticker,
      name: r.name,
      economy: r.economy,
      sector: r.sector,
      subsector: r.subsector,
      industryGroup: r.industryGroup,
      industry: r.industry,
      subindustry: r.subindustry,
      values: r.values,
      zScores,
      compositeZ: compositeZAt(zScoresByMetric, idx, metrics, metricWeights, metricDirections),
      groupPctile: groupPctileMap,
      groupZScore: groupZScoreMap,
      histPctile: histPctileMap,
      histZScore: histZScoreMap,
      sparklineData: sparkData,
    } as CompositeRow;
  });
}

/** Each name's trail of every metric (the sparklines, and what the own-history readings read): one batch a metric,
 *  over the names with a value, ending at the as-of date when one is set. */
export async function loadRankingTrails(rawRows: RankingRawRow[], metrics: string[], sparklineLookback: number, dateInput: string): Promise<Record<string, Record<string, MetricTrail>>> {
  const map: Record<string, Record<string, MetricTrail>> = {};
  // Only fetch for tickers that have data
  const tickers = rawRows.filter(r => Object.values(r.values).some(v => v !== null)).map(r => r.ticker);
  // One batch request per metric (not every ticker's full history).
  for (const metric of metrics) {
    const byTicker = await getMetricTrailingForTickers(tickers, metric, sparklineLookback, dateInput || undefined); // a past Date's history ends there
    for (const [ticker, trail] of Object.entries(byTicker)) {
      if (!map[ticker]) map[ticker] = {};
      map[ticker][metric] = trail;
    }
  }
  return map;
}

/** The table's order on a column (`compositeZ`, `sub:<kind>:<level>:<metric>`, a revision or attribution column,
 *  `chartSays`, or a metric's value), missing values last. The revision, attribution and Chart says readings are the
 *  page's own loaders': they come in as callbacks. */
export function sortRankingRows(rows: CompositeRow[], sortCol: string, sortDir: "asc" | "desc", late: {
  chart?: (ticker: string) => number | null | undefined; revision?: (ticker: string) => RevisionData | undefined; attribution?: (ticker: string) => AttributionRow | undefined;
}): CompositeRow[] {
  return [...rows].sort((a, b) => {
    let av: number, bv: number;
    const inf = sortDir === "asc" ? Infinity : -Infinity;
    if (sortCol === "compositeZ") {
      av = a.compositeZ ?? inf;
      bv = b.compositeZ ?? inf;
    } else if (sortCol === "chartSays") {
      av = late.chart?.(a.ticker) ?? inf;
      bv = late.chart?.(b.ticker) ?? inf;
    } else if (sortCol === "rev30d" || sortCol === "rev60d" || sortCol === "rev90d") {
      const ra = late.revision?.(a.ticker);
      const rb = late.revision?.(b.ticker);
      av = (ra?.[sortCol as keyof RevisionData] as number) ?? inf;
      bv = (rb?.[sortCol as keyof RevisionData] as number) ?? inf;
    } else if (sortCol === "revEst") {
      av = late.revision?.(a.ticker)?.currentEstimate ?? inf;
      bv = late.revision?.(b.ticker)?.currentEstimate ?? inf;
    } else if (sortCol.startsWith("sub:")) {
      // Sub-column sort key: "sub:<kind>:<levelKey>:<metric>" (levelKey empty
      // for non-group kinds; metric last so metric names may contain colons).
      const parts = sortCol.split(":");
      const kind = parts[1];
      const lvKey = parts[2] as ClassLevelKey;
      const metric = parts.slice(3).join(":");
      const pick = (r: CompositeRow): number | null => {
        switch (kind) {
          case "val": return r.values[metric] ?? null;
          case "z": return r.zScores[metric] ?? null;
          case "gp": return r.groupPctile[metric]?.[lvKey] ?? null;
          case "gz": return r.groupZScore[metric]?.[lvKey] ?? null;
          case "hp": return r.histPctile[metric] ?? null;
          case "hz": return r.histZScore[metric] ?? null;
          default: return null;
        }
      };
      av = pick(a) ?? inf;
      bv = pick(b) ?? inf;
    } else if (sortCol.startsWith("attr")) {
      const pick = (row: AttributionRow | undefined) =>
        sortCol === "attrTotal" ? row?.totalPct
          : sortCol === "attrMult" ? row?.multiplePct
          : sortCol === "attrEst" ? row?.estimatePct
          : row?.multipleShare;
      av = pick(late.attribution?.(a.ticker)) ?? inf;
      bv = pick(late.attribution?.(b.ticker)) ?? inf;
    } else {
      av = a.values[sortCol] ?? inf;
      bv = b.values[sortCol] ?? inf;
    }
    return sortDir === "asc" ? av - bv : bv - av;
  });
}

/** The Table's "Metric Avg" menu (and "Custom..." beside it, any number of days). */
export const AVG_PRESETS = [
  { label: "Latest", value: "0" },
  { label: "5-day avg", value: "5" },
  { label: "10-day avg", value: "10" },
  { label: "20-day avg", value: "20" },
  { label: "60-day avg", value: "60" },
  { label: "120-day avg", value: "120" },
  { label: "250-day avg", value: "250" },
];

/** The Table's "Alert me" (the nightly screen `ranking`, server/alerts/adapters.ts): the names in scope, the metrics,
 *  the days each value averages, their weights and signs, and how many a side it reports. Moved out of
 *  pages/Ranking.tsx as it stood; the connector's nightly screen builds its spec here too. */
export function rankingScreenSpec(tickers: string[], metrics: string[], avgDays: number, weights: Record<string, number>, dirs: Record<string, number>): { error: string } | { spec: Record<string, unknown>; summary: string } {
  if (tickers.length < 3) return { error: "Need at least 3 names in scope." };
  const topN = Math.min(10, Math.floor(tickers.length / 3));
  return {
    spec: { tickers, metrics, avgDays, weights, dirs, topN },
    summary: `Every night: rescore ${tickers.length} names on the composite of ${metrics.join(", ")} and report names entering the top or bottom ${topN}.`,
  };
}

/** Its name on Nightly Screens, as the page's "Alert me" offers it. */
export const rankingScreenName = (metrics: string[]): string => `Ranking · ${metrics.join(" + ").slice(0, 60)}`;
