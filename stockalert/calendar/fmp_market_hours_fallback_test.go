package calendar

import (
	"testing"
	"time"
)

// TestIsExchangeOpenWithFallback covers the snapshot-vs-calendar precedence rules.
// The key regression: an exchange the FMP snapshot omits must fall back to the
// local calendar rather than being treated as closed (which previously dropped
// hourly tasks for NYSE ARCA and the South American venues).
func TestIsExchangeOpenWithFallback(t *testing.T) {
	// A weekday mid-session instant when NYSE is open per the local calendar.
	nyseOpen := time.Date(2026, 6, 17, 18, 0, 0, 0, time.UTC) // Wed 14:00 ET
	if !IsExchangeOpen(ExchangeNYSE, nyseOpen) {
		t.Fatalf("precondition failed: expected NYSE open at %s per calendar", nyseOpen)
	}
	// A Sunday when NYSE is closed per the local calendar.
	nyseClosed := time.Date(2026, 6, 14, 18, 0, 0, 0, time.UTC)
	if IsExchangeOpen(ExchangeNYSE, nyseClosed) {
		t.Fatalf("precondition failed: expected NYSE closed at %s per calendar", nyseClosed)
	}

	snapWith := func(open bool) *MarketHoursSnapshot {
		return &MarketHoursSnapshot{
			ByExchange: map[string]FMPExchangeHours{
				ExchangeNYSE: {Exchange: "NYSE", IsMarketOpen: open},
			},
		}
	}
	emptySnap := &MarketHoursSnapshot{ByExchange: map[string]FMPExchangeHours{}}

	tests := []struct {
		name     string
		snapshot *MarketHoursSnapshot
		now      time.Time
		want     bool
	}{
		{"snapshot reports open overrides calendar-closed", snapWith(true), nyseClosed, true},
		{"snapshot reports closed overrides calendar-open", snapWith(false), nyseOpen, false},
		{"exchange absent from snapshot falls back to calendar (open)", emptySnap, nyseOpen, true},
		{"exchange absent from snapshot falls back to calendar (closed)", emptySnap, nyseClosed, false},
		{"nil snapshot falls back to calendar (open)", nil, nyseOpen, true},
		{"nil snapshot falls back to calendar (closed)", nil, nyseClosed, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := IsExchangeOpenWithFallback(ExchangeNYSE, tc.snapshot, tc.now); got != tc.want {
				t.Errorf("IsExchangeOpenWithFallback = %v, want %v", got, tc.want)
			}
		})
	}
}
