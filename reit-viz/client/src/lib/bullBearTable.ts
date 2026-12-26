// Bull / Bear's All names table (docs/bull-bear-layout-plan.md §2.3): its columns, the row each name gets (your
// multiple and the price it gives), the sort and the summary counts. Moved out of
// components/valuation/BullBearAllNames.tsx as they stood, so the connector's run (server/alerts/pageRuns.ts) reads
// the page's own table.
import { GH } from "@/lib/columns/glossary";
import { quantile } from "@/lib/valuationContext";
import type { BBRow } from "@/lib/bullBearMultiple";
import { fin, move } from "@/lib/bullBearUi";

export interface AllRow {
  t: string; name: string; sub: string; r: BBRow;
  midPrice: number; yours: number; yoursMove: number;
}

export type Hint = { does: string; read?: string; note?: string };
/** `group`: the section header the column sits under (its own label is then short). */
export type Group = "mult" | "move" | "price";
export interface Col { k: string; label: string; right?: boolean; group?: Group; get?: (x: AllRow) => number | string | null; hint: Hint }

export const RR_HINT: Hint = {
  does: "Upside to the bull case ÷ |downside to the bear case|, with the downside floored at 2% (called Up ÷ down on the Valuation Screener).",
  read: "1.5 or more = green, 0.67 or less = red. \"all ↑\" = the bear case is above today's multiple; below 0 = even the bull case is under today's price.",
  note: "Did not predict 12-month returns (rank corr. −0.04, t −1.3, validated 2026-11-13): use it for framing, not timing.",
};

export const GROUPS: Record<Group, { label: (period: string) => string; hint: Hint }> = {
  mult: { label: (p) => `Blended P/FFO ${p}`, hint: { does: "The blended bear / mid / bull multiples: the median of the used anchors' bear, mid and bull.", read: "The bear is widened by the Widen bear setting (×1.5 by default)." } },
  move: { label: () => "Price move to it (%)", hint: { does: "% price move from today's multiple to the blended bear, mid and bull (estimate held flat)." } },
  price: { label: () => "Implied price ($)", hint: { does: "The blended bear / mid / bull P/FFO × today's consensus estimate (estimate held flat)." } },
};

export function columns(period: string): Col[] {
  return [
    { k: "ticker", label: "Ticker", get: (x) => x.t, hint: { does: "Ticker. Click the row to open its charts; Open = the One name view." } },
    { k: "name", label: "Name", get: (x) => x.name, hint: { does: "Company name." } },
    { k: "sub", label: "Sub-industry", get: (x) => x.sub || null, hint: { does: "Sub-industry. Hover a cell for the peer count and the peer level actually used." } },
    { k: "close", label: "Price ($)", right: true, get: (x) => x.r.close, hint: { does: "Last close." } },
    {
      k: "est", label: period === "LTM" ? "FFO LTM ($)" : `FFO ${period} est ($)`, right: true, get: (x) => x.r.est,
      hint: {
        does: `${period === "LTM" ? "FFO per share over the last twelve months" : `Consensus FFO per share for ${period === "FY1" ? "this" : "next"} fiscal year`}: the denominator of P/FFO ${period}. Price ÷ P/FFO now.`,
        read: "Held flat: every implied price is a P/FFO × this number, so the bear and bull moves are re-rating only.",
        note: "Estimates stay at the workbook's date between uploads (the mark next to the ticker shows it). From a company's Q4 report until the next upload, FY1 is the next year's estimate.",
      },
    },
    { k: "m0", label: `P/FFO ${period} now`, right: true, get: (x) => x.r.m0, hint: { does: `Today's P/FFO on the ${period} basis.` } },
    { k: "pct", label: "Richness (0–100)", right: true, get: (x) => x.r.pct, hint: { ...GH.richness("own history (constant-maturity NTM P/FFO, over the lookback window)"), read: "100 = the most expensive it has been in that history, 0 = the cheapest." } },
    { k: "range", label: "Range: bear → bull (% move)", hint: { does: "The price move to the blended bear case (red) and bull case (green), on one scale shared by every row. Black tick = mid, amber line = today, dashed blue = your P/FFO.", read: "A long green part and a short red part = more room up than down. ◂ / ▸ = the bar runs past the axis." } },
    { k: "rr", label: "R/R (up ÷ down)", right: true, get: (x) => x.r.skew, hint: RR_HINT },
    { k: "bear", label: "Bear", right: true, group: "mult", get: (x) => x.r.bear, hint: { does: "Blended bear P/FFO: the median of the used anchors' bear multiples, widened by the Widen bear setting." } },
    { k: "mid", label: "Mid", right: true, group: "mult", get: (x) => x.r.mid, hint: { does: "Blended mid P/FFO: the median of the used anchors' mid multiples." } },
    { k: "bull", label: "Bull", right: true, group: "mult", get: (x) => x.r.bull, hint: { does: "Blended bull P/FFO: the median of the used anchors' bull multiples." } },
    { k: "down", label: "Bear", right: true, group: "move", get: (x) => x.r.down, hint: { does: "% price move from today's multiple to the blended bear case (usually negative)." } },
    { k: "toMid", label: "Mid", right: true, group: "move", get: (x) => x.r.toMid, hint: { does: "% price move from today's multiple to the blended mid." } },
    { k: "up", label: "Bull", right: true, group: "move", get: (x) => x.r.up, hint: { does: "% price move from today's multiple to the blended bull case." } },
    { k: "bearPrice", label: "Bear", right: true, group: "price", get: (x) => x.r.bearPrice, hint: { does: "Bear P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "midPrice", label: "Mid", right: true, group: "price", get: (x) => x.midPrice, hint: { does: "Mid P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "bullPrice", label: "Bull", right: true, group: "price", get: (x) => x.r.bullPrice, hint: { does: "Bull P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "spread", label: "Anchor spread (%)", right: true, get: (x) => (x.r.nOk > 0 ? x.r.spread * 100 : NaN), hint: { does: "How far apart the used anchors' mid multiples are, as % of today's multiple. Hover a cell for how many of the 4 anchors are in the blend.", read: "Above 25% (amber) = the anchors disagree: read the range with care." } },
    { k: "yours", label: "Your P/FFO", right: true, get: (x) => x.yours, hint: { does: "Your own P/FFO for this name and basis (set in the One name view), and the price move to it." } },
  ];
}

export const TEXT_KEYS = new Set(["ticker", "name", "sub"]);

export function bbAllRows(rows: BBRow[], nameOf: Map<string, { name?: string; subindustry?: string }>, targets: Record<string, number>, period: string): AllRow[] {
  return rows.map((r) => {
    const u = nameOf.get(r.ticker);
    const y = targets[`${r.ticker}|${period}`];
    return { t: r.ticker, name: u?.name ?? r.ticker, sub: u?.subindustry ?? "", r, midPrice: fin(r.mid) ? r.mid * r.est : NaN, yours: fin(y) ? y : NaN, yoursMove: fin(y) ? move(r.m0, y) : NaN };
  });
}

export function bbSortRows(all: AllRow[], cols: Col[], sort: { key: string; dir: 1 | -1 }): AllRow[] {
    const col = cols.find((c) => c.k === sort.key) ?? cols.find((c) => c.k === "rr")!;
    const get = col.get ?? (() => null);
    return [...all].sort((a, b) => {
      const va = get(a), vb = get(b);
      const na = va === null || va === undefined || (typeof va === "number" && !Number.isFinite(va));
      const nb = vb === null || vb === undefined || (typeof vb === "number" && !Number.isFinite(vb));
      if (na || nb) return na === nb ? 0 : na ? 1 : -1; // blanks last either way
      if (typeof va === "string" || typeof vb === "string") return String(va).localeCompare(String(vb)) * sort.dir;
      return ((va as number) - (vb as number)) * sort.dir;
    });
}

export function bbCounts(rows: BBRow[]) {
    const rr = rows.map((r) => r.skew).filter(fin).sort((a, b) => a - b);
    return { up: rr.filter((v) => v >= 1.5).length, down: rr.filter((v) => v <= 0.67).length, dis: rows.filter((r) => r.disagree).length, med: rr.length ? quantile(rr, 0.5) : NaN };
}
