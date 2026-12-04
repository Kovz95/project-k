package handler

import (
	"context"
	"encoding/json"
	"time"

	"github.com/hibiken/asynq"

	"stockalert/apps/scheduler/internal/tasks"
)

// MonthlyHandler processes task:monthly payloads (one exchange per task).
type MonthlyHandler struct {
	*Common
}

// ProcessTask implements asynq.Handler.
func (h *MonthlyHandler) ProcessTask(ctx context.Context, t *asynq.Task) error {
	var p tasks.Payload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		h.Logger.Error("monthly task unmarshal error", "error", err, "raw_payload", string(t.Payload()))
		return err
	}
	if p.Exchange == "" {
		p.Exchange = "NYSE"
	}
	if p.Timeframe == "" {
		p.Timeframe = "monthly"
	}
	h.Logger.Info("monthly task received", "exchange", p.Exchange, "timeframe", p.Timeframe)
	if h.skipEarlyScheduledRun(p, "monthly", time.Now()) {
		return nil
	}
	statusNotifier := h.statusNotifierFor("monthly", "1mo")
	_, _, err := h.Execute(ctx, p.Exchange, "monthly", statusNotifier)
	return err
}

// NewMonthlyHandler returns a handler for monthly tasks.
func NewMonthlyHandler(c *Common) *MonthlyHandler {
	return &MonthlyHandler{Common: c}
}
