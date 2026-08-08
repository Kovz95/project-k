"use server";

import { Metadata } from "nice-grpc-common";
import { priceClient } from "@/lib/grpc/channel";
import type {
  MixedTimeframeScanParams,
  RunScanRequest,
  RunScanResponse,
  ScanMatch,
  SymbolFilter,
  Timeframe,
} from "../../../../gen/ts/price/v1/price";


export type RunScanResult =
  | { data: ScanMatch[] }
  | { error: string };

export type ChartBar = {
  time: string | null; // ISO string
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ChartSeries = {
  label: string;
  pane: string; // "price" = overlay on candles, else an oscillator pane id
  values: (number | null)[]; // aligned to bars; null where un-computable
};

export type IndicatorSeriesResult =
  | { bars: ChartBar[]; series: ChartSeries[] }
  | { error: string };

/**
 * Fetch a single ticker's bars plus the computed series for every indicator the
 * given scan conditions reference, for charting a scan result.
 */
export async function getIndicatorSeries(request: {
  ticker: string;
  timeframe: Timeframe;
  conditions: string[];
  maxBars?: number;
}): Promise<IndicatorSeriesResult> {
  try {
    const res = await priceClient.getIndicatorSeries({
      ticker: request.ticker,
      timeframe: request.timeframe,
      conditions: request.conditions.filter(Boolean),
      maxBars: request.maxBars ?? 0,
    });
    if (res.errorMessage) {
      return { error: res.errorMessage };
    }
    return {
      bars: res.bars.map((b) => ({
        time: b.time ? b.time.toISOString() : null,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: Number(b.volume),
      })),
      series: res.series.map((s) => ({
        label: s.label,
        pane: s.pane,
        values: s.values.map((v) => (Number.isFinite(v) ? v : null)),
      })),
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { error: message };
  }
}

const RUN_SCAN_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

export async function runScan(request: {
  timeframe: Timeframe;
  conditions: string[];
  combinationLogic: string;
  tickers: string[];
  symbolFilter?: SymbolFilter;
  maxTickers?: number;
  lookbackDays?: number;
  mixedTimeframeParams?: MixedTimeframeScanParams;
  pairs?: { ticker1: string; ticker2: string }[];
}): Promise<RunScanResult> {
  try {
    const req: RunScanRequest = {
      timeframe: request.timeframe,
      conditions: request.conditions.filter(Boolean),
      combinationLogic: request.combinationLogic || "AND",
      tickers: request.tickers ?? [],
      symbolFilter: request.symbolFilter,
      maxTickers: request.maxTickers ?? 20000,
      lookbackDays: request.lookbackDays ?? 0,
      mixedTimeframeParams: request.mixedTimeframeParams,
      pairs: request.pairs ?? [],
    };
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), RUN_SCAN_TIMEOUT_MS);
    const res: RunScanResponse = await priceClient.runScan(req, {
      signal: controller.signal,
      metadata: Metadata({ "grpc-timeout": "600S" }),
    });
    clearTimeout(timeoutId);
    if (res.errorMessage) {
      return { error: res.errorMessage };
    }
    return { data: res.matches ?? [] };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { error: message };
  }
}
