// A name's daily bars as Charts draws them (docs/one-price-source-plan.md step 8 part 4, GET /api/chart-bars/:ticker):
// every bar the copy of the store holds, from its first (2003 at the earliest), on the name's own trading days, as an
// alert reads them. The other daily readers answer from HISTORY_START on (research's span, choice A1).
// - A name off the workbook: the hub's answer over the whole history (fetchWholeHistory).
// - A workbook name rebuilt on the store's bars (step 6, server/workbookPrices.ts): the store's bars at the workbook's
//   scale (× its factor, rounded as the rebuild rounds), the years before the workbook's first day included.
// - A workbook name held on the workbook's prices: no answer, and Charts draws the workbook's (lib/chartBars.ts).
import type { YahooPriceData } from "../yahooPrices";

/** What the price extension's last run says of a workbook name (price-extension.json's `workbook.names`). */
export interface WorkbookNameState {
  rebuilt?: boolean;
  symbol?: string | null;
  factor?: number;
}

export type ChartBarsAnswer = { data: YahooPriceData } | { held: string };

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** The store's prices at a workbook name's scale, named as the workbook names it. Volume is a count: unscaled. */
export function atWorkbookScale(s: YahooPriceData, ticker: string, factor: number): YahooPriceData {
  const f = factor > 0 && Number.isFinite(factor) ? factor : 1;
  const k = (a: number[]) => (f === 1 ? a : a.map((v) => (Number.isFinite(v) ? round6(v * f) : v)));
  return { ...s, ticker, opens: k(s.opens), highs: k(s.highs), lows: k(s.lows), closes: k(s.closes), adjCloses: k(s.adjCloses) };
}

/** The HTTP status for a failed read: 404 when FMP has no prices for the name (Charts draws what it had), 503 while
 *  the store is still getting them ("no prices yet": a first sync, a keep filling; not remembered by the client),
 *  502 for anything else. */
export function chartBarsStatus(detail: string): 404 | 502 | 503 {
  if (/^no prices yet/.test(detail)) return 503;
  return /^no prices/.test(detail) ? 404 : 502;
}

/** Charts' answer for a ticker: `workbook` says whether the mode's workbook holds it, `state` what the last price run
 *  did with it, `whole` reads a symbol's whole history (it throws why there are no prices). */
export async function chartBarsFor(
  ticker: string,
  workbook: boolean,
  state: WorkbookNameState | undefined,
  whole: (symbol: string) => Promise<YahooPriceData>,
): Promise<ChartBarsAnswer> {
  if (!workbook) return { data: await whole(ticker) };
  if (!state?.rebuilt || !state.symbol) return { held: `${ticker} is held on the workbook's prices` };
  return { data: atWorkbookScale(await whole(state.symbol), ticker, state.factor ?? 1) };
}
