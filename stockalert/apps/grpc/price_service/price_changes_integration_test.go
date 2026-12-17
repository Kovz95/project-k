package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
	db "stockalert/database/generated"
)

// TestPriceChangesIntegration checks migration 025 and the worker's bulk price
// queries on a real Postgres: every write to a ticker's bars or dividends moves
// its price_ticker_changes row, a delete moves its history_version, and a bulk
// write of unchanged bars changes nothing. It runs only when
// SIGNALS_TEST_DATABASE_URL is set (stockalert-ci.yml sets it) and removes
// everything it creates.
func TestPriceChangesIntegration(t *testing.T) {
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
	const tk = "ZZTEST.CHANGES"
	cleanup := func() {
		for _, sql := range []string{
			"DELETE FROM daily_prices WHERE ticker = $1",
			"DELETE FROM weekly_prices WHERE ticker = $1",
			"DELETE FROM monthly_prices WHERE ticker = $1",
			"DELETE FROM dividends WHERE ticker = $1",
			"DELETE FROM price_ticker_changes WHERE ticker = $1",
		} {
			if _, err := pool.Exec(context.WithoutCancel(ctx), sql, tk); err != nil {
				t.Errorf("%s: %v", sql, err)
			}
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	d := func(s string) pgtype.Date {
		v, _ := time.Parse("2006-01-02", s)
		return pgtype.Date{Time: v, Valid: true}
	}
	type change struct {
		changed time.Time
		deleted *time.Time
		version int64
	}
	read := func() (change, bool) {
		t.Helper()
		var c change
		err := pool.QueryRow(ctx, "SELECT changed_at, deleted_at, history_version FROM price_ticker_changes WHERE ticker = $1", tk).
			Scan(&c.changed, &c.deleted, &c.version)
		if err != nil {
			return c, false
		}
		return c, true
	}
	updatedAt := func(date string) time.Time {
		t.Helper()
		var u time.Time
		if err := pool.QueryRow(ctx, "SELECT updated_at FROM daily_prices WHERE ticker = $1 AND date = $2", tk, d(date)).Scan(&u); err != nil {
			t.Fatal(err)
		}
		return u
	}
	daily := db.BulkUpsertDailyPricesParams{
		Ticker:  tk,
		Dates:   []pgtype.Date{d("2026-12-14"), d("2026-12-15"), d("2026-12-16")},
		Opens:   []float64{10, 11, 12},
		Highs:   []float64{10.5, 11.5, 12.5},
		Lows:    []float64{9.5, 10.5, 11.5},
		Closes:  []float64{10, 11, 12},
		Volumes: []int64{100, 200, 300},
	}

	// 1. A first write notes the ticker, with no delete.
	if n, err := q.BulkUpsertDailyPrices(ctx, daily); err != nil || n != 3 {
		t.Fatalf("first write: %d rows, %v", n, err)
	}
	c1, ok := read()
	if !ok || c1.deleted != nil || c1.version != 0 {
		t.Fatalf("after the first write: %+v (noted %v)", c1, ok)
	}
	before := updatedAt("2026-12-15")

	// 2. The same bars again change nothing: no row, no updated_at, no note.
	if n, err := q.BulkUpsertDailyPrices(ctx, daily); err != nil || n != 0 {
		t.Fatalf("same bars again: %d rows, %v; want 0", n, err)
	}
	if c, _ := read(); !c.changed.Equal(c1.changed) {
		t.Fatalf("unchanged bars moved changed_at: %v -> %v", c1.changed, c.changed)
	}
	if u := updatedAt("2026-12-15"); !u.Equal(before) {
		t.Fatal("unchanged bar's updated_at moved")
	}

	// 3. One bar changed: one row, its updated_at and the note move.
	daily.Closes[1] = 11.2
	if n, err := q.BulkUpsertDailyPrices(ctx, daily); err != nil || n != 1 {
		t.Fatalf("one changed bar: %d rows, %v; want 1", n, err)
	}
	c3, _ := read()
	if !c3.changed.After(c1.changed) || c3.version != 0 {
		t.Fatalf("a changed bar should move changed_at only: %+v -> %+v", c1, c3)
	}
	if u := updatedAt("2026-12-15"); !u.After(before) {
		t.Fatal("the changed bar's updated_at didn't move")
	}

	// 4. A day given twice in one statement is an error, which the worker avoids.
	twice := daily
	twice.Dates = []pgtype.Date{d("2026-12-16"), d("2026-12-16")}
	twice.Opens, twice.Highs, twice.Lows, twice.Closes, twice.Volumes = []float64{1, 1}, []float64{1, 1}, []float64{1, 1}, []float64{1, 2}, []int64{1, 1}
	if _, err := q.BulkUpsertDailyPrices(ctx, twice); err == nil {
		t.Fatal("a day given twice should fail")
	}

	// 5. The old single-row upsert is noted too (alert_service and the manual update use it).
	if err := q.UpsertDailyPrice(ctx, db.UpsertDailyPriceParams{Ticker: tk, Date: d("2026-12-11"),
		Close: 9, Volume: pgtype.Int8{Int64: 1, Valid: true}}); err != nil {
		t.Fatal(err)
	}
	if c, _ := read(); !c.changed.After(c3.changed) {
		t.Fatal("a single-row upsert wasn't noted")
	}
	newest, err := q.NewestDailyDates(ctx, []string{tk, "ZZTEST.NONE"})
	if err != nil || len(newest) != 1 || newest[0].Ticker != tk || !newest[0].Date.Time.Equal(d("2026-12-16").Time) {
		t.Fatalf("newest dates %+v, %v", newest, err)
	}

	// 6. A deleted day moves deleted_at and history_version.
	if n, err := q.DeleteDailyPricesOnDates(ctx, db.DeleteDailyPricesOnDatesParams{Ticker: tk, Dates: []pgtype.Date{d("2026-12-11")}}); err != nil || n != 1 {
		t.Fatalf("delete: %d, %v", n, err)
	}
	c6, _ := read()
	if c6.deleted == nil || c6.version != 1 {
		t.Fatalf("after a delete: %+v", c6)
	}

	// 7. Weeks: written, then replaced by a set without one of them.
	weeks := db.BulkUpsertWeeklyPricesParams{
		Ticker:      tk,
		WeekEndings: []pgtype.Date{d("2026-11-27"), d("2026-12-04"), d("2026-12-11")},
		Opens:       []float64{1, 2, 3}, Highs: []float64{1, 2, 3}, Lows: []float64{1, 2, 3},
		Closes: []float64{1, 2, 3}, Volumes: []int64{1, 2, 3},
	}
	if n, err := q.BulkUpsertWeeklyPrices(ctx, weeks); err != nil || n != 3 {
		t.Fatalf("weeks: %d, %v", n, err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO weekly_prices (ticker, week_ending, close) VALUES ($1, $2, 2)", tk, d("2026-12-03")); err != nil {
		t.Fatal(err)
	}
	removed, err := q.DeleteWeeklyPricesNotIn(ctx, db.DeleteWeeklyPricesNotInParams{Ticker: tk,
		FromDate: d("2026-11-23"), ToDate: d("2026-12-13"), Keep: []pgtype.Date{d("2026-11-27"), d("2026-12-04")}})
	if err != nil || removed != 2 {
		t.Fatalf("weeks removed %d, %v; want the 12-11 week and the second row of 12-04's week", removed, err)
	}
	if c, _ := read(); c.version != 2 {
		t.Fatalf("history_version %d after removing weeks, want 2", c.version)
	}
	// The jobs' single-week upsert (a delete in a CTE, then an insert) still
	// works with the triggers, and its delete is noted.
	if _, err := pool.Exec(ctx, "INSERT INTO weekly_prices (ticker, week_ending, close) VALUES ($1, $2, 2)", tk, d("2026-12-17")); err != nil {
		t.Fatal(err)
	}
	if err := q.UpsertWeeklyPrice(ctx, db.UpsertWeeklyPriceParams{Ticker: tk, WeekEnding: d("2026-12-18"), Close: 4}); err != nil {
		t.Fatalf("UpsertWeeklyPrice with the triggers: %v", err)
	}
	if c, _ := read(); c.version != 3 {
		t.Fatalf("history_version %d after the week's second row went, want 3", c.version)
	}
	if err := q.UpsertMonthlyPrice(ctx, db.UpsertMonthlyPriceParams{Ticker: tk, MonthEnding: d("2026-09-30"), Close: 4}); err != nil {
		t.Fatalf("UpsertMonthlyPrice with the triggers: %v", err)
	}

	// 8. Months.
	months := db.BulkUpsertMonthlyPricesParams{Ticker: tk, MonthEndings: []pgtype.Date{d("2026-10-30"), d("2026-11-30")},
		Opens: []float64{1, 2}, Highs: []float64{1, 2}, Lows: []float64{1, 2}, Closes: []float64{1, 2}, Volumes: []int64{1, 2}}
	if n, err := q.BulkUpsertMonthlyPrices(ctx, months); err != nil || n != 2 {
		t.Fatalf("months: %d, %v", n, err)
	}
	if n, err := q.DeleteMonthlyPricesNotIn(ctx, db.DeleteMonthlyPricesNotInParams{Ticker: tk,
		FromDate: d("2026-10-01"), ToDate: d("2026-11-30"), Keep: months.MonthEndings}); err != nil || n != 0 {
		t.Fatalf("months removed %d, %v; want none", n, err)
	}

	// 9. Dividends, with unknown dates as NULL; a dropped one is deleted.
	divs := db.BulkUpsertDividendsParams{
		Tickers: []string{tk, tk}, ExDates: []pgtype.Date{d("2025-06-02"), d("2026-06-01")},
		Amounts: []float64{0.25, 0.3}, Declared: []float64{0.5, 0.3},
		RecordDates:      []pgtype.Date{{}, d("2026-06-01")},
		PaymentDates:     []pgtype.Date{{}, d("2026-06-15")},
		DeclarationDates: []pgtype.Date{{}, {}},
	}
	if n, err := q.BulkUpsertDividends(ctx, divs); err != nil || n != 2 {
		t.Fatalf("dividends: %d, %v", n, err)
	}
	if n, err := q.BulkUpsertDividends(ctx, divs); err != nil || n != 0 {
		t.Fatalf("same dividends again: %d, %v; want 0", n, err)
	}
	if n, err := q.DeleteDividendsNotIn(ctx, db.DeleteDividendsNotInParams{Ticker: tk, Keep: []pgtype.Date{d("2026-06-01")}}); err != nil || n != 1 {
		t.Fatalf("dividends deleted %d, %v; want 1", n, err)
	}
	if c, _ := read(); c.version != 4 {
		t.Fatalf("history_version %d after a dividend was dropped, want 4", c.version)
	}
}
