package main

import (
	"context"
	"encoding/json"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	db "stockalert/database/generated"
	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// statusPayload mirrors the JSON stored in app_documents by the scheduler status manager.
type statusPayload struct {
	Status     string         `json:"status"`
	Heartbeat  string         `json:"heartbeat"`
	CurrentJob *statusJob     `json:"current_job,omitempty"`
	LastRun    *statusLastRun `json:"last_run,omitempty"`
	LastError  *statusError   `json:"last_error,omitempty"`
}

type statusJob struct {
	Exchange  string `json:"exchange"`
	Timeframe string `json:"timeframe"`
	Started   string `json:"started"`
}

type statusLastRun struct {
	Exchange    string `json:"exchange"`
	Timeframe   string `json:"timeframe"`
	CompletedAt string `json:"completed_at"`
}

type statusError struct {
	Exchange  string `json:"exchange"`
	Timeframe string `json:"timeframe"`
	Message   string `json:"message"`
	Time      string `json:"time"`
}

func (s *Server) GetSchedulerStatus(ctx context.Context, _ *schedulerv1.GetSchedulerStatusRequest) (*schedulerv1.GetSchedulerStatusResponse, error) {
	s.logger.Debug("GetSchedulerStatus: request received")

	queries := db.New(s.pool)

	s.logger.Debug("GetSchedulerStatus: fetching app_document", "key", "scheduler_status")
	doc, err := queries.GetAppDocument(ctx, "scheduler_status")
	if err != nil {
		s.logger.Warn("GetSchedulerStatus: scheduler_status document not found, returning unknown",
			"error", err,
		)
		return &schedulerv1.GetSchedulerStatusResponse{
			Status: "unknown",
		}, nil
	}
	s.logger.Debug("GetSchedulerStatus: document fetched", "payload_bytes", len(doc.Payload))

	var payload statusPayload
	if err := json.Unmarshal(doc.Payload, &payload); err != nil {
		s.logger.Error("GetSchedulerStatus: failed to unmarshal status payload", "error", err)
		return nil, err
	}
	s.logger.Info("GetSchedulerStatus: status parsed",
		"status", payload.Status,
		"heartbeat", payload.Heartbeat,
		"has_current_job", payload.CurrentJob != nil,
		"has_last_run", payload.LastRun != nil,
		"has_last_error", payload.LastError != nil,
	)

	resp := &schedulerv1.GetSchedulerStatusResponse{
		Status: payload.Status,
	}

	if t, err := time.Parse(time.RFC3339, payload.Heartbeat); err == nil {
		resp.Heartbeat = timestamppb.New(t)
		heartbeatAge := time.Since(t)
		s.logger.Debug("GetSchedulerStatus: heartbeat parsed",
			"heartbeat", t.UTC().Format(time.RFC3339),
			"age_seconds", int(heartbeatAge.Seconds()),
		)
	} else if payload.Heartbeat != "" {
		s.logger.Warn("GetSchedulerStatus: failed to parse heartbeat", "raw", payload.Heartbeat, "error", err)
	}

	if j := payload.CurrentJob; j != nil {
		s.logger.Info("GetSchedulerStatus: active job detected",
			"exchange", j.Exchange,
			"timeframe", j.Timeframe,
			"started", j.Started,
		)
		resp.CurrentJob = &schedulerv1.CurrentJob{
			Exchange:  j.Exchange,
			Timeframe: j.Timeframe,
		}
		if t, err := time.Parse(time.RFC3339, j.Started); err == nil {
			resp.CurrentJob.Started = timestamppb.New(t)
			s.logger.Debug("GetSchedulerStatus: current job running duration",
				"duration_seconds", int(time.Since(t).Seconds()),
			)
		} else {
			s.logger.Warn("GetSchedulerStatus: failed to parse current job start time",
				"raw", j.Started, "error", err,
			)
		}
	}

	if lr := payload.LastRun; lr != nil {
		s.logger.Debug("GetSchedulerStatus: last run info",
			"exchange", lr.Exchange,
			"timeframe", lr.Timeframe,
			"completed_at", lr.CompletedAt,
		)
		resp.LastRun = &schedulerv1.LastRun{
			Exchange:  lr.Exchange,
			Timeframe: lr.Timeframe,
		}
		if t, err := time.Parse(time.RFC3339, lr.CompletedAt); err == nil {
			resp.LastRun.CompletedAt = timestamppb.New(t)
		} else {
			s.logger.Warn("GetSchedulerStatus: failed to parse last run completed_at",
				"raw", lr.CompletedAt, "error", err,
			)
		}
	}

	if le := payload.LastError; le != nil {
		s.logger.Warn("GetSchedulerStatus: last error present",
			"exchange", le.Exchange,
			"timeframe", le.Timeframe,
			"message", le.Message,
			"time", le.Time,
		)
		resp.LastError = &schedulerv1.LastError{
			Exchange:  le.Exchange,
			Timeframe: le.Timeframe,
			Message:   le.Message,
		}
		if t, err := time.Parse(time.RFC3339, le.Time); err == nil {
			resp.LastError.Time = timestamppb.New(t)
		} else {
			s.logger.Warn("GetSchedulerStatus: failed to parse last error time",
				"raw", le.Time, "error", err,
			)
		}
	}

	if s.inspector != nil {
		// Aggregate counts across the three per-cadence queues, and report each
		// queue's paused state independently so the UI can show per-tab status.
		var size, active, pending, scheduled, retry, archived int
		pausedCount := 0
		queues := []struct {
			name string
			set  func(bool)
		}{
			{queueHourly, func(p bool) { resp.HourlyPaused = p }},
			{queueDaily, func(p bool) { resp.DailyPaused = p }},
			{queueWeekly, func(p bool) { resp.WeeklyPaused = p }},
			{queueMonthly, func(p bool) { resp.MonthlyPaused = p }},
		}
		for _, q := range queues {
			info, err := s.inspector.GetQueueInfo(q.name)
			if err != nil {
				// A queue with no task ever enqueued does not exist yet; treat it
				// as running (not paused) with zero counts. Common on fresh deploy
				// before the first schedule cycle.
				s.logger.Warn("GetSchedulerStatus: failed to get queue info (treating as empty/running)", "queue", q.name, "error", err)
				q.set(false)
				continue
			}
			q.set(info.Paused)
			if info.Paused {
				pausedCount++
			}
			size += info.Size
			active += info.Active
			pending += info.Pending
			scheduled += info.Scheduled
			retry += info.Retry
			archived += info.Archived
			s.logger.Debug("GetSchedulerStatus: queue info fetched",
				"queue", q.name,
				"size", info.Size,
				"active", info.Active,
				"pending", info.Pending,
				"paused", info.Paused,
			)
		}
		resp.QueueSize = int32(size)
		resp.ActiveWorkers = int32(active)
		// queue_paused stays an aggregate: true only when ALL cadences are paused.
		resp.QueuePaused = pausedCount == len(queues)

		// Derive the top-level status from real-time asynq signals rather than the
		// stored status string. That string is written per-job to a single shared
		// app_document, so under worker concurrency it is clobbered and stale — it
		// could otherwise read "running" forever (UpdateSuccess also wrote
		// "running"), or stay "error" after one exchange failed until another job
		// happened to overwrite it. The asynq active/paused counts reflect what is
		// actually happening now. last_run / last_error below still carry the
		// stored detail for context.
		switch {
		case active > 0:
			resp.Status = "running"
		case resp.QueuePaused:
			resp.Status = "paused"
		default:
			resp.Status = "idle"
		}
		resp.QueueBreakdown = &schedulerv1.QueueBreakdown{
			Pending:   int32(pending),
			Scheduled: int32(scheduled),
			Active:    int32(active),
			Retry:     int32(retry),
			Archived:  int32(archived),
		}
		s.logger.Info("GetSchedulerStatus: queue info aggregated",
			"size", size,
			"active", active,
			"hourly_paused", resp.HourlyPaused,
			"daily_paused", resp.DailyPaused,
			"weekly_paused", resp.WeeklyPaused,
			"monthly_paused", resp.MonthlyPaused,
		)

		s.logger.Debug("GetSchedulerStatus: fetching asynq server list")
		if servers, err := s.inspector.Servers(); err == nil {
			resp.WorkerProcesses = int32(len(servers))
			s.logger.Info("GetSchedulerStatus: worker processes counted",
				"worker_processes", len(servers),
			)
			for i, srv := range servers {
				s.logger.Debug("GetSchedulerStatus: worker server detail",
					"index", i,
					"host", srv.Host,
					"pid", srv.PID,
					"status", srv.Status,
					"concurrency", srv.Concurrency,
					"active_workers", srv.ActiveWorkers,
				)
			}
		} else {
			s.logger.Warn("GetSchedulerStatus: failed to list asynq servers", "error", err)
		}
	} else {
		s.logger.Debug("GetSchedulerStatus: inspector not available, skipping queue info")
	}

	s.logger.Debug("GetSchedulerStatus: response ready",
		"status", resp.Status,
		"queue_size", resp.QueueSize,
		"active_workers", resp.ActiveWorkers,
		"worker_processes", resp.WorkerProcesses,
	)

	return resp, nil
}
