package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
	db "stockalert/database/generated"
)

// TestPriceStatsQueriesIntegration checks the stats and newest-bar queries,
// which read indexes instead of every bar (2026-12-17), against the plain
// aggregates they replaced, on a real Postgres. It runs only when
// SIGNALS_TEST_DATABASE_URL is set (stockalert-ci.yml sets it) and removes
// everything it creates.
func TestPriceStatsQueriesIntegration(t *testing.T) {
	dsn := os.Getenv("SIGNALS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SIGNALS_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	q := db.New(pool)
	tickers := []string{"ZZSTAT.A", "ZZSTAT.B", "ZZSTAT.C"}
	cleanup := func() {
		for _, table := range []string{"daily_prices", "weekly_prices", "monthly_prices", "hourly_prices", "price_ticker_changes"} {
			if _, err := pool.Exec(context.WithoutCancel(ctx), "DELETE FROM "+table+" WHERE ticker = ANY($1)", tickers); err != nil {
				t.Errorf("cleanup %s: %v", table, err)
			}
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	// A: 1985 to 2026; B: one bar; C: 2020 to 2024. The others in the table, if any, count too.
	for i, tk := range tickers {
		from, n := []string{"1985-01-02", "2026-12-16", "2020-03-02"}[i], []int{400, 1, 60}[i]
		exec(`INSERT INTO daily_prices (ticker, date, close)
		      SELECT $1, d::date, 1 FROM generate_series($2::date, $2::date + ($3 - 1) * 37, interval '37 days') d`, tk, from, n)
		exec(`INSERT INTO weekly_prices (ticker, week_ending, close)
		      SELECT $1, d::date, 1 FROM generate_series($2::date, $2::date + ($3 - 1) * 37, interval '37 days') d`, tk, from, n)
		exec(`INSERT INTO monthly_prices (ticker, month_ending, close)
		      SELECT $1, d::date, 1 FROM generate_series($2::date, $2::date + ($3 - 1) * 37, interval '37 days') d`, tk, from, n)
		exec(`INSERT INTO hourly_prices (ticker, datetime, close)
		      SELECT $1, d, 1 FROM generate_series($2::timestamptz, $2::timestamptz + ($3 - 1) * interval '37 hours', interval '37 hours') d`, tk, from+" 14:30:00+00", n)
	}
	// reltuples is exact after ANALYZE for a table under its sample (30,000 rows).
	exec("ANALYZE daily_prices, weekly_prices, monthly_prices, hourly_prices")

	// A date as YYYY-MM-DD, a time as UTC YYYY-MM-DD HH:MM:SS.
	asText := func(expr string) string {
		return "CASE WHEN pg_typeof(" + expr + ") = 'date'::regtype THEN to_char(" + expr + "::date, 'YYYY-MM-DD') " +
			"ELSE to_char(" + expr + "::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') END"
	}
	type stats struct {
		rows        int64
		tickers     int32
		first, last string
	}
	plain := func(table, col string) (s stats) {
		t.Helper()
		// As text, so no session time zone comes into it.
		err := pool.QueryRow(ctx, "SELECT count(*), count(DISTINCT ticker)::int, "+asText("min("+col+")")+", "+asText("max("+col+")")+" FROM "+table).
			Scan(&s.rows, &s.tickers, &s.first, &s.last)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	day := func(d time.Time) string { return d.Format("2006-01-02") }
	stamp := func(d time.Time) string { return d.UTC().Format("2006-01-02 15:04:05") }

	d, err := q.GetDailyStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := (stats{d.RecordCount, d.TickerCount, day(d.MinDate.Time), day(d.MaxDate.Time)}), plain("daily_prices", "date"); got != want {
		t.Errorf("daily stats %+v, plain aggregate %+v", got, want)
	}
	w, err := q.GetWeeklyStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := (stats{w.RecordCount, w.TickerCount, day(w.MinDate.Time), day(w.MaxDate.Time)}), plain("weekly_prices", "week_ending"); got != want {
		t.Errorf("weekly stats %+v, plain aggregate %+v", got, want)
	}
	m, err := q.GetMonthlyStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := (stats{m.RecordCount, m.TickerCount, day(m.MinDate.Time), day(m.MaxDate.Time)}), plain("monthly_prices", "month_ending"); got != want {
		t.Errorf("monthly stats %+v, plain aggregate %+v", got, want)
	}
	h, err := q.GetHourlyStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	hMin, ok1 := h.MinDatetime.(time.Time)
	hMax, ok2 := h.MaxDatetime.(time.Time)
	if !ok1 || !ok2 {
		t.Fatalf("hourly stats times are %T and %T, want time.Time (handlers.go reads them so)", h.MinDatetime, h.MaxDatetime)
	}
	if got, want := (stats{h.RecordCount, h.TickerCount, stamp(hMin), stamp(hMax)}), plain("hourly_prices", "datetime"); got != want {
		t.Errorf("hourly stats %+v, plain aggregate %+v", got, want)
	}

	// Newest bar per ticker: the same set as GROUP BY gives, in ascending order.
	newest := func(table, col string) map[string]string {
		t.Helper()
		rows, err := pool.Query(ctx, "SELECT ticker, "+asText("max("+col+")")+" FROM "+table+" GROUP BY ticker")
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]string{}
		for rows.Next() {
			var tk, at string
			if err := rows.Scan(&tk, &at); err != nil {
				t.Fatal(err)
			}
			out[tk] = at
		}
		return out
	}
	check := func(name string, got map[string]string, ordered []string, want map[string]string) {
		t.Helper()
		if len(got) != len(want) {
			t.Errorf("%s: %d tickers, GROUP BY gives %d", name, len(got), len(want))
		}
		for tk, at := range want {
			if got[tk] != at {
				t.Errorf("%s: %s newest %q, GROUP BY %q", name, tk, got[tk], at)
			}
		}
		for i := 1; i < len(ordered); i++ {
			if ordered[i] < ordered[i-1] {
				t.Errorf("%s: not in ascending order at %d", name, i)
				break
			}
		}
	}
	ld, err := q.LastDailyPerTicker(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got, order := map[string]string{}, []string{}
	for _, r := range ld {
		got[r.Ticker] = day(r.LastDate.Time)
		order = append(order, day(r.LastDate.Time))
	}
	check("LastDailyPerTicker", got, order, newest("daily_prices", "date"))
	lw, err := q.LastWeeklyPerTicker(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got, order = map[string]string{}, nil
	for _, r := range lw {
		got[r.Ticker] = day(r.LastDate.Time)
		order = append(order, day(r.LastDate.Time))
	}
	check("LastWeeklyPerTicker", got, order, newest("weekly_prices", "week_ending"))
	lm, err := q.LastMonthlyPerTicker(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got, order = map[string]string{}, nil
	for _, r := range lm {
		got[r.Ticker] = day(r.LastDate.Time)
		order = append(order, day(r.LastDate.Time))
	}
	check("LastMonthlyPerTicker", got, order, newest("monthly_prices", "month_ending"))
	lh, err := q.LastHourlyPerTicker(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got, order = map[string]string{}, nil
	for _, r := range lh {
		if !r.LastDt.Valid {
			t.Fatalf("LastHourlyPerTicker: %s has no time", r.Ticker)
		}
		got[r.Ticker] = stamp(r.LastDt.Time)
		order = append(order, got[r.Ticker])
	}
	check("LastHourlyPerTicker", got, order, newest("hourly_prices", "datetime"))

	// The duplicate (ticker, x DESC) indexes are gone (migration 026).
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM pg_indexes WHERE indexname IN
	    ('idx_hourly_prices_ticker_datetime', 'idx_weekly_prices_ticker_week', 'idx_monthly_prices_ticker_month')`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("duplicate indexes left: %d, %v", n, err)
	}
}
