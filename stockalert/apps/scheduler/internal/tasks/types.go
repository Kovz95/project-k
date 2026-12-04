package tasks

// Task type constants for Asynq.
const (
	TypeDaily   = "task:daily"
	TypeWeekly  = "task:weekly"
	TypeMonthly = "task:monthly"
	TypeHourly  = "task:hourly"
)

// Asynq queue names, one per cadence, so each can be paused/resumed
// independently (per-cadence Start/Stop). Names are lowercase and must match
// exactly between the worker (which watches these queues) and the gRPC
// scheduler_service (which enqueues to and pauses them).
const (
	QueueHourly  = "hourly"
	QueueDaily   = "daily"
	QueueWeekly  = "weekly"
	QueueMonthly = "monthly"
)

// Payload holds exchange and timeframe for a scheduled job.
type Payload struct {
	Exchange  string `json:"exchange"`
	Timeframe string `json:"timeframe"` // "daily", "weekly", "monthly", "hourly"
	// Manual marks a "Run now" task (scheduler_service RunExchangeJob), which
	// runs whenever it's asked to. Scheduled tasks leave it unset; one that
	// fires before its session's bar is final is skipped (handler/early.go).
	Manual bool `json:"manual,omitempty"`
}

// TaskName returns the Asynq task type for the given timeframe.
func TaskName(timeframe string) string {
	switch timeframe {
	case "weekly":
		return TypeWeekly
	case "monthly":
		return TypeMonthly
	case "hourly":
		return TypeHourly
	default:
		return TypeDaily
	}
}

// QueueName returns the Asynq queue for the given timeframe. Unknown timeframes
// fall back to the daily queue (mirrors TaskName).
func QueueName(timeframe string) string {
	switch timeframe {
	case "weekly":
		return QueueWeekly
	case "monthly":
		return QueueMonthly
	case "hourly":
		return QueueHourly
	default:
		return QueueDaily
	}
}
