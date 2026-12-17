package main

import (
	"testing"
	"time"
)

func TestFetchLimit(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	last := map[string]time.Time{
		"recent": now.AddDate(0, 0, -3),
		"gap":    now.AddDate(0, 0, -(maxIncremental + 10)),
		"today":  now,
	}
	cases := []struct {
		ticker string
		dates  map[string]time.Time
		want   int
	}{
		{"recent", last, 3 + bufferDays},
		{"today", last, bufferDays},
		{"new", last, 0},             // nothing stored: the whole history
		{"gap", last, 0},             // over maxIncremental days behind: the whole history
		{"new", nil, maxIncremental}, // newest dates unreadable: not a whole history for every ticker
	}
	for _, c := range cases {
		if got := fetchLimit(c.dates, c.ticker, now); got != c.want {
			t.Errorf("%s (dates nil %v): %d, want %d", c.ticker, c.dates == nil, got, c.want)
		}
	}
}
