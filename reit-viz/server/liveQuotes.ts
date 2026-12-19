// Live quotes for /api/quotes/live. Yahoo's spark endpoint answers 20 symbols a
// call with the same fields as chart, so a 1,000-name refresh is 50 calls, not
// 1,000. Anything spark can't answer falls back to the one-at-a-time chart call.

export interface LiveQuote {
  symbol: string;
  last: number | null;
  previousClose: number | null;
  regularMarketTime: number | null; // unix seconds
  currency: string | null;
  marketState: string | null;
  error?: string;
  /** Who answered: FMP (the price source switch on, a name the store holds) or Yahoo (unset). */
  source?: "fmp";
}

const HEADERS = {
  // Yahoo sometimes 401s without a UA
  "User-Agent": "Mozilla/5.0 (compatible; reit-viz/1.0)",
  "Accept": "application/json",
};
/** Yahoo refuses more than this many symbols on one spark call. */
export const SPARK_BATCH = 20;
const SPARK_LANES = 3;
const CHART_LANES = 8;

const emptyQuote = (symbol: string, error: string): LiveQuote =>
  ({ symbol, last: null, previousClose: null, regularMarketTime: null, currency: null, marketState: null, error });

/** One quote from a chart or spark block; both carry the same meta and closes. */
export function quoteFromBlock(symbol: string, block: any): LiveQuote {
  const meta = block?.meta || {};
  const last = typeof meta.regularMarketPrice === "number" ? meta.regularMarketPrice : null;
  // Previous close: the last daily close before the quote's own trading day,
  // by date. Counting back from the end isn't safe, because Yahoo can leave the
  // latest day's close null (HSBA.L: [… 1318.2, 1307.4, null]), which lands a
  // day early. Falls back to position, then meta, when dates are unavailable.
  const closes: (number | null)[] = block?.indicators?.quote?.[0]?.close || [];
  const times: number[] = Array.isArray(block?.timestamp) ? block.timestamp : [];
  const offset = typeof meta.gmtoffset === "number" ? meta.gmtoffset : 0;
  const dayOf = (t: number) => Math.floor((t + offset) / 86400);
  const isClose = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const validCloses = closes.filter(isClose);
  let previousClose: number | null = null;
  if (times.length === closes.length && typeof meta.regularMarketTime === "number") {
    const today = dayOf(meta.regularMarketTime);
    for (let i = closes.length - 1; i >= 0 && previousClose === null; i--) {
      const c = closes[i];
      if (isClose(c) && dayOf(times[i]) < today) previousClose = c;
    }
  }
  if (previousClose !== null) {
    // found by date
  } else if (validCloses.length >= 2) {
    previousClose = validCloses[validCloses.length - 2];
  } else if (typeof meta.chartPreviousClose === "number") {
    previousClose = meta.chartPreviousClose;
  } else if (typeof meta.previousClose === "number") {
    previousClose = meta.previousClose;
  }
  return {
    symbol,
    last,
    previousClose,
    regularMarketTime: typeof meta.regularMarketTime === "number" ? meta.regularMarketTime : null,
    currency: meta.currency || null,
    marketState: meta.marketState || null,
  };
}

async function chartQuote(sym: string, yahooSym: string, fetchFn: typeof fetch): Promise<LiveQuote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=5d`;
  try {
    const r = await fetchFn(url, { headers: HEADERS });
    if (!r.ok) return emptyQuote(sym, `HTTP ${r.status}`);
    const j: any = await r.json();
    const result = j?.chart?.result?.[0];
    return result ? quoteFromBlock(sym, result) : emptyQuote(sym, "no result");
  } catch (e: any) {
    return emptyQuote(sym, e?.message || "fetch failed");
  }
}

/** Spark blocks by Yahoo symbol. A failed call returns nothing, so its names fall back. */
async function sparkBlocks(yahooSyms: string[], fetchFn: typeof fetch): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${yahooSyms.map(encodeURIComponent).join(",")}&range=5d&interval=1d`;
  try {
    const r = await fetchFn(url, { headers: HEADERS });
    if (!r.ok) return out;
    const j: any = await r.json();
    for (const row of j?.spark?.result ?? []) {
      const block = row?.response?.[0];
      if (row?.symbol && typeof block?.meta?.regularMarketPrice === "number") out.set(String(row.symbol).toUpperCase(), block);
    }
  } catch { /* falls back per name */ }
  return out;
}

async function inLanes(count: number, lanes: number, job: (i: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, count) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= count) return;
      await job(i);
    }
  }));
}

/** `candidates(sym)`: Yahoo symbols to try, best first. Output keeps `symbols` order. */
export async function fetchLiveQuotes(
  symbols: string[],
  candidates: (sym: string) => string[],
  fetchFn: typeof fetch = fetch,
): Promise<LiveQuote[]> {
  const out: LiveQuote[] = new Array(symbols.length);
  const tries = symbols.map((s) => { const t = candidates(s); return t.length ? t : [s]; });
  const batches: number[][] = [];
  for (let i = 0; i < symbols.length; i += SPARK_BATCH) batches.push(symbols.slice(i, i + SPARK_BATCH).map((_, k) => i + k));
  await inLanes(batches.length, SPARK_LANES, async (b) => {
    const idx = batches[b];
    const blocks = await sparkBlocks([...new Set(idx.map((i) => tries[i][0]))], fetchFn);
    for (const i of idx) {
      const block = blocks.get(tries[i][0].toUpperCase());
      if (block) out[i] = quoteFromBlock(symbols[i], block);
    }
  });
  const left = symbols.map((_, i) => i).filter((i) => !out[i]);
  await inLanes(left.length, CHART_LANES, async (k) => {
    const i = left[k];
    let q = await chartQuote(symbols[i], tries[i][0], fetchFn);
    for (let t = 1; t < tries[i].length && q.error; t++) q = await chartQuote(symbols[i], tries[i][t], fetchFn);
    out[i] = q;
  });
  return out;
}
