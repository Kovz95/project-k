// Z-Score, Momentum and RSI Regime line every series up on the workbook's date
// axis. A name the workbook doesn't hold has its own calendar, so those pages keep
// its dates instead of mapping onto the axis and losing the sessions it doesn't share.
import { getTickers } from "@/lib/dataService";

/** True for a plain symbol with no workbook row. Unknown universe counts as false,
 *  which keeps the name on the axis path it had before. */
export async function isPriceOnlyName(ticker: string): Promise<boolean> {
  const key = String(ticker).toUpperCase();
  if (!key || key.includes("/") || key.startsWith("BASKET:") || key.startsWith("__")) return false;
  try {
    const metas = await getTickers();
    return !metas.some((t) => String(t.ticker).toUpperCase() === key);
  } catch {
    return false;
  }
}
