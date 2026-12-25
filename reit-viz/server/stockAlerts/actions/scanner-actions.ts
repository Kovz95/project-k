// Ported from stockalert/apps/ui/web/actions/scanner-actions.ts (the Next UI, deleted in P8 Step 5).
import { Metadata } from "nice-grpc-common";
import { priceClient } from "../channel";
import type {
  MixedTimeframeScanParams,
  RunScanRequest,
  RunScanResponse,
  ScanMatch,
  ScanUnchecked,
  SymbolFilter,
  Timeframe,
} from "../gen/price/v1/price";


export type RunScanResult =
  // checked / unchecked: the names (or pairs, each named by both legs: ticker2) the scan answered for, and the ones it
  // couldn't, with why. One it couldn't check (a workbook valuation on a name, or a pair's leg, that has none) is
  // neither a match nor a "no".
  | { data: ScanMatch[]; checked?: number; unchecked?: ScanUnchecked[] }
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

/** One of the request's conditions judged on every returned bar, the way the scan judges a bar. */
export type ConditionTraceData = {
  condition: string;
  /** Labels of the series it reads (ChartSeries.label). */
  operands: string[];
  /** Aligned to bars. */
  passes: boolean[];
  /** Each operand's value on every bar, from the bars its answer came from: the scan's reading. */
  readings: { operand: string; values: (number | null)[] }[];
};

export type IndicatorSeriesResult =
  | {
      bars: ChartBar[];
      series: ChartSeries[];
      conditions: ConditionTraceData[];
      /** Index in bars where the scan's own window starts (0 unless fullHistory loaded more). */
      scanStart: number;
    }
  | { error: string };

/**
 * Fetch a single ticker's bars plus the computed series for every indicator the
 * given scan conditions reference, for charting a scan result.
 */
export async function getIndicatorSeries(request: {
  ticker: string;
  /** Set for a ratio: ticker / ticker2, built the way the scan builds it. */
  ticker2?: string;
  timeframe: Timeframe;
  conditions: string[];
  maxBars?: number;
  /** Every bar the database holds; each bar still judged on the scan's window (scan-view-full-charts-plan.md). */
  fullHistory?: boolean;
}): Promise<IndicatorSeriesResult> {
  try {
    const res = await priceClient.getIndicatorSeries({
      ticker: request.ticker,
      ticker2: request.ticker2 ?? "",
      timeframe: request.timeframe,
      conditions: request.conditions.filter(Boolean),
      maxBars: request.maxBars ?? 0,
      fullHistory: request.fullHistory ?? false,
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
      conditions: (res.conditions ?? []).map((c) => ({
        condition: c.condition,
        operands: [...c.operands],
        passes: [...c.passes],
        readings: (c.readings ?? []).map((r) => ({ operand: r.operand, values: r.values.map((v) => (Number.isFinite(v) ? v : null)) })),
      })),
      scanStart: res.scanStart ?? 0,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { error: message };
  }
}

export type AnalogLegData = {
  startTime: string | null; // ISO
  endTime: string | null;
  sampleTime: string | null;
  indicatorMove: number;
  bars: number;
  sampleBars: number;
  responsePct: number;
  fullPct: number;
};

export type ResponseAnalogsData = {
  label: string;
  inputLabel: string;
  reversal: number;
  history: number;
  direction: number; // +1 / -1 / 0
  legStartTime: string | null;
  barTime: string | null;
  indicatorMove: number | null;
  bars: number;
  pricePct: number | null;
  pctile: number | null;
  ratio: number | null;
  medianResponse: number | null;
  minAnalogs: number;
  analogs: AnalogLegData[];
};

export type ResponseAnalogsResult = { data: ResponseAnalogsData } | { error: string };

const finiteOrNull = (v: number) => (Number.isFinite(v) ? v : null);

/**
 * For one ticker and one ind_response_* / ind_leg_* condition, fetch the
 * historical analog legs behind the latest bar's value plus the current leg.
 */
export async function getResponseAnalogs(request: {
  ticker: string;
  timeframe: Timeframe;
  condition: string;
  /** Bar to explain (YYYY-MM-DD, or RFC3339 for hourly); omit for the latest. */
  barTime?: string;
}): Promise<ResponseAnalogsResult> {
  try {
    const res = await priceClient.getResponseAnalogs({
      ticker: request.ticker,
      timeframe: request.timeframe,
      condition: request.condition,
      barTime: request.barTime ?? "",
    });
    if (res.errorMessage) return { error: res.errorMessage };
    const iso = (d: Date | undefined) => (d ? d.toISOString() : null);
    return {
      data: {
        label: res.label,
        inputLabel: res.inputLabel,
        reversal: res.reversal,
        history: res.history,
        direction: res.direction,
        legStartTime: iso(res.legStartTime),
        barTime: iso(res.barTime),
        indicatorMove: finiteOrNull(res.indicatorMove),
        bars: res.bars,
        pricePct: finiteOrNull(res.pricePct),
        pctile: finiteOrNull(res.pctile),
        ratio: finiteOrNull(res.ratio),
        medianResponse: finiteOrNull(res.medianResponse),
        minAnalogs: res.minAnalogs,
        analogs: res.analogs.map((a) => ({
          startTime: iso(a.startTime),
          endTime: iso(a.endTime),
          sampleTime: iso(a.sampleTime),
          indicatorMove: a.indicatorMove,
          bars: a.bars,
          sampleBars: a.sampleBars,
          responsePct: a.responsePct,
          fullPct: a.fullPct,
        })),
      },
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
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
    return { data: res.matches ?? [], checked: res.checked ?? 0, unchecked: res.unchecked ?? [] };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { error: message };
  }
}
