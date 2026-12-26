// Charts' "Alert indicator" (docs/indicator-set-parity-plan.md §5 step 6): the alert engine's own series for an
// expression on the bars a Charts pane sends, through PriceService.ComputeSeries
// (stockalert/apps/grpc/price_service/compute_series.go). Callable through the bridge as
// POST /api/sa/alert-series-actions/<fn> (./index.ts); the client side is
// client/src/stock-alerts/viz/alert-series/alert-series.ts.
import { Metadata } from "nice-grpc-common";
import { priceClient } from "../channel";

export type AlertSeriesBars = {
  /** One per bar, oldest first: YYYY-MM-DD, or an RFC3339 UTC time for intraday bars. */
  times: string[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  /** One per bar, or none when the bars have no volume. */
  volume?: number[];
  /** The bars are a line's closes standing in as candles: the engine refuses what reads more than closes. */
  closesOnly?: boolean;
  /** The candles are real but have no volume: the engine refuses what reads volume. */
  noVolume?: boolean;
};

export type AlertSeries = {
  expression: string;
  /** The engine's name for it, as the scan view labels its lines. */
  label: string;
  /** One per bar; null where the engine has no reading. */
  values: (number | null)[];
  /** "price" when it is in price units. */
  pane: string;
  /** Set (and values empty) when the engine can't compute it on these bars. */
  error: string;
};

const TIMEOUT_MS = 60 * 1000;
const MAX_EXPRESSIONS = 8;

const nums = (a: unknown, what: string, n: number): number[] => {
  if (!Array.isArray(a) || a.length !== n) throw new Error(`${what} must have one value per bar`);
  return a.map((v) => (typeof v === "number" ? v : Number.NaN));
};

export async function computeAlertSeries(bars: AlertSeriesBars, expressions: string[]): Promise<AlertSeries[]> {
  const times = Array.isArray(bars?.times) ? bars.times.map(String) : [];
  if (!times.length) throw new Error("no bars to compute on");
  const exprs = (Array.isArray(expressions) ? expressions : []).map((e) => String(e));
  if (!exprs.length) throw new Error("no expression to compute");
  if (exprs.length > MAX_EXPRESSIONS) throw new Error(`at most ${MAX_EXPRESSIONS} expressions at a time`);
  const n = times.length;
  const volume = Array.isArray(bars.volume) && bars.volume.length ? nums(bars.volume, "volume", n) : [];
  // Missing volume is a refusal, not zeros: say so to the engine, which then refuses what reads it.
  const noVolume = !!bars.noVolume || (!bars.closesOnly && volume.length === 0);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await priceClient.computeSeries(
      {
        times,
        open: nums(bars.open, "open", n),
        high: nums(bars.high, "high", n),
        low: nums(bars.low, "low", n),
        close: nums(bars.close, "close", n),
        volume,
        expressions: exprs,
        closesOnly: !!bars.closesOnly,
        noVolume,
      },
      { signal: controller.signal, metadata: Metadata({ "grpc-timeout": "60S" }) },
    );
    if (res.errorMessage) throw new Error(res.errorMessage);
    return res.series.map((s) => ({
      expression: s.expression,
      label: s.label,
      values: s.values.map((v) => (Number.isFinite(v) ? v : null)),
      pane: s.pane,
      error: s.error,
    }));
  } finally {
    clearTimeout(timer);
  }
}
