// The daily price hub (docs/one-price-source-plan.md): every daily price reader in viz's server asks here, through
// fetchYahooPrices, fetchYahooPricesPaced and readCachedPrices, and the copy of the alert price store answers
// (server/bars: hub.ts, installed at boot by setStorePriceSource, from 2010, adjusted closes from the store's
// dividends). There is no other source since step 8 part 3b (2026-12): Yahoo, its cache (data/yahoo-cache) and its
// stand-ins are gone.
//
// A name the copy doesn't hold is asked of the store (server/bars/keep.ts, setStoreKeeper), which keeps it when FMP
// has it; the async readers wait for that, the cached reader only starts it. A name FMP has nothing for has no prices:
// the readers throw "no prices: FMP has none" (or "no prices yet" while a keep fills), never another vendor's bars.
// Outside production the copy runs only with BARS_MIRROR=1; without it every name has no prices, and says so.
//
// The module keeps its old name, and its spelling helpers theirs: Charts spells names as Yahoo did (below).

export interface YahooPriceData {
  ticker: string;
  dates: string[]; // ISO yyyy-mm-dd, ascending: the market's own days
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  adjCloses: number[];
  volumes: number[];
  fetchedAt: string; // ISO timestamp of the answer
  /** The listing's quote currency (stock_metadata.currency, FMP's spelling: "USD", "GBp" for pence). Needed to
   *  convert price-based figures ($ ADV) to USD for non-US names. */
  currency?: string;
  /** The newest final bar (the store keeps final bars only, so the newest bar). */
  finalThrough?: string;
  /** "store": the bars are viz's copy of the alert price store's (server/bars/hub.ts). */
  source?: "store";
}

export const HISTORY_START = "2010-01-01"; // generous lookback for vol / return-distribution math

/** What a page shows for a name FMP has no bars for. */
export const NO_PRICES = "no prices: FMP has none";
/** ...and for every name where the copy of the store isn't running (outside production without BARS_MIRROR=1). */
export const STORE_OFF = "no prices: the copy of the alert price store is off here (production, or BARS_MIRROR=1)";

// The copy of the alert price store answers (server/bars installs its reader at boot): a name it holds, once its first
// sync has finished, else null.
export type StorePriceSource = (ticker: string, sym: string, since?: string) => YahooPriceData | null;
let storeSource: StorePriceSource | null = null;
export function setStorePriceSource(source: StorePriceSource | null): void {
  storeSource = source;
}
const fromStore = (ticker: string, sym: string, since?: string): YahooPriceData | null => (storeSource ? storeSource(ticker, sym, since) : null);
// Step 8 part 2: a name the copy misses is asked of the store (server/bars/keep.ts), which keeps it when FMP has it;
// the copy then answers. `wait`: the caller waits for a new name's fill (the async readers); the cached reader
// doesn't (its next read finds it).
export type StoreKeeper = (ticker: string, sym: string, wait: boolean) => Promise<boolean>;
/** Why a name the copy doesn't hold has no prices: FMP has none, or not yet. */
export type StoreKeeperWhy = (ticker: string, sym: string) => string;
let storeKeeper: StoreKeeper | null = null;
let keeperWhy: StoreKeeperWhy | null = null;
export function setStoreKeeper(k: StoreKeeper | null, why: StoreKeeperWhy | null = null): void {
  storeKeeper = k;
  keeperWhy = why;
}
/** The error a reader gets for a name the store can't answer. */
function noPrices(ticker: string, sym: string): Error {
  if (!storeSource) return new Error(STORE_OFF);
  let why = NO_PRICES;
  try { why = keeperWhy?.(ticker, sym) || NO_PRICES; } catch { /* the plain answer */ }
  return new Error(why);
}
async function keptFromStore(ticker: string, sym: string, since?: string): Promise<YahooPriceData | null> {
  if (!storeKeeper) return null;
  try {
    return (await storeKeeper(ticker, sym, true)) ? fromStore(ticker, sym, since) : null;
  } catch {
    return null;
  }
}

// Global Universe row id → price symbol (advNightly installs it at boot; this
// module can't import that one back).
let symbolAlias: (sym: string) => string = (sym) => sym;
export function setYahooSymbolAlias(fn: (sym: string) => string): void {
  symbolAlias = fn;
}
// Tickers retired by a corporate action whose listing CONTINUES on Yahoo under a
// new symbol — the same legal entity, with its whole history moved there. A
// workbook built before the change (the FactSet upload of 2026-10-20 still lists
// EQR) keeps the old ticker, and Yahoo answers the old symbol with a one-bar
// stub; every Yahoo lookup for it is served from the successor instead.
// Only true continuations belong here. EQR was the surviving entity of the
// 2026-08-17 AvalonBay merger (renamed Vivmark Residential, VMRK), and Yahoo
// carries EQR's full history under VMRK. AVB is NOT mapped: its holders got
// 2.793 VMRK shares, and AVB's own history is gone from Yahoo.
export const RETIRED_SYMBOL_SUCCESSORS: Readonly<Record<string, string>> = { EQR: "VMRK" };
function successorOf(sym: string): string {
  const hit = RETIRED_SYMBOL_SUCCESSORS[sym];
  if (hit) return hit;
  const us = sym.match(/^(.+)-US$/); // FactSet-style US listing: EQR-US → VMRK-US
  return us && RETIRED_SYMBOL_SUCCESSORS[us[1]] ? `${RETIRED_SYMBOL_SUCCESSORS[us[1]]}-US` : sym;
}

/** The symbol a request really means: 054052 → HSBA-GB, EQR → VMRK, anything else unchanged. */
export function resolvePriceSymbol(ticker: string): string {
  return successorOf(symbolAlias((ticker ?? "").toUpperCase()));
}

// Charts spells names as Yahoo Finance did (VOD.L, 0700.HK, ^FTSE, GC=F, BTC-USD), and the app's internal symbols
// use FactSet regional suffixes for non-US listings (BLND-GB). These rules turn an internal symbol into Charts'
// spelling, which the hub then finds in the copy of the store (server/bars/hub.ts and keep.ts map it onto FMP's).
// Countries with more than one venue (Korea KOSPI/KOSDAQ, India NSE/BSE, Canada TSX/TSXV, Taiwan TWSE/TPEx…) list
// every candidate, best guess first.
const YAHOO_EXCHANGE_SUFFIXES: Record<string, string[]> = {
  GB: ["L"], FR: ["PA"], ES: ["MC"], NL: ["AS"],
  JP: ["T"], TW: ["TW", "TWO"], HK: ["HK"], KR: ["KS", "KQ"],
  CA: ["TO", "V"], AU: ["AX"], NZ: ["NZ"],
  DE: ["DE", "F"], IT: ["MI"], SE: ["ST"], CH: ["SW"], DK: ["CO"],
  NO: ["OL"], FI: ["HE"], BE: ["BR"], PT: ["LS"], AT: ["VI"],
  IE: ["IR", "L"], PL: ["WA"], GR: ["AT"], CZ: ["PR"], HU: ["BD"],
  TR: ["IS"], IL: ["TA"], SA: ["SR"], QA: ["QA"], KW: ["KW"], AE: ["AD", "DU"],
  IN: ["NS", "BO"], SG: ["SI"], TH: ["BK"], MY: ["KL"], ID: ["JK"], PH: ["PS"],
  BR: ["SA"], MX: ["MX"], CL: ["SN"], AR: ["BA"], CO: ["CL"], PE: ["LM"],
  ZA: ["JO"], EG: ["CA"],
  // Iceland and Bucharest: FMP doesn't price these Global Universe names (the alert app retired its Bucharest
  // listings, docs/universe-sync-plan.md), so they have no prices.
  IS: ["IC"], RO: ["RO"],
};

/** Every spelling of an internal symbol, best guess first. */
export function yahooSymbolCandidates(input: string): string[] {
  const sym = resolvePriceSymbol(input);
  const m = sym.match(/^(.+)-([A-Z]{2})$/);
  if (!m) return [sym];
  let base = m[1];
  const cc = m[2];
  // US listings: strip the region and use Yahoo's dash form for share classes
  // (BRK.B-US → BRK-B).
  if (cc === "US") return [base.replace(/\./g, "-")];
  // Mainland China splits by code prefix: 60/68/9 → Shanghai, 0/2/3 → Shenzhen,
  // 4/8 (ex-legacy) → Beijing. Compute rather than probe.
  if (cc === "CN" && /^\d+$/.test(base)) {
    if (/^(60|68|9)/.test(base)) return [`${base}.SS`, `${base}.SZ`];
    if (/^(0|2|3)/.test(base)) return [`${base}.SZ`, `${base}.SS`];
    return [`${base}.BJ`, `${base}.SS`, `${base}.SZ`];
  }
  // Hong Kong codes are zero-padded to 4 digits on Yahoo (700 → 0700.HK).
  if (cc === "HK" && /^\d+$/.test(base)) base = base.padStart(4, "0");
  // Borsa Istanbul: FactSet appends an ".E" equity-class marker (ASELS.E-TR)
  // that Yahoo's ASELS.IS form doesn't carry.
  if (cc === "TR") base = base.replace(/\.E$/, "");
  // Toronto unit trusts: FactSet's AP.UT-CA is AP-UN.TO on Yahoo (and on FMP).
  if (cc === "CA") base = base.replace(/\.UT$/, ".UN");
  const suffixes = YAHOO_EXCHANGE_SUFFIXES[cc];
  if (!suffixes) return [sym];
  // Share classes use a dot in FactSet symbols (INVE.B-SE, NOVO.B-DK, BAM.A-CA)
  // but a dash on Yahoo (INVE-B.ST, NOVO-B.CO, BAM-A.TO).
  base = base.replace(/\./g, "-");
  return suffixes.map((yx) => `${base}.${yx}`);
}

/** True when the internal symbol's country suffix has a spelling rule (or none is needed). */
export function isYahooMappable(sym: string): boolean {
  const m = sym.match(/^(.+)-([A-Z]{2})$/);
  if (!m) return true; // plain symbol — passed through as-is
  return m[2] === "CN" || m[2] === "US" || YAHOO_EXCHANGE_SUFFIXES[m[2]] !== undefined;
}

export function toYahooSymbol(sym: string): string {
  return yahooSymbolCandidates(sym)[0];
}

/** The copy's answer for a name, without waiting: a name it doesn't hold starts its keep (its next read finds it) and
 *  gets null. `_maxAgeMs` is unused: the copy is kept current by its sync (it was the Yahoo cache's age). */
export function readCachedPrices(ticker: string, _maxAgeMs?: number): YahooPriceData | null {
  const sym = resolvePriceSymbol(ticker);
  const stored = fromStore(ticker, sym);
  if (stored) return stored;
  if (storeKeeper) void storeKeeper(ticker, sym, false).catch(() => undefined);
  return null;
}

/** A name's daily bars from the copy, waiting for a name it doesn't hold to be kept; else it throws why there are no
 *  prices. `_forceRefresh` is unused (it was the Yahoo cache's). */
export async function fetchYahooPrices(ticker: string, _forceRefresh = false): Promise<YahooPriceData> {
  const sym = resolvePriceSymbol(ticker);
  if (!sym) throw new Error("ticker is required");
  const stored = fromStore(ticker, sym) ?? (await keptFromStore(ticker, sym));
  if (stored) return stored;
  throw noPrices(ticker, sym);
}

/** A name's daily bars from the copy over its whole history (from its first stored bar, 2003 at the earliest), as
 *  Charts draws them (/api/chart-bars, one-price-source-plan.md step 8 part 4): what an alert reads a `whole`
 *  indicator from. The other readers answer from HISTORY_START, research's span (choice A1). */
export async function fetchWholeHistory(ticker: string): Promise<YahooPriceData> {
  const sym = resolvePriceSymbol(ticker);
  if (!sym) throw new Error("ticker is required");
  const stored = fromStore(ticker, sym, "") ?? (await keptFromStore(ticker, sym, ""));
  if (stored) return stored;
  throw noPrices(ticker, sym);
}

/** The same as fetchYahooPrices: the copy needs no pacing (it was Yahoo's queue). */
export function fetchYahooPricesPaced(ticker: string): Promise<YahooPriceData> {
  return fetchYahooPrices(ticker);
}
