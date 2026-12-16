package main

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
)

// TestAnzacDayCleanupIntegration runs migration 024 on a sessions Postgres: FMP's
// bar for Anzac Day 2025 goes from ASX tickers' dailies, and that week's and
// month's bars are rebuilt without it. It runs only when
// SIGNALS_TEST_DATABASE_URL is set (stockalert-ci.yml sets it) and removes
// everything it creates.
func TestAnzacDayCleanupIntegration(t *testing.T) {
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
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "database", "sql", "migrations", "024_delete_asx_anzac_day_2025_bars.sql"))
	if err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	run := func() {
		t.Helper()
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(context.WithoutCancel(ctx))
		if _, err := tx.Exec(ctx, string(body)); err != nil {
			t.Fatalf("migration 024: %v", err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}

	suffix := fmt.Sprintf("%012d", time.Now().UnixNano()%1e12)
	asx := "ZZA" + suffix + ".AX" // the usual case
	gap := "ZZG" + suffix + ".AX" // no other bar in that week
	nyse := "ZZN" + suffix        // another exchange: left alone
	tickers := []string{asx, gap, nyse}
	t.Cleanup(func() {
		c := context.Background()
		for _, q := range []string{`DELETE FROM daily_prices WHERE ticker = ANY($1)`, `DELETE FROM weekly_prices WHERE ticker = ANY($1)`,
			`DELETE FROM monthly_prices WHERE ticker = ANY($1)`, `DELETE FROM stock_metadata WHERE symbol = ANY($1)`} {
			_, _ = pool.Exec(c, q, tickers)
		}
	})
	for _, tk := range tickers {
		ex := "ASX"
		if tk == nyse {
			ex = "NYSE"
		}
		exec(`INSERT INTO stock_metadata (symbol, name, exchange, country) VALUES ($1, $1, $2, 'TEST')`, tk, ex)
	}

	// Weekdays from 2025-03-24 to 2025-05-09, but Easter Monday 2025-04-21. Each
	// sessions session closes at 10 + i/10 within ±0.5; Anzac Day's bar is far off,
	// so a rebuilt bar that kept it would show.
	type bar struct {
		date                   string
		open, high, low, close float64
		volume                 int64
	}
	var sessions []bar
	for d := time.Date(2025, 3, 24, 0, 0, 0, 0, time.UTC); !d.After(time.Date(2025, 5, 9, 0, 0, 0, 0, time.UTC)); d = d.AddDate(0, 0, 1) {
		ds := d.Format("2006-01-02")
		if d.Weekday() == time.Saturday || d.Weekday() == time.Sunday || ds == "2025-04-21" || ds == "2025-04-25" {
			continue
		}
		c := 10 + float64(len(sessions))/10
		sessions = append(sessions, bar{ds, c - 0.05, c + 0.5, c - 0.5, c, 1000})
	}
	anzac := bar{"2025-04-25", 50, 999, 0.5, 77, 5_000_000}
	in := func(b bar, from, to string) bool { return b.date >= from && b.date <= to }
	insertDaily := func(tk string, b bar) {
		exec(`INSERT INTO daily_prices (ticker, date, open, high, low, close, volume) VALUES ($1, $2::date, $3, $4, $5, $6, $7)`,
			tk, b.date, b.open, b.high, b.low, b.close, b.volume)
	}
	for _, tk := range tickers {
		for _, b := range sessions {
			if tk == gap && in(b, "2025-04-22", "2025-04-24") {
				continue
			}
			insertDaily(tk, b)
		}
		insertDaily(tk, anzac)
		// As the writers built them, with the closed day in: that week, April, and a week and a month either side.
		exec(`INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume) VALUES
			($1, '2025-04-18', 1, 2, 0.5, 1.5, 10), ($1, '2025-04-25', 12, 999, 0.5, 77, 5003000)`, tk)
		exec(`INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume) VALUES
			($1, '2025-03-31', 1, 2, 0.5, 1.5, 10), ($1, '2025-04-30', 11, 999, 0.5, 13, 5020000)`, tk)
	}

	type ohlcv struct {
		ok                     bool
		open, high, low, close float64
		volume                 int64
	}
	read := func(sql, tk, date string) ohlcv {
		t.Helper()
		var o ohlcv
		err := pool.QueryRow(ctx, sql, tk, date).Scan(&o.open, &o.high, &o.low, &o.close, &o.volume)
		if err == nil {
			o.ok = true
		}
		return o
	}
	weekly := func(tk, date string) ohlcv {
		return read(`SELECT open, high, low, close, volume FROM weekly_prices WHERE ticker = $1 AND week_ending = $2::date`, tk, date)
	}
	monthly := func(tk, date string) ohlcv {
		return read(`SELECT open, high, low, close, volume FROM monthly_prices WHERE ticker = $1 AND month_ending = $2::date`, tk, date)
	}
	hasDaily := func(tk, date string) bool {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM daily_prices WHERE ticker = $1 AND date = $2::date`, tk, date).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n > 0
	}
	// The bar the writers would build from `bars` between from and to.
	built := func(bars []bar, from, to string) ohlcv {
		o := ohlcv{ok: true, high: math.Inf(-1), low: math.Inf(1)}
		first := true
		for _, b := range bars {
			if !in(b, from, to) {
				continue
			}
			if first {
				o.open, first = b.open, false
			}
			o.high, o.low, o.close = math.Max(o.high, b.high), math.Min(o.low, b.low), b.close
			o.volume += b.volume
		}
		return o
	}
	same := func(a, b ohlcv) bool {
		near := func(x, y float64) bool { return math.Abs(x-y) < 1e-9 }
		return a.ok == b.ok && near(a.open, b.open) && near(a.high, b.high) && near(a.low, b.low) && near(a.close, b.close) && a.volume == b.volume
	}
	var gapBars []bar
	for _, b := range sessions {
		if !in(b, "2025-04-22", "2025-04-24") {
			gapBars = append(gapBars, b)
		}
	}
	untouchedWeek := ohlcv{true, 12, 999, 0.5, 77, 5003000}
	untouchedMonth := ohlcv{true, 11, 999, 0.5, 13, 5020000}

	check := func(pass string) {
		t.Helper()
		if hasDaily(asx, "2025-04-25") || hasDaily(gap, "2025-04-25") {
			t.Errorf("%s: an ASX ticker still holds the Anzac Day bar", pass)
		}
		if !hasDaily(asx, "2025-04-24") || !hasDaily(asx, "2025-04-28") {
			t.Errorf("%s: the sessions either side went too", pass)
		}
		if got, want := weekly(asx, "2025-04-25"), built(sessions, "2025-04-21", "2025-04-27"); !same(got, want) {
			t.Errorf("%s: week of 2025-04-25 = %+v, want %+v (Tue-Thu only)", pass, got, want)
		}
		if got := weekly(gap, "2025-04-25"); got.ok {
			t.Errorf("%s: a week holding only the closed day kept its bar: %+v", pass, got)
		}
		if got, want := monthly(asx, "2025-04-30"), built(sessions, "2025-04-01", "2025-04-30"); !same(got, want) {
			t.Errorf("%s: April 2025 = %+v, want %+v", pass, got, want)
		}
		if got, want := monthly(gap, "2025-04-30"), built(gapBars, "2025-04-01", "2025-04-30"); !same(got, want) {
			t.Errorf("%s: gap ticker's April 2025 = %+v, want %+v", pass, got, want)
		}
		for _, tk := range []string{asx, gap, nyse} {
			if got := weekly(tk, "2025-04-18"); !same(got, ohlcv{true, 1, 2, 0.5, 1.5, 10}) {
				t.Errorf("%s: %s's week before changed: %+v", pass, tk, got)
			}
			if got := monthly(tk, "2025-03-31"); !same(got, ohlcv{true, 1, 2, 0.5, 1.5, 10}) {
				t.Errorf("%s: %s's March changed: %+v", pass, tk, got)
			}
		}
		if !hasDaily(nyse, "2025-04-25") || !same(weekly(nyse, "2025-04-25"), untouchedWeek) || !same(monthly(nyse, "2025-04-30"), untouchedMonth) {
			t.Errorf("%s: another exchange's bars changed", pass)
		}
	}
	run()
	check("first run")
	run() // the runner replays every file on a database it hasn't recorded
	check("second run")
}
