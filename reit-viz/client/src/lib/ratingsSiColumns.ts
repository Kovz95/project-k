// Ratings and Short Interest main-table column catalogs
// (docs/plain-english-headers-plan.md §D12). ONE set of headers, filter labels and
// hover definitions for pages/Ratings.tsx and pages/ShortInterest.tsx, also used by
// the filter columns in lib/ratingsEngine.ts / lib/shortInterestEngine.ts (which the
// nightly alerts share, so alert descriptions read the same words).
// Keys are the persisted sort / filter keys (`ratings`, `short-interest`, workspace
// sortKey) and never change. The SI key `delta1W` means "since the last report";
// it is only a key. CSV policy (§1.5): the CSV exports keep their own headers.
// Pure data (no React): the server alert bundle imports this through the engines.
import type { ColumnDef } from "./columns/types";
import { catalogIndex, headerOf, filterLabelOf, helpOf } from "./columns/types";
import type { Hint } from "./hints/types";

const RATINGS_DEFS: ColumnDef<void>[] = [
  { key: "ticker", header: "Ticker", help: { does: "The name. Click a row to expand its ratings history; the chart button opens it on Charts." } },
  { key: "name", header: "Name", help: { does: "Company name." } },
  { key: "group", header: "Group", help: { does: "The name's classification at the grouping level chosen above." } },
  { key: "distribution", header: "Rating mix (Buy / Hold / Sell)", help: { does: "Bar of the analysts' current Buy, Hold and Sell ratings as a share of all ratings. Hover a segment for its %." } },
  { key: "trend", header: "Buy% trend (1Y)", help: { does: "Sparkline of Buy% over the trailing year (one point per week)." } },
  { key: "buyPct", unit: "%", header: "Buy%", help: { does: "Buy ratings ÷ all ratings (Buy + Hold + Sell), in %.", read: "Cell colour is relative to the sub-industry median." } },
  { key: "buyD1M", unit: "pp", header: "Buy% chg 1M (pp)", help: { does: "Buy% now minus Buy% 21 trading days ago, in percentage points." } },
  { key: "buyD3M", unit: "pp", header: "Buy% chg 3M (pp)", help: { does: "Buy% now minus Buy% 63 trading days ago, in percentage points." } },
  { key: "pctile2Y", unit: "0–100", header: "Buy% vs own 2Y (%ile)",
    help: { does: "Where today's Buy% sits in the name's own trailing 2-year history (504 trading days): 100 = the most bullish it has been, 0 = the least.", read: "Blank with under 60 days of history or when coverage stopped updating." } },
  { key: "exSub", unit: "pp", header: "Buy% vs sub-industry (pp)",
    help: { does: "Buy% minus the median Buy% of the name's sub-industry peers (the name itself excluded), in percentage points.", read: "Blank when fewer than 2 peers have ratings." } },
  { key: "holdPct", unit: "%", header: "Hold%", help: { does: "Hold ratings ÷ all ratings, in %." } },
  { key: "sellPct", unit: "%", header: "Sell%", help: { does: "Sell ratings ÷ all ratings, in %. No Sell series = no analyst rates it Sell, counted as 0." } },
  { key: "totalCount", header: "Analysts", help: { does: "Number of analyst ratings today (Buy + Hold + Sell)." } },
  { key: "anD3M", header: "Analyst chg 3M", help: { does: "Change in the number of analyst ratings over the last 63 trading days.", read: "Positive = coverage was added." } },
  { key: "bullPct", unit: "%", header: "Bullish % (stored)",
    help: { does: "The stored Bull% series: Buy ÷ total ratings (falls back to Buy% from the counts when the series is missing).", note: "Nearly the same number as Buy%; small gaps come from the stored series' own timing." } },
  { key: "bearPct", unit: "%", header: "Bearish % (stored)",
    help: { does: "The stored Bear% series: (Hold + Sell) ÷ total ratings (falls back to the counts when the series is missing).", note: "Nearly the same as Hold% + Sell%." } },
];

const SI_DEFS: ColumnDef<void>[] = [
  { key: "ticker", header: "Ticker", help: { does: "The name. Click a row to open it on Charts with its short interest." } },
  { key: "name", header: "Name", help: { does: "Company name." } },
  { key: "siPct", unit: "%", header: "SI %",
    help: { does: "Latest short interest reading, in %. Workbook source: the uploaded workbook's Short Interest% series (vendor's % of float). FINRA source: FINRA shares short ÷ shares outstanding (FMP market cap ÷ close on the settlement date).",
      note: "FINRA reports are dated 9 business days after settlement (when they are published), so the table never uses a number before it was public." } },
  { key: "pctile3Y", unit: "0–100", header: "SI vs own 3Y (%ile)",
    help: { does: "Where today's SI sits in the name's own trailing 3-year history (756 trading days): 100 = the most shorted it has been, 0 = the least.", read: "Ties (SI is held flat between reports) count half, so a flat series reads ~50." } },
  { key: "z3Y", unit: "σ", header: "SI z (3Y)", help: { does: "Today's SI in standard deviations from its own trailing 3-year mean.", read: "Above +2 = unusually crowded for this name." } },
  { key: "exSub", unit: "pp", header: "SI vs sub-industry (pp)", help: { does: "SI minus the median SI of the name's sub-industry peers (the name itself excluded), in percentage points: crowding relative to peers.", read: "Blank when fewer than 2 peers report SI." } },
  { key: "trend", header: "SI trend (1Y)", help: { does: "Sparkline of SI over the trailing year (one point per week)." } },
  { key: "delta1W", unit: "pp", header: "SI chg last report (pp)",
    help: { does: "Change in SI vs the prior exchange report, in percentage points.", read: "SI is reported twice a month (the 15th and month-end)." } },
  { key: "delta1M", unit: "pp", header: "SI chg 1M (pp)", help: { does: "Change in SI over the last 2 exchange reports (~1 month), in percentage points." } },
  { key: "delta3M", unit: "pp", header: "SI chg 3M (pp)", help: { does: "Change in SI over the last 6 exchange reports (~3 months), in percentage points." } },
  { key: "delta6M", unit: "pp", header: "SI chg 6M (pp)", help: { does: "Change in SI over the last 12 exchange reports (~6 months), in percentage points." } },
  // FINRA source only
  { key: "dtc", unit: "days", header: "Days to cover", help: { does: "FINRA days to cover: shares short ÷ average daily volume over the report period.", read: "Higher = shorts need longer to buy back; above ~7 is crowded for a REIT. FINRA source only." } },
  { key: "sharesShort", header: "Shares short", help: { does: "FINRA's reported short position, in shares, at the latest settlement date. FINRA source only." } },
];

export const RATINGS_COLS = catalogIndex(RATINGS_DEFS);
export const SI_COLS = catalogIndex(SI_DEFS);

type Head = { label: string; filterLabel: string; hint: Hint; hintId: string };
const head = (cat: Record<string, ColumnDef<void>>, prefix: string, key: string): Head => {
  const def = cat[key];
  if (!def) throw new Error(`ratingsSiColumns: unknown ${prefix} key ${key}`);
  return { label: headerOf(def, undefined), filterLabel: filterLabelOf(def, undefined), hint: helpOf(def, undefined), hintId: `col-${prefix}-${key}` };
};
/** Header text, filter label and hover hint for one Ratings column. */
export const ratingsHead = (key: string): Head => head(RATINGS_COLS, "ratings", key);
/** Header text, filter label and hover hint for one Short Interest column. */
export const siHead = (key: string): Head => head(SI_COLS, "si", key);
