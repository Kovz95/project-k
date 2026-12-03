package main

import (
	"context"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertv1 "stockalert/gen/go/alert/v1"
)

// Incrementally compute forward-return outcomes for triggered alerts that don't
// have one yet for this horizon, within the lookback window. Entry = the close
// on (or the last trading day before) the trigger day; exit = the close
// `horizon` trading days later, found by offsetting within the ticker's own
// series. Only matured triggers (that have both bars) are inserted; the
// ON CONFLICT / NOT EXISTS pair makes it idempotent. Ticker matches exact
// (alert_audits.ticker ↔ daily_prices.ticker), same as the price join elsewhere.
const computeSignalOutcomesSQL = `
INSERT INTO signal_outcomes
    (alert_audit_id, alert_id, ticker, stock_name, trigger_time, horizon_days,
     entry_date, entry_close, exit_date, exit_close, return_pct)
SELECT t.id, t.alert_id, t.ticker, t.stock_name, t.timestamp, $1,
       e.date, e.close, x.date, x.close,
       CASE WHEN e.close > 0 THEN (x.close - e.close) / e.close * 100 ELSE NULL END
FROM (
    SELECT aa.id, aa.alert_id, aa.ticker, aa.stock_name, aa.timestamp,
           (aa.timestamp AT TIME ZONE 'UTC')::date AS trig_date
    FROM alert_audits aa
    WHERE aa.alert_triggered = true
      AND aa.timestamp >= NOW() - make_interval(days => $3::int)
      AND NOT EXISTS (
          SELECT 1 FROM signal_outcomes so
          WHERE so.alert_audit_id = aa.id AND so.horizon_days = $1
      )
    ORDER BY aa.timestamp DESC
    LIMIT $2
) t
JOIN LATERAL (
    SELECT dp.date, dp.close FROM daily_prices dp
    WHERE dp.ticker = t.ticker AND dp.date <= t.trig_date
    ORDER BY dp.date DESC LIMIT 1
) e ON true
JOIN LATERAL (
    SELECT dp.date, dp.close FROM daily_prices dp
    WHERE dp.ticker = t.ticker AND dp.date > e.date
    ORDER BY dp.date ASC OFFSET ($1 - 1) LIMIT 1
) x ON true
ON CONFLICT (alert_audit_id, horizon_days) DO NOTHING
`

const signalSummarySQL = `
SELECT COUNT(*)::int,
       COALESCE(AVG(return_pct), 0),
       COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY return_pct), 0),
       COALESCE(AVG(CASE WHEN return_pct > 0 THEN 1.0 ELSE 0.0 END) * 100, 0)
FROM signal_outcomes
WHERE horizon_days = $1
  AND return_pct IS NOT NULL
  AND trigger_time >= NOW() - make_interval(days => $2::int)
`

const signalPerAlertSQL = `
SELECT COALESCE(alert_id, ''), COALESCE(MAX(stock_name), ''), ticker,
       COUNT(*)::int,
       AVG(return_pct),
       AVG(CASE WHEN return_pct > 0 THEN 1.0 ELSE 0.0 END) * 100
FROM signal_outcomes
WHERE horizon_days = $1
  AND return_pct IS NOT NULL
  AND trigger_time >= NOW() - make_interval(days => $2::int)
GROUP BY alert_id, ticker
ORDER BY AVG(return_pct) DESC
LIMIT $3
`

// Cap the incremental compute per call so the first (backfill) call stays well
// under request timeouts; a 90-day window is comfortably within this.
const signalComputeLimit = 30000

func (s *Server) GetSignalPerformance(
	ctx context.Context,
	req *alertv1.GetSignalPerformanceRequest,
) (*alertv1.GetSignalPerformanceResponse, error) {
	horizon := req.GetHorizonDays()
	if horizon <= 0 {
		horizon = 5
	}
	if horizon > 60 {
		horizon = 60
	}
	lookback := req.GetLookbackDays()
	if lookback <= 0 {
		lookback = 90
	}
	if lookback > 365 {
		lookback = 365
	}
	topAlerts := req.GetTopAlerts()
	if topAlerts <= 0 {
		topAlerts = 5
	}
	if topAlerts > 50 {
		topAlerts = 50
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// 1. Incremental backfill of outcomes for this horizon.
	tag, err := conn.Exec(ctx, computeSignalOutcomesSQL, horizon, signalComputeLimit, lookback)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "compute signal outcomes: %v", err)
	}
	computedNow := int32(tag.RowsAffected())

	// 2. Aggregate summary.
	var maturedCount int32
	var avgRet, medianRet, winRate float64
	if err := conn.QueryRow(ctx, signalSummarySQL, horizon, lookback).
		Scan(&maturedCount, &avgRet, &medianRet, &winRate); err != nil {
		return nil, status.Errorf(codes.Internal, "signal summary: %v", err)
	}

	resp := &alertv1.GetSignalPerformanceResponse{
		HorizonDays:     horizon,
		LookbackDays:    lookback,
		MaturedCount:    maturedCount,
		AvgReturnPct:    avgRet,
		MedianReturnPct: medianRet,
		WinRatePct:      winRate,
		ComputedNow:     computedNow,
	}

	// 3. Per-alert breakdown.
	rows, err := conn.Query(ctx, signalPerAlertSQL, horizon, lookback, topAlerts)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "signal per-alert: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			alertID, alertName, ticker string
			count                      int32
			avg, win                   float64
		)
		if err := rows.Scan(&alertID, &alertName, &ticker, &count, &avg, &win); err != nil {
			return nil, status.Errorf(codes.Internal, "scan signal per-alert: %v", err)
		}
		resp.PerAlert = append(resp.PerAlert, &alertv1.SignalPerformanceAlert{
			AlertId:      alertID,
			AlertName:    alertName,
			Ticker:       ticker,
			Count:        count,
			AvgReturnPct: avg,
			WinRatePct:   win,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "signal per-alert rows: %v", err)
	}

	return resp, nil
}
