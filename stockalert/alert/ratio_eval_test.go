package alert

import (
	"testing"

	db "stockalert/database/generated"
	"stockalert/indicator"

	"github.com/jackc/pgx/v5/pgtype"
)

// A ratio alert must evaluate against the synthesized ticker1/ticker2 ratio
// series, not ticker1's raw prices. Regression guard for the historical bug
// where ratio alerts silently evaluated only ticker1.
func TestSeriesForAlert_RatioSynthesizesRatio(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())

	ch.cache.Set("AAA", "daily", &indicator.OHLCV{
		Open:  []float64{10, 20, 30},
		High:  []float64{10, 20, 30},
		Low:   []float64{10, 20, 30},
		Close: []float64{10, 20, 30},
		Dates: []string{"2024-01-01", "2024-01-02", "2024-01-03"},
	})
	ch.cache.Set("BBB", "daily", &indicator.OHLCV{
		Open:  []float64{2, 4, 5},
		High:  []float64{2, 4, 5},
		Low:   []float64{2, 4, 5},
		Close: []float64{2, 4, 5},
		Dates: []string{"2024-01-01", "2024-01-02", "2024-01-03"},
	})

	a := &db.Alert{
		IsRatio: pgtype.Bool{Bool: true, Valid: true},
		Ticker1: pgtype.Text{String: "AAA", Valid: true},
		Ticker2: pgtype.Text{String: "BBB", Valid: true},
	}

	series, ok := ch.seriesForAlert(a, "daily")
	if !ok {
		t.Fatal("expected a ratio series, got ok=false")
	}
	// Ratio closes: 10/2=5, 20/4=5, 30/5=6 — NOT ticker1's raw 10/20/30.
	want := []float64{5, 5, 6}
	if series.Len() != len(want) {
		t.Fatalf("expected %d bars, got %d", len(want), series.Len())
	}
	for i, w := range want {
		if series.Close[i] != w {
			t.Fatalf("ratio close[%d] = %v, want %v", i, series.Close[i], w)
		}
	}
}

func TestSeriesForAlert_RatioMissingLegIsAbsent(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	ch.cache.Set("AAA", "daily", &indicator.OHLCV{
		Open: []float64{10}, High: []float64{10}, Low: []float64{10},
		Close: []float64{10}, Dates: []string{"2024-01-01"},
	})
	// BBB not cached.
	a := &db.Alert{
		IsRatio: pgtype.Bool{Bool: true, Valid: true},
		Ticker1: pgtype.Text{String: "AAA", Valid: true},
		Ticker2: pgtype.Text{String: "BBB", Valid: true},
	}
	if _, ok := ch.seriesForAlert(a, "daily"); ok {
		t.Fatal("expected ok=false when a leg is missing from the cache")
	}
}
