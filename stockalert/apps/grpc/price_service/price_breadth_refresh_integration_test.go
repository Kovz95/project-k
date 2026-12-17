package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
)

// TestBreadthRefreshIntegration checks that a Breadth panel refresh reads again
// only the tickers price_ticker_changes names, keeps the others' series as they
// were, drops a ticker with no bars left, and never reads a bar before
// breadthPanelSince. It runs only when SIGNALS_TEST_DATABASE_URL is set
// (stockalert-ci.yml sets it) and removes everything it creates.
func TestBreadthRefreshIntegration(t *testing.T) {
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
	var tickers []string
	for i := 0; i < 40; i++ { // enough that other tests' changes stay under half
		tickers = append(tickers, fmt.Sprintf("ZZBR.%02d", i))
	}
	cleanup := func() {
		for _, table := range []string{"daily_prices", "price_ticker_changes"} {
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
	exec(`INSERT INTO daily_prices (ticker, date, close)
	      SELECT t, d::date, 10 FROM unnest($1::text[]) t, generate_series('2021-03-01'::date, '2021-03-12'::date, interval '1 day') d`, tickers)
	// Before the panel's start: never read.
	exec(`INSERT INTO daily_prices (ticker, date, close) VALUES ($1, '2020-12-01', 99)`, tickers[0])
	// Every ticker's change was a while ago, so a refresh reads none of them.
	exec(`UPDATE price_ticker_changes SET changed_at = now() - interval '1 hour' WHERE ticker = ANY($1)`, tickers)

	s := &Server{pool: pool, logger: slog.Default(), breadth: &breadthCache{}}
	full, err := s.loadBreadthPanel(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if full.changed != -1 {
		t.Fatalf("a first load reads every ticker: changed %d", full.changed)
	}
	a := full.series[tickers[0]]
	if a == nil || len(a.days) != 12 || a.close[0] != 10 {
		t.Fatalf("ticker 0 in the full panel: %+v (12 days from 2021-03-01 wanted)", a)
	}

	// Ticker 0 gets a new close, ticker 1 loses every bar.
	exec(`UPDATE daily_prices SET close = 11 WHERE ticker = $1 AND date = '2021-03-12'`, tickers[0])
	exec(`DELETE FROM daily_prices WHERE ticker = $1`, tickers[1])
	inc, err := s.loadBreadthPanel(ctx, full)
	if err != nil {
		t.Fatal(err)
	}
	if inc.changed < 2 || inc.changed > len(full.series)/2 {
		t.Fatalf("the refresh read %d tickers again, want the 2 changed (and any other test's)", inc.changed)
	}
	if a := inc.series[tickers[0]]; a == nil || len(a.days) != 12 || a.close[11] != 11 {
		t.Fatalf("ticker 0 after the refresh: %+v", a)
	}
	if _, ok := inc.series[tickers[1]]; ok {
		t.Fatal("ticker 1 has no bars now: it should be gone from the panel")
	}
	for _, tk := range tickers[2:] {
		if inc.series[tk] != full.series[tk] {
			t.Fatalf("%s didn't change: its series should be the same one", tk)
		}
	}
	if full.series[tickers[0]].close[11] != 10 {
		t.Fatal("the previous panel was modified: requests may be reading it")
	}
	if !inc.changesFrom.After(full.changesFrom) {
		t.Fatalf("changesFrom didn't move: %v then %v", full.changesFrom, inc.changesFrom)
	}

	// Nothing changed since: the next refresh reads nothing.
	again, err := s.loadBreadthPanel(ctx, inc)
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range tickers[2:] {
		if again.series[tk] != inc.series[tk] {
			t.Fatalf("%s: read again with nothing changed", tk)
		}
	}
}
