// Ported from stockalert/apps/ui/web/actions/scheduler-actions.ts (the Next UI, deleted in P8 Step 5).
import { alertClient, schedulerClient } from "../channel";

export type QueueBreakdown = {
  pending: number;
  scheduled: number;
  active: number;
  retry: number;
  archived: number;
};

export type SchedulerStatusData = {
  status: string;
  heartbeat: string | null;
  currentJob: {
    exchange: string;
    timeframe: string;
    started: string | null;
  } | null;
  lastRun: {
    exchange: string;
    timeframe: string;
    completedAt: string | null;
  } | null;
  lastError: {
    exchange: string;
    timeframe: string;
    message: string;
    time: string | null;
  } | null;
  queueSize: number;
  activeWorkers: number;
  workerProcesses: number;
  /** Breakdown: pending, scheduled, active, retry, archived (from Asynq) */
  queueBreakdown: QueueBreakdown | null;
  /** Aggregate: true only when ALL cadence queues are paused */
  queuePaused: boolean;
  /** Per-cadence paused state (Stop clicked for that tab) */
  hourlyPaused: boolean;
  dailyPaused: boolean;
  weeklyPaused: boolean;
  monthlyPaused: boolean;
};

export type ExchangeScheduleRow = {
  exchange: string;
  symbol: string;
  region: string;
  runTimeEt: string;
  runTimeUtc: string;
  localClose: string;
  localTz: string;
  timeRemainingSeconds: number;
  lastRunDate: string;
  lastRunStart: string;
  lastRunEnd: string;
  candleClose: string;
  nextRunEt: string;
  /** Hourly: tickers an hourly run fetches (alert tickers only). Others: exchange universe. */
  stocksExpected: number;
  /** Hourly: alerts that read hourly bars (incl. `_hourly` operands). Others: alerts on this timeframe. */
  alertsTied: number;
  stocksPriced: number; // -1 = no run recorded yet
  isOpen: boolean;
  /** Hourly only: the worker queues hourly jobs here while it's open (some alert reads hourly bars). */
  hourlyNeeded: boolean;
  /** Hourly only: distinct tickers alerts on this exchange read at hourly resolution. */
  hourlyTickersNeeded: number;
  /** Unix seconds of the next run; 0 = none (hourly: closed, or no hourly job). */
  nextRunUnix: number;
  /** Hourly only: Unix seconds of the next candle close; 0 when closed. */
  nextCandleUnix: number;
};

export type ExchangeScheduleData = {
  rows: ExchangeScheduleRow[];
  /** Alerts for this timeframe with a blank or unknown exchange: no scheduled job evaluates them. */
  unscheduledAlerts: number;
};

export type ControlResult = {
  success: boolean;
  message: string;
};

export type QueueTaskData = {
  state: string;
  type: string;
  exchange: string;
  timeframe: string;
  nextProcessAt: string | null;
  id: string;
};

export async function listQueueTasks(queue: string = ""): Promise<QueueTaskData[]> {
  const res = await schedulerClient.listQueueTasks({ queue });
  return (res.tasks ?? []).map((t) => ({
    state: t.state,
    type: t.type,
    exchange: t.exchange,
    timeframe: t.timeframe,
    nextProcessAt: t.nextProcessAt ? t.nextProcessAt.toISOString() : null,
    id: t.id,
  }));
}

export type ExchangeHoursRow = {
  exchange: string;
  displayName: string;
  timezone: string;
  openLocal: string;
  closeLocal: string;
  openEt: string;
  closeEt: string;
  isOpen: boolean;
  supported: boolean;
  stockCount: number;
  /** Unix seconds of the next session open; 0 when open now or unsupported. */
  nextOpenUnix: number;
  /** Today (local) is a full holiday close for this exchange. */
  isHoliday: boolean;
  /** Today is an early-close (half-day) session. */
  isHalfDay: boolean;
  /** "HH:MM" early close (local / ET); empty unless isHalfDay. */
  earlyCloseLocal: string;
  earlyCloseEt: string;
};

export type ExchangeHoursData = {
  rows: ExchangeHoursRow[];
  referenceEt: string;
};

export async function listExchangeHours(): Promise<ExchangeHoursData> {
  const res = await schedulerClient.listExchangeHours({});
  return {
    referenceEt: res.referenceEt,
    rows: (res.rows ?? []).map((row) => ({
      exchange: row.exchange,
      displayName: row.displayName,
      timezone: row.timezone,
      openLocal: row.openLocal,
      closeLocal: row.closeLocal,
      openEt: row.openEt,
      closeEt: row.closeEt,
      isOpen: Boolean(row.isOpen),
      supported: Boolean(row.supported),
      stockCount: Number(row.stockCount ?? 0),
      nextOpenUnix: Number(row.nextOpenUnix ?? 0),
      isHoliday: Boolean(row.isHoliday),
      isHalfDay: Boolean(row.isHalfDay),
      earlyCloseLocal: row.earlyCloseLocal ?? "",
      earlyCloseEt: row.earlyCloseEt ?? "",
    })),
  };
}

export async function getSchedulerStatus(): Promise<SchedulerStatusData> {
  const res = await schedulerClient.getSchedulerStatus({});
  return {
    status: res.status,
    heartbeat: res.heartbeat ? res.heartbeat.toISOString() : null,
    currentJob: res.currentJob
      ? {
          exchange: res.currentJob.exchange,
          timeframe: res.currentJob.timeframe,
          started: res.currentJob.started
            ? res.currentJob.started.toISOString()
            : null,
        }
      : null,
    lastRun: res.lastRun
      ? {
          exchange: res.lastRun.exchange,
          timeframe: res.lastRun.timeframe,
          completedAt: res.lastRun.completedAt
            ? res.lastRun.completedAt.toISOString()
            : null,
        }
      : null,
    lastError: res.lastError
      ? {
          exchange: res.lastError.exchange,
          timeframe: res.lastError.timeframe,
          message: res.lastError.message,
          time: res.lastError.time
            ? res.lastError.time.toISOString()
            : null,
        }
      : null,
    queueSize: res.queueSize,
    activeWorkers: res.activeWorkers,
    workerProcesses: res.workerProcesses,
    queueBreakdown: res.queueBreakdown
      ? {
          pending: res.queueBreakdown.pending ?? 0,
          scheduled: res.queueBreakdown.scheduled ?? 0,
          active: res.queueBreakdown.active ?? 0,
          retry: res.queueBreakdown.retry ?? 0,
          archived: res.queueBreakdown.archived ?? 0,
        }
      : null,
    queuePaused: res.queuePaused ?? false,
    hourlyPaused: res.hourlyPaused ?? false,
    dailyPaused: res.dailyPaused ?? false,
    weeklyPaused: res.weeklyPaused ?? false,
    monthlyPaused: res.monthlyPaused ?? false,
  };
}

export async function getExchangeSchedule(timeframe: string = "daily"): Promise<ExchangeScheduleData> {
  const res = await schedulerClient.getExchangeSchedule({ timeframe });
  const rows = (res.rows ?? []).map((row) => ({
    exchange: row.exchange,
    symbol: row.symbol,
    region: row.region,
    runTimeEt: row.runTimeEt,
    runTimeUtc: row.runTimeUtc,
    localClose: row.localClose,
    localTz: row.localTz,
    timeRemainingSeconds: Number(row.timeRemainingSeconds ?? 0),
    lastRunDate: row.lastRunDate,
    lastRunStart: row.lastRunStart,
    lastRunEnd: row.lastRunEnd,
    candleClose: row.candleClose,
    nextRunEt: row.nextRunEt,
    stocksExpected: Number(row.stocksExpected ?? 0),
    alertsTied: Number(row.alertsTied ?? 0),
    stocksPriced: Number(row.stocksPriced ?? -1),
    isOpen: Boolean(row.isOpen),
    hourlyNeeded: Boolean(row.hourlyNeeded),
    hourlyTickersNeeded: Number(row.hourlyTickersNeeded ?? 0),
    nextRunUnix: Number(row.nextRunUnix ?? 0),
    nextCandleUnix: Number(row.nextCandleUnix ?? 0),
  }));
  return { rows, unscheduledAlerts: Number(res.unscheduledAlerts ?? 0) };
}

/**
 * Start the scheduler for a single cadence ("hourly" | "daily" | "weekly").
 * An empty cadence starts all cadences (legacy behavior).
 */
export async function startScheduler(cadence: string = ""): Promise<ControlResult> {
  const res = await schedulerClient.startScheduler({ cadence });
  return {
    success: res.success,
    message: res.message,
  };
}

/**
 * Stop the scheduler for a single cadence ("hourly" | "daily" | "weekly").
 * An empty cadence stops all cadences (legacy behavior).
 */
export async function stopScheduler(cadence: string = ""): Promise<ControlResult> {
  const res = await schedulerClient.stopScheduler({ cadence });
  return {
    success: res.success,
    message: res.message,
  };
}

export async function runExchangeJob(
  exchange: string,
  timeframe: string
): Promise<ControlResult> {
  const res = await schedulerClient.runExchangeJob({ exchange, timeframe });
  return {
    success: res.success,
    message: res.message,
  };
}

export type EvaluateExchangeResult = {
  success: boolean;
  message: string;
  alertsTotal: number;
  alertsTriggered: number;
  pricesUpdated: number;
  durationSeconds: number;
};

export async function evaluateExchange(
  exchange: string,
  timeframe: string
): Promise<EvaluateExchangeResult> {
  const res = await alertClient.evaluateExchange({ exchange, timeframe });
  return {
    success: res.success,
    message: res.message,
    alertsTotal: res.alertsTotal,
    alertsTriggered: res.alertsTriggered,
    pricesUpdated: res.pricesUpdated,
    durationSeconds: res.durationSeconds,
  };
}
