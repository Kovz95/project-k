package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/hibiken/asynq"

	"stockalert/calendar"

	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// taskPayload matches apps/scheduler/internal/tasks.Payload.
type taskPayload struct {
	Exchange  string `json:"exchange"`
	Timeframe string `json:"timeframe"`
	// Manual marks a "Run now" task: the worker runs it whenever it comes, where
	// a scheduled one that fires before its session's bar is final is skipped
	// (apps/scheduler/internal/handler/early.go).
	Manual bool `json:"manual,omitempty"`
}

func taskName(timeframe string) string {
	switch timeframe {
	case "weekly":
		return "task:weekly"
	case "monthly":
		return "task:monthly"
	case "hourly":
		return "task:hourly"
	default:
		return "task:daily"
	}
}

// Asynq queue names per cadence. MUST match apps/scheduler/internal/tasks
// (QueueHourly/QueueDaily/QueueWeekly) exactly — the worker only processes
// these queues, so a mismatch means tasks silently never run.
const (
	queueHourly  = "hourly"
	queueDaily   = "daily"
	queueWeekly  = "weekly"
	queueMonthly = "monthly"
)

// queueName returns the Asynq queue for the given timeframe (mirrors taskName).
func queueName(timeframe string) string {
	switch timeframe {
	case "weekly":
		return queueWeekly
	case "monthly":
		return queueMonthly
	case "hourly":
		return queueHourly
	default:
		return queueDaily
	}
}

// cadenceQueues resolves a request cadence to the queue(s) it targets. An empty
// cadence means "all cadences" (legacy behavior). Returns an error for an
// unrecognized cadence so callers can reject it rather than silently no-op.
func cadenceQueues(cadence string) ([]string, error) {
	switch cadence {
	case "":
		return []string{queueHourly, queueDaily, queueWeekly, queueMonthly}, nil
	case "hourly", "daily", "weekly", "monthly":
		return []string{queueName(cadence)}, nil
	default:
		return nil, fmt.Errorf("invalid cadence %q (want hourly, daily, weekly, monthly, or empty)", cadence)
	}
}

// cadenceLabel is a human-friendly name for log/response messages.
func cadenceLabel(cadence string) string {
	if cadence == "" {
		return "all"
	}
	return cadence
}

func (s *Server) StartScheduler(ctx context.Context, req *schedulerv1.StartSchedulerRequest) (*schedulerv1.StartSchedulerResponse, error) {
	cadence := req.GetCadence()
	s.logger.Info("StartScheduler: request received", "cadence", cadenceLabel(cadence))

	if s.inspector == nil {
		s.logger.Warn("StartScheduler: inspector not available")
		return &schedulerv1.StartSchedulerResponse{
			Success: false,
			Message: "inspector not available",
		}, nil
	}

	queues, err := cadenceQueues(cadence)
	if err != nil {
		s.logger.Warn("StartScheduler: invalid cadence", "cadence", cadence, "error", err)
		return &schedulerv1.StartSchedulerResponse{Success: false, Message: err.Error()}, nil
	}

	for _, q := range queues {
		s.logger.Debug("StartScheduler: unpausing queue", "queue", q)
		if err := s.inspector.UnpauseQueue(q); err != nil {
			// A queue that has never had a task may not exist yet; unpausing it
			// errors. That is benign — the schedule loop will create it on the
			// next cycle and it starts unpaused. Log and continue.
			s.logger.Warn("StartScheduler: unpause queue failed (continuing)", "queue", q, "error", err)
		}
	}

	// Enqueue this cadence's scheduled tasks so the queue is populated
	// immediately (worker also runs the schedule every 15 min).
	if s.client != nil {
		n := enqueueScheduleAll(ctx, s.client, s.logger, cadence, s.hourlyGate(ctx, cadence))
		s.logger.Info("StartScheduler: enqueued tasks on start", "cadence", cadenceLabel(cadence), "count", n)
	}

	s.logger.Info("StartScheduler: queue(s) resumed", "queues", queues)
	return &schedulerv1.StartSchedulerResponse{
		Success: true,
		Message: fmt.Sprintf("%s scheduler queue resumed", cadenceLabel(cadence)),
	}, nil
}

func (s *Server) StopScheduler(_ context.Context, req *schedulerv1.StopSchedulerRequest) (*schedulerv1.StopSchedulerResponse, error) {
	cadence := req.GetCadence()
	s.logger.Info("StopScheduler: request received", "cadence", cadenceLabel(cadence))

	if s.inspector == nil {
		s.logger.Warn("StopScheduler: inspector not available")
		return &schedulerv1.StopSchedulerResponse{
			Success: false,
			Message: "inspector not available",
		}, nil
	}

	queues, err := cadenceQueues(cadence)
	if err != nil {
		s.logger.Warn("StopScheduler: invalid cadence", "cadence", cadence, "error", err)
		return &schedulerv1.StopSchedulerResponse{Success: false, Message: err.Error()}, nil
	}

	var grandTotal int
	for _, q := range queues {
		s.logger.Debug("StopScheduler: pausing queue", "queue", q)
		if err := s.inspector.PauseQueue(q); err != nil {
			// Queue may not exist yet (no task ever enqueued) — nothing to stop.
			// Treat as already-stopped and continue to the next queue.
			s.logger.Warn("StopScheduler: pause queue failed (continuing)", "queue", q, "error", err)
			continue
		}

		total, err := purgeQueue(s.inspector, q, s.logger)
		if err != nil {
			s.logger.Warn("StopScheduler: purge had errors (queue is paused)", "queue", q, "error", err, "deleted", total)
		}
		if total > 0 {
			s.logger.Info("StopScheduler: queue purged", "queue", q, "tasks_removed", total)
		}
		grandTotal += total
	}

	s.logger.Info("StopScheduler: queue(s) paused and cleared", "queues", queues, "tasks_removed", grandTotal)
	return &schedulerv1.StopSchedulerResponse{
		Success: true,
		Message: fmt.Sprintf("%s scheduler queue paused and cleared", cadenceLabel(cadence)),
	}, nil
}

// purgeQueue deletes all tasks in the queue (scheduled, pending, retry, archived, completed, active).
// Active tasks are canceled via CancelProcessing first (required by asynq); then bulk deletes run
// so any canceled tasks that land in archived are removed. Returns total number of tasks removed
// and any error from the last failing operation.
func purgeQueue(inspector *asynq.Inspector, queue string, logger *slog.Logger) (int, error) {
	var total int

	// Active first: asynq does not allow DeleteTask on active; must use CancelProcessing.
	// Canceled tasks may move to archived, which we delete in the next step.
	infos, err := inspector.ListActiveTasks(queue, asynq.PageSize(500))
	if err != nil {
		return total, fmt.Errorf("list active: %w", err)
	}
	for _, info := range infos {
		if err := inspector.CancelProcessing(info.ID); err != nil {
			logger.Debug("purgeQueue: cancel active task failed", "task_id", info.ID, "error", err)
			continue
		}
		total++
		logger.Debug("purgeQueue: canceled active task", "task_id", info.ID)
	}
	if len(infos) > 0 {
		logger.Info("purgeQueue: canceled active tasks", "count", len(infos))
	}

	// Bulk-deletable states (same order as apps/scheduler/cmd/resetqueue).
	// Run after canceling active so any tasks that moved to archived are removed.
	type bulkOp struct {
		name string
		del  func(string) (int, error)
	}
	for _, op := range []bulkOp{
		{"scheduled", inspector.DeleteAllScheduledTasks},
		{"pending", inspector.DeleteAllPendingTasks},
		{"retry", inspector.DeleteAllRetryTasks},
		{"archived", inspector.DeleteAllArchivedTasks},
		{"completed", inspector.DeleteAllCompletedTasks},
	} {
		n, err := op.del(queue)
		if err != nil {
			return total, fmt.Errorf("delete all %s: %w", op.name, err)
		}
		if n > 0 {
			logger.Debug("purgeQueue: deleted", "state", op.name, "count", n)
			total += n
		}
	}

	return total, nil
}

const (
	enqueueDailyUnique = 12 * time.Hour
	// enqueueHourlyUnique matches the worker's hourly Unique window; the task
	// type, queue and payload are the same, so the two share one dedup key.
	enqueueHourlyUnique = 1 * time.Hour
)

func isUniqueConflict(err error) bool {
	return err != nil && strings.Contains(err.Error(), "task already exists")
}

// hourlyGate returns the worker's per-exchange hourly gate for a Start request
// that includes hourly: true when some alert on the exchange reads hourly bars.
// Returns nil (no gate: queue every open exchange) when hourly isn't requested,
// when SCHEDULER_HOURLY_ALL_TICKERS turns the gate off, or when the alert
// lookup fails, matching the worker, which also schedules anyway on a failed
// lookup.
func (s *Server) hourlyGate(ctx context.Context, cadence string) func(exchange string) bool {
	if (cadence != "" && cadence != "hourly") || hourlyAllTickers() || s.pool == nil {
		return nil
	}
	need, err := loadHourlyNeed(ctx, s.pool)
	if err != nil {
		s.logger.Warn("StartScheduler: hourly alert lookup failed, queueing every open exchange", "error", err)
		return nil
	}
	return need.needed
}

// enqueueScheduleAll enqueues daily, weekly (if Friday), and hourly (if exchange
// open) tasks for all exchanges, restricted to the requested cadence. An empty
// cadence enqueues all three. Each task goes to its per-cadence queue. Matches
// the worker's schedule logic so Start immediately repopulates the queue.
// hourlyGate, when non-nil, must also approve an exchange before it gets an
// hourly task (the worker's "some alert needs hourly bars" check).
// Returns number enqueued.
func enqueueScheduleAll(ctx context.Context, client *asynq.Client, logger *slog.Logger, cadence string, hourlyGate func(exchange string) bool) int {
	wantDaily := cadence == "" || cadence == "daily"
	wantWeekly := cadence == "" || cadence == "weekly"
	wantMonthly := cadence == "" || cadence == "monthly"
	wantHourly := cadence == "" || cadence == "hourly"

	now := time.Now().UTC()
	exchanges := make([]string, 0, len(calendar.ExchangeSchedules))
	for exchange := range calendar.ExchangeSchedules {
		exchanges = append(exchanges, exchange)
	}
	sort.Strings(exchanges)
	var enqueued int
	for _, exchange := range exchanges {
		nextDaily := calendar.GetNextDailyRunTime(exchange, now)
		if wantDaily {
			payload, _ := json.Marshal(taskPayload{Exchange: exchange, Timeframe: "daily"})
			task := asynq.NewTask(taskName("daily"), payload)
			_, err := client.EnqueueContext(ctx, task, asynq.ProcessAt(nextDaily), asynq.Unique(enqueueDailyUnique), asynq.Queue(queueDaily))
			if err != nil {
				if isUniqueConflict(err) {
					logger.Debug("enqueueScheduleAll: daily skipped (already enqueued)", "exchange", exchange)
				} else {
					logger.Warn("enqueueScheduleAll: daily failed", "exchange", exchange, "error", err)
				}
			} else {
				enqueued++
			}
		}

		if wantMonthly && calendar.IsLastTradingDayOfMonth(exchange, nextDaily) {
			payloadMonthly, _ := json.Marshal(taskPayload{Exchange: exchange, Timeframe: "monthly"})
			taskMonthly := asynq.NewTask(taskName("monthly"), payloadMonthly)
			_, err := client.EnqueueContext(ctx, taskMonthly, asynq.ProcessAt(nextDaily), asynq.Unique(enqueueDailyUnique), asynq.Queue(queueMonthly))
			if err != nil {
				if isUniqueConflict(err) {
					logger.Debug("enqueueScheduleAll: monthly skipped (already enqueued)", "exchange", exchange)
				} else {
					logger.Warn("enqueueScheduleAll: monthly failed", "exchange", exchange, "error", err)
				}
			} else {
				enqueued++
			}
		}

		if wantWeekly && calendar.IsLastTradingDayOfWeek(exchange, nextDaily) {
			payloadWeekly, _ := json.Marshal(taskPayload{Exchange: exchange, Timeframe: "weekly"})
			taskWeekly := asynq.NewTask(taskName("weekly"), payloadWeekly)
			_, err := client.EnqueueContext(ctx, taskWeekly, asynq.ProcessAt(nextDaily), asynq.Unique(enqueueDailyUnique), asynq.Queue(queueWeekly))
			if err != nil {
				if isUniqueConflict(err) {
					logger.Debug("enqueueScheduleAll: weekly skipped (already enqueued)", "exchange", exchange)
				} else {
					logger.Warn("enqueueScheduleAll: weekly failed", "exchange", exchange, "error", err)
				}
			} else {
				enqueued++
			}
		}

		if wantHourly && calendar.IsExchangeOpen(exchange, now) {
			if hourlyGate != nil && !hourlyGate(exchange) {
				logger.Debug("enqueueScheduleAll: hourly skipped (no alert needs hourly bars)", "exchange", exchange)
				continue
			}
			payloadHourly, _ := json.Marshal(taskPayload{Exchange: exchange, Timeframe: "hourly"})
			taskHourly := asynq.NewTask(taskName("hourly"), payloadHourly)
			// Same timing as the worker: the next candle close (the session's
			// last candle capped at the close) plus the run offset.
			nextHourly := calendar.NextHourlyCandleClose(exchange, now).Add(hourlyRunOffset)
			_, err := client.EnqueueContext(ctx, taskHourly, asynq.ProcessAt(nextHourly), asynq.Unique(enqueueHourlyUnique), asynq.Queue(queueHourly))
			if err != nil {
				if isUniqueConflict(err) {
					logger.Debug("enqueueScheduleAll: hourly skipped (already enqueued)", "exchange", exchange)
				} else {
					logger.Warn("enqueueScheduleAll: hourly failed", "exchange", exchange, "error", err)
				}
			} else {
				enqueued++
			}
		}
	}
	return enqueued
}

func (s *Server) RunExchangeJob(ctx context.Context, req *schedulerv1.RunExchangeJobRequest) (*schedulerv1.RunExchangeJobResponse, error) {
	timeframe := req.Timeframe
	if timeframe == "" {
		timeframe = "daily"
		s.logger.Debug("RunExchangeJob: timeframe defaulted", "timeframe", timeframe)
	}

	s.logger.Info("RunExchangeJob: request received",
		"exchange", req.Exchange,
		"timeframe", timeframe,
		"task_type", taskName(timeframe),
	)

	if s.client == nil {
		s.logger.Warn("RunExchangeJob: asynq client not available",
			"exchange", req.Exchange,
			"timeframe", timeframe,
		)
		return &schedulerv1.RunExchangeJobResponse{
			Success: false,
			Message: "asynq client not available",
		}, nil
	}

	payload, err := json.Marshal(taskPayload{
		Exchange:  req.Exchange,
		Timeframe: timeframe,
		Manual:    true,
	})
	if err != nil {
		s.logger.Error("RunExchangeJob: failed to marshal task payload",
			"exchange", req.Exchange,
			"timeframe", timeframe,
			"error", err,
		)
		return nil, fmt.Errorf("marshal payload: %w", err)
	}

	task := asynq.NewTask(taskName(timeframe), payload)
	s.logger.Debug("RunExchangeJob: enqueueing task",
		"task_type", taskName(timeframe),
		"exchange", req.Exchange,
		"timeframe", timeframe,
		"uniqueness_ttl_minutes", 30,
	)

	enqueueStart := time.Now()
	// No asynq.Unique here: the manual "Run now" path must always enqueue. The
	// scheduler already keeps a daily/weekly task queued for every exchange's
	// next close, and Unique keys on task-type+payload, so a uniqueness window
	// would dedupe every manual run as "task already exists". Timeout(90m)
	// mirrors the scheduled enqueues so a large exchange (NYSE/NASDAQ full
	// backfill) can finish the price update and still reach alert evaluation,
	// rather than being cut off by asynq's 30m default.
	info, err := s.client.Enqueue(task, asynq.Timeout(90*time.Minute), asynq.Queue(queueName(timeframe)))
	if err != nil {
		s.logger.Error("RunExchangeJob: failed to enqueue task",
			"task_type", taskName(timeframe),
			"exchange", req.Exchange,
			"timeframe", timeframe,
			"error", err,
			"duration_ms", time.Since(enqueueStart).Milliseconds(),
		)
		return &schedulerv1.RunExchangeJobResponse{
			Success: false,
			Message: fmt.Sprintf("failed to enqueue: %v", err),
		}, nil
	}

	s.logger.Info("RunExchangeJob: task enqueued successfully",
		"task_id", info.ID,
		"task_type", info.Type,
		"exchange", req.Exchange,
		"timeframe", timeframe,
		"queue", info.Queue,
		"state", info.State.String(),
		"duration_ms", time.Since(enqueueStart).Milliseconds(),
	)

	return &schedulerv1.RunExchangeJobResponse{
		Success: true,
		Message: fmt.Sprintf("Enqueued %s/%s (task_id=%s)", req.Exchange, timeframe, info.ID),
	}, nil
}
