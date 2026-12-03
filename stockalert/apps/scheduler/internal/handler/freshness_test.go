package handler

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

func day(t *testing.T, s string) time.Time {
	t.Helper()
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestClassifyFreshness(t *testing.T) {
	session := day(t, "2026-12-07") // Monday; previous session Friday 12-04
	newest := map[string]time.Time{
		"A": day(t, "2026-12-07"), // fresh
		"B": day(t, "2026-12-07"), // fresh
		"C": day(t, "2026-12-04"), // one session behind
		"D": day(t, "2026-11-20"), // gone (delisted)
	}
	f := classifyFreshness(calendar.ExchangeNYSE, session, []string{"A", "B", "C", "D", "E"}, newest)
	if f.tickers != 5 || f.fresh != 2 || f.late != 1 {
		t.Fatalf("tickers=%d fresh=%d late=%d, want 5/2/1", f.tickers, f.fresh, f.late)
	}
	if f.mostlyLate() {
		t.Error("2 fresh vs 1 late: not mostly late")
	}

	// FMP late for the exchange: everything is one session behind.
	late := map[string]time.Time{"A": day(t, "2026-12-04"), "B": day(t, "2026-12-04"), "C": day(t, "2026-12-07")}
	if f := classifyFreshness(calendar.ExchangeNYSE, session, []string{"A", "B", "C"}, late); !f.mostlyLate() {
		t.Errorf("fresh=%d late=%d: want mostly late", f.fresh, f.late)
	}

	// Only delisted tickers behind: never a reason to wait.
	gone := map[string]time.Time{"A": day(t, "2026-11-02")}
	if f := classifyFreshness(calendar.ExchangeNYSE, session, []string{"A", "B"}, gone); f.mostlyLate() {
		t.Error("gone tickers must not hold up the job")
	}
}

func TestFreshnessPrecheck(t *testing.T) {
	session := day(t, "2026-12-07")
	f := classifyFreshness(calendar.ExchangeNYSE, session, []string{"A", "B"}, map[string]time.Time{
		"A": day(t, "2026-12-07"),
		"B": day(t, "2026-12-04"),
	})
	plain := func(tk string) *db.Alert {
		return &db.Alert{Ticker: pgtype.Text{String: tk, Valid: true}}
	}
	ratio := func(t1, t2 string) *db.Alert {
		return &db.Alert{
			IsRatio: pgtype.Bool{Bool: true, Valid: true},
			Ticker1: pgtype.Text{String: t1, Valid: true},
			Ticker2: pgtype.Text{String: t2, Valid: true},
		}
	}
	if err := f.precheck(plain("A")); err != nil {
		t.Errorf("fresh ticker: %v", err)
	}
	err := f.precheck(plain("B"))
	if err == nil || !strings.Contains(err.Error(), "no price data") || !strings.Contains(err.Error(), "2026-12-04") {
		t.Errorf("stale ticker: err = %v, want a 'no price data' error naming the latest bar", err)
	}
	if err := f.precheck(plain("Z")); err == nil || !strings.Contains(err.Error(), "none in the last") {
		t.Errorf("ticker without bars: err = %v", err)
	}
	if err := f.precheck(ratio("A", "B")); err == nil {
		t.Error("ratio with a stale leg should be held back")
	}
	if err := f.precheck(ratio("A", "A")); err != nil {
		t.Errorf("ratio with fresh legs: %v", err)
	}
}

func TestNextRecheckOutsideAsynq(t *testing.T) {
	if _, ok := nextRecheck(context.Background()); ok {
		t.Error("a job not run by asynq (no retry count) can't be re-checked")
	}
}
