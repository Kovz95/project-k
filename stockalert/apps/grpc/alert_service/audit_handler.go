package main

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	db "stockalert/database/generated"
	alertv1 "stockalert/gen/go/alert/v1"
)

// itoa converts an int to a string (shorthand for strconv.Itoa).
func itoa(i int) string { return strconv.Itoa(i) }

// GetDashboardStats returns lightweight aggregates for dashboard KPI cards (no large payloads).
func (s *Server) GetDashboardStats(ctx context.Context, req *alertv1.GetDashboardStatsRequest) (*alertv1.GetDashboardStatsResponse, error) {
	today := startOfDay(time.Now(), dayZone(req.GetTimeZone()), 0)
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Active = not paused: a paused alert is kept but never checked (migration 034).
	var activeAlerts, pausedAlerts, triggeredToday, triggersLast7d int64
	err = conn.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM alerts WHERE NOT paused),
			(SELECT COUNT(*) FROM alerts WHERE paused),
			(SELECT COUNT(*) FROM alert_audits WHERE alert_triggered = true AND timestamp >= $1),
			(SELECT COUNT(*) FROM alert_audits WHERE alert_triggered = true AND timestamp >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '7 days')
	`, today).Scan(&activeAlerts, &pausedAlerts, &triggeredToday, &triggersLast7d)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "dashboard stats query: %v", err)
	}

	var watchedSymbols int64
	err = conn.QueryRow(ctx, `
		SELECT COUNT(*) FROM (
			SELECT DISTINCT COALESCE(CASE WHEN is_ratio AND NULLIF(TRIM(ratio), '') IS NOT NULL THEN TRIM(ratio) ELSE NULL END, NULLIF(TRIM(ticker), '')) AS sym
			FROM alerts
			WHERE (is_ratio AND NULLIF(TRIM(ratio), '') IS NOT NULL) OR (NOT is_ratio AND NULLIF(TRIM(ticker), '') IS NOT NULL)
		) t WHERE sym IS NOT NULL AND sym != ''
	`).Scan(&watchedSymbols)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "dashboard watched symbols: %v", err)
	}

	// Active alerts by timeframe (alerts.timeframe may be '1d'/'daily', '1wk'/'weekly', '1h'/'hourly')
	var activeHourly, activeDaily, activeWeekly, activeMonthly int64
	err = conn.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(timeframe, ''))) IN ('hourly', '1h', '1hr')) AS hourly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(timeframe, ''))) IN ('daily', '1d')) AS daily,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(timeframe, ''))) IN ('weekly', '1wk', '1w')) AS weekly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(timeframe, ''))) IN ('monthly', '1mo', '1m')) AS monthly
		FROM alerts
		WHERE NOT paused
	`).Scan(&activeHourly, &activeDaily, &activeWeekly, &activeMonthly)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "dashboard active by timeframe: %v", err)
	}

	// Triggered today by timeframe (alert_audits.evaluation_type is normalized: daily/weekly/hourly)
	var todayHourly, todayDaily, todayWeekly, todayMonthly int64
	err = conn.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'hourly') AS hourly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'daily') AS daily,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'weekly') AS weekly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'monthly') AS monthly
		FROM alert_audits
		WHERE alert_triggered = true AND timestamp >= $1
	`, today).Scan(&todayHourly, &todayDaily, &todayWeekly, &todayMonthly)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "dashboard triggered today by timeframe: %v", err)
	}

	// Triggers last 7d by timeframe
	var last7dHourly, last7dDaily, last7dWeekly, last7dMonthly int64
	err = conn.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'hourly') AS hourly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'daily') AS daily,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'weekly') AS weekly,
			COUNT(*) FILTER (WHERE LOWER(TRIM(COALESCE(evaluation_type, ''))) = 'monthly') AS monthly
		FROM alert_audits
		WHERE alert_triggered = true AND timestamp >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '7 days'
	`).Scan(&last7dHourly, &last7dDaily, &last7dWeekly, &last7dMonthly)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "dashboard triggers 7d by timeframe: %v", err)
	}

	return &alertv1.GetDashboardStatsResponse{
		ActiveAlerts:    int32(activeAlerts),
		PausedAlerts:    int32(pausedAlerts),
		TriggeredToday:  int32(triggeredToday),
		WatchedSymbols:  int32(watchedSymbols),
		TriggersLast_7D: int32(triggersLast7d),
		ActiveAlertsByTimeframe: &alertv1.DashboardTimeframeBreakdown{
			Hourly:  int32(activeHourly),
			Daily:   int32(activeDaily),
			Weekly:  int32(activeWeekly),
			Monthly: int32(activeMonthly),
		},
		TriggeredTodayByTimeframe: &alertv1.DashboardTimeframeBreakdown{
			Hourly:  int32(todayHourly),
			Daily:   int32(todayDaily),
			Weekly:  int32(todayWeekly),
			Monthly: int32(todayMonthly),
		},
		TriggersLast_7DByTimeframe: &alertv1.DashboardTimeframeBreakdown{
			Hourly:  int32(last7dHourly),
			Daily:   int32(last7dDaily),
			Weekly:  int32(last7dWeekly),
			Monthly: int32(last7dMonthly),
		},
	}, nil
}

// GetTriggerCountByDay returns trigger counts per day from alert_audits (same source as dashboard stats).
func (s *Server) GetTriggerCountByDay(ctx context.Context, req *alertv1.GetTriggerCountByDayRequest) (*alertv1.GetTriggerCountByDayResponse, error) {
	days := req.GetDays()
	if days < 7 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	// The last `days` calendar days INCLUDING today, in the reader's zone.
	starts := dayStarts(time.Now(), dayZone(req.GetTimeZone()), int(days))

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// width_bucket gives the 1-based day each trigger falls in.
	rows, err := conn.Query(ctx, `
		SELECT width_bucket(timestamp, $1::timestamptz[])::int AS day, COUNT(*)::bigint
		FROM alert_audits
		WHERE alert_triggered = true AND timestamp >= $2
		GROUP BY 1
	`, starts, starts[0])
	if err != nil {
		return nil, status.Errorf(codes.Internal, "trigger count by day: %v", err)
	}
	defer rows.Close()

	// A day without triggers stays at 0, so the chart has a point for every day.
	out := make([]*alertv1.TriggerCountRow, len(starts))
	for i, start := range starts {
		out[i] = &alertv1.TriggerCountRow{Date: start.Format("2006-01-02")}
	}
	for rows.Next() {
		var day int
		var count int64
		if err := rows.Scan(&day, &count); err != nil {
			return nil, status.Errorf(codes.Internal, "scan trigger count row: %v", err)
		}
		if day >= 1 && day <= len(out) {
			out[day-1].Count = count
		}
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "trigger count rows: %v", err)
	}
	return &alertv1.GetTriggerCountByDayResponse{Rows: out}, nil
}

// auditSkipped is true of a check the checker skipped before reading any price: the alert was off, or it had
// already fired that day (alert.SkipDisabled, alert.SkipAlreadyTriggered, written to trigger_reason since
// 2026-12-26). Such a row has no prices, no evaluation and no error, which also tells the rows written before
// the reason was kept. A skipped check is not a check made: it is in no count of checks, price reads or
// errors, and only the audit log lists it (status filter "skipped").
const auditSkipped = `(price_data_pulled IS NOT TRUE AND conditions_evaluated IS NOT TRUE AND COALESCE(error_message, '') = '')`

func (s *Server) GetAuditSummary(ctx context.Context, req *alertv1.GetAuditSummaryRequest) (*alertv1.GetAuditSummaryResponse, error) {
	days := req.GetDays()
	if days <= 0 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -int(days))
	limit := req.GetLimit()

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	baseQuery := `
		SELECT
			alert_id,
			ticker,
			COALESCE(stock_name, ''),
			COALESCE(exchange, ''),
			COALESCE(timeframe, ''),
			COALESCE(action, ''),
			evaluation_type,
			(COUNT(*) FILTER (WHERE NOT ` + auditSkipped + `))::bigint AS total_checks,
			SUM(CASE WHEN price_data_pulled THEN 1 ELSE 0 END)::bigint AS successful_price_pulls,
			SUM(CASE WHEN conditions_evaluated THEN 1 ELSE 0 END)::bigint AS successful_evaluations,
			SUM(CASE WHEN alert_triggered THEN 1 ELSE 0 END)::bigint AS total_triggers,
			AVG(execution_time_ms)::float8 AS avg_execution_time_ms,
			MAX(timestamp) AS last_check,
			MIN(timestamp) AS first_check
		FROM alert_audits
		WHERE timestamp >= $1
		GROUP BY alert_id, ticker, stock_name, exchange, timeframe, action, evaluation_type
	`
	var rows pgx.Rows
	if limit > 0 {
		query := `SELECT * FROM (` + baseQuery + `) t ORDER BY total_triggers DESC LIMIT $2`
		rows, err = conn.Query(ctx, query, cutoff, limit)
	} else {
		query := baseQuery + ` ORDER BY last_check DESC`
		rows, err = conn.Query(ctx, query, cutoff)
	}
	if err != nil {
		return nil, status.Errorf(codes.Internal, "audit summary query: %v", err)
	}
	defer rows.Close()

	var out []*alertv1.AuditSummaryRow
	for rows.Next() {
		var (
			alertID, ticker, stockName, exchange, timeframe, action, evalType string
			totalChecks, pricePulls, evaluations, triggers                    int64
			avgMs                                                             *float64
			lastCheck, firstCheck                                             time.Time
		)
		err := rows.Scan(
			&alertID, &ticker, &stockName, &exchange, &timeframe, &action, &evalType,
			&totalChecks, &pricePulls, &evaluations, &triggers,
			&avgMs, &lastCheck, &firstCheck,
		)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "scan audit summary row: %v", err)
		}
		avgVal := 0.0
		if avgMs != nil {
			avgVal = *avgMs
		}
		out = append(out, &alertv1.AuditSummaryRow{
			AlertId:               alertID,
			Ticker:                ticker,
			StockName:             stockName,
			Exchange:              exchange,
			Timeframe:             timeframe,
			Action:                action,
			EvaluationType:        evalType,
			TotalChecks:           totalChecks,
			SuccessfulPricePulls:  pricePulls,
			SuccessfulEvaluations: evaluations,
			TotalTriggers:         triggers,
			AvgExecutionTimeMs:    avgVal,
			LastCheck:             timestamppb.New(lastCheck),
			FirstCheck:            timestamppb.New(firstCheck),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "audit summary rows: %v", err)
	}
	return &alertv1.GetAuditSummaryResponse{Rows: out}, nil
}

// GetTopTriggeredAlerts returns the top N alerts by count of rows in alert_audits where alert_triggered = true.
// Only alerts that still exist in the alerts table are returned (INNER JOIN).
func (s *Server) GetTopTriggeredAlerts(ctx context.Context, req *alertv1.GetTopTriggeredAlertsRequest) (*alertv1.GetTopTriggeredAlertsResponse, error) {
	days := req.GetDays()
	if days <= 0 {
		days = 30
	}
	if days > 90 {
		days = 90
	}
	limit := req.GetLimit()
	if limit <= 0 {
		limit = 10
	}
	if limit > 50 {
		limit = 50
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -int(days))

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	query := `
		WITH top AS (
			SELECT alert_id, COUNT(*) AS trigger_count
			FROM alert_audits
			WHERE alert_triggered = true
			AND timestamp >= $1
			GROUP BY alert_id
			ORDER BY trigger_count DESC
			LIMIT $2
		)
		SELECT
			top.trigger_count,
			a.alert_id, a.name, a.stock_name, a.ticker, a.ticker1, a.ticker2,
			a.conditions, a.combination_logic, a.last_triggered, a.action,
			a.timeframe, a.exchange, a.country, a.ratio, a.is_ratio,
			a.multi_timeframe_params,
			a.mixed_timeframe_params, a.raw_payload, a.created_at, a.updated_at,
			a.trigger_on_change, a.paused, a.repeat_within_day
		FROM alerts a
		INNER JOIN top ON top.alert_id::uuid = a.alert_id
		ORDER BY top.trigger_count DESC
	`
	rows, err := conn.Query(ctx, query, cutoff, limit)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "top triggered alerts query: %v", err)
	}
	defer rows.Close()

	var out []*alertv1.TopTriggeredAlert
	for rows.Next() {
		var triggerCount int64
		var a db.Alert
		err := rows.Scan(
			&triggerCount,
			&a.AlertID,
			&a.Name,
			&a.StockName,
			&a.Ticker,
			&a.Ticker1,
			&a.Ticker2,
			&a.Conditions,
			&a.CombinationLogic,
			&a.LastTriggered,
			&a.Action,
			&a.Timeframe,
			&a.Exchange,
			&a.Country,
			&a.Ratio,
			&a.IsRatio,
			&a.MultiTimeframeParams,
			&a.MixedTimeframeParams,
			&a.RawPayload,
			&a.CreatedAt,
			&a.UpdatedAt,
			&a.TriggerOnChange,
			&a.Paused,
			&a.RepeatWithinDay,
		)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "scan top triggered alert: %v", err)
		}
		out = append(out, &alertv1.TopTriggeredAlert{
			Alert:        dbAlertToProto(a),
			TriggerCount: triggerCount,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "top triggered alerts rows: %v", err)
	}

	var totalCount int64
	if err := conn.QueryRow(ctx, "SELECT COUNT(*) FROM alerts").Scan(&totalCount); err != nil {
		return nil, status.Errorf(codes.Internal, "count alerts: %v", err)
	}
	return &alertv1.GetTopTriggeredAlertsResponse{
		Alerts:     out,
		TotalCount: int32(totalCount),
	}, nil
}

func (s *Server) GetPerformanceMetrics(ctx context.Context, req *alertv1.GetPerformanceMetricsRequest) (*alertv1.GetPerformanceMetricsResponse, error) {
	days := req.GetDays()
	if days <= 0 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -int(days))

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	var totalChecks int64
	err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM alert_audits WHERE timestamp >= $1 AND NOT "+auditSkipped, cutoff).Scan(&totalChecks)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "total checks: %v", err)
	}

	var successfulPulls int64
	err = conn.QueryRow(ctx,
		"SELECT COUNT(*) FROM alert_audits WHERE timestamp >= $1 AND price_data_pulled = true",
		cutoff).Scan(&successfulPulls)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "successful pulls: %v", err)
	}

	var cacheHits, totalPulls int64
	// SUM over no rows is NULL (no price pulls in the window), so COALESCE.
	err = conn.QueryRow(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN cache_hit THEN 1 ELSE 0 END), 0),
			COUNT(*)
		FROM alert_audits
		WHERE timestamp >= $1 AND price_data_pulled = true
	`, cutoff).Scan(&cacheHits, &totalPulls)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "cache stats: %v", err)
	}
	cacheHitRate := 0.0
	if totalPulls > 0 {
		cacheHitRate = float64(cacheHits) / float64(totalPulls) * 100
	}

	var avgExecutionMs *float64
	err = conn.QueryRow(ctx, `
		SELECT AVG(execution_time_ms)::float8 FROM alert_audits
		WHERE timestamp >= $1 AND execution_time_ms IS NOT NULL
	`, cutoff).Scan(&avgExecutionMs)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "avg execution: %v", err)
	}
	avgMs := 0.0
	if avgExecutionMs != nil {
		avgMs = *avgExecutionMs
	}

	var totalErrors int64
	err = conn.QueryRow(ctx, `
		SELECT COUNT(*) FROM alert_audits
		WHERE timestamp >= $1
		AND (
			price_data_pulled = false
			OR error_message ILIKE '%No data available%'
			OR error_message ILIKE '%FMP API%'
		)
		AND NOT `+auditSkipped, cutoff).Scan(&totalErrors)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "total errors: %v", err)
	}

	successRate := 0.0
	if totalChecks > 0 {
		successRate = float64(successfulPulls) / float64(totalChecks) * 100
	}
	errorRate := 0.0
	if totalChecks > 0 {
		errorRate = float64(totalErrors) / float64(totalChecks) * 100
	}

	return &alertv1.GetPerformanceMetricsResponse{
		TotalChecks:          totalChecks,
		SuccessfulPricePulls: successfulPulls,
		SuccessRate:          successRate,
		CacheHitRate:         cacheHitRate,
		AvgExecutionTimeMs:   avgMs,
		TotalErrors:          totalErrors,
		ErrorRate:            errorRate,
		AnalysisPeriodDays:   days,
	}, nil
}

func (s *Server) GetAlertHistory(ctx context.Context, req *alertv1.GetAlertHistoryRequest) (*alertv1.GetAlertHistoryResponse, error) {
	alertID := req.GetAlertId()
	if alertID == "" {
		return nil, status.Error(codes.InvalidArgument, "alert_id is required")
	}
	limit := req.GetLimit()
	if limit <= 0 {
		limit = 100
	}
	if limit > 1000 {
		limit = 1000
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	query := `
		SELECT id, timestamp, alert_id, ticker, COALESCE(stock_name,''), COALESCE(exchange,''), COALESCE(timeframe,''),
			COALESCE(action,''), evaluation_type, COALESCE(price_data_pulled, false), COALESCE(price_data_source,''),
			COALESCE(conditions_evaluated, false), COALESCE(alert_triggered, false), COALESCE(trigger_reason,''),
			execution_time_ms, COALESCE(cache_hit, false), COALESCE(error_message,'')
		FROM alert_audits
		WHERE alert_id = $1
		ORDER BY timestamp DESC
		LIMIT $2
	`
	rows, err := conn.Query(ctx, query, alertID, limit)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "alert history query: %v", err)
	}
	defer rows.Close()

	var out []*alertv1.AuditHistoryRow
	for rows.Next() {
		var (
			id                                                            int64
			ts                                                            time.Time
			aid, ticker, stockName, exchange, timeframe, action, evalType string
			pricePulled, conditionsEval, triggered                        bool
			priceSource, triggerReason                                    string
			execMs                                                        *int32
			cacheHit                                                      bool
			errorMsg                                                      string
		)
		err := rows.Scan(
			&id, &ts, &aid, &ticker, &stockName, &exchange, &timeframe, &action, &evalType,
			&pricePulled, &priceSource, &conditionsEval, &triggered, &triggerReason,
			&execMs, &cacheHit, &errorMsg,
		)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "scan history row: %v", err)
		}
		execVal := int32(0)
		if execMs != nil {
			execVal = *execMs
		}
		out = append(out, &alertv1.AuditHistoryRow{
			Id:                  id,
			Timestamp:           timestamppb.New(ts),
			AlertId:             aid,
			Ticker:              ticker,
			StockName:           stockName,
			Exchange:            exchange,
			Timeframe:           timeframe,
			Action:              action,
			EvaluationType:      evalType,
			PriceDataPulled:     pricePulled,
			PriceDataSource:     priceSource,
			ConditionsEvaluated: conditionsEval,
			AlertTriggered:      triggered,
			TriggerReason:       triggerReason,
			ExecutionTimeMs:     execVal,
			CacheHit:            cacheHit,
			ErrorMessage:        errorMsg,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "alert history rows: %v", err)
	}
	return &alertv1.GetAlertHistoryResponse{Rows: out}, nil
}

func (s *Server) GetFailedPriceData(ctx context.Context, req *alertv1.GetFailedPriceDataRequest) (*alertv1.GetFailedPriceDataResponse, error) {
	days := req.GetDays()
	if days <= 0 {
		days = 7
	}
	if days > 90 {
		days = 90
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	cutoff := time.Now().UTC().AddDate(0, 0, -int(days))
	// Failed alerts: price_data_pulled = false OR error like No data / FMP API
	failedQuery := `
		SELECT
			f.alert_id,
			f.ticker,
			COALESCE(f.stock_name, ''),
			COALESCE(f.exchange, ''),
			COALESCE(f.timeframe, ''),
			COUNT(*)::bigint AS failure_count,
			MAX(f.timestamp) AS last_failure,
			MIN(f.timestamp) AS first_failure,
			AVG(f.execution_time_ms)::float8 AS avg_execution_time
		FROM alert_audits f
		WHERE (f.price_data_pulled = false OR f.error_message ILIKE '%No data available%' OR f.error_message ILIKE '%FMP API%')
		AND NOT ` + auditSkipped + `
		AND f.timestamp >= $1
		GROUP BY f.alert_id, f.ticker, f.stock_name, f.exchange, f.timeframe
		ORDER BY failure_count DESC
	`
	rows, err := conn.Query(ctx, failedQuery, cutoff)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed price data query: %v", err)
	}
	defer rows.Close()

	type failedRow struct {
		alertID      string
		ticker       string
		stockName    string
		exchange     string
		timeframe    string
		failureCount int64
		lastFail     time.Time
		firstFail    time.Time
		avgExec      *float64
	}
	var failedRows []failedRow
	for rows.Next() {
		var r failedRow
		err := rows.Scan(&r.alertID, &r.ticker, &r.stockName, &r.exchange, &r.timeframe,
			&r.failureCount, &r.lastFail, &r.firstFail, &r.avgExec)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "scan failed row: %v", err)
		}
		failedRows = append(failedRows, r)
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "failed rows: %v", err)
	}

	// Asset type from stock_metadata (symbol = ticker or symbol = ticker || '-US').
	// Prefetch every failed ticker's asset type in a single query to avoid an
	// N+1 round trip per failed (alert,ticker) group over the reporting window.
	tickerSet := make(map[string]struct{}, len(failedRows))
	for _, r := range failedRows {
		tickerSet[r.ticker] = struct{}{}
	}
	symbols := make([]string, 0, len(tickerSet)*2)
	for t := range tickerSet {
		symbols = append(symbols, t, t+"-US")
	}
	assetTypeBySymbol := make(map[string]string, len(symbols))
	if len(symbols) > 0 {
		atRows, err := conn.Query(ctx,
			`SELECT symbol, COALESCE(asset_type, 'Unknown') FROM stock_metadata WHERE symbol = ANY($1)`,
			symbols)
		if err == nil {
			for atRows.Next() {
				var sym, at string
				if scanErr := atRows.Scan(&sym, &at); scanErr == nil {
					if at == "" {
						at = "Unknown"
					}
					assetTypeBySymbol[sym] = at
				}
			}
			atRows.Close()
		}
	}
	getAssetType := func(ticker string) string {
		if at, ok := assetTypeBySymbol[ticker]; ok {
			return at
		}
		if at, ok := assetTypeBySymbol[ticker+"-US"]; ok {
			return at
		}
		return "Unknown"
	}

	var outRows []*alertv1.FailedAlertRow
	assetCount := make(map[string]struct{ failedAlerts, failureCount int64 })
	exchangeCount := make(map[string]struct{ failedAlerts, failureCount int64 })

	for _, r := range failedRows {
		assetType := getAssetType(r.ticker)
		avgExec := 0.0
		if r.avgExec != nil {
			avgExec = *r.avgExec
		}
		outRows = append(outRows, &alertv1.FailedAlertRow{
			AlertId:          r.alertID,
			Ticker:           r.ticker,
			StockName:        r.stockName,
			Exchange:         r.exchange,
			Timeframe:        r.timeframe,
			AssetType:        assetType,
			FailureCount:     r.failureCount,
			LastFailure:      timestamppb.New(r.lastFail),
			FirstFailure:     timestamppb.New(r.firstFail),
			AvgExecutionTime: avgExec,
		})
		a := assetCount[assetType]
		a.failedAlerts++
		a.failureCount += r.failureCount
		assetCount[assetType] = a
		ex := r.exchange
		if ex == "" {
			ex = "(empty)"
		}
		e := exchangeCount[ex]
		e.failedAlerts++
		e.failureCount += r.failureCount
		exchangeCount[ex] = e
	}

	var totalFailures int64
	for _, r := range failedRows {
		totalFailures += r.failureCount
	}
	totalFailedAlerts := int64(len(failedRows))

	var totalChecks int64
	err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM alert_audits WHERE timestamp >= $1 AND NOT "+auditSkipped, cutoff).Scan(&totalChecks)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "total checks for failure rate: %v", err)
	}
	failureRate := 0.0
	if totalChecks > 0 {
		failureRate = float64(totalFailures) / float64(totalChecks) * 100
	}

	var assetBreakdown []*alertv1.AssetTypeBreakdownRow
	for at, c := range assetCount {
		assetBreakdown = append(assetBreakdown, &alertv1.AssetTypeBreakdownRow{
			AssetType:    at,
			FailedAlerts: c.failedAlerts,
			FailureCount: c.failureCount,
		})
	}
	var exchangeBreakdown []*alertv1.ExchangeBreakdownRow
	for ex, c := range exchangeCount {
		exchangeBreakdown = append(exchangeBreakdown, &alertv1.ExchangeBreakdownRow{
			Exchange:     ex,
			FailedAlerts: c.failedAlerts,
			FailureCount: c.failureCount,
		})
	}

	return &alertv1.GetFailedPriceDataResponse{
		Rows:               outRows,
		TotalFailedAlerts:  totalFailedAlerts,
		TotalFailures:      totalFailures,
		FailureRate:        failureRate,
		AssetTypeBreakdown: assetBreakdown,
		ExchangeBreakdown:  exchangeBreakdown,
	}, nil
}

// GetAuditLog returns a paginated, filtered, sorted list of individual audit rows.
func (s *Server) GetAuditLog(ctx context.Context, req *alertv1.GetAuditLogRequest) (*alertv1.GetAuditLogResponse, error) {
	days := req.GetDays()
	if days <= 0 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	page := req.GetPage()
	if page <= 0 {
		page = 1
	}
	pageSize := req.GetPageSize()
	if pageSize <= 0 {
		pageSize = 50
	}
	if pageSize > 200 {
		pageSize = 200
	}

	// Whitelist sort columns to prevent SQL injection
	sortFieldMap := map[string]string{
		"timestamp":         "timestamp",
		"ticker":            "ticker",
		"execution_time_ms": "execution_time_ms",
		"alert_id":          "alert_id",
		"evaluation_type":   "evaluation_type",
		"exchange":          "exchange",
		"timeframe":         "timeframe",
	}
	sortCol := "timestamp"
	if col, ok := sortFieldMap[req.GetSortField()]; ok {
		sortCol = col
	}
	sortDir := "DESC"
	if req.GetSortDirection() == "asc" {
		sortDir = "ASC"
	}

	cutoff := time.Now().UTC().AddDate(0, 0, -int(days))

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Build dynamic WHERE clauses
	conditions := []string{"timestamp >= $1"}
	args := []interface{}{cutoff}
	argIdx := 2

	if v := req.GetAlertId(); v != "" {
		conditions = append(conditions, "alert_id ILIKE $"+itoa(argIdx))
		args = append(args, "%"+v+"%")
		argIdx++
	}
	if v := req.GetTicker(); v != "" {
		conditions = append(conditions, "ticker ILIKE $"+itoa(argIdx))
		args = append(args, "%"+v+"%")
		argIdx++
	}
	if v := req.GetEvaluationType(); v != "" {
		conditions = append(conditions, "evaluation_type = $"+itoa(argIdx))
		args = append(args, v)
		argIdx++
	}
	if v := req.GetStatusFilter(); v != "" {
		switch v {
		case "success":
			conditions = append(conditions, "price_data_pulled = true AND conditions_evaluated = true")
		case "error":
			conditions = append(conditions, "(price_data_pulled = false OR error_message != '') AND NOT "+auditSkipped)
		case "skipped":
			conditions = append(conditions, auditSkipped)
		case "triggered":
			conditions = append(conditions, "alert_triggered = true")
		case "not_triggered":
			conditions = append(conditions, "alert_triggered = false")
		}
	}

	whereClause := "WHERE " + conditions[0]
	for _, c := range conditions[1:] {
		whereClause += " AND " + c
	}

	// Count query (parallel-safe: same filters)
	countQuery := "SELECT COUNT(*) FROM alert_audits " + whereClause
	var totalCount int64
	if err := conn.QueryRow(ctx, countQuery, args...).Scan(&totalCount); err != nil {
		return nil, status.Errorf(codes.Internal, "audit log count: %v", err)
	}

	offset := (int(page) - 1) * int(pageSize)

	dataQuery := `
		SELECT id, timestamp, alert_id, ticker, COALESCE(stock_name,''), COALESCE(exchange,''), COALESCE(timeframe,''),
			COALESCE(action,''), evaluation_type, COALESCE(price_data_pulled, false), COALESCE(price_data_source,''),
			COALESCE(conditions_evaluated, false), COALESCE(alert_triggered, false), COALESCE(trigger_reason,''),
			execution_time_ms, COALESCE(cache_hit, false), COALESCE(error_message,'')
		FROM alert_audits
		` + whereClause + `
		ORDER BY ` + sortCol + ` ` + sortDir + `
		LIMIT $` + itoa(argIdx) + ` OFFSET $` + itoa(argIdx+1)

	args = append(args, pageSize, offset)

	rows, err := conn.Query(ctx, dataQuery, args...)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "audit log query: %v", err)
	}
	defer rows.Close()

	var out []*alertv1.AuditHistoryRow
	for rows.Next() {
		var (
			id                                                            int64
			ts                                                            time.Time
			aid, ticker, stockName, exchange, timeframe, action, evalType string
			pricePulled, conditionsEval, triggered                        bool
			priceSource, triggerReason                                    string
			execMs                                                        *int32
			cacheHit                                                      bool
			errorMsg                                                      string
		)
		err := rows.Scan(
			&id, &ts, &aid, &ticker, &stockName, &exchange, &timeframe, &action, &evalType,
			&pricePulled, &priceSource, &conditionsEval, &triggered, &triggerReason,
			&execMs, &cacheHit, &errorMsg,
		)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "scan audit log row: %v", err)
		}
		execVal := int32(0)
		if execMs != nil {
			execVal = *execMs
		}
		out = append(out, &alertv1.AuditHistoryRow{
			Id:                  id,
			Timestamp:           timestamppb.New(ts),
			AlertId:             aid,
			Ticker:              ticker,
			StockName:           stockName,
			Exchange:            exchange,
			Timeframe:           timeframe,
			Action:              action,
			EvaluationType:      evalType,
			PriceDataPulled:     pricePulled,
			PriceDataSource:     priceSource,
			ConditionsEvaluated: conditionsEval,
			AlertTriggered:      triggered,
			TriggerReason:       triggerReason,
			ExecutionTimeMs:     execVal,
			CacheHit:            cacheHit,
			ErrorMessage:        errorMsg,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "audit log rows: %v", err)
	}

	return &alertv1.GetAuditLogResponse{
		Rows:       out,
		TotalCount: totalCount,
		Page:       page,
		PageSize:   pageSize,
	}, nil
}

func (s *Server) ClearAuditData(ctx context.Context, req *alertv1.ClearAuditDataRequest) (*alertv1.ClearAuditDataResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	tag, err := conn.Exec(ctx, "DELETE FROM alert_audits")
	if err != nil {
		return nil, status.Errorf(codes.Internal, "clear audit data: %v", err)
	}
	return &alertv1.ClearAuditDataResponse{DeletedCount: tag.RowsAffected()}, nil
}
