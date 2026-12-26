// Ported from stockalert/apps/ui/web/lib/alert-filters.ts (the Next UI, deleted in P8 Step 5).
/**
 * Shared alert-filter model used by both /alerts and /alerts/delete.
 *
 * The two pages render the same filter sidebar (components/alert-filters) and
 * map their filter state to the server the same way. Keeping the type, the
 * defaults, the option lists and the server/client mappers here means a filter
 * added for one page is automatically available (and consistently applied) on
 * the other.
 */
import type { SearchAlertsFilters } from "@/stock-alerts/actions/alert-actions";
import type {
  StockDatabaseFiltersState,
} from "@/stock-alerts/app/database/stock/_components/types";

export type AlertFiltersState = StockDatabaseFiltersState & {
  /** Ticker / company text search (server `search`). */
  searchText: string;
  /** Alert-name text search. */
  nameSearch: string;
  /** Condition-type token, e.g. "rsi(". "" = all condition types. */
  conditionType: string;
  /** Free-form condition search over the conditions JSON. */
  conditionSearch: string;
  timeframes: string[];
  /** "All" | "Never" | "Today" | "This Week" | "This Month" | "This Year". */
  triggeredFilter: string;
  /** Portfolio id whose holdings the results are limited to. "" = all. */
  portfolioId: string;
  /** "All" | "Running" | "Paused". A filter state saved before the pause has none: read as "All". */
  pausedFilter?: string;
};

export const defaultAlertFilters: AlertFiltersState = {
  countries: [],
  exchanges: [],
  assetType: "All",
  economies: [],
  sectors: [],
  subsectors: [],
  industryGroups: [],
  industries: [],
  subindustries: [],
  issuers: [],
  assetClasses: [],
  focuses: [],
  niches: [],
  searchText: "",
  nameSearch: "",
  conditionType: "",
  conditionSearch: "",
  timeframes: [],
  triggeredFilter: "All",
  portfolioId: "",
  pausedFilter: "All",
};

/** The alert's state filter: every alert, the ones being checked, or the paused ones. */
export const PAUSED_FILTER_OPTIONS = ["All", "Running", "Paused"] as const;
/** The server's word for a state filter (alert-actions `pausedFilter`), undefined for every alert. */
export const pausedFilterWord = (v: string | undefined): "paused" | "running" | undefined =>
  v === "Paused" ? "paused" : v === "Running" ? "running" : undefined;

export const TIMEFRAME_OPTIONS = [
  { value: "1h", label: "Hourly" },
  { value: "1d", label: "Daily" },
  { value: "1wk", label: "Weekly" },
  { value: "1mo", label: "Monthly" },
] as const;

export const TRIGGERED_FILTER_OPTIONS = [
  "All",
  "Never",
  "Today",
  "This Week",
  "This Month",
  "This Year",
] as const;

// ─── Condition-type catalog ────────────────────────────────────────────────────
//
// Each option's `token` is a substring that reliably appears in the serialized
// condition expressions for that indicator (matched case-insensitively against
// the conditions JSON by the server's `condition_search`). Tokens are taken from
// the expression serializer in app/alerts/add/_components/types.ts, so picking
// "Bollinger Bands" actually matches `bbands(...)` — unlike the old hardcoded
// "BB" label, which matched nothing.

export type ConditionTypeOption = { label: string; token: string };
export type ConditionTypeGroup = { label: string; options: ConditionTypeOption[] };

export const CONDITION_TYPE_GROUPS: ConditionTypeGroup[] = [
  {
    label: "Price",
    options: [
      { label: "Price above", token: "price_above" },
      { label: "Price below", token: "price_below" },
      { label: "Close", token: "close[" },
      { label: "Open", token: "open[" },
      { label: "High", token: "high[" },
      { label: "Low", token: "low[" },
    ],
  },
  {
    label: "Moving averages",
    options: [
      { label: "SMA", token: "sma(" },
      { label: "EMA", token: "ema(" },
      { label: "WMA", token: "wma(" },
      { label: "HMA", token: "hma(" },
      { label: "DEMA", token: "dema(" },
      { label: "TEMA", token: "tema(" },
      { label: "KAMA", token: "kama(" },
      { label: "FRAMA", token: "frama(" },
      { label: "VWMA", token: "vwma(" },
      { label: "MA slope & curvature", token: "ma_slope_curve" },
    ],
  },
  {
    label: "Momentum / oscillators",
    options: [
      { label: "RSI", token: "rsi(" },
      { label: "MACD", token: "macd" },
      { label: "Williams %R", token: "willr(" },
      { label: "CCI", token: "cci(" },
      { label: "ROC", token: "roc(" },
      { label: "EWO", token: "ewo(" },
      { label: "HARSI", token: "harsi" },
      { label: "OBV-MACD", token: "obv_macd" },
      { label: "Kalman ROC Stochastic (SROCST)", token: "kalman_roc_stoch" },
    ],
  },
  {
    label: "Volatility / bands",
    options: [
      { label: "Bollinger Bands", token: "bbands(" },
      { label: "ATR", token: "atr(" },
      { label: "Donchian", token: "donchian_" },
    ],
  },
  {
    label: "Trend",
    options: [
      { label: "SuperTrend", token: "supertrend" },
      { label: "Trend Magic", token: "trend_magic" },
      { label: "Parabolic SAR", token: "sar(" },
      { label: "Ichimoku", token: "ichimoku" },
      { label: "Pivot support/resistance", token: "pivot_sr" },
      { label: "Kalman filter", token: "kalman(" },
    ],
  },
];

/** Human-readable label for a stored condition-type token ("" = all). */
export function conditionTypeLabel(token: string): string {
  if (!token) return "All conditions";
  for (const group of CONDITION_TYPE_GROUPS) {
    for (const opt of group.options) {
      if (opt.token === token) return opt.label;
    }
  }
  return token;
}

// ─── Condition-expression extraction & indicator detection ─────────────────────

/**
 * Pull the individual condition-expression strings out of an alert's `conditions`
 * value, which the backend has serialized in one of a few shapes:
 *   - an array of `{ conditions: string | string[] }` blocks,
 *   - an object with a top-level `conditions` array, or
 *   - an object keyed `condition_1`, `condition_2`, … each with a `conditions`
 *     string/array.
 * Returns the flattened, trimmed, non-empty expression strings (not deduped).
 */
export function getConditionStrings(conditions: unknown): string[] {
  if (conditions == null) return [];
  const out: string[] = [];

  const pushValue = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const x of v) {
        const s = String(x).trim();
        if (s) out.push(s);
      }
    } else if (v != null) {
      const s = String(v).trim();
      if (s) out.push(s);
    }
  };

  if (Array.isArray(conditions)) {
    for (const c of conditions) {
      if (c && typeof c === "object" && "conditions" in c) {
        pushValue((c as { conditions: unknown }).conditions);
      }
    }
    return out;
  }

  if (typeof conditions === "object") {
    const obj = conditions as Record<string, unknown>;
    if (Array.isArray(obj.conditions)) {
      for (const x of obj.conditions as unknown[]) {
        if (x && typeof x === "object" && "conditions" in x) {
          pushValue((x as { conditions: unknown }).conditions);
        } else {
          pushValue(x);
        }
      }
      return out;
    }
    for (const key of Object.keys(obj)) {
      const block = obj[key];
      if (block && typeof block === "object" && "conditions" in block) {
        pushValue((block as { conditions: unknown }).conditions);
      }
    }
  }

  return out;
}

export type DetectedIndicator = { key: string; label: string };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Classify a single condition expression under the indicator it references, so
 * conditions can be grouped in the filter UI. Matches the curated
 * CONDITION_TYPE_GROUPS tokens at a word boundary (so `dema(` isn't mistaken for
 * `ema(`), and falls back to the leading function name when nothing matches.
 */
export function detectIndicator(expression: string): DetectedIndicator {
  const expr = expression.toLowerCase();
  for (const group of CONDITION_TYPE_GROUPS) {
    for (const opt of group.options) {
      const token = opt.token.toLowerCase();
      const re = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(token)}`);
      if (re.test(expr)) {
        return { key: opt.token, label: opt.label };
      }
    }
  }
  const fn = expression.match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
  if (fn) {
    return { key: fn[1].toLowerCase(), label: fn[1].toUpperCase() };
  }
  return { key: "__other__", label: "Other" };
}

/** A distinct condition expression found across live alerts, for the filter dropdown. */
export type ConditionOption = {
  /** The exact condition expression string (used as the conditionSearch value). */
  expression: string;
  /** Indicator group key this expression classifies under. */
  indicatorKey: string;
  /** Human-readable indicator group label. */
  indicatorLabel: string;
  /** How many alerts contain this exact expression. */
  count: number;
};

// ─── Server / client filter mapping ────────────────────────────────────────────

const EMPTY_PORTFOLIO_SENTINEL = "__empty_portfolio__";

/** The zone to send with a "last triggered" filter: none for the ones that don't count days. */
export const triggeredTimeZone = (filter: string, timeZone?: string): string | undefined =>
  filter === "All" || filter === "Never" ? undefined : timeZone;

/**
 * Build the server-side filter object from the full filter state.
 *
 * `portfolioTickers` is the resolved holdings list for `filters.portfolioId`
 * (the caller resolves it against the portfolios query). When a portfolio is
 * selected but has no holdings we send a sentinel ticker so the result set is
 * empty rather than silently unfiltered.
 *
 * `tz` is the zone whose days "Today", "This Week", … count in. It is sent
 * only with those, so a change of zone reloads nothing else.
 */
export function toServerFilters(
  filters: AlertFiltersState,
  portfolioTickers?: string[],
  tz?: string
): SearchAlertsFilters {
  // Prefer the more specific value: a picked/typed condition (`conditionSearch`,
  // an exact expression or free text — which already contains the indicator)
  // over the broader indicator token (`conditionType`). When both are set the
  // server gets the specific one and the indicator is re-checked client-side
  // (see needsClientFiltering / applyClientFilters).
  const conditionSearch =
    filters.conditionSearch.trim() || filters.conditionType || undefined;

  const search = filters.searchText.trim() || filters.nameSearch.trim() || undefined;

  const list = (values: string[]) => (values.length > 0 ? values : undefined);
  const timeZone = triggeredTimeZone(filters.triggeredFilter, tz);

  let tickers: string[] | undefined;
  if (filters.portfolioId) {
    tickers =
      portfolioTickers && portfolioTickers.length > 0
        ? portfolioTickers
        : [EMPTY_PORTFOLIO_SENTINEL];
  }

  return {
    search,
    exchanges: list(filters.exchanges),
    timeframes: list(filters.timeframes),
    countries: list(filters.countries),
    triggeredFilter:
      filters.triggeredFilter !== "All" ? filters.triggeredFilter : undefined,
    timeZone,
    conditionSearch,
    tickers,
    pausedFilter: pausedFilterWord(filters.pausedFilter),
    // The sidebar labels are plural ("Stocks"/"ETFs") but stock_metadata.asset_type
    // stores the singular form ("Stock"/"ETF") and the server matches it literally
    // (m.asset_type = ANY(...)), so map to singular or the filter matches nothing.
    assetTypes:
      filters.assetType === "Stocks"
        ? ["Stock"]
        : filters.assetType === "ETFs"
          ? ["ETF"]
          : filters.assetType === "Futures"
            ? ["Future"]
            : undefined,
    economies: list(filters.economies),
    sectors: list(filters.sectors),
    subsectors: list(filters.subsectors),
    industryGroups: list(filters.industryGroups),
    industries: list(filters.industries),
    subindustries: list(filters.subindustries),
    etfIssuers: list(filters.issuers),
    assetClasses: list(filters.assetClasses),
    etfFocuses: list(filters.focuses),
    etfNiches: list(filters.niches),
  };
}

/**
 * True when the visible result set can't be produced by the server request
 * shape alone, so every match has to be fetched (streamed) and filtered in the
 * browser. Only the two residual text cases the request shape can't express:
 * `nameSearch` alongside `searchText` (only one becomes the server `search`
 * term) and `conditionSearch` alongside a `conditionType` (only one becomes the
 * server `conditionSearch`).
 */
export function needsClientFiltering(filters: AlertFiltersState): boolean {
  if (filters.nameSearch.trim() && filters.searchText.trim()) return true;
  if (filters.conditionType && filters.conditionSearch.trim()) return true;
  return false;
}

function extractConditionText(conditions: unknown): string {
  // Use the shared extractor, which handles ALL three serialized shapes
  // (array-of-blocks, top-level `conditions` array, and the `condition_1`-keyed
  // object that buildConditionsStruct actually produces). The previous
  // array-only version silently returned "" for real alerts, so combined
  // condition filtering matched nothing.
  return getConditionStrings(conditions).join(" | ");
}

/**
 * Residual text filters the request shape can't express server-side. Applied to
 * the streamed set when needsClientFiltering() is true.
 */
export function applyClientFilters<T extends { name: string; conditions?: unknown }>(
  alerts: T[],
  filters: AlertFiltersState
): T[] {
  let result = alerts;

  const nameQ = filters.nameSearch.trim().toLowerCase();
  const searchQ = filters.searchText.trim();
  if (nameQ && searchQ) {
    result = result.filter((a) => a.name.toLowerCase().includes(nameQ));
  }

  const condQ = filters.conditionSearch.trim().toLowerCase();
  if (filters.conditionType && condQ) {
    // Server matched the specific condition text; re-require the chosen
    // indicator token too, so "indicator = RSI AND text contains 30" holds.
    const token = filters.conditionType.toLowerCase();
    result = result.filter((a) => {
      const text = extractConditionText(a.conditions).toLowerCase();
      return text.includes(token) && text.includes(condQ);
    });
  }

  return result;
}

/** Count of active (non-default) filters, for a summary chip / badge. */
export function countActiveFilters(filters: AlertFiltersState): number {
  let n = 0;
  if (filters.searchText.trim()) n++;
  if (filters.nameSearch.trim()) n++;
  if (filters.conditionType) n++;
  if (filters.conditionSearch.trim()) n++;
  if (filters.timeframes.length) n++;
  if (filters.triggeredFilter !== "All") n++;
  if (filters.portfolioId) n++;
  if (pausedFilterWord(filters.pausedFilter)) n++;
  if (filters.countries.length) n++;
  if (filters.exchanges.length) n++;
  if (filters.assetType !== "All") n++;
  for (const arr of [
    filters.economies,
    filters.sectors,
    filters.subsectors,
    filters.industryGroups,
    filters.industries,
    filters.subindustries,
    filters.issuers,
    filters.assetClasses,
    filters.focuses,
    filters.niches,
  ]) {
    if (arr.length) n++;
  }
  return n;
}
