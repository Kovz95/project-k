// Re-Rate + Residence — one ticker x metric cell (re-rate row + residence
// stats from one series) and its richness, moved out of
// pages/ValuationRerateResidence.tsx (computeCell) so the page and its nightly
// alert (server/alerts/adapters.ts) compute identically.
import { isFreshTime } from "@/lib/freshness";
import { buildRerateRow, impliedMoveToMultiple, type RerateRow, type RerateMetric } from "@/lib/valuationRerate";
import { computeAllMAs } from "@/lib/maUtils";
import { buildResidence, type ResidenceResult, type PctBasis } from "@/lib/percentileResidence";

export const HORIZONS = [
  { days: 21, label: "1M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

export type TickerMetaLite = {
  ticker: string; name: string;
  economy: string; sector: string; subsector: string;
  industryGroup: string; industry: string; subindustry: string;
  legA?: string; legB?: string;
};

export type IndAnchor = { level: number; move: number; label: string };
export type Cell = { rr: RerateRow | null; res: ResidenceResult | null; trailing?: number[]; indAnchor?: IndAnchor | null };

export const richOf = (pctile: number, lowIsCheap: boolean): number =>
  lowIsCheap ? pctile : 100 - pctile;

export interface RerateCellSettings {
  basis: PctBasis | string; lookbackDays: number; pctMove: number;
  levelMode: "percent" | "critical" | "indicator" | string;
  indMaType: string; indMaPeriod: number; indBasis: "price" | "metric" | string;
}

export function computeRerateCell(
  meta: { ticker: string; name: string } & Partial<TickerMetaLite>,
  series: { time: string; value: number }[],
  close: { time: string; value: number }[],
  metric: RerateMetric,
  axis: string[],
  st: RerateCellSettings,
  freshKey: string = metric.key,
): Cell | null {
  const { lookbackDays, pctMove, indMaType, indMaPeriod } = st;
  const basis = st.basis as PctBasis;
  const indBasis = st.indBasis;
  const criticalMode = st.levelMode === "critical";
  const indicatorMode = st.levelMode === "indicator";
  const indLabel = `${indMaType}${indMaPeriod}`;
  // Stopped printing → no "Now" (shared freshness rule); the name drops out
  // rather than ranking a years-old level as current.
  const last = series[series.length - 1];
  if (last && !isFreshTime(freshKey, last.time, axis)) return null;
  const vals = series.map((p) => p.value);
  // Match the residence basis: expanding judges vs ALL history, trailing vs
  // the window — so Rich% and the re-rate stats share one reference frame.
  const trailing = basis === "expanding" || lookbackDays >= vals.length ? vals : vals.slice(-lookbackDays);

  // Indicator anchor: derive a per-ticker % PRICE move to reach the chosen MA of
  // PRICE (close) or of the METRIC's own series, then feed it as the scenario move
  // so the pro-forma is "the multiple when it hits its EMA 200 / Hull 50 / …".
  // Must be computed BEFORE buildResidence so the pro-forma Rich%/Seen% columns
  // (which come off res) use the SAME move as the @Ind multiple (off rr).
  let effMove = pctMove;
  let indAnchor: IndAnchor | null = null;
  if (indicatorMode) {
    const m0 = [...trailing].reverse().find((x) => Number.isFinite(x));
    const src = (indBasis === "price" ? close : series).map((p) => p.value).filter((x) => Number.isFinite(x));
    if (m0 != null && m0 !== 0 && src.length > indMaPeriod + 1) {
      const ma = computeAllMAs(src, indMaPeriod, indMaType);
      const maVal = [...ma].reverse().find((x): x is number => x != null && Number.isFinite(x));
      const cur = src[src.length - 1];
      if (maVal != null && cur > 0) {
        // Price basis → % move of price to its MA; metric basis → implied price
        // move that re-rates the multiple to the MA of the multiple.
        const move = indBasis === "price"
          ? (maVal / cur - 1) * 100
          : impliedMoveToMultiple(m0, maVal, metric.dir);
        if (Number.isFinite(move) && Math.abs(move) <= 10000) {
          effMove = move;
          indAnchor = { level: maVal, move, label: indLabel };
        }
      }
    }
  }

  const res = buildResidence(series, close, {
    basis, window: lookbackDays, pctMove: indicatorMode ? effMove : pctMove,
    dir: metric.dir, lowIsCheap: metric.lowIsCheap,
    horizons: HORIZONS.map((h) => h.days),
    skipFirstYear: true,
  });

  const rr = buildRerateRow(meta, trailing, indicatorMode ? effMove : pctMove, metric, { critical: criticalMode });
  if (!rr && !res) return null;
  // Keep the series so the detail modal can show critical levels on demand even
  // when the table is in % Move mode (rr.critical is only precomputed in Critical).
  return { rr, res, trailing, indAnchor };
}

/** Richness 0–100 (100 = expensive, orientation-aware) of a cell. */
export const rerateCellRich = (c: Cell | undefined, m: RerateMetric): number =>
  c?.res ? c.res.currentRich : c?.rr ? richOf(c.rr.nowPctile, m.lowIsCheap) : NaN;
