// The groups only the alert app knows: the names your alerts watch, and an alert portfolio, in viz's
// spelling. Everything else (the Book, baskets, the workbook, a Daily Ranks list) is read by the
// worker with the client's own code (lib/dailyGroup).
import { alertClient, priceClient } from "../stockAlerts/channel";
import { listAllAlertsForHistory } from "../stockAlerts/actions/alert-actions";
import { toChartSymbol } from "@shared/alertSymbols";

const TTL_MS = 30 * 60_000;
let exchanges: { at: number; of: Map<string, string> } | null = null;

/** Alert symbol → exchange: two symbols are spelled differently on Yahoo only because of where they trade. */
async function exchangeOf(): Promise<Map<string, string>> {
  if (exchanges && Date.now() - exchanges.at < TTL_MS) return exchanges.of;
  const items = (await priceClient.getStockMetadataMap({})).items ?? [];
  exchanges = { at: Date.now(), of: new Map(items.map((i) => [i.symbol.toUpperCase(), i.exchange ?? ""])) };
  return exchanges.of;
}

async function inViz(symbols: string[]): Promise<string[]> {
  // Without the list of listings, the spelling rules alone: the same answer for every US name.
  const of = await exchangeOf().catch(() => new Map<string, string>());
  const out = new Set<string>();
  for (const s of symbols) {
    const sym = s.trim().toUpperCase();
    const c = sym ? toChartSymbol(sym, of.get(sym) ?? "") : null;
    if (c?.kind === "symbol") out.add(c.symbol);
  }
  return [...out].sort();
}

/** Every stock an alert watches; a ratio alert's two sides both count. */
export async function alertNames(): Promise<string[]> {
  const alerts = await listAllAlertsForHistory();
  return inViz(alerts.flatMap((a) => (a.isRatio ? [a.ticker1, a.ticker2] : [a.ticker || a.ticker1])).filter(Boolean));
}

export interface PortfolioNames { id: string; name: string; names: string[]; pairs: string[] }
/** The alert portfolios: their stocks, and their pairs as "A/B". */
export async function alertPortfolios(): Promise<PortfolioNames[]> {
  const list = (await alertClient.listPortfolios({})).portfolios ?? [];
  return Promise.all(list.map(async (p) => ({
    id: p.portfolioId, name: p.name, names: await inViz([...(p.tickers ?? []), ...(p.pairs ?? []).flatMap((x) => [x.ticker1, x.ticker2])]),
    pairs: (await Promise.all((p.pairs ?? []).map(async (x) => { const [a] = await inViz([x.ticker1]), [b] = await inViz([x.ticker2]); return a && b ? `${a}/${b}` : ""; }))).filter(Boolean),
  })));
}
