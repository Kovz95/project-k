// Breadth: the share of each group's names above their moving averages
// (reit-viz/docs/breadth-plan.md, breadth-universe-plan.md), from
// PriceService.GetBreadth, on the whole alert database or on a viz universe
// (a basket, a tag value, the Long/Short Book).
//
// Written in viz, not ported from the Next UI. Callable through the
// bridge as POST /api/sa/breadth-actions/<fn> (./index.ts).
import { ClientError } from "nice-grpc-common";
import { priceClient } from "../channel";
import type {
  BreadthDetail,
  BreadthGroupStudy,
  BreadthMember,
  BreadthMemberStudy,
  BreadthPoint,
  BreadthRow,
  BreadthStudyBucket,
  BreadthStudyCell,
  GetBreadthResponse,
} from "../gen/price/v1/price";
import { alertSymbolFor } from "./breadth-symbols";

export type BreadthGroupBy =
  | "rbics_economy"
  | "rbics_sector"
  | "rbics_subsector"
  | "rbics_industry_group"
  | "rbics_industry"
  | "rbics_subindustry"
  | "country"
  | "exchange"
  | "portfolio"
  /** One row: every name in scope. */
  | "all"
  /** The caller's own groups (`groups`): book sides, tag values, baskets. */
  | "custom";

/** Every average Add Alert offers, plus SLSMA, each with Add Alert's own parameters. */
export const BREADTH_MA_TYPES = [
  "sma", "ema", "wma", "rma", "hma", "dema", "tema", "trima", "kama", "frama",
  "lsma", "slsma", "t3", "vwma", "alma", "zlema", "vidya", "mcginley",
] as const;
export type BreadthMAType = (typeof BREADTH_MA_TYPES)[number];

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
  /** A viz universe's tickers (workbook / Global ids): only these names count. */
  universe?: string[];
  /** groupBy "custom": the groups, as viz tickers. */
  groups?: { name: string; tickers: string[] }[];
  /** A group to return with its full history and members ("__all__" = the total row). */
  detailGroup?: string;
  /** With detailGroup: how its members did after past distances from the average. */
  study?: boolean;
  /** Which period the study reads (0 = the first). */
  studyPeriodIndex?: number;
  /** An alert symbol in the detail group: its own history and tables. */
  studyMember?: string;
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
  /** Today's reading against every reading since the group's history starts. */
  percentile: Num;
  /** …and against the last year's readings. */
  percentile1y: Num;
  sparkline: Num[];
};

export type BreadthPointData = { date: string; withData: number; pctAbove: Num; pctAboveEach: Num[] };

/** One table cell: the forward return over `horizon` sessions after a reading. */
export type BreadthCellData = {
  horizon: number;
  /** Readings with a forward return. */
  n: number;
  /** Distinct days among them. */
  days: number;
  meanRaw: Num;
  /** Mean return minus the group's equal-weight average over the same window. */
  meanExcess: Num;
  /** % of readings that beat the group. */
  hit: Num;
  /** t-statistic, overlap-adjusted (and clustered by day when pooled). */
  tStat: Num;
};

export type BreadthBucketData = {
  label: string;
  lo: Num;
  hi: Num;
  readings: number;
  cells: BreadthCellData[];
  membersToday: number;
};

export type BreadthGroupStudyData = {
  period: number;
  horizons: number[];
  deciles: BreadthBucketData[];
  bands: BreadthBucketData[];
  allDays: BreadthCellData[];
  breadthQuintiles: BreadthBucketData[];
  breadthAllDays: BreadthCellData[];
  breadthPctileToday: Num;
  from: string;
};

export type BreadthMemberStudyData = {
  symbol: string;
  deciles: BreadthBucketData[];
  bands: BreadthBucketData[];
  allDays: BreadthCellData[];
  history: { date: string; distancePct: Num; pctile: Num }[];
};

export type BreadthMemberData = {
  symbol: string;
  /** The viz ticker this alert symbol stands for, when it differs (EQR for VMRK). */
  vizTicker: string;
  name: string;
  country: string;
  exchange: string;
  lastDate: string;
  close: Num;
  ma: Num[];
  distancePct: Num[];
  state: "above" | "below" | "mixed" | "no_data";
  note: string;
  /** With the study: today's distance against the name's own past distances (0–100). */
  distancePctile: Num;
  /** 0–9, or null without a year of readings. */
  decile: number | null;
  band: number | null;
  /** How the name did on its past days in today's decile. */
  past: BreadthCellData[];
};

export type BreadthDetailData = {
  group: string;
  history: BreadthPointData[];
  members: BreadthMemberData[];
  percentile: Num;
  percentile1y: Num;
  study: BreadthGroupStudyData | null;
  memberStudy: BreadthMemberStudyData | null;
};

export type BreadthUnmatched = {
  /** The viz ticker. */
  ticker: string;
  /** The alert-database symbol it was looked up as. */
  tried: string;
};

export type BreadthResult = {
  asOf: string;
  historyFrom: string;
  dataLoadedAt: string;
  rows: BreadthRowData[];
  /** Every name in any row, once (null without rows). */
  total: BreadthRowData | null;
  detail: BreadthDetailData | null;
  /** With a universe or groups: the names the alert database doesn't hold. */
  unmatched: BreadthUnmatched[];
  /** With a universe or groups: how many distinct names were asked for. */
  requested: number;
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
    percentile1y: num(r.percentile1y),
    sparkline: nums(r.sparkline),
  };
}

const pointData = (p: BreadthPoint): BreadthPointData => ({
  date: p.date,
  withData: p.withData,
  pctAbove: num(p.pctAbove),
  pctAboveEach: nums(p.pctAboveEach),
});

const cellData = (c: BreadthStudyCell): BreadthCellData => ({
  horizon: c.horizon,
  n: c.n,
  days: c.days,
  meanRaw: num(c.meanRaw),
  meanExcess: num(c.meanExcess),
  hit: num(c.hit),
  tStat: num(c.tStat),
});

const bucketData = (b: BreadthStudyBucket): BreadthBucketData => ({
  label: b.label,
  lo: num(b.lo),
  hi: num(b.hi),
  readings: b.readings,
  cells: b.cells.map(cellData),
  membersToday: b.membersToday,
});

function groupStudyData(s: BreadthGroupStudy | undefined): BreadthGroupStudyData | null {
  if (!s) return null;
  return {
    period: s.period,
    horizons: [...s.horizons],
    deciles: s.deciles.map(bucketData),
    bands: s.bands.map(bucketData),
    allDays: s.allDays.map(cellData),
    breadthQuintiles: s.breadthQuintiles.map(bucketData),
    breadthAllDays: s.breadthAllDays.map(cellData),
    breadthPctileToday: num(s.breadthPctileToday),
    from: s.from,
  };
}

function memberStudyData(m: BreadthMemberStudy | undefined): BreadthMemberStudyData | null {
  if (!m) return null;
  return {
    symbol: m.symbol,
    deciles: m.deciles.map(bucketData),
    bands: m.bands.map(bucketData),
    allDays: m.allDays.map(cellData),
    history: m.history.map((h) => ({ date: h.date, distancePct: num(h.distancePct), pctile: num(h.pctile) })),
  };
}

const memberData = (m: BreadthMember, vizOf: Map<string, string>): BreadthMemberData => ({
  symbol: m.symbol,
  vizTicker: vizOf.get(m.symbol) ?? "",
  name: m.name,
  country: m.country,
  exchange: m.exchange,
  lastDate: m.lastDate,
  close: m.lastDate ? num(m.close) : null,
  ma: nums(m.ma),
  distancePct: nums(m.distancePct),
  state: (["above", "below", "mixed"].includes(m.state) ? m.state : "no_data") as BreadthMemberData["state"],
  note: m.note,
  distancePctile: num(m.distancePctile),
  decile: m.decile >= 0 ? m.decile : null,
  band: m.band >= 0 ? m.band : null,
  past: (m.past ?? []).map(cellData),
});

function detailData(d: BreadthDetail | undefined, vizOf: Map<string, string>): BreadthDetailData | null {
  if (!d) return null;
  return {
    group: d.group,
    history: d.history.map(pointData),
    members: d.members.map((m) => memberData(m, vizOf)),
    percentile: num(d.percentile),
    percentile1y: num(d.percentile1y),
    study: groupStudyData(d.study),
    memberStudy: memberStudyData(d.memberStudy),
  };
}

// ── viz tickers → alert symbols ──────────────────────────────────────────
// The alert database's symbols, refreshed every 30 minutes (the breadth
// panel's own reload interval): a listing added there shows up here as soon
// as the panel holds its bars.
const SYMBOLS_TTL_MS = 30 * 60 * 1000;
let symbolsCache: { at: number; set: Set<string> } | null = null;
let symbolsLoading: Promise<Set<string>> | null = null;

async function alertSymbols(): Promise<Set<string>> {
  if (symbolsCache && Date.now() - symbolsCache.at < SYMBOLS_TTL_MS) return symbolsCache.set;
  symbolsLoading ??= priceClient
    .getStockMetadataMap({})
    .then((res) => {
      const set = new Set((res.items ?? []).map((i) => i.symbol.toUpperCase()));
      symbolsCache = { at: Date.now(), set };
      return set;
    })
    .finally(() => {
      symbolsLoading = null;
    });
  return symbolsLoading;
}

type Resolved = {
  universe: string[];
  groups: { name: string; symbols: string[] }[];
  unmatched: BreadthUnmatched[];
  requested: number;
  /** alert symbol → the viz ticker, where they differ. */
  vizOf: Map<string, string>;
};

async function resolveTickers(q: BreadthQuery): Promise<Resolved> {
  const out: Resolved = { universe: [], groups: [], unmatched: [], requested: 0, vizOf: new Map() };
  const hasUniverse = Array.isArray(q.universe);
  const custom = q.groupBy === "custom" ? q.groups ?? [] : [];
  if (!hasUniverse && custom.length === 0) return out;
  const known = await alertSymbols();
  const memo = new Map<string, string | null>();
  const resolve = (t: string): string | null => {
    const key = t.trim().toUpperCase();
    if (!key) return null;
    if (memo.has(key)) return memo.get(key)!;
    const { symbol, tried } = alertSymbolFor(key, known);
    memo.set(key, symbol);
    if (!symbol) out.unmatched.push({ ticker: key, tried });
    else if (symbol !== key) out.vizOf.set(symbol, key);
    return symbol;
  };
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  if (hasUniverse) out.universe = uniq(q.universe!.map(resolve));
  out.groups = custom.map((g) => ({ name: g.name, symbols: uniq(g.tickers.map(resolve)) }));
  out.requested = memo.size;
  out.unmatched.sort((a, b) => a.ticker.localeCompare(b.ticker));
  return out;
}

/** Every group's breadth for one moving-average spec, plus one group's detail when asked. */
export async function getBreadth(q: BreadthQuery): Promise<BreadthResult> {
  const f = q.filter ?? {};
  const r = await resolveTickers(q);
  // A universe that resolves to nothing: no rows, rather than every name.
  if (Array.isArray(q.universe) && r.universe.length === 0) {
    return { asOf: "", historyFrom: "", dataLoadedAt: "", rows: [], total: null, detail: null, unmatched: r.unmatched, requested: r.requested };
  }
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
      symbols: r.universe,
      groups: r.groups,
      study: !!q.study && !!q.detailGroup,
      studyPeriodIndex: q.studyPeriodIndex ?? 0,
      studyMember: q.studyMember ?? "",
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
    total: res.total ? rowData(res.total) : null,
    detail: detailData(res.detail, r.vizOf),
    unmatched: r.unmatched,
    requested: r.requested,
  };
}
