// The Scheduler page's queue card (SchedulerStatusCard): which tasks it lists for a timeframe's tab, and how it
// counts them, moved as they stood so the connector's `alert_monitoring` (server/mcp/siteTools.ts) reads the queue
// the same way. Pure: a type only from the actions.
import type { QueueTaskData } from "@/stock-alerts/actions/scheduler-actions";

/** The tasks of one timeframe's tab. */
export const tasksFor = (tasks: readonly QueueTaskData[], timeframe: string): QueueTaskData[] => tasks.filter((t) => t.timeframe === timeframe);

/** A tab's tasks by state: waiting for their time, ready to run, and running now. */
export function queueBreakdown(tasks: readonly QueueTaskData[]): { scheduled: number; pending: number; active: number } {
  const scheduled = tasks.filter((t) => t.state === "scheduled").length;
  const pending = tasks.filter((t) => t.state === "pending").length;
  const active = tasks.filter((t) => t.state === "active").length;
  return { scheduled, pending, active };
}

/** The tasks being processed now (Asynq's "active"), so the card can say which exchanges are running. */
export const activeTasks = (tasks: readonly QueueTaskData[]): QueueTaskData[] => tasks.filter((t) => t.state === "active");
