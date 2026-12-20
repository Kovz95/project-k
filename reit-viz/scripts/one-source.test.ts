// The source test (docs/one-price-source-plan.md §3.4, step 8 part 4): viz reads prices from one place, the copy of the
// alert price store (server/bars: the daily hub and Charts' /api/chart-bars, the hourly store behind /api/intraday) and,
// for the session in progress, FMP's live quote of a name the copy holds. It fails on code in viz's server, client,
// shared or scripts that asks a price vendor itself:
//   - an FMP address in a file not listed below with what it reads (each one says why it isn't a second price source);
//   - an FMP price endpoint (historical prices, charts, quotes, dividends) outside the one file allowed it;
//   - another price vendor's address. Yahoo has its own test (no-yahoo).
// Not banned, and why: a workbook ticker file's close (a name rebuilt on the store's bars holds the store's close; a
// held one is the workbook's by your decision in Data Management, step 6), and /api/intraday (the store's hourly bars
// since step 7 part 3b).
// npx tsx --tsconfig tsconfig.json --test scripts/one-source.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FMP = /financialmodelingprep\.com/;
/** FMP's price endpoints: daily and intraday history, quotes, dividends. */
const FMP_PRICES = /historical-price|historical-chart|\/quote\b|\/quote\/|batch-quote|quote-short|\/dividends\b|stock_dividend|\/stable\/eod/;
/** Other price vendors' addresses. */
const OTHER_VENDORS = /stooq\.|alphavantage\.co|api\.polygon\.io|polygon\.io\/v|tiingo\.com|twelvedata\.com|marketstack\.com|iexcloud\.io|eodhistoricaldata\.com|eodhd\.com|api\.nasdaq\.com|marketwatch\.com|query[12]\.finance/i;

/** Every file allowed to name FMP: what it reads, and the price endpoint it may call (null: none). */
const FMP_FILES: Record<string, { reads: string; prices: RegExp | null }> = {
  "server/bars/quotes.ts": {
    reads: "live quotes for the names the copy holds: the session in progress, which the store keeps no bar of until it closes",
    prices: /\/api\/v3\/quote\//,
  },
  "server/bars/search.ts": { reads: "search: names, symbols and ISINs for the names the copy doesn't hold", prices: null },
  "server/dividendHistory.ts": {
    reads: "the ex-dividend calendar for Charts' markers (declared future dividends and FMP's frequency label, which the copy lacks); it adjusts no price",
    prices: /\/stable\/dividends\?/,
  },
  "server/earningsHistory.ts": { reads: "earnings dates and results", prices: null },
  "server/earningsLast.ts": { reads: "each name's latest earnings report (the fiscal-year roll)", prices: null },
  "server/routes.ts": { reads: "the earnings calendar", prices: null },
  "server/marketCaps.ts": { reads: "market capitalisation for cap-weighted baskets (the workbook has no share count)", prices: null },
  "server/marketHolidays.ts": { reads: "exchange holidays", prices: null },
  // Tests: a mocked fetch, or a check that nothing else is asked.
  "scripts/auth.test.ts": { reads: "a test: the login's fetch guard on an outside address", prices: null },
  "scripts/no-yahoo.test.ts": { reads: "a test: search's FMP hits", prices: null },
};

function codeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "gen") walk(p); continue; }
      if (/\.(ts|tsx|mts|mjs|js|cjs|py)$/.test(e.name)) out.push(path.relative(".", p).replace(/\\/g, "/"));
    }
  };
  for (const dir of ["server", "client/src", "shared", "scripts"]) walk(dir);
  return out;
}

const files = codeFiles();
const text = (f: string) => fs.readFileSync(f, "utf8");

test("an FMP address only in the files listed with what they read", () => {
  const found = files.filter((f) => FMP.test(text(f)));
  assert.deepEqual(found.filter((f) => !FMP_FILES[f]), [], "an FMP call that isn't listed: read prices from the copy of the store (server/bars)");
  // A listed file that no longer names FMP comes off the list.
  assert.deepEqual(Object.keys(FMP_FILES).filter((f) => !found.includes(f)), [], "listed, but it names no FMP address now");
});

test("FMP's price endpoints only where listed: live quotes and the ex-dividend calendar", () => {
  const bad: string[] = [];
  for (const f of files) {
    if (f === "scripts/one-source.test.ts") continue;
    const src = text(f);
    // Every FMP address in the file, up to its query or quote mark.
    for (const m of src.matchAll(/financialmodelingprep\.com[^\s"'`)]*/g)) {
      const url = m[0];
      if (!FMP_PRICES.test(url)) continue;
      const allowed = FMP_FILES[f]?.prices;
      if (!allowed || !allowed.test(url)) bad.push(`${f}: ${url}`);
    }
  }
  assert.deepEqual(bad, [], "an FMP price endpoint: prices come from the copy of the store");
});

test("no other price vendor", () => {
  const self = "scripts/one-source.test.ts";
  assert.deepEqual(files.filter((f) => f !== self && OTHER_VENDORS.test(text(f))), []);
});

test("yield correlation reads the copy of the store, not FMP's prices (step 8 part 4)", () => {
  const src = text("server/yieldCorr.ts");
  assert.doesNotMatch(src, /financialmodelingprep|historical-price|https\.get|httpsGet/);
  assert.match(src, /fetchYahooPrices\(ticker\)/);
});
