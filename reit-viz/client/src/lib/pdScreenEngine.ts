// P/D Screener — metric lists, column defs and the per-name peer-relative
// premium-vs-growth verdict row, moved verbatim out of
// pages/PremiumDiscountScreener.tsx (runScreen) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { taxonomyLabelMap } from "@/lib/classTaxonomy";
import { fetchPeerRelative } from "@/lib/fetchPeerRelative";
import { fetchGlobalDatesList } from "@/lib/fetchGlobalDatesList";
import { computePeerDelta } from "@/lib/computePeerDelta";
import { metricMultiplier, metricDecimals, fixedNoNegZero } from "@/lib/dataService";
import { computePairDelta, valuationHighIsCheap } from "@/lib/rvVerdict";
import { isFreshTime } from "@/lib/freshness";
import type { FilterColumn } from "@/lib/columnFilters";

export const VALUATION_METRICS = [
  { id: "P/FFO FY2", label: "P/FFO FY2" },
  { id: "P/FFO LTM", label: "P/FFO LTM" },
  { id: "P/AFFO FY2", label: "P/AFFO FY2" },
  { id: "P/AFFO LTM", label: "P/AFFO LTM" },
  { id: "EV/EBITDA FY2", label: "EV/EBITDA FY2" },
  { id: "EV/EBITDA LTM", label: "EV/EBITDA LTM" },
  { id: "P/E FY2", label: "P/E FY2" },
  { id: "P/E LTM", label: "P/E LTM" },
  { id: "P/S FY2", label: "P/S FY2" },
  { id: "P/S LTM", label: "P/S LTM" },
  { id: "Dividend Yield", label: "Dividend Yield" },
  { id: "FFO Yield FY2", label: "FFO Yield FY2" },
  { id: "FFO Yield LTM", label: "FFO Yield LTM" },
  { id: "AFFO Yield FY2", label: "AFFO Yield FY2" },
  { id: "AFFO Yield LTM", label: "AFFO Yield LTM" },
  { id: "Implied Cap Rate", label: "Implied Cap Rate" },
];

export const GROWTH_METRICS = [
  { id: "FY1 EPS Growth", label: "FY1 EPS Growth" },
  { id: "FY2 EPS Growth", label: "FY2 EPS Growth" },
  { id: "FY1 FFO Growth", label: "FY1 FFO Growth" },
  { id: "FY2 FFO Growth", label: "FY2 FFO Growth" },
  { id: "FY1 AFFO Growth", label: "FY1 AFFO Growth" },
  { id: "FY2 AFFO Growth", label: "FY2 AFFO Growth" },
  { id: "FY1 EBITDA Growth", label: "FY1 EBITDA Growth" },
  { id: "FY2 EBITDA Growth", label: "FY2 EBITDA Growth" },
  { id: "Sales LTM YoY%", label: "Sales LTM YoY %" },
];

export const CLASSIFICATION_LABELS: Record<string, string> = taxonomyLabelMap({
  economy: "Economy",
  sector: "Sector",
  subsector: "Subsector",
  industryGroup: "Industry Group",
  industry: "Industry",
  subindustry: "Subindustry",
});

// Result rows carry NaN in these slots when a ticker had no peer class or the
// computation failed; JSON round-trips NaN as null, so put NaN back on restore
// (the table's Number.isFinite checks and the "n/a" sort ordering both key
// off the original NaN shape).
export const PD_NAN_FIELDS = ["lastP", "lastG", "premGap", "growthGap"] as const;
export function revivePdRow(r: any): any {
  const out = { ...r };
  for (const k of PD_NAN_FIELDS) if (out[k] === null) out[k] = NaN;
  return out;
}

// Raw row values (NaN = n/a; the filter treats non-finite numbers as blank).
// `label` is also the table header (docs/plain-english-headers-plan.md C7); hover
// definitions live in PD_COLUMN_HELP. Filters / sorts persist by `key` (the nightly
// alert in server/alerts/adapters.ts filters by key too), so labels are display-only.
export const PD_COLUMNS: FilterColumn<any>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "name", type: "text", label: "Name", get: (r) => r.name },
  { key: "peerClass", type: "cat", label: "Peer group", get: (r) => r.peerClass || null },
  { key: "verdict", type: "cat", label: "Verdict", get: (r) => r.verdict || null },
  { key: "score", type: "num", label: "Verdict score (−2 to +2)", get: (r) => r.score },
  { key: "lastP", type: "num", label: "Premium to peers (%)", get: (r) => r.lastP },
  { key: "premGap", type: "num", label: "Premium vs fair (pp)", get: (r) => r.premGap },
  { key: "premPctile", type: "num", label: "Premium rank at this growth (0–100)", get: (r) => r.premPctile },
  { key: "lastG", type: "num", label: "Growth vs peers (pp)", get: (r) => r.lastG },
  { key: "growthGap", type: "num", label: "Growth vs fair (pp)", get: (r) => r.growthGap },
  { key: "growthPctile", type: "num", label: "Growth rank at this premium (0–100)", get: (r) => r.growthPctile },
  { key: "n", type: "num", label: "# history points", get: (r) => r.n },
  { key: "rationale", type: "text", label: "Rationale", get: (r) => r.rationale },
];

/** Hover definitions for the P/D screener headers, keyed like PD_COLUMNS. */
export const PD_COLUMN_HELP: Record<string, { does: string; read?: string; note?: string }> = {
  peerClass: { does: "The peer group (at the classification level picked in the toolbar) whose median the premium and growth gap are measured against." },
  verdict: { does: "Attractive / Neutral / Expensive from the two rank columns: is the premium low for this growth, and is growth high for this premium?" },
  score: {
    does: "+1 if today's premium is in the bottom quarter of what history paid at similar growth (−1 if in the top quarter), plus +1 if growth is in the top quarter of what history saw at a similar premium (−1 if in the bottom quarter).",
    read: "+2 = cheapest on both reads, −2 = richest.",
    note: "Direction-aware: for a multiple a low premium to peers counts as cheap; for a yield metric (dividend / FFO / AFFO yield, implied cap rate) a HIGH premium (more yield than peers) counts as cheap.",
  },
  lastP: {
    does: "Today's metric vs the peer-group median, as a % premium (+) or discount (−).",
    read: "For multiples + = rich; for yield metrics + = a higher yield than peers (cheaper).",
  },
  premGap: { does: "Today's premium minus the median premium history paid at a similar growth gap, in percentage points.", read: "Negative = cheaper than history pays for this growth." },
  premPctile: { does: "Where today's premium ranks among past premiums seen at a similar growth gap (0–100).", read: "25 or below = cheap for this growth (green); 75 or above = rich (red)." },
  lastG: { does: "The name's growth minus the peer-median growth, in percentage points." },
  growthGap: { does: "Today's growth gap minus the median growth gap history saw at a similar premium, in percentage points.", read: "Positive = more growth than this premium usually comes with." },
  growthPctile: { does: "Where today's growth gap ranks among past growth gaps seen at a similar premium (0–100).", read: "75 or above = good (green); 25 or below = weak (red)." },
  n: { does: "History points behind the two rank columns: the smaller of the two samples.", read: "Needs 20+; the band widens until it has them." },
  rationale: { does: "The verdict in words." },
};

export interface PdScreenSettings { peerDimension: string; valuationMetricSel: string; growthMetricSel: string; sigmaFactor: number }

/** One name's verdict row, exactly as runScreen builds it. */
export async function pdScreenRow(ticker: string, meta: any, st: PdScreenSettings): Promise<any> {
  const { peerDimension, valuationMetricSel, growthMetricSel, sigmaFactor } = st;
  const peerClass = meta && meta[peerDimension] || "";
  if (!peerClass) {
    return {
      ticker, name: meta?.name || ticker, peerClass: "—", verdict: "—", score: 0,
      lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
      premPctile: null, growthPctile: null, n: 0,
      rationale: `no ${CLASSIFICATION_LABELS[peerDimension]} classification`,
    };
  }
  try {
    const [valData, growthData] = await Promise.all([
      fetchPeerRelative(ticker, peerDimension, peerClass, valuationMetricSel, "median", undefined, fetchGlobalDatesList),
      fetchPeerRelative(ticker, peerDimension, peerClass, growthMetricSel, "median", undefined, fetchGlobalDatesList),
    ]);
    // Peer-relative series arrive RAW from the server. The "abs" growth gap
    // must be scaled to percentage points for decimal-stored growth metrics;
    // the "pct" premium is a fraction and is shown with a % suffix, so ×100.
    // computePairDelta expects {time,value} points — pair the deltas with the
    // response's date axis, dropping indices where either side had no data.
    const dates: string[] = (valData as any).dates ?? (growthData as any).dates ?? [];
    const gMult = metricMultiplier(growthMetricSel);
    const valDeltaArr = computePeerDelta(valData.targetSeries, valData.groupSeries, "pct");
    // computePeerDelta tolerates nulls internally; the cast just satisfies its number[] signature.
    const growthDeltaArr = computePeerDelta(
      growthData.targetSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
      growthData.groupSeries.map((v: number | null) => (v == null ? v : v * gMult)) as number[],
      "abs",
    );
    const toPoints = (arr: number[], scale: number, src: { targetSeries: any[]; groupSeries: any[] }) =>
      arr
        .map((v, i) => ({ time: dates[i], value: v * scale, ok: src.targetSeries?.[i] != null && src.groupSeries?.[i] != null }))
        .filter((pt) => pt.ok && pt.time && Number.isFinite(pt.value))
        .map(({ time, value }) => ({ time, value }));
    const valPts = toPoints(valDeltaArr, 100, valData);
    const growthPts = toPoints(growthDeltaArr, 1, growthData);
    // No CURRENT verdict from a series that stopped printing (shared
    // freshness rule — same as lib/rvVerdict's "no current print").
    const stale = [[valPts, valuationMetricSel], [growthPts, growthMetricSel]].some(
      ([pts, m]) => !(pts as { time: string }[]).length
        || !isFreshTime(m as string, (pts as { time: string }[])[(pts as { time: string }[]).length - 1].time, dates),
    );
    if (stale) {
      return {
        ticker, name: meta?.name || ticker, peerClass, verdict: "—", score: 0,
        lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
        premPctile: null, growthPctile: null, n: 0,
        rationale: "no current print (stale series)",
      };
    }
    const result = computePairDelta(valPts, growthPts, sigmaFactor, { highIsCheap: valuationHighIsCheap(valuationMetricSel) });
    const nP = result.premGivenGrowth?.n ?? 0;
    const nG = result.growthGivenPrem?.n ?? 0;
    return {
      ticker, name: meta?.name || ticker, peerClass, verdict: result.label, score: result.score,
      lastP: result.lastP, lastG: result.lastG, premGap: result.premGap, growthGap: result.growthGap,
      premPctile: result.premGivenGrowth?.todayPctile ?? null,
      growthPctile: result.growthGivenPrem?.todayPctile ?? null,
      n: Math.min(nP || 0, nG || 0), rationale: result.rationale,
    };
  } catch (err: any) {
    return {
      ticker, name: meta?.name || ticker, peerClass, verdict: "—", score: 0,
      lastP: NaN, lastG: NaN, premGap: NaN, growthGap: NaN,
      premPctile: null, growthPctile: null, n: 0,
      rationale: err?.message ? `error: ${err.message}` : "computation failed",
    };
  }
}
