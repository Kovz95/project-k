// Ported from stockalert/apps/ui/web/actions/price-database-actions.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { priceClient } from "../channel";
import {
  DayFilter,
  Timeframe,
} from "../gen/price/v1/price";

export type UpdatePricesParams = {
  timeframe: number; // Timeframe.HOURLY | Timeframe.DAILY | Timeframe.WEEKLY
  exchanges: string[];
  tickers: string[];
};

export type StockMetadataItem = {
  symbol: string;
  name: string;
  exchange: string;
  isin: string;
};

export type DatabaseStatsData = {
  hourlyRecords: number;
  dailyRecords: number;
  weeklyRecords: number;
  monthlyRecords: number;
  hourlyTickers: number;
  dailyTickers: number;
  weeklyTickers: number;
  monthlyTickers: number;
  hourlyMin: string | null;
  hourlyMax: string | null;
  dailyMin: string | null;
  dailyMax: string | null;
  weeklyMin: string | null;
  weeklyMax: string | null;
  monthlyMin: string | null;
  monthlyMax: string | null;
};

export type PriceRowData = {
  ticker: string;
  time: string | null;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export async function getStockMetadataMap(): Promise<StockMetadataItem[]> {
  const res = await priceClient.getStockMetadataMap({});
  return (res.items ?? []).map((item) => ({
    symbol: item.symbol,
    name: item.name ?? "",
    exchange: item.exchange ?? "",
    isin: item.isin ?? "",
  }));
}

export async function getDatabaseStats(): Promise<DatabaseStatsData> {
  const res = await priceClient.getDatabaseStats({});
  const s = res.stats;
  if (!s) {
    return {
      hourlyRecords: 0,
      dailyRecords: 0,
      weeklyRecords: 0,
      monthlyRecords: 0,
      hourlyTickers: 0,
      dailyTickers: 0,
      weeklyTickers: 0,
      monthlyTickers: 0,
      hourlyMin: null,
      hourlyMax: null,
      dailyMin: null,
      dailyMax: null,
      weeklyMin: null,
      weeklyMax: null,
      monthlyMin: null,
      monthlyMax: null,
    };
  }
  return {
    hourlyRecords: Number(s.hourlyRecords ?? 0),
    dailyRecords: Number(s.dailyRecords ?? 0),
    weeklyRecords: Number(s.weeklyRecords ?? 0),
    monthlyRecords: Number(s.monthlyRecords ?? 0),
    hourlyTickers: Number(s.hourlyTickers ?? 0),
    dailyTickers: Number(s.dailyTickers ?? 0),
    weeklyTickers: Number(s.weeklyTickers ?? 0),
    monthlyTickers: Number(s.monthlyTickers ?? 0),
    hourlyMin: s.hourlyMin ? s.hourlyMin.toISOString() : null,
    hourlyMax: s.hourlyMax ? s.hourlyMax.toISOString() : null,
    dailyMin: s.dailyMin ? s.dailyMin.toISOString() : null,
    dailyMax: s.dailyMax ? s.dailyMax.toISOString() : null,
    weeklyMin: s.weeklyMin ? s.weeklyMin.toISOString() : null,
    weeklyMax: s.weeklyMax ? s.weeklyMax.toISOString() : null,
    monthlyMin: s.monthlyMin ? s.monthlyMin.toISOString() : null,
    monthlyMax: s.monthlyMax ? s.monthlyMax.toISOString() : null,
  };
}

export type LoadPriceDataParams = {
  timeframe: number; // Timeframe enum value (e.g. 1=Hourly, 2=Daily, 3=Weekly)
  tickers: string[];
  startDate?: Date | null;
  endDate?: Date | null;
  maxRows: number;
  dayFilter: number; // DayFilter enum value (e.g. 1=All, 2=Weekdays, 3=Weekends)
};

export async function loadPriceData(
  params: LoadPriceDataParams
): Promise<PriceRowData[]> {
  const res = await priceClient.loadPriceData({
    timeframe: params.timeframe as Timeframe,
    tickers: params.tickers ?? [],
    startDate: params.startDate ?? undefined,
    endDate: params.endDate ?? undefined,
    maxRows: params.maxRows || 5000,
    dayFilter: (params.dayFilter ?? DayFilter.DAY_FILTER_ALL) as DayFilter,
  });
  return (res.rows ?? []).map((row) => ({
    ticker: row.ticker,
    time: row.time ? row.time.toISOString() : null,
    open: Number(row.open ?? 0),
    high: Number(row.high ?? 0),
    low: Number(row.low ?? 0),
    close: Number(row.close ?? 0),
    volume: Number(row.volume ?? 0),
  }));
}

/** Runs on-demand price update for the given timeframe, exchanges, and optional tickers. Consumes the stream to completion. */
export async function updatePrices(params: UpdatePricesParams): Promise<void> {
  const { timeframe, exchanges, tickers } = params;
  if (!exchanges?.length) {
    throw new Error("Select at least one exchange.");
  }
  const stream = priceClient.updatePrices({
    exchanges,
    tickers: tickers ?? [],
    timeframe: timeframe as Timeframe,
  });
  let lastError: string | null = null;
  for await (const progress of stream) {
    if (progress.errorMessage) {
      lastError = progress.errorMessage;
    }
  }
  if (lastError) {
    throw new Error(lastError);
  }
}
