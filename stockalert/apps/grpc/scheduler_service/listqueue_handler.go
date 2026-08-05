package main

import (
	"context"
	"encoding/json"

	"github.com/hibiken/asynq"
	"google.golang.org/protobuf/types/known/timestamppb"

	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// payloadFields matches the JSON payload enqueued by the Go scheduler (exchange + timeframe).
type payloadFields struct {
	Exchange  string `json:"exchange"`
	Timeframe string `json:"timeframe"`
}

func (s *Server) ListQueueTasks(ctx context.Context, req *schedulerv1.ListQueueTasksRequest) (*schedulerv1.ListQueueTasksResponse, error) {
	// Tasks live in one queue per cadence. An empty request queue means "all
	// cadences" (the UI fetches everything and filters by timeframe client-side);
	// a named queue restricts to that cadence.
	var queues []string
	if req.Queue == "" {
		queues = []string{queueHourly, queueDaily, queueWeekly, queueMonthly}
	} else {
		queues = []string{req.Queue}
	}
	s.logger.Debug("ListQueueTasks: request received", "queues", queues)

	var out []*schedulerv1.QueueTask

	// asynq's List*Tasks are paginated; a single page silently caps the count.
	// Page through each state until a short page so the UI's per-cadence totals
	// stay accurate if a queue ever grows past one page (e.g. ~44 per cadence
	// today, but weekly+daily backlogs or a stalled worker could exceed this).
	const pageSize = 100

	for _, queue := range queues {
		for _, state := range []string{"scheduled", "pending", "active"} {
			var lister func(string, ...asynq.ListOption) ([]*asynq.TaskInfo, error)
			switch state {
			case "scheduled":
				lister = s.inspector.ListScheduledTasks
			case "pending":
				lister = s.inspector.ListPendingTasks
			case "active":
				lister = s.inspector.ListActiveTasks
			default:
				continue
			}

			for page := 1; ; page++ {
				infos, err := lister(queue, asynq.PageSize(pageSize), asynq.Page(page))
				if err != nil {
					// Queue may not exist yet (no task enqueued) — skip quietly.
					s.logger.Debug("ListQueueTasks: list failed (queue may be empty)", "queue", queue, "state", state, "page", page, "error", err)
					break
				}
				for _, info := range infos {
					exchange, timeframe := decodePayload(info.Payload)
					t := &schedulerv1.QueueTask{
						State:     state,
						Type:      info.Type,
						Exchange:  exchange,
						Timeframe: timeframe,
						Id:        info.ID,
					}
					if !info.NextProcessAt.IsZero() {
						t.NextProcessAt = timestamppb.New(info.NextProcessAt)
					}
					out = append(out, t)
				}
				if len(infos) < pageSize {
					break
				}
			}
		}
	}

	s.logger.Info("ListQueueTasks: returning tasks", "queues", queues, "count", len(out))
	return &schedulerv1.ListQueueTasksResponse{Tasks: out}, nil
}

func decodePayload(payload []byte) (exchange, timeframe string) {
	var p payloadFields
	if err := json.Unmarshal(payload, &p); err != nil {
		return "-", "-"
	}
	return p.Exchange, p.Timeframe
}
