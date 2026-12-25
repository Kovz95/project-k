// Ported from stockalert/apps/ui/web/actions/dashboard-actions.ts (the Next UI, deleted in P8 Step 5).
import { getTopTriggeredAlerts, type AlertData } from "./alert-actions";
import {
  getDashboardStatsFromServer,
  getTriggerCountByDayFromServer,
} from "./audit-actions";

export type DashboardTimeframeBreakdown = {
  hourly: number;
  daily: number;
  weekly: number;
  monthly: number;
};

export type DashboardStats = {
  /** Alerts that aren't paused. */
  activeAlerts: number;
  pausedAlerts: number;
  triggeredToday: number;
  watchedSymbols: number;
  triggersLast7d: number;
  activeAlertsByTimeframe?: DashboardTimeframeBreakdown;
  triggeredTodayByTimeframe?: DashboardTimeframeBreakdown;
  triggersLast7dByTimeframe?: DashboardTimeframeBreakdown;
  /** Set when one or more backend calls failed; stats are best-effort or zeros. */
  error?: string;
};

/**
 * Stats for the dashboard KPI cards. Uses GetDashboardStats RPC (lightweight). Never throws; returns fallback and optional error.
 * "Triggered today" is the day in `timeZone` (UTC without one).
 */
export async function getDashboardStats(timeZone?: string): Promise<DashboardStats> {
  const fallback: DashboardStats = {
    activeAlerts: 0,
    pausedAlerts: 0,
    triggeredToday: 0,
    watchedSymbols: 0,
    triggersLast7d: 0,
  };
  try {
    const data = await getDashboardStatsFromServer(timeZone);
    return {
      activeAlerts: data.activeAlerts,
      pausedAlerts: data.pausedAlerts,
      triggeredToday: data.triggeredToday,
      watchedSymbols: data.watchedSymbols,
      triggersLast7d: data.triggersLast7d,
      activeAlertsByTimeframe: data.activeAlertsByTimeframe,
      triggeredTodayByTimeframe: data.triggeredTodayByTimeframe,
      triggersLast7dByTimeframe: data.triggersLast7dByTimeframe,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load dashboard stats";
    return { ...fallback, error: message };
  }
}

export type TriggerCountByDay = { date: string; count: number }[];

/** Alert trigger counts by day for the activity chart. Uses GetTriggerCountByDay RPC (same source as dashboard stats). Never throws. */
export async function getTriggerCountByDay(
  days: number = 90,
  timeZone?: string
): Promise<TriggerCountByDay> {
  const clampedDays = Math.min(90, Math.max(7, days));
  try {
    return await getTriggerCountByDayFromServer(clampedDays, timeZone);
  } catch {
    return emptyDays(clampedDays, timeZone);
  }
}

export type DashboardAlertsResult = {
  alerts: AlertData[];
  totalCount: number;
  hasNextPage: boolean;
  /** alertId -> trigger count (only present for dashboard top-triggered list). */
  triggerCountByAlertId?: Record<string, number>;
  error?: string;
};

/** Top N most-triggered alerts for the dashboard (from alert_audits where alert_triggered = true). Never throws. */
export async function getDashboardAlerts(
  limit: number = 10
): Promise<DashboardAlertsResult> {
  try {
    const result = await getTopTriggeredAlerts(30, limit);
    return {
      alerts: result.alerts,
      totalCount: result.totalCount,
      hasNextPage: result.hasNextPage,
      triggerCountByAlertId: result.triggerCountByAlertId,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load alerts";
    return {
      alerts: [],
      totalCount: 0,
      hasNextPage: false,
      error: message,
    };
  }
}

/** The last `days` calendar days in `timeZone`, ending today, with no triggers. */
function emptyDays(days: number, timeZone?: string, now: Date = new Date()): TriggerCountByDay {
  let today: string;
  try {
    today = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC" }).format(now);
  } catch {
    today = now.toISOString().slice(0, 10);
  }
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    count: 0,
  }));
}
