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
	"stockalert/inbox"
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
	// Deferred after FlushAll so it runs before it: in-app first, as in the
	// worker. Errors are only logged.
	defer s.flushInbox(ctx)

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
		info := discord.AlertInfo{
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
			Note:       calendar.RollNote([]string{ticker, pgText(a.Ticker2)}, time.Now()),
		}
		s.accum.Add(webhookURL, discord.FormatAlertEmbed(info))

		// In-app channels get the alert with their full routing (economy plus
		// condition/ticker/portfolio rules), even though this path's Discord
		// send is economy-only.
		if s.inbox != nil {
			isRatio := a.IsRatio.Bool && a.IsRatio.Valid
			pair := ""
			if isRatio && a.Ticker1.Valid && a.Ticker2.Valid {
				pair = a.Ticker1.String + "/" + a.Ticker2.String
			}
			s.inbox.Add(inbox.FromAlertInfo(info, inbox.Meta{
				Source:  inbox.SourceManualEval,
				AlertID: result.AlertID,
				IsRatio: isRatio,
				Pair:    pair,
				IsETF:   s.router.IsETF(ticker),
			}))
		}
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

// flushInbox stores the evaluation's in-app notifications on a context of its
// own (the RPC's may be cancelled by now), logging rather than failing.
func (s *Server) flushInbox(ctx context.Context) {
	if s.inbox == nil {
		return
	}
	fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	n, err := s.inbox.Flush(fctx)
	if err != nil {
		slog.Warn("in-app inbox flush failed; Discord unaffected", "error", err)
		return
	}
	if n > 0 {
		slog.Info("in-app inbox stored triggered alerts", "count", n, "source", inbox.SourceManualEval)
	}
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
				Note: v.Note,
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
