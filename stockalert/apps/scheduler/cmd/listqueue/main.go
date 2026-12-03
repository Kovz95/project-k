// Package main provides a CLI to list scheduled, pending, and active tasks in the asynq queue.
//
// Usage:
//
//	REDIS_ADDR=localhost:6379 go run ./
//	# or build and run:
//	go build -o listqueue . && ./listqueue
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"text/tabwriter"
	"time"

	"github.com/hibiken/asynq"

	"stockalert/apps/scheduler/internal/config"
	"stockalert/apps/scheduler/internal/tasks"
)

const (
	listPageSize = 500 // asynq defaults to 30; use 500 to show all exchanges (44 daily + 44 weekly + 44 hourly)
)

// cadenceQueues is the set of per-cadence queues the scheduler uses. Tasks live
// in one queue per cadence (no longer a single "default" queue).
var cadenceQueues = []string{tasks.QueueHourly, tasks.QueueDaily, tasks.QueueWeekly}

func main() {
	cfg := config.Load()
	inspector := asynq.NewInspector(asynq.RedisClientOpt{Addr: cfg.RedisAddr})
	defer inspector.Close()

	fmt.Fprintf(os.Stderr, "Redis: %s  Queues: %v\n\n", cfg.RedisAddr, cadenceQueues)

	tw := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	defer tw.Flush()

	// Header
	fmt.Fprintln(tw, "Queue\tState\tType\tExchange\tTimeframe\tNext process at\tID")
	fmt.Fprintln(tw, "-----\t-----\t----\t--------\t---------\t---------------\t---")

	for _, queue := range cadenceQueues {
		printTasks(tw, "scheduled", queue, inspector.ListScheduledTasks)
		printTasks(tw, "pending", queue, inspector.ListPendingTasks)
		printTasks(tw, "active", queue, inspector.ListActiveTasks)
	}

	fmt.Fprintf(os.Stderr, "\nUse asynq dash (go install github.com/hibiken/asynq/tools/asynq@latest) for a live UI.\n")
}

type listFunc func(queue string, opts ...asynq.ListOption) ([]*asynq.TaskInfo, error)

func printTasks(tw *tabwriter.Writer, state, queue string, list listFunc) {
	infos, err := list(queue, asynq.PageSize(listPageSize))
	if err != nil {
		// Queue may not exist yet (no task ever enqueued) — note and skip.
		fmt.Fprintf(os.Stderr, "List %s/%s: %v\n", queue, state, err)
		return
	}
	if len(infos) == 0 {
		return
	}
	for _, info := range infos {
		exchange, timeframe := decodePayload(info.Payload)
		nextAt := ""
		if !info.NextProcessAt.IsZero() {
			nextAt = info.NextProcessAt.UTC().Format(time.RFC3339)
		}
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\n",
			queue,
			state,
			info.Type,
			exchange,
			timeframe,
			nextAt,
			info.ID,
		)
	}
}

func decodePayload(payload []byte) (exchange, timeframe string) {
	var p tasks.Payload
	if err := json.Unmarshal(payload, &p); err != nil {
		return "-", "-"
	}
	return p.Exchange, p.Timeframe
}
