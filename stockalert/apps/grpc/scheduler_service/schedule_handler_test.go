package main

import (
	"testing"
	"time"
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
