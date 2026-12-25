// Ported from stockalert/apps/ui/web/actions/audit-actions.ts (the Next UI, deleted in P8 Step 5).
import { alertClient } from "../channel";
import type {
  GetPerformanceMetricsResponse,
  GetFailedPriceDataResponse,
} from "../gen/alert/v1/alert";

/** Row type for audit summary; defined here to avoid re-export from generated proto (avoids SSR ReferenceError). */
export interface AuditSummaryRow {
  alertId: string;
  ticker: string;
  stockName: string;
  exchange: string;
  timeframe: string;
  action: string;
  evaluationType: string;
  totalChecks: number;
  successfulPricePulls: number;
  successfulEvaluations: number;
  totalTriggers: number;
  avgExecutionTimeMs: number;
  lastCheck?: Date | undefined;
  firstCheck?: Date | undefined;
}

/** Row type for alert history; defined here to avoid re-export from generated proto (avoids SSR ReferenceError). */
export interface AuditHistoryRow {
  id: number;
  timestamp?: Date | undefined;
  alertId: string;
  ticker: string;
  stockName: string;
  exchange: string;
  timeframe: string;
  action: string;
  evaluationType: string;
  priceDataPulled: boolean;
  priceDataSource: string;
  conditionsEvaluated: boolean;
  alertTriggered: boolean;
  triggerReason: string;
  executionTimeMs: number;
  cacheHit: boolean;
  errorMessage: string;
  alertName: string;
}

export type PerformanceMetrics = GetPerformanceMetricsResponse;

export type FailedPriceData = GetFailedPriceDataResponse;

export type DashboardTimeframeBreakdown = {
  hourly: number;
  daily: number;
  weekly: number;
  monthly: number;
};

export type DashboardStatsResponse = {
  /** Alerts that aren't paused. */
  activeAlerts: number;
  pausedAlerts: number;
  triggeredToday: number;
  watchedSymbols: number;
  triggersLast7d: number;
  activeAlertsByTimeframe?: DashboardTimeframeBreakdown;
  triggeredTodayByTimeframe?: DashboardTimeframeBreakdown;
  triggersLast7dByTimeframe?: DashboardTimeframeBreakdown;
};

function mapBreakdown(b: { hourly?: number; daily?: number; weekly?: number; monthly?: number } | undefined): DashboardTimeframeBreakdown {
  if (!b) return { hourly: 0, daily: 0, weekly: 0, monthly: 0 };
  return {
    hourly: b.hourly ?? 0,
    daily: b.daily ?? 0,
    weekly: b.weekly ?? 0,
    monthly: b.monthly ?? 0,
  };
}

export async function getDashboardStatsFromServer(timeZone?: string): Promise<DashboardStatsResponse> {
  const response = await alertClient.getDashboardStats({ timeZone: timeZone || "" });
  return {
    activeAlerts: response.activeAlerts ?? 0,
    pausedAlerts: response.pausedAlerts ?? 0,
    triggeredToday: response.triggeredToday ?? 0,
    watchedSymbols: response.watchedSymbols ?? 0,
    triggersLast7d: response.triggersLast7d ?? 0,
    activeAlertsByTimeframe: mapBreakdown(response.activeAlertsByTimeframe),
    triggeredTodayByTimeframe: mapBreakdown(response.triggeredTodayByTimeframe),
    triggersLast7dByTimeframe: mapBreakdown(response.triggersLast7dByTimeframe),
  };
}

export type TriggerCountByDayRow = { date: string; count: number };

export async function getTriggerCountByDayFromServer(
  days: number = 30,
  timeZone?: string
): Promise<TriggerCountByDayRow[]> {
  const clamped = Math.min(90, Math.max(7, days));
  const response = await alertClient.getTriggerCountByDay({
    days: clamped,
    timeZone: timeZone || "",
  });
  return (response.rows ?? []).map((r) => ({
    date: r.date ?? "",
    count: Number(r.count ?? 0),
  }));
}

export async function getAuditSummary(
  days: number = 7,
  limit?: number
): Promise<AuditSummaryRow[]> {
  const daysClamped = Math.min(90, Math.max(1, days));
  const response = await alertClient.getAuditSummary({
    days: daysClamped,
    ...(limit != null && limit > 0 && { limit }),
  });
  return response.rows ?? [];
}

export async function getPerformanceMetrics(
  days: number = 7
): Promise<PerformanceMetrics | null> {
  const daysClamped = Math.min(90, Math.max(1, days));
  const response = await alertClient.getPerformanceMetrics({ days: daysClamped });
  return response;
}

export async function getAlertHistory(
  alertId: string,
  limit: number = 100
): Promise<AuditHistoryRow[]> {
  if (!alertId.trim()) return [];
  const response = await alertClient.getAlertHistory({
    alertId: alertId.trim(),
    limit: Math.min(1000, Math.max(1, limit)),
  });
  return response.rows ?? [];
}

export async function getFailedPriceData(
  days: number = 7
): Promise<FailedPriceData | null> {
  const daysClamped = Math.min(90, Math.max(1, days));
  const response = await alertClient.getFailedPriceData({ days: daysClamped });
  return response;
}

export interface AuditLogParams {
  days: number;
  page: number;
  pageSize: number;
  sortField: string;
  sortDirection: "asc" | "desc";
  alertId?: string;
  ticker?: string;
  evaluationType?: string;
  statusFilter?: string;
}

export interface AuditLogResponse {
  rows: AuditHistoryRow[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export async function getAuditLog(params: AuditLogParams): Promise<AuditLogResponse> {
  const response = await alertClient.getAuditLog({
    days: Math.min(90, Math.max(1, params.days)),
    page: Math.max(1, params.page),
    pageSize: Math.min(200, Math.max(1, params.pageSize)),
    sortField: params.sortField,
    sortDirection: params.sortDirection,
    alertId: params.alertId ?? "",
    ticker: params.ticker ?? "",
    evaluationType: params.evaluationType ?? "",
    statusFilter: params.statusFilter ?? "",
  });
  return {
    rows: response.rows ?? [],
    totalCount: Number(response.totalCount ?? 0),
    page: response.page ?? params.page,
    pageSize: response.pageSize ?? params.pageSize,
  };
}

export async function clearAuditData(): Promise<number> {
  const response = await alertClient.clearAuditData({});
  return Number(response.deletedCount ?? 0);
}
