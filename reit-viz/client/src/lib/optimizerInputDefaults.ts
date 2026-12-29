// The input series the optimizer pages open on (lib/optimizerInputSeries re-exports it): the name's own close.
// A module with no imports that load code: the server reads it on its own thread.
import type { InputSelection } from "@/lib/inputSeriesSelector";

export const defaultInputSelection: InputSelection = {
  kind: "close",
  series: "close",
};

/** The price series the Input Series picker offers (lib/inputSeriesSelector OHLCV_OPTIONS; lib/priceVariant computes
 *  each): the close, (high + low) / 2, (open + high + low + close) / 4, Heikin-Ashi's close and the log of the close. */
export const PRICE_SERIES = ["close", "hl2", "ohlc4", "heikin", "log"] as const;
export type PriceSeries = (typeof PRICE_SERIES)[number];

/** The page's Input Series state for a price series: the picker's own option for it ({ kind: "ohlcv", series }, what the
 *  page holds once one is picked), and the opening state for the close. */
export const priceSeriesInput = (series: PriceSeries): InputSelection => (series === "close" ? defaultInputSelection : { kind: "ohlcv", series });
