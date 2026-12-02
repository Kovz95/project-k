package main

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/calendar"
	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// hourlyRunOffset is how long after a candle closes the hourly job actually
// fires. Mirrors hourlyOffset in apps/scheduler/internal/schedule/scheduler.go
// (kept in sync manually, like the daily close+40min offset duplicated here).
const hourlyRunOffset = 10 * time.Minute

func (s *Server) GetExchangeSchedule(ctx context.Context, req *schedulerv1.GetExchangeScheduleRequest) (*schedulerv1.GetExchangeScheduleResponse, error) {
	timeframe := req.GetTimeframe()
	if timeframe == "" {
		timeframe = "daily"
		s.logger.Debug("GetExchangeSchedule: timeframe defaulted", "timeframe", timeframe)
	} else {
		s.logger.Debug("GetExchangeSchedule: request received", "timeframe", timeframe)
	}

	now := time.Now()
	eastern, _ := time.LoadLocation("America/New_York")
	nowET := now.In(eastern)
	s.logger.Debug("GetExchangeSchedule: reference time set",
		"now_utc", now.UTC().Format(time.RFC3339),
		"now_et", nowET.Format(time.RFC3339),
	)

	symbols := make([]string, 0, len(calendar.ExchangeSchedules))
	for sym := range calendar.ExchangeSchedules {
		symbols = append(symbols, sym)
	}
	s.logger.Debug("GetExchangeSchedule: fetching last runs",
		"exchange_count", len(symbols),
		"timeframe", timeframe,
	)

	queryStart := time.Now()
	lastRuns := fetchLastRuns(ctx, s.pool, symbols, timeframe)
	s.logger.Info("GetExchangeSchedule: last runs fetched",
		"timeframe", timeframe,
		"exchanges_with_data", len(lastRuns),
		"total_exchanges", len(symbols),
		"query_duration_ms", time.Since(queryStart).Milliseconds(),
	)

	rows := make([]*schedulerv1.ExchangeScheduleRow, 0, len(calendar.ExchangeSchedules))

	buildStart := time.Now()
	switch timeframe {
	case "hourly":
		s.logger.Debug("GetExchangeSchedule: building hourly rows")
		rows = buildHourlyRows(nowET, now, eastern, lastRuns)
	case "weekly":
		s.logger.Debug("GetExchangeSchedule: building weekly rows")
		rows = buildWeeklyRows(nowET, now, eastern, lastRuns)
	case "monthly":
		s.logger.Debug("GetExchangeSchedule: building monthly rows")
		rows = buildMonthlyRows(nowET, now, eastern, lastRuns)
	default:
		s.logger.Debug("GetExchangeSchedule: building daily rows")
		rows = buildDailyRows(nowET, now, eastern, lastRuns)
	}
	s.logger.Info("GetExchangeSchedule: rows built",
		"timeframe", timeframe,
		"row_count", len(rows),
		"build_duration_ms", time.Since(buildStart).Milliseconds(),
	)

	// Enrich each row with run-volume counts: stocks on the exchange (universe),
	// alerts configured for this timeframe, and stocks priced in the last run.
	stockCounts := fetchStockCounts(ctx, s.pool)
	alertCounts := fetchAlertCounts(ctx, s.pool, timeframe)
	priceRuns := fetchPriceRuns(ctx, s.pool, timeframe)
	priceRunTimes := fetchPriceRunTimes(ctx, s.pool, timeframe)
	for _, row := range rows {
		row.StocksExpected = lookupCount(stockCounts, row.Symbol, row.Exchange)
		row.AlertsTied = lookupCount(alertCounts, row.Symbol, row.Exchange)
		if v, ok := lookupCountOK(priceRuns, row.Symbol, row.Exchange); ok {
			row.StocksPriced = v
		} else {
			row.StocksPriced = -1 // no run recorded yet → UI shows "—"
		}
		// Last-run source: alert_audits only records a row when alerts are
		// actually evaluated, and returns the latest day that exists however old,
		// so a stale (or, for zero-alert timeframes, absent) audit row would
		// freeze this column. The per-exchange price_run document carries a
		// completed_at written on every successful run — prefer it whenever it's
		// newer than, or fills in for, the audit-based value.
		if t, ok := lookupTime(priceRunTimes, row.Symbol, row.Exchange); ok && lastRunFromPriceRun(row.LastRunStart, t) {
			row.LastRunStart = t.UTC().Format(time.RFC3339)
			row.LastRunDate = t.UTC().Format("2006-01-02")
		}
	}

	unscheduled := countUnscheduledAlerts(alertCounts)
	if timeframe == "hourly" {
		// Hourly runs are gated per exchange on alerts that read hourly bars
		// (see hourly_need.go); show what the worker's gate sees.
		need, err := loadHourlyNeed(ctx, s.pool)
		if err != nil {
			s.logger.Error("GetExchangeSchedule: hourly alert lookup failed", "error", err)
			need = nil
		}
		applyHourlyNeed(rows, need, hourlyAllTickers())
		if need != nil {
			unscheduled = need.unscheduled
		}
	}

	return &schedulerv1.GetExchangeScheduleResponse{Rows: rows, UnscheduledAlerts: unscheduled}, nil
}

// applyHourlyNeed fills the hourly-gate fields on hourly schedule rows:
// whether the worker queues hourly jobs for the exchange, how many tickers a
// run fetches, and how many alerts read hourly bars (which replaces the
// timeframe-only Alerts count). An exchange with no hourly need gets no job, so
// its next-run time and countdown are cleared. A nil need means the alert
// lookup failed: rows are marked needed, as the worker schedules anyway when
// its own lookup fails, and the counts are left as they were.
func applyHourlyNeed(rows []*schedulerv1.ExchangeScheduleRow, need *hourlyNeedSummary, allTickers bool) {
	for _, row := range rows {
		if need == nil {
			row.HourlyNeeded = true
			continue
		}
		row.HourlyTickersNeeded = int64(need.tickersFor(row.Symbol))
		row.AlertsTied = need.alertsFor(row.Symbol)
		if !allTickers {
			row.StocksExpected = row.HourlyTickersNeeded
		}
		row.HourlyNeeded = allTickers || need.needed(row.Symbol)
		if !row.HourlyNeeded {
			row.NextRunEt = ""
			row.TimeRemainingSeconds = 0
		}
	}
}

// countUnscheduledAlerts sums the alert counts whose exchange spelling matches
// no calendar exchange (blank included). Scheduled jobs load alerts by exact
// exchange symbol or display name, so these alerts are never evaluated.
func countUnscheduledAlerts(alertCounts map[string]int64) int64 {
	idx := exchangeSymbolIndex()
	var n int64
	for ex, c := range alertCounts {
		if _, ok := idx[ex]; !ok {
			n += c
		}
	}
	return n
}

// lastRunFromPriceRun reports whether the price_run completed_at time should
// replace the alert_audits-derived last-run value on a schedule row. The
// price_run document is written on every successful job; alert_audits only
// records a row when alerts are evaluated and returns the latest existing day
// however old — so a fresh price_run must win over (or fill in for) a
// stale/absent/unparseable audit value. auditStart is the row's current
// LastRunStart (RFC3339, possibly empty); priceRun is the price_run completed_at.
func lastRunFromPriceRun(auditStart string, priceRun time.Time) bool {
	if priceRun.IsZero() {
		return false
	}
	if auditStart == "" {
		return true
	}
	auditT, err := time.Parse(time.RFC3339, auditStart)
	if err != nil {
		return true
	}
	return priceRun.After(auditT)
}

// timeframeQueryVariants returns the alerts.timeframe string variants that map to
// the given job timeframe. Mirrors alert.TimeframeQueryVariants (kept inline to
// avoid importing the heavy alert package into the gRPC service).
func timeframeQueryVariants(tf string) []string {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "weekly", "1wk", "1w":
		return []string{"weekly", "1wk", "1w"}
	case "monthly", "1mo", "1m":
		return []string{"monthly", "1mo", "1m"}
	case "hourly", "1h", "1hr":
		return []string{"hourly", "1h", "1hr"}
	default:
		return []string{"daily", "1d"}
	}
}

// fetchStockCounts returns, per exchange, the number of stocks in stock_metadata
// (the universe a run price-updates). Keyed by the exchange name (= calendar key).
func fetchStockCounts(ctx context.Context, pool *pgxpool.Pool) map[string]int64 {
	res := make(map[string]int64)
	rows, err := pool.Query(ctx,
		`SELECT exchange, COUNT(*) FROM stock_metadata WHERE exchange IS NOT NULL GROUP BY exchange`)
	if err != nil {
		slog.Default().Error("fetchStockCounts: query failed", "error", err)
		return res
	}
	defer rows.Close()
	for rows.Next() {
		var ex string
		var n int64
		if err := rows.Scan(&ex, &n); err != nil {
			continue
		}
		res[ex] = n
	}
	return res
}

// fetchAlertCounts returns, per exchange, the number of alerts configured for the
// given timeframe (matching all DB timeframe variants).
func fetchAlertCounts(ctx context.Context, pool *pgxpool.Pool, timeframe string) map[string]int64 {
	res := make(map[string]int64)
	rows, err := pool.Query(ctx,
		// Blank/NULL exchanges are kept (as '') so countUnscheduledAlerts can
		// report them; no schedule row looks up the '' key.
		`SELECT COALESCE(exchange, ''), COUNT(*) FROM alerts WHERE timeframe = ANY($1) GROUP BY 1`,
		timeframeQueryVariants(timeframe))
	if err != nil {
		slog.Default().Error("fetchAlertCounts: query failed", "timeframe", timeframe, "error", err)
		return res
	}
	defer rows.Close()
	for rows.Next() {
		var ex string
		var n int64
		if err := rows.Scan(&ex, &n); err != nil {
			continue
		}
		res[ex] = n
	}
	return res
}

// The per-exchange count/time maps below are keyed by whatever spelling of the
// exchange lives in the DB (stock_metadata.exchange / alerts.exchange /
// price_run:<exchange>:… document keys) — which may be the calendar symbol OR
// the display name. Schedule rows carry both (row.Symbol = calendar key,
// row.Exchange = display name), so resolve by trying both, mirroring how
// fetchLastRuns queries both spellings. Without this, any exchange whose rows
// use the display name shows 0 stocks / 0 alerts.
// An empty name is never looked up: the alert-count map keys blank exchanges
// as the empty string (see fetchAlertCounts), and those alerts belong to no row.
func lookupCount(m map[string]int64, symbol, name string) int64 {
	v, _ := lookupCountOK(m, symbol, name)
	return v
}

func lookupCountOK(m map[string]int64, symbol, name string) (int64, bool) {
	if v, ok := m[symbol]; ok {
		return v, true
	}
	if name == "" {
		return 0, false
	}
	if v, ok := m[name]; ok {
		return v, true
	}
	return 0, false
}

func lookupTime(m map[string]time.Time, symbol, name string) (time.Time, bool) {
	if v, ok := m[symbol]; ok {
		return v, true
	}
	if v, ok := m[name]; ok {
		return v, true
	}
	return time.Time{}, false
}

// fetchPriceRuns returns, per exchange, how many stocks got price updates in the
// last run for this timeframe. Reads the per-exchange "price_run:<exchange>:<timeframe>"
// documents the worker writes to app_documents after each successful job.
func fetchPriceRuns(ctx context.Context, pool *pgxpool.Pool, timeframe string) map[string]int64 {
	res := make(map[string]int64)
	rows, err := pool.Query(ctx,
		`SELECT document_key, (payload->>'updated')::bigint
		 FROM app_documents
		 WHERE document_key LIKE 'price_run:%:' || $1`, timeframe)
	if err != nil {
		slog.Default().Error("fetchPriceRuns: query failed", "timeframe", timeframe, "error", err)
		return res
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var updated int64
		if err := rows.Scan(&key, &updated); err != nil {
			continue
		}
		// key = "price_run:<exchange>:<timeframe>" → recover <exchange>.
		ex := strings.TrimSuffix(strings.TrimPrefix(key, "price_run:"), ":"+timeframe)
		res[ex] = updated
	}
	return res
}

// fetchPriceRunTimes returns, per exchange, when the last successful price-update
// run completed for this timeframe. Reads completed_at from the per-exchange
// "price_run:<exchange>:<timeframe>" documents the worker writes after each job.
// Used as the "Last Run" fallback when alert_audits has no row (e.g. a timeframe
// with no configured alerts still updates prices and writes this document).
func fetchPriceRunTimes(ctx context.Context, pool *pgxpool.Pool, timeframe string) map[string]time.Time {
	res := make(map[string]time.Time)
	rows, err := pool.Query(ctx,
		`SELECT document_key, payload->>'completed_at'
		 FROM app_documents
		 WHERE document_key LIKE 'price_run:%:' || $1`, timeframe)
	if err != nil {
		slog.Default().Error("fetchPriceRunTimes: query failed", "timeframe", timeframe, "error", err)
		return res
	}
	defer rows.Close()
	for rows.Next() {
		var key, completedAt string
		if err := rows.Scan(&key, &completedAt); err != nil {
			continue
		}
		t, err := time.Parse(time.RFC3339, completedAt)
		if err != nil {
			continue
		}
		// key = "price_run:<exchange>:<timeframe>" → recover <exchange>.
		ex := strings.TrimSuffix(strings.TrimPrefix(key, "price_run:"), ":"+timeframe)
		res[ex] = t
	}
	return res
}

// buildDailyRows computes the daily schedule: run at session close + 40 min.
func buildDailyRows(nowET, now time.Time, eastern *time.Location, lastRuns map[string]lastRunInfo) []*schedulerv1.ExchangeScheduleRow {
	rows := make([]*schedulerv1.ExchangeScheduleRow, 0, len(calendar.ExchangeSchedules))
	for sym, sched := range calendar.ExchangeSchedules {
		tz := calendar.GetCalendarTimezone(sym)
		region := regionFromTZ(tz)

		// Derive display times from the actual next run so they match the countdown.
		nextRun := calendar.GetNextDailyRunTime(sym, now)
		remaining := int64(nextRun.Sub(now).Seconds())
		if remaining < 0 {
			remaining = 0
		}

		nextRunET := nextRun.In(eastern)

		row := &schedulerv1.ExchangeScheduleRow{
			Exchange:             sched.Name,
			Symbol:               sym,
			Region:               region,
			RunTimeEt:            nextRunET.Format("3:04 PM"),
			RunTimeUtc:           nextRun.UTC().Format("3:04 PM"),
			LocalClose:           closeLocal(nextRun, tz),
			LocalTz:              tz,
			TimeRemainingSeconds: remaining,
			IsOpen:               calendar.IsExchangeOpen(sym, now),
		}
		if lr, ok := lastRuns[sym]; ok {
			row.LastRunDate = lr.day
			row.LastRunStart = lr.start
			row.LastRunEnd = lr.end
		}
		rows = append(rows, row)
	}
	return rows
}

// closeLocal renders an exchange's session close (the run instant − 40 min) in
// the exchange's OWN timezone, so the value matches the LocalTz column. It was
// previously formatted in Eastern, which showed an ET wall-clock time under a
// foreign-tz label for non-US exchanges.
func closeLocal(run time.Time, tz string) string {
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	return run.Add(-40 * time.Minute).In(loc).Format("3:04 PM")
}

// buildWeeklyRows: same close times as daily but time-remaining is to next Friday's run.
func buildWeeklyRows(nowET, now time.Time, eastern *time.Location, lastRuns map[string]lastRunInfo) []*schedulerv1.ExchangeScheduleRow {
	rows := make([]*schedulerv1.ExchangeScheduleRow, 0, len(calendar.ExchangeSchedules))
	for sym, sched := range calendar.ExchangeSchedules {
		tz := calendar.GetCalendarTimezone(sym)
		region := regionFromTZ(tz)

		// Weekly runs on the next Friday at the exchange's real close + 40 min.
		// Derive the displayed close from the run so they stay consistent.
		nextFriday := calendar.GetNextWeeklyRunTime(sym, now)
		runET := nextFriday.In(eastern)
		runUTC := nextFriday.UTC()

		remaining := int64(nextFriday.Sub(now).Seconds())
		if remaining < 0 {
			remaining = 0
		}

		row := &schedulerv1.ExchangeScheduleRow{
			Exchange:             sched.Name,
			Symbol:               sym,
			Region:               region,
			RunTimeEt:            runET.Format("3:04 PM"),
			RunTimeUtc:           runUTC.Format("3:04 PM"),
			LocalClose:           closeLocal(nextFriday, tz),
			LocalTz:              tz,
			TimeRemainingSeconds: remaining,
			IsOpen:               calendar.IsExchangeOpen(sym, now),
		}
		if lr, ok := lastRuns[sym]; ok {
			row.LastRunDate = lr.day
			row.LastRunStart = lr.start
			row.LastRunEnd = lr.end
		}
		rows = append(rows, row)
	}
	return rows
}

// buildMonthlyRows: same close times as daily but time-remaining is to the
// month's last-trading-day run.
func buildMonthlyRows(nowET, now time.Time, eastern *time.Location, lastRuns map[string]lastRunInfo) []*schedulerv1.ExchangeScheduleRow {
	rows := make([]*schedulerv1.ExchangeScheduleRow, 0, len(calendar.ExchangeSchedules))
	for sym, sched := range calendar.ExchangeSchedules {
		tz := calendar.GetCalendarTimezone(sym)
		region := regionFromTZ(tz)

		// Monthly runs on the month's last trading day at the exchange's real close + 40 min.
		nextRun := calendar.GetNextMonthlyRunTime(sym, now)
		runET := nextRun.In(eastern)
		runUTC := nextRun.UTC()

		remaining := int64(nextRun.Sub(now).Seconds())
		if remaining < 0 {
			remaining = 0
		}

		row := &schedulerv1.ExchangeScheduleRow{
			Exchange:             sched.Name,
			Symbol:               sym,
			Region:               region,
			RunTimeEt:            runET.Format("3:04 PM"),
			RunTimeUtc:           runUTC.Format("3:04 PM"),
			LocalClose:           closeLocal(nextRun, tz),
			LocalTz:              tz,
			TimeRemainingSeconds: remaining,
			IsOpen:               calendar.IsExchangeOpen(sym, now),
		}
		if lr, ok := lastRuns[sym]; ok {
			row.LastRunDate = lr.day
			row.LastRunStart = lr.start
			row.LastRunEnd = lr.end
		}
		rows = append(rows, row)
	}
	return rows
}

// buildHourlyRows computes the hourly schedule: next aligned candle close time
// while the exchange is open. LocalClose shows the session close in the
// exchange's own timezone (honoring half-days). RunTimeEt/RunTimeUtc show the
// next candle close; TimeRemaining counts to it. Exchanges that are currently
// closed show TimeRemaining = 0.
func buildHourlyRows(nowET, now time.Time, eastern *time.Location, lastRuns map[string]lastRunInfo) []*schedulerv1.ExchangeScheduleRow {
	rows := make([]*schedulerv1.ExchangeScheduleRow, 0, len(calendar.ExchangeSchedules))
	for sym, sched := range calendar.ExchangeSchedules {
		tz := calendar.GetCalendarTimezone(sym)
		region := regionFromTZ(tz)

		// Resolve the exchange's own timezone so candle boundaries are computed
		// in local time (not Eastern). Fall back to Eastern only if unavailable.
		loc := eastern
		if tz != "" {
			if l, err := time.LoadLocation(tz); err == nil {
				loc = l
			}
		}

		isOpen := calendar.IsExchangeOpen(sym, now)
		var nextCandleClose time.Time
		var remaining int64
		alignment := calendar.GetHourlyAlignment(sym)

		if isOpen {
			openMinute := calendar.GetHourlyOpenMinute(sym)
			nextCandleClose = nextHourlyCandle(now, loc, alignment, openMinute)
			remaining = int64(nextCandleClose.Sub(now).Seconds())
			if remaining < 0 {
				remaining = 0
			}
		}

		runTimeEt := ""
		runTimeUtc := ""
		nextRunEt := ""
		if isOpen {
			runTimeEt = nextCandleClose.In(eastern).Format("3:04 PM")
			runTimeUtc = nextCandleClose.UTC().Format("3:04 PM")
			// Actual job fire time = candle close + run offset.
			nextRunEt = nextCandleClose.Add(hourlyRunOffset).In(eastern).Format("3:04 PM")
		}

		// Close (local): the exchange's session close for the next daily run day,
		// in the exchange's own tz. Derived from GetNextDailyRunTime (close + 40m)
		// so it honors half-day early closes and DST and matches the daily/weekly/
		// monthly views. (Was GetExchangeCloseTime formatted in Eastern, which
		// ignored half-days and showed an ET time under a foreign-tz label.)
		closeEt := closeLocal(calendar.GetNextDailyRunTime(sym, now), tz)

		row := &schedulerv1.ExchangeScheduleRow{
			Exchange:             sched.Name,
			Symbol:               sym,
			Region:               region,
			RunTimeEt:            runTimeEt,
			RunTimeUtc:           runTimeUtc,
			LocalClose:           closeEt,
			LocalTz:              tz,
			TimeRemainingSeconds: remaining,
			CandleClose:          candleCloseLabel(sym),
			NextRunEt:            nextRunEt,
			IsOpen:               isOpen,
		}
		if lr, ok := lastRuns[sym]; ok {
			row.LastRunDate = lr.day
			row.LastRunStart = lr.start
			row.LastRunEnd = lr.end
		}
		rows = append(rows, row)
	}
	return rows
}

// candleCloseLabel returns a human label for when this exchange's hourly candles
// close: ":MM" for 60-minute candles (e.g. ":30" for NYSE, which opens 9:30),
// ":00 / :30" for 30-minute candles, ":00/:15/:30/:45" for 15-minute candles.
func candleCloseLabel(sym string) string {
	switch calendar.GetHourlyAlignment(sym) {
	case "quarter":
		return ":00/:15/:30/:45"
	case "half":
		return ":00 / :30"
	default: // "hour" — one candle per hour, closing at the open minute
		return fmt.Sprintf(":%02d", calendar.GetHourlyOpenMinute(sym))
	}
}

// nextHourlyCandle returns the next candle close time after now.
//
// For "half" (30-min) and "quarter" (15-min) exchanges the boundaries always
// fall on UTC-aligned multiples (:00/:30 or :00/:15/:30/:45), so we use
// time.Truncate which is timezone-independent for those durations.
//
// For "hour" exchanges we must respect the exchange's local timezone (loc) and
// open-minute offset (openMinute). NYSE opens at 9:30 ET so its candles close
// at 10:30, 11:30, etc. — not on the clock hour. The candidate is the :MM of
// the current local hour; if that's already past we advance by one hour.
func nextHourlyCandle(now time.Time, loc *time.Location, alignment string, openMinute int) time.Time {
	switch alignment {
	case "quarter":
		const d = 15 * time.Minute
		t := now.Truncate(d).Add(d)
		if !t.After(now) {
			t = t.Add(d)
		}
		return t
	case "half":
		const d = 30 * time.Minute
		t := now.Truncate(d).Add(d)
		if !t.After(now) {
			t = t.Add(d)
		}
		return t
	default: // "hour"
		local := now.In(loc)
		y, mo, d, h := local.Year(), local.Month(), local.Day(), local.Hour()
		candidate := time.Date(y, mo, d, h, openMinute, 0, 0, loc)
		if !candidate.After(now) {
			candidate = candidate.Add(time.Hour)
		}
		return candidate
	}
}

func regionFromTZ(tz string) string {
	if tz == "" {
		return "Unknown"
	}
	if strings.HasPrefix(tz, "Asia/") || strings.HasPrefix(tz, "Australia/") || strings.HasPrefix(tz, "Pacific/") {
		return "Asia-Pacific"
	}
	if strings.HasPrefix(tz, "America/") || strings.HasPrefix(tz, "Atlantic/") {
		return "Americas"
	}
	return "Europe"
}

type lastRunInfo struct {
	day   string
	start string
	end   string
}

func fetchLastRuns(ctx context.Context, pool *pgxpool.Pool, exchanges []string, timeframe string) map[string]lastRunInfo {
	results := make(map[string]lastRunInfo)
	logger := slog.Default()

	// Alerts — and therefore the alert_audits.exchange values they write — may be
	// stored under either the calendar symbol or the exchange display name (the
	// worker loads alerts by both; see apps/scheduler/internal/handler/common.go).
	// Query both spellings and fold each audit row back to its canonical calendar
	// symbol so display-name audit rows are not silently dropped by a
	// symbol-only filter.
	queryExchanges := make([]string, 0, len(exchanges)*2)
	canonical := make(map[string]string, len(exchanges)*2)
	for _, sym := range exchanges {
		queryExchanges = append(queryExchanges, sym)
		canonical[sym] = sym
		if sched, ok := calendar.ExchangeSchedules[sym]; ok && sched.Name != "" && sched.Name != sym {
			queryExchanges = append(queryExchanges, sched.Name)
			canonical[sched.Name] = sym
		}
	}

	logger.Debug("fetchLastRuns: querying alert_audits",
		"exchange_count", len(queryExchanges),
		"timeframe", timeframe,
	)

	query := `
		WITH per_day AS (
			SELECT
				exchange,
				DATE(timestamp) AS day,
				MIN(timestamp) AS start_ts,
				MAX(timestamp) AS end_ts
			FROM alert_audits
			WHERE exchange = ANY($1)
			  AND LOWER(TRIM(COALESCE(evaluation_type, ''))) = LOWER(TRIM($2))
			GROUP BY exchange, DATE(timestamp)
		),
		latest AS (
			SELECT DISTINCT ON (exchange)
				exchange, day, start_ts, end_ts
			FROM per_day
			ORDER BY exchange, day DESC
		)
		SELECT exchange, day, start_ts, end_ts
		FROM latest`

	rows, err := pool.Query(ctx, query, queryExchanges, timeframe)
	if err != nil {
		logger.Error("fetchLastRuns: query failed",
			"timeframe", timeframe,
			"error", err,
		)
		return results
	}
	defer rows.Close()

	scanErrors := 0
	for rows.Next() {
		var exchange string
		var day time.Time
		var startTS, endTS time.Time
		if err := rows.Scan(&exchange, &day, &startTS, &endTS); err != nil {
			logger.Warn("fetchLastRuns: failed to scan row", "error", err)
			scanErrors++
			continue
		}
		sym := canonical[exchange]
		if sym == "" {
			sym = exchange
		}
		info := lastRunInfo{
			day:   day.Format("2006-01-02"),
			start: startTS.UTC().Format(time.RFC3339),
			end:   endTS.UTC().Format(time.RFC3339),
		}
		// Both the symbol and the display name may have audit rows for the same
		// exchange; keep the more recent one (start_ts is a fixed-width UTC
		// RFC3339 string, so a lexicographic compare orders chronologically).
		if existing, ok := results[sym]; ok && existing.start >= info.start {
			continue
		}
		results[sym] = info
		logger.Debug("fetchLastRuns: row scanned",
			"exchange", exchange,
			"canonical", sym,
			"day", info.day,
			"start", info.start,
			"end", info.end,
		)
	}

	if scanErrors > 0 {
		logger.Warn("fetchLastRuns: completed with scan errors",
			"scan_errors", scanErrors,
			"results_count", len(results),
		)
	} else {
		logger.Debug("fetchLastRuns: completed",
			"results_count", len(results),
			"timeframe", timeframe,
		)
	}

	return results
}
