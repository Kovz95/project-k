// Universe › Workbook and Universe › Global: fixed column headers + hover definitions
// (docs/plain-english-headers-plan.md §C15, §C16). Keys are the persisted sort /
// `universe` / `global-universe` filter keys — never derived from the header text.
// Classification columns keep their taxonomy labels; CSV exports keep their raw keys.
import type { Hint } from "@/lib/hints/types";

export interface UniColDef { label: string; hint: Hint }

/** "Last report" — shared by Workbook and Global. */
export const LAST_REPORT_COL: UniColDef = {
  label: "Last report",
  hint: {
    does: "The latest actual earnings report: the quarter it covered and the date it came out (FMP earnings calendar, refreshed server-side every 6h).",
    read: "Hover a cell for EPS / revenue vs estimate and whether the uploaded fundamentals have caught up (amber dot = they are behind).",
    note: "The quarter is the calendar quarter unless uploaded fundamentals supply the fiscal one.",
  },
};

/** Universe › Workbook fixed columns. */
export const UNIVERSE_COLS = {
  advUsd: {
    label: "$ ADV 90d",
    hint: {
      does: "Average daily $ volume (close × volume) over the last 90 days, from the alert price store's daily bars.",
      read: "Italic \"~\" = the static Global-dataset estimate (live figure still loading or unavailable).",
      note: "The $ ADV filter above targets this column when its 90d toggle is selected.",
    },
  },
  advUsd30: {
    label: "$ ADV 30d",
    hint: {
      does: "Average daily $ volume (close × volume) over the last 30 days, from the alert price store's daily bars.",
      read: "Live values only (no static fallback); — = no live data.",
    },
  },
  reported: LAST_REPORT_COL,
} satisfies Record<string, UniColDef>;

/** Universe › Workbook "Group by" (docs/universe-group-by-plan.md). */
export const UNIVERSE_GROUP_BY: Hint = {
  does: "Groups the table by a classification level. With Nested on, it groups by every level from the top down to the one picked, so the last level shows all of them. With Nested off, it groups by that level only.",
  read: "Click a group's header to fold or open it. Each header shows how many names it holds and their total $ ADV. A group with only one group inside shares its header with it (\"Finance › Real Estate › …\").",
  note: "Sorting and column filters still apply inside each group. Sorting by a $ ADV column also orders the groups by their total.",
};

/** Universe › Global "Group by" (docs/universe-group-by-plan.md §12). */
export const GLOBAL_GROUP_BY: Hint = {
  does: "Groups the whole filtered list by a classification level. With Nested on, it groups by every level from the top down to the one picked, so the last level shows all of them. With Nested off, it groups by that level only.",
  read: "Click a group's header to fold or open it. Each header shows how many names it holds and their total market cap, sales and $ ADV. A group with only one group inside shares its header with it.",
  note: "Sorting and column filters still apply inside each group. Sorting by Mkt Cap, Sales or $ ADV also orders the groups by their total. Pages count header lines too; a group that runs onto the next page repeats its header there, marked continued.",
};

/** Universe › Baskets "Group by" (docs/universe-group-by-plan.md §13). */
export const BASKETS_GROUP_BY: Hint = {
  does: "Groups the members of every basket by a classification level, inside each basket you open. With Nested on, it groups by every level from the top down to the one picked. With Nested off, it groups by that level only.",
  read: "Click a group's header to fold or open it, in that basket only. Each header shows how many members it holds and, in an equal- or custom-weighted basket, their share of the basket's weight. A group with only one group inside shares its header with it. A member found in neither universe goes under —.",
  note: "Market-cap, inverse-vol and price weights move with the data, so those baskets' headers show counts only; the Σ inspector shows those weights.",
};

/** Universe › Global fixed columns (classification columns use the taxonomy labels). */
export const GLOBAL_COLS = {
  ticker: { label: "Ticker", hint: { does: "Bloomberg / FactSet ticker; click the chart icon to open it in Charts." } },
  name: { label: "Name", hint: { does: "Company name." } },
  nation: { label: "Nation", hint: { does: "Country of the listing (FactSet)." } },
  exchange: { label: "Exchange", hint: { does: "Listing exchange (FactSet)." } },
  price: {
    label: "Price (USD)",
    hint: {
      does: "Last close in the static Global snapshot, in US dollars.",
      note: "Checked 2026-11-16: non-US names carry USD-level prices and $ ADV = Price × Avg daily vol. Not live — refreshed when the snapshot is rebuilt.",
    },
  },
  marketCapMM: { label: "Mkt Cap", hint: { does: "Market capitalisation in USD from the static snapshot (shown as …M / …B)." } },
  salesMM: {
    label: "Sales ($M)",
    hint: {
      does: "Revenue in $ millions from the static snapshot (shown as …M / …B).",
      note: "The source column doesn't state the period; it is most likely the last twelve months.",
    },
  },
  adv: {
    label: "Avg daily vol (M shares)",
    hint: {
      does: "Average daily trading volume, in millions of shares, from the static snapshot.",
      note: "The source column (\"Average Daily Volume\") doesn't state its window.",
    },
  },
  dollarVolMM: {
    label: "$ ADV ($M)",
    hint: {
      does: "Average daily $ volume = Price × Avg daily vol, from the static snapshot.",
      read: "A frozen snapshot, unlike the alert price store's $ ADV on Universe › Workbook and Liquidity Capacity.",
    },
  },
  peFy2: { label: "P/E FY2", hint: { does: "Price ÷ consensus EPS for fiscal year 2 (the year after the current one), from the static snapshot." } },
  nextEarnings: {
    label: "Next earnings",
    hint: {
      does: "Next earnings date from FMP's forward calendar.",
      read: "✓ = confirmed by the company; italic \"est\" = FMP's projected date, not yet confirmed.",
    },
  },
  earnDays: {
    label: "Days to earnings",
    hint: { does: "Calendar days until the next earnings date.", read: "Red = within 2 days, amber = within 7." },
  },
  reported: LAST_REPORT_COL,
} satisfies Record<string, UniColDef>;
