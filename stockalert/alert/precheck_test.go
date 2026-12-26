package alert

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/indicator"
)

// A precheck error replaces the evaluation: the alert would trigger on its
// series, but the hook says its bar is stale, so it is recorded as no data.
func TestPrecheckHoldsBackAlert(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	ch.cache.Set("TST", "daily", ohlcvWithDates([]string{thu2, fri2}, []float64{190, 185}))
	al := singleAlert("1d", `["Close[-1] > 100"]`, false)
	al.Ticker = pgtype.Text{String: "TST", Valid: true}

	res := ch.checkSingleAlert(context.Background(), &al, "daily")
	if !res.Triggered {
		t.Fatal("without a precheck the alert should trigger")
	}

	stale := errors.New("no price data for TST on 2024-01-15 (latest daily bar 2024-01-12)")
	ch.precheck = func(*db.Alert) error { return stale }
	res = ch.checkSingleAlert(context.Background(), &al, "daily")
	if res.Triggered || !errors.Is(res.Error, stale) {
		t.Fatalf("with a failing precheck: triggered=%v err=%v, want not triggered and the precheck error", res.Triggered, res.Error)
	}
	var stats CheckStats
	ch.aggregateResult(&stats, res)
	if stats.NoData != 1 {
		t.Errorf("stats = %+v, want NoData 1", stats)
	}

	ch.precheck = func(*db.Alert) error { return nil }
	if res = ch.checkSingleAlert(context.Background(), &al, "daily"); !res.Triggered {
		t.Error("a passing precheck should leave the evaluation alone")
	}
}

// Disabled alerts are skipped before the precheck runs.
func TestPrecheckAfterDisabled(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	al := singleAlert("1d", `["Close[-1] > 100"]`, false)
	al.Action = pgtype.Text{String: "off", Valid: true}
	called := false
	ch.precheck = func(*db.Alert) error { called = true; return errors.New("no price data") }
	res := ch.checkSingleAlert(context.Background(), &al, "daily")
	if !res.Skipped || called {
		t.Errorf("skipped=%v precheck called=%v, want skipped without calling the precheck", res.Skipped, called)
	}
}
