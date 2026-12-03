package main

import (
	"testing"
	"time"

	"stockalert/calendar"
)

func TestLastRunFromPriceRun(t *testing.T) {
	base := time.Date(2026, 8, 5, 12, 0, 0, 0, time.UTC)
	rfc := func(tm time.Time) string { return tm.UTC().Format(time.RFC3339) }

	tests := []struct {
		name       string
		auditStart string
		priceRun   time.Time
		want       bool
	}{
		{
			name:       "price_run newer than audit wins",
			auditStart: rfc(base.Add(-48 * time.Hour)),
			priceRun:   base,
			want:       true,
		},
		{
			name:       "audit newer than price_run kept",
			auditStart: rfc(base),
			priceRun:   base.Add(-48 * time.Hour),
			want:       false,
		},
		{
			name:       "audit missing, price_run fills in",
			auditStart: "",
			priceRun:   base,
			want:       true,
		},
		{
			name:       "price_run absent (zero) never wins",
			auditStart: rfc(base.Add(-48 * time.Hour)),
			priceRun:   time.Time{},
			want:       false,
		},
		{
			name:       "audit unparseable, price_run wins",
			auditStart: "not-a-timestamp",
			priceRun:   base,
			want:       true,
		},
		{
			name:       "equal timestamps keep audit (not strictly newer)",
			auditStart: rfc(base),
			priceRun:   base,
			want:       false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := lastRunFromPriceRun(tt.auditStart, tt.priceRun); got != tt.want {
				t.Errorf("lastRunFromPriceRun(%q, %v) = %v, want %v",
					tt.auditStart, tt.priceRun, got, tt.want)
			}
		})
	}
}

func TestLookupCountDualSpelling(t *testing.T) {
	m := map[string]int64{"XNYS": 100, "TOKYO": 50}
	// hit by calendar symbol
	if got := lookupCount(m, "XNYS", "New York Stock Exchange"); got != 100 {
		t.Errorf("symbol lookup = %d, want 100", got)
	}
	// hit by display name when the symbol key is absent
	if got := lookupCount(m, "XTKS", "TOKYO"); got != 50 {
		t.Errorf("name fallback lookup = %d, want 50", got)
	}
	// neither present → 0
	if got := lookupCount(m, "XLON", "London"); got != 0 {
		t.Errorf("miss lookup = %d, want 0", got)
	}
	// symbol wins when both keys exist
	m2 := map[string]int64{"A": 1, "B": 2}
	if got := lookupCount(m2, "A", "B"); got != 1 {
		t.Errorf("symbol-precedence lookup = %d, want 1", got)
	}
}

func TestCloseLocalHalfDay(t *testing.T) {
	// 2026-11-27 is a NYSE half-day: the run is at the regular close + 40 (4:40
	// PM ET = 21:40 UTC), but the session closed at 1:00 PM.
	run := time.Date(2026, 11, 27, 21, 40, 0, 0, time.UTC)
	if got := closeLocal(calendar.ExchangeNYSE, run, "America/New_York"); got != "1:00 PM" {
		t.Errorf("half-day closeLocal = %q, want 1:00 PM (the early close)", got)
	}
	// A normal day: the regular close.
	run = time.Date(2026, 12, 3, 21, 40, 0, 0, time.UTC)
	if got := closeLocal(calendar.ExchangeNYSE, run, "America/New_York"); got != "4:00 PM" {
		t.Errorf("normal-day closeLocal = %q, want 4:00 PM", got)
	}
}

func TestCloseLocalUsesExchangeTz(t *testing.T) {
	// Without session data (sym ""), closeLocal renders run − 40m in the
	// exchange's own tz, not Eastern.
	// NYSE: 4:00 PM EDT close → run 4:40 PM EDT = 20:40 UTC on 2026-08-05.
	nyseRun := time.Date(2026, 8, 5, 20, 40, 0, 0, time.UTC)
	if got := closeLocal("", nyseRun, "America/New_York"); got != "4:00 PM" {
		t.Errorf("NYSE closeLocal = %q, want 4:00 PM", got)
	}
	// Tokyo: 3:00 PM JST close → run 3:40 PM JST = 06:40 UTC (JST = UTC+9).
	tokyoRun := time.Date(2026, 8, 5, 6, 40, 0, 0, time.UTC)
	if got := closeLocal("", tokyoRun, "Asia/Tokyo"); got != "3:00 PM" {
		t.Errorf("Tokyo closeLocal = %q, want 3:00 PM (local, not ET)", got)
	}
	// Unknown tz falls back to UTC (no panic): run − 40m of 06:40 UTC = 06:00.
	if got := closeLocal("", tokyoRun, "Not/AZone"); got != "6:00 AM" {
		t.Errorf("fallback closeLocal = %q, want 6:00 AM", got)
	}
}
