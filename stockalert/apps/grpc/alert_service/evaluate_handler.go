package main

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/alert"
	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
	alertv1 "stockalert/gen/go/alert/v1"
)

func (s *Server) EvaluateExchange(ctx context.Context, req *alertv1.EvaluateExchangeRequest) (*alertv1.EvaluateExchangeResponse, error) {
	exchange := req.GetExchange()
	if exchange == "" {
		return nil, status.Error(codes.InvalidArgument, "exchange is required")
	}
	timeframe := req.GetTimeframe()
	if timeframe == "" {
		timeframe = "daily"
	}

	start := time.Now()
	slog.Info("evaluate starting", "exchange", exchange, "timeframe", timeframe)

	// Hourly: skip if exchange is closed
	if timeframe == "hourly" && !calendar.IsExchangeOpen(exchange, time.Now()) {
		slog.Info("evaluate skipped: exchange closed", "exchange", exchange, "timeframe", timeframe)
		return &alertv1.EvaluateExchangeResponse{
			Success: false,
			Message: fmt.Sprintf("%s is currently closed", exchange),
		}, nil
	}

	// 1. Load alerts for this exchange + timeframe.
	// Exchange: alerts may be stored with calendar symbol (e.g. "ATHENS") or display name (e.g. "Athens Stock Exchange").
	// Timeframe: alerts may be stored as "1d"/"1wk"/"1h" (Streamlit) or "daily"/"weekly"/"hourly".
	exchangesToQuery := []string{exchange}
	if sched, ok := calendar.ExchangeSchedules[exchange]; ok && sched.Name != "" && sched.Name != exchange {
		exchangesToQuery = append(exchangesToQuery, sched.Name)
	}
	timeframesToQuery := alert.TimeframeQueryVariants(timeframe)

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "acquire connection: %v", err)
	}
	defer conn.Release()

	q := db.New(conn)
	alerts, err := q.ListAlertsByExchangeAndTimeframes(ctx, db.ListAlertsByExchangeAndTimeframesParams{
		Exchanges:  exchangesToQuery,
		Timeframes: timeframesToQuery,
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list alerts: %v", err)
	}
	slog.Info("evaluate loaded alerts", "exchange", exchange, "timeframe", timeframe, "count", len(alerts))

	// Serialize the evaluation itself: the Checker's deferred audit/trigger
	// buffers and the shared Accumulator are process-global, so overlapping
	// evaluations would corrupt each other. The deferred FlushAll guarantees
	// this eval's embeds are always sent (even on error) and never left in the
	// accumulator to be flushed — misattributed — by a later evaluation.
	s.evalMu.Lock()
	defer s.evalMu.Unlock()
	defer s.accum.FlushAll()

	// 3. Pre-warm alert checker cache
	since := sinceDate(timeframe)
	if err := s.checker.PreWarmCache(ctx, alerts, timeframe, since); err != nil {
		slog.Warn("evaluate prewarm cache failed", "exchange", exchange, "timeframe", timeframe, "error", err)
	}

	// 4. Evaluate alerts; accumulate Discord embeds for triggered ones
	onTriggered := func(a db.Alert, result alert.CheckResult) {
		ticker := primaryTicker(&a)
		webhookURL := s.router.ResolveWebhookURL(
			ticker,
			timeframe,
			exchange,
			a.IsRatio.Bool && a.IsRatio.Valid,
		)
		conditions := []string{"Conditions met"}
		var values []discord.ConditionValues
		if len(result.Readings) > 0 {
			// What the checker evaluated, with the values on the triggering bar.
			conditions, values = embedConditions(result.Readings)
		} else if parsed, err := alert.ExtractConditions(a.Conditions); err == nil && len(parsed) > 0 {
			conditions = parsed
		}
		embed := discord.FormatAlertEmbed(discord.AlertInfo{
			Name:       a.Name,
			Ticker:     ticker,
			StockName:  pgText(a.StockName),
			Action:     pgText(a.Action),
			Timeframe:  timeframe,
			Exchange:   pgText(a.Exchange),
			Economy:    s.router.GetEconomy(ticker),
			ISIN:       s.router.GetISIN(ticker),
			Conditions: conditions,
			Values:     values,
		})
		s.accum.Add(webhookURL, embed)
	}

	stats, err := s.checker.CheckAlerts(ctx, alerts, timeframe, onTriggered)
	if err != nil {
		slog.Error("evaluate check alerts failed", "exchange", exchange, "timeframe", timeframe, "error", err)
		return &alertv1.EvaluateExchangeResponse{
			Success: false,
			Message: fmt.Sprintf("alert evaluation failed: %v", err),
		}, nil
	}

	// Discord notifications are flushed by the deferred FlushAll above.

	dur := time.Since(start).Seconds()
	slog.Info("evaluate complete",
		"exchange", exchange, "timeframe", timeframe,
		"duration_seconds", dur, "triggered", stats.Triggered, "total", stats.Total)

	return &alertv1.EvaluateExchangeResponse{
		Success:         true,
		Message:         fmt.Sprintf("Evaluated %d alerts for %s/%s: %d triggered", stats.Total, exchange, timeframe, stats.Triggered),
		AlertsTotal:     int32(stats.Total),
		AlertsTriggered: int32(stats.Triggered),
		PricesUpdated:   int32(0),
		DurationSeconds: dur,
	}, nil
}

func sinceDate(timeframe string) time.Time {
	now := time.Now().UTC()
	switch timeframe {
	case "hourly":
		return now.AddDate(0, 0, -7)
	default:
		return now.AddDate(0, 0, -365)
	}
}

// embedConditions turns the checker's readings into the embed's conditions and
// live values, tagging a mixed-timeframe group's conditions with its timeframe.
// Kept in step with the scheduler worker's copy
// (apps/scheduler/internal/handler/common.go).
func embedConditions(readings []alert.ConditionReading) ([]string, []discord.ConditionValues) {
	conds := make([]string, len(readings))
	values := make([]discord.ConditionValues, len(readings))
	for i, r := range readings {
		conds[i] = r.Condition
		if r.Timeframe != "" {
			conds[i] = discord.TagTimeframe(r.Timeframe, r.Condition)
		}
		values[i].Met = r.Met
		for _, v := range r.Values {
			values[i].Readings = append(values[i].Readings, discord.Reading{
				Op: v.Op, Left: v.Left, Right: v.Right,
				LeftLiteral: v.LeftLiteral, RightLiteral: v.RightLiteral,
			})
		}
	}
	return conds, values
}

func primaryTicker(a *db.Alert) string {
	if a.IsRatio.Bool && a.IsRatio.Valid {
		if a.Ticker1.Valid {
			return a.Ticker1.String
		}
		return ""
	}
	if a.Ticker.Valid {
		return a.Ticker.String
	}
	return ""
}

func pgText(t pgtype.Text) string {
	if t.Valid {
		return t.String
	}
	return ""
}
