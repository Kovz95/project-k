// Breadth: the share of each group's names above their moving averages
// (reit-viz/docs/breadth-plan.md), from PriceService.GetBreadth.
//
// viz-owned: written here, not ported from the Next UI (which P8 deletes), so
// scripts/stock-alerts-port.mjs leaves this folder alone. Callable through the
// bridge as POST /api/sa/breadth-actions/<fn> (./index.ts).
import { ClientError } from "nice-grpc-common";
import { priceClient } from "../channel";
import type {
  BreadthDetail,
  BreadthMember,
  BreadthPoint,
  BreadthRow,
  GetBreadthResponse,
} from "../gen/price/v1/price";

export type BreadthGroupBy =
  | "rbics_economy"
  | "rbics_sector"
  | "rbics_subsector"
  | "rbics_industry_group"
  | "rbics_industry"
  | "rbics_subindustry"
  | "country"
  | "exchange"
  | "portfolio";

export type BreadthMAType = "sma" | "ema" | "wma" | "hma";

export type BreadthFilterInput = {
  countries?: string[];
  exchanges?: string[];
  economies?: string[];
  sectors?: string[];
  subsectors?: string[];
  industryGroups?: string[];
  industries?: string[];
  subindustries?: string[];
  /** "Stocks" (default), "ETFs" or "All". */
  assetType?: string;
  etfIssuers?: string[];
  etfAssetClasses?: string[];
  etfFocuses?: string[];
  etfNiches?: string[];
};

export type BreadthQuery = {
  groupBy: BreadthGroupBy;
  filter?: BreadthFilterInput;
  maType: BreadthMAType;
  periods: number[];
  combine: "all" | "any";
  /** A group to return with its full history and members. */
  detailGroup?: string;
};

/** null wherever the engine has no value (NaN on the wire). */
type Num = number | null;

export type BreadthRowData = {
  group: string;
  names: number;
  withData: number;
  above: number;
  below: number;
  aboveEach: number[];
  pctAbove: Num;
  pctBelow: Num;
  pctAboveEach: Num[];
  change1w: Num;
  change1m: Num;
  percentile: Num;
  sparkline: Num[];
};

export type BreadthPointData = { date: string; withData: number; pctAbove: Num; pctAboveEach: Num[] };

export type BreadthMemberData = {
  symbol: string;
  name: string;
  country: string;
  exchange: string;
  lastDate: string;
  close: Num;
  ma: Num[];
  distancePct: Num[];
  state: "above" | "below" | "mixed" | "no_data";
  note: string;
};

export type BreadthDetailData = {
  group: string;
  history: BreadthPointData[];
  members: BreadthMemberData[];
  percentile: Num;
};

export type BreadthResult = {
  asOf: string;
  historyFrom: string;
  dataLoadedAt: string;
  rows: BreadthRowData[];
  detail: BreadthDetailData | null;
};

const num = (v: number | undefined): Num => (typeof v === "number" && Number.isFinite(v) ? v : null);
const nums = (v: number[] | undefined): Num[] => (v ?? []).map(num);

function rowData(r: BreadthRow): BreadthRowData {
  return {
    group: r.group,
    names: r.names,
    withData: r.withData,
    above: r.above,
    below: r.below,
    aboveEach: [...(r.aboveEach ?? [])],
    pctAbove: num(r.pctAbove),
    pctBelow: num(r.pctBelow),
    pctAboveEach: nums(r.pctAboveEach),
    change1w: num(r.change1w),
    change1m: num(r.change1m),
    percentile: num(r.percentile),
    sparkline: nums(r.sparkline),
  };
}

const pointData = (p: BreadthPoint): BreadthPointData => ({
  date: p.date,
  withData: p.withData,
  pctAbove: num(p.pctAbove),
  pctAboveEach: nums(p.pctAboveEach),
});

const memberData = (m: BreadthMember): BreadthMemberData => ({
  symbol: m.symbol,
  name: m.name,
  country: m.country,
  exchange: m.exchange,
  lastDate: m.lastDate,
  close: m.lastDate ? num(m.close) : null,
  ma: nums(m.ma),
  distancePct: nums(m.distancePct),
  state: (["above", "below", "mixed"].includes(m.state) ? m.state : "no_data") as BreadthMemberData["state"],
  note: m.note,
});

function detailData(d: BreadthDetail | undefined): BreadthDetailData | null {
  if (!d) return null;
  return {
    group: d.group,
    history: d.history.map(pointData),
    members: d.members.map(memberData),
    percentile: num(d.percentile),
  };
}

/** Every group's breadth for one moving-average spec, plus one group's detail when asked. */
export async function getBreadth(q: BreadthQuery): Promise<BreadthResult> {
  const f = q.filter ?? {};
  let res: GetBreadthResponse;
  try {
    res = await priceClient.getBreadth({
      groupBy: q.groupBy,
      filter: {
        countries: f.countries ?? [],
        exchanges: f.exchanges ?? [],
        economies: f.economies ?? [],
        sectors: f.sectors ?? [],
        subsectors: f.subsectors ?? [],
        industryGroups: f.industryGroups ?? [],
        industries: f.industries ?? [],
        subindustries: f.subindustries ?? [],
        assetType: f.assetType ?? "Stocks",
        etfIssuers: f.etfIssuers ?? [],
        etfAssetClasses: f.etfAssetClasses ?? [],
        etfFocuses: f.etfFocuses ?? [],
        etfNiches: f.etfNiches ?? [],
      },
      maType: q.maType,
      periods: q.periods,
      combine: q.combine,
      detailGroup: q.detailGroup ?? "",
    });
  } catch (e) {
    // The service's own message ("period 400: use 2 to 250 bars"), not nice-grpc's prefix.
    throw new Error(e instanceof ClientError ? e.details : e instanceof Error ? e.message : String(e));
  }
  return {
    asOf: res.asOf,
    historyFrom: res.historyFrom,
    dataLoadedAt: res.dataLoadedAt,
    rows: res.rows.map(rowData),
    detail: detailData(res.detail),
  };
}
