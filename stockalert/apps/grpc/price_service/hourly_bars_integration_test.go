package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/calendar"
	"stockalert/database"
)

// GetHourlyBars on the database (stockalert-ci.yml sets SIGNALS_TEST_DATABASE_URL to a throwaway Postgres): the first
// ask replaces a name's rows from FMP's first candle on and keeps older ones, a NULL reads as the close, the fill is
// remembered, and a tail adds the candles that closed since.
func TestHourlyBarsIntegration(t *testing.T) {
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
	const tk = "ZZTEST.HOURLY"
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	cleanup := func() {
		for _, table := range []string{"hourly_prices", "hourly_fills"} {
			if _, err := pool.Exec(context.WithoutCancel(ctx), "DELETE FROM "+table+" WHERE ticker = $1", tk); err != nil {
				t.Errorf("%s: %v", table, err)
			}
		}
		if _, err := pool.Exec(context.WithoutCancel(ctx), "DELETE FROM stock_metadata WHERE symbol = $1", tk); err != nil {
			t.Errorf("stock_metadata: %v", err)
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	ny := mustLoc(t, "America/New_York")
	exec(`INSERT INTO stock_metadata (symbol, name, exchange) VALUES ($1, 'Hourly test', $2)`, tk, calendar.ExchangeNYSE)
	// Before the fill: an older candle (kept), one in another zone inside FMP's history (gone), and one with NULLs.
	exec(`INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume) VALUES
($1, $2, 1, 1, 1, 1, 1), ($1, $3, 2, 2, 2, 2, 2)`, tk, at(ny, "2026-11-02 15:30"), time.Date(2026, 12, 2, 3, 0, 0, 0, time.UTC))

	clock := at(ny, "2026-12-17 11:45")
	m := &fakeMarket{loc: ny, opens: nyseOpens, start: at(ny, "2026-12-01 09:30"), now: &clock}
	f := newHourlyFiller(m, pgHourlyDB{pool: pool}, func() time.Time { return clock })

	resp, err := f.answer(ctx, tk, time.Time{}, time.Time{}, true)
	if err != nil {
		t.Fatal(err)
	}
	if !resp.Held || resp.Exchange != calendar.ExchangeNYSE || resp.FetchError != "" {
		t.Fatalf("held %v exchange %q fetch_error %q", resp.Held, resp.Exchange, resp.FetchError)
	}
	n := len(resp.Times)
	// 2026-12-01 … 12-16: 12 sessions × 7 candles, plus 12-17's 09:30 and 10:30, plus the kept older one.
	if n != 12*7+2+1 {
		t.Errorf("%d candles, want %d", n, 12*7+2+1)
	}
	if resp.Times[0] != at(ny, "2026-11-02 15:30").Unix() {
		t.Errorf("the older candle isn't first")
	}
	for _, tt := range resp.Times {
		if tt == time.Date(2026, 12, 2, 3, 0, 0, 0, time.UTC).Unix() {
			t.Error("the candle in another zone survived the fill")
		}
	}
	if resp.Forming == nil || resp.Forming.Time != at(ny, "2026-12-17 11:30").Unix() {
		t.Errorf("forming = %+v", resp.Forming)
	}
	var stored int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM hourly_prices WHERE ticker = $1 AND datetime >= $2`, tk, at(ny, "2026-12-17 11:30")).Scan(&stored); err != nil || stored != 0 {
		t.Errorf("the forming candle was stored (%d rows, %v)", stored, err)
	}
	var filledAt, tailAt time.Time
	var ex string
	if err := pool.QueryRow(ctx, `SELECT exchange, filled_at, tail_at FROM hourly_fills WHERE ticker = $1`, tk).Scan(&ex, &filledAt, &tailAt); err != nil {
		t.Fatal(err)
	}
	if ex != calendar.ExchangeNYSE || !filledAt.Equal(clock) || !tailAt.Equal(clock) {
		t.Errorf("hourly_fills: %s %v %v", ex, filledAt, tailAt)
	}

	// A NULL open reads as the close (on a candle older than the tail's five days, which the tail leaves alone).
	exec(`UPDATE hourly_prices SET open = NULL WHERE ticker = $1 AND datetime = $2`, tk, at(ny, "2026-12-01 09:30"))
	// The tail, after the 11:30 candle closed.
	clock = at(ny, "2026-12-17 12:31")
	resp, err = f.answer(ctx, tk, at(ny, "2026-12-01 00:00"), time.Time{}, false)
	if err != nil {
		t.Fatal(err)
	}
	last := len(resp.Times) - 1
	if len(resp.Times) != 12*7+3 || resp.Times[last] != at(ny, "2026-12-17 11:30").Unix() {
		t.Fatalf("since the 1st: %d candles, newest %v", len(resp.Times), time.Unix(resp.Times[last], 0).In(ny))
	}
	if resp.Open[0] != resp.Close[0] || resp.Days[0] != "2026-12-01" || resp.Days[last] != "2026-12-17" {
		t.Errorf("NULL open → %v (close %v); days %s … %s", resp.Open[0], resp.Close[0], resp.Days[0], resp.Days[last])
	}
	// A new fill row is only made once: a second filler reads it and fetches the tail, not five years.
	calls := m.calls
	g := newHourlyFiller(m, pgHourlyDB{pool: pool}, func() time.Time { return clock })
	clock = at(ny, "2026-12-17 13:31")
	if _, err := g.answer(ctx, tk, time.Time{}, time.Time{}, false); err != nil {
		t.Fatal(err)
	}
	if m.calls != calls+1 {
		t.Errorf("a second filler made %d FMP calls, want 1 (the tail)", m.calls-calls)
	}
}
