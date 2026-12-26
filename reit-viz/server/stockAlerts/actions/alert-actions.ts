// Ported from stockalert/apps/ui/web/actions/alert-actions.ts (the Next UI, deleted in P8 Step 5).
import { ClientError, Status } from "nice-grpc-common";
import { alertClient } from "../channel";
import {
  getConditionStrings,
  detectIndicator,
  type ConditionOption,
} from "@/stock-alerts/lib/alert-filters";
import type { AlertSort } from "@/stock-alerts/lib/alert-sort";
import type {
  Alert as AlertProto,
  CreateAlertRequest,
  UpdateAlertRequest,
} from "../gen/alert/v1/alert";
export type AlertData = {
  alertId: string;
  name: string;
  stockName: string;
  ticker: string;
  ticker1: string;
  ticker2: string;
  combinationLogic: string;
  action: string;
  timeframe: string;
  exchange: string;
  country: string;
  ratio: string;
  isRatio: boolean;
  lastTriggered: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Optional; used by Alert History for condition filter/display */
  conditions?: unknown;
  /** Advanced params, surfaced so an edit can pass them back unchanged. */
  multiTimeframeParams?: unknown;
  mixedTimeframeParams?: unknown;
  rawPayload?: unknown;
  /** Alert-once mode: fires only on the bar the conditions become true. */
  triggerOnChange: boolean;
  /** Paused: kept, and not checked until it is resumed (setAlertsPaused). */
  paused: boolean;
  /** An hourly alert may fire again within the day: once a bar, not once a day (alerts.repeat_within_day). */
  repeatWithinDay: boolean;
};

function toAlertData(alert: AlertProto): AlertData {
  return {
    alertId: alert.alertId,
    name: alert.name,
    stockName: alert.stockName,
    ticker: alert.ticker,
    ticker1: alert.ticker1,
    ticker2: alert.ticker2,
    combinationLogic: alert.combinationLogic,
    action: alert.action,
    timeframe: alert.timeframe,
    exchange: alert.exchange,
    country: alert.country,
    ratio: alert.ratio,
    isRatio: alert.isRatio,
    lastTriggered: alert.lastTriggered?.toISOString() ?? null,
    createdAt: alert.createdAt?.toISOString() ?? null,
    updatedAt: alert.updatedAt?.toISOString() ?? null,
    conditions: alert.conditions,
    multiTimeframeParams: alert.multiTimeframeParams,
    mixedTimeframeParams: alert.mixedTimeframeParams,
    rawPayload: alert.rawPayload,
    triggerOnChange: alert.triggerOnChange,
    paused: alert.paused,
    repeatWithinDay: alert.repeatWithinDay,
  };
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export type ListAlertsResult = {
  alerts: AlertData[];
  totalCount: number;
  hasNextPage: boolean;
};

export type TopTriggeredAlertsResult = ListAlertsResult & {
  /** alertId -> number of times triggered (in the requested window). */
  triggerCountByAlertId: Record<string, number>;
};

export async function listAlertsPaginated(
  page: number = 1,
  pageSize: number = DEFAULT_PAGE_SIZE
): Promise<ListAlertsResult> {
  const size = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);
  const pageNum = Math.max(1, page);
  const response = await alertClient.listAlerts({
    pageSize: size,
    page: pageNum,
  });
  return {
    alerts: response.alerts.map(toAlertData),
    totalCount: response.totalCount,
    hasNextPage: response.hasNextPage,
  };
}

/** Top N alerts by count of alert_triggered = true in alert_audits (single query, only existing alerts). */
export async function getTopTriggeredAlerts(
  days: number = 30,
  limit: number = 10
): Promise<TopTriggeredAlertsResult> {
  const response = await alertClient.getTopTriggeredAlerts({
    days: Math.min(90, Math.max(1, days)),
    limit: Math.min(50, Math.max(1, limit)),
  });
  const items = response.alerts ?? [];
  const alerts = items.map((item) => toAlertData(item.alert!)).filter(Boolean);
  const triggerCountByAlertId: Record<string, number> = {};
  for (const item of items) {
    if (item.alert?.alertId != null) {
      triggerCountByAlertId[item.alert.alertId] = Number(item.triggerCount ?? 0);
    }
  }
  const totalCount = response.totalCount ?? 0;
  return {
    alerts,
    totalCount,
    hasNextPage: alerts.length < totalCount,
    triggerCountByAlertId,
  };
}

/** Fetch all alerts (multiple pages); used by Alert History browse tab. */
export async function listAllAlertsForHistory(): Promise<AlertData[]> {
  const all: AlertData[] = [];
  let page = 1;
  while (true) {
    const result = await listAlertsPaginated(page, MAX_PAGE_SIZE);
    all.push(...result.alerts);
    if (!result.hasNextPage || result.alerts.length === 0) break;
    page++;
  }
  return all;
}

export type SearchAlertsFilters = {
  search?: string;
  exchanges?: string[];
  timeframes?: string[];
  countries?: string[];
  triggeredFilter?: string;
  /** Zone whose calendar days `triggeredFilter` counts in (UTC without one). */
  timeZone?: string;
  conditionSearch?: string;
  // Market-data filters, resolved server-side against stock_metadata.
  assetTypes?: string[];
  economies?: string[];
  sectors?: string[];
  subsectors?: string[];
  industryGroups?: string[];
  industries?: string[];
  subindustries?: string[];
  etfIssuers?: string[];
  assetClasses?: string[];
  etfFocuses?: string[];
  etfNiches?: string[];
  /** Restrict to alerts whose ticker is in this set (portfolio membership). */
  tickers?: string[];
  /** "paused" or "running"; anything else = both. */
  pausedFilter?: string;
};

const TRIGGERED_FILTER_MAP: Record<string, string> = {
  Never: "never",
  Today: "today",
  "This Week": "this_week",
  "This Month": "this_month",
  "This Year": "this_year",
};

/** Shared request fields for listAlerts / searchAlertsStream. */
function toFilterRequest(filters: SearchAlertsFilters) {
  return {
    search: filters.search || "",
    exchanges: filters.exchanges || [],
    timeframes: filters.timeframes || [],
    countries: filters.countries || [],
    triggeredFilter:
      TRIGGERED_FILTER_MAP[filters.triggeredFilter || ""] || filters.triggeredFilter || "",
    timeZone: filters.timeZone || "",
    conditionSearch: filters.conditionSearch || "",
    assetTypes: filters.assetTypes || [],
    economies: filters.economies || [],
    sectors: filters.sectors || [],
    subsectors: filters.subsectors || [],
    industryGroups: filters.industryGroups || [],
    industries: filters.industries || [],
    subindustries: filters.subindustries || [],
    etfIssuers: filters.etfIssuers || [],
    assetClasses: filters.assetClasses || [],
    etfFocuses: filters.etfFocuses || [],
    etfNiches: filters.etfNiches || [],
    tickers: filters.tickers || [],
    pausedFilter: filters.pausedFilter === "paused" || filters.pausedFilter === "running" ? filters.pausedFilter : "",
  };
}

/**
 * Server-side filtered + paginated alert search. `sort` orders every match
 * before paging; omitted or `by: ""` keeps the default (updated, newest first).
 */
export async function searchAlerts(
  filters: SearchAlertsFilters,
  page: number = 1,
  pageSize: number = DEFAULT_PAGE_SIZE,
  sort?: AlertSort
): Promise<ListAlertsResult> {
  const size = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);
  const pageNum = Math.max(1, page);

  const response = await alertClient.listAlerts({
    pageSize: size,
    page: pageNum,
    ...toFilterRequest(filters),
    sortBy: sort?.by ?? "",
    sortDesc: sort?.by ? sort.desc : false,
  });
  return {
    alerts: response.alerts.map(toAlertData),
    totalCount: response.totalCount,
    hasNextPage: response.hasNextPage,
  };
}

/** Server-streaming search: returns all matching alerts in one request (for "Select all filtered"). */
export async function searchAlertsStream(
  filters: SearchAlertsFilters
): Promise<AlertData[]> {
  const stream = alertClient.searchAlertsStream(toFilterRequest(filters));

  const all: AlertData[] = [];
  for await (const chunk of stream) {
    for (const alert of chunk.alerts) {
      all.push(toAlertData(alert));
    }
  }
  return all;
}

export async function getAlert(alertId: string): Promise<AlertData | null> {
  try {
    const response = await alertClient.getAlert({ alertId });
    return response.alert ? toAlertData(response.alert) : null;
  } catch (err) {
    if (err instanceof ClientError && err.code === Status.NOT_FOUND) {
      return null;
    }
    throw err;
  }
}

/**
 * Distinct condition expressions across every alert, grouped by the indicator
 * they reference. Powers the condition-search dropdown in the alert filters —
 * users pick a real condition instead of guessing the expression syntax.
 *
 * Streams all alerts server-side and returns only the deduped option list, so
 * the browser gets a small payload rather than every alert row. Sorted by
 * frequency (most-used conditions first), then alphabetically.
 */
export async function getDistinctAlertConditions(): Promise<ConditionOption[]> {
  const stream = alertClient.searchAlertsStream(toFilterRequest({}));

  const counts = new Map<string, number>();
  for await (const chunk of stream) {
    for (const alert of chunk.alerts) {
      for (const expr of getConditionStrings(alert.conditions)) {
        counts.set(expr, (counts.get(expr) ?? 0) + 1);
      }
    }
  }

  const options: ConditionOption[] = [];
  for (const [expression, count] of counts) {
    const { key, label } = detectIndicator(expression);
    options.push({ expression, indicatorKey: key, indicatorLabel: label, count });
  }

  options.sort(
    (a, b) => b.count - a.count || a.expression.localeCompare(b.expression)
  );
  return options;
}

export type CreateAlertInput = Partial<CreateAlertRequest> & {
  name: string;
  stockName: string;
  ticker: string;
  ticker1: string;
  ticker2: string;
  combinationLogic: string;
  action: string;
  timeframe: string;
  exchange: string;
  country: string;
  ratio: string;
  isRatio: boolean;
  /** Mixed-timeframe params (Spec 08). Forwarded directly to gRPC CreateAlert. */
  mixedTimeframeParams?: unknown;
};

export async function createAlert(data: CreateAlertInput): Promise<AlertData | null> {
  const response = await alertClient.createAlert(data as CreateAlertRequest);
  return response.alert ? toAlertData(response.alert) : null;
}

/** The server's own message for a rejected create (e.g. "XYZ is not in the stock database…"). */
function createErrorMessage(e: unknown): string {
  if (e instanceof ClientError) return e.details;
  return e instanceof Error ? e.message : String(e);
}

export type CreateAlertResult = { alert: AlertData | null; error: string | null };

/**
 * createAlert for client callers. Next.js strips the message from errors a
 * Server Action throws in production builds, so a rejection (such as a ticker
 * that isn't in the stock database) is returned as `error` instead. The
 * useCreateAlert hook rethrows it client-side, where the message survives.
 */
export async function createAlertWithResult(data: CreateAlertInput): Promise<CreateAlertResult> {
  try {
    return { alert: await createAlert(data), error: null };
  } catch (e) {
    return { alert: null, error: createErrorMessage(e) };
  }
}

export type BulkCreateResult = {
  created: number;
  failed: number;
  skippedDuplicates: number;
  errors: string[];
};

export async function createAlertsBulk(
  shared: Omit<CreateAlertInput, "name" | "stockName" | "ticker">,
  items: {
    ticker: string;
    stockName?: string;
    name?: string;
    exchange?: string;
    country?: string;
  }[]
): Promise<BulkCreateResult> {
  const result: BulkCreateResult = {
    created: 0,
    failed: 0,
    skippedDuplicates: 0,
    errors: [],
  };
  for (const item of items) {
    try {
      const name = item.name?.trim() || `${item.stockName || item.ticker} Alert`;
      const stockName = item.stockName?.trim() || item.ticker;
      const alert = await createAlert({
        ...shared,
        name,
        stockName,
        ticker: item.ticker.trim(),
        ...(item.exchange && { exchange: item.exchange }),
        ...(item.country && { country: item.country }),
      });
      if (alert) result.created++;
      else result.failed++;
    } catch (e) {
      result.failed++;
      result.errors.push(`${item.ticker}: ${createErrorMessage(e)}`);
    }
  }
  return result;
}

export type UpdateAlertInput = {
  alertId: string;
  name: string;
  stockName: string;
  ticker: string;
  ticker1: string;
  ticker2: string;
  combinationLogic: string;
  timeframe: string;
  exchange: string;
  country: string;
  ratio: string;
  isRatio: boolean;
  /**
   * Pass-through fields. UpdateAlert is a full replace on the backend, so these
   * MUST be sent back (unchanged, from the loaded alert) or they'd be wiped. The
   * edit UI only changes metadata — conditions can't be reconstructed into the
   * rich builder, so they round-trip untouched.
   */
  conditions?: unknown;
  multiTimeframeParams?: unknown;
  mixedTimeframeParams?: unknown;
  rawPayload?: unknown;
  /**
   * Alert-once mode. Unlike the fields above this one has presence on the
   * wire: leave it undefined and the backend keeps the stored value.
   */
  triggerOnChange?: boolean;
  /** An hourly alert may fire again within the day. Presence on the wire too: undefined keeps the stored value. */
  repeatWithinDay?: boolean;
};

export async function updateAlert(input: UpdateAlertInput): Promise<AlertData | null> {
  const response = await alertClient.updateAlert({
    alertId: input.alertId,
    name: input.name,
    stockName: input.stockName,
    ticker: input.ticker,
    ticker1: input.ticker1,
    ticker2: input.ticker2,
    combinationLogic: input.combinationLogic,
    // Buy/Sell labels are intentionally never persisted (see CreateAlert).
    action: "",
    timeframe: input.timeframe,
    exchange: input.exchange,
    country: input.country,
    ratio: input.ratio,
    isRatio: input.isRatio,
    conditions: input.conditions as UpdateAlertRequest["conditions"],
    multiTimeframeParams: input.multiTimeframeParams as UpdateAlertRequest["multiTimeframeParams"],
    mixedTimeframeParams: input.mixedTimeframeParams as UpdateAlertRequest["mixedTimeframeParams"],
    rawPayload: input.rawPayload as UpdateAlertRequest["rawPayload"],
    triggerOnChange: input.triggerOnChange,
    repeatWithinDay: input.repeatWithinDay,
  } as UpdateAlertRequest);
  return response.alert ? toAlertData(response.alert) : null;
}

export async function deleteAlert(alertId: string): Promise<void> {
  await alertClient.deleteAlert({ alertId });
}

export async function bulkDeleteAlerts(alertIds: string[]): Promise<number> {
  const response = await alertClient.bulkDeleteAlerts({ alertIds });
  return response.deletedCount;
}

export type SetAlertsPausedResult = { changed: number; notFound: string[] };

/**
 * Pause (true) or resume (false) alerts. A paused alert is kept and not checked: no evaluation, no Discord
 * message, no Inbox card. `changed` leaves out the ones already in that state; `notFound` are ids that name no alert.
 */
export async function setAlertsPaused(alertIds: string[], paused: boolean): Promise<SetAlertsPausedResult> {
  if (!Array.isArray(alertIds) || typeof paused !== "boolean") throw new Error("setAlertsPaused takes the alert ids and true or false");
  if (!alertIds.length) return { changed: 0, notFound: [] };
  const response = await alertClient.setAlertsPaused({ alertIds, paused });
  return { changed: response.changedCount, notFound: response.notFound };
}
