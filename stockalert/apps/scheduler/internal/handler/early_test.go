package handler

import (
	"io"
	"log/slog"
	"testing"
	"time"

	"stockalert/apps/scheduler/internal/tasks"
	"stockalert/calendar"
)

func TestFiredBeforeBarFinal(t *testing.T) {
	utc := func(s string) time.Time {
		t.Helper()
		v, err := time.Parse("2006-01-02 15:04", s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	// Friday 2026-12-04, a trading day on all of them.
	cases := []struct {
		exchange, now string
		early         bool
		final         string // UTC, when early
	}{
		// The tasks queued at close + 40 before the offsets grew.
		{calendar.ExchangeBudapest, "2026-12-04 16:40", true, "2026-12-04 17:30"},
		{calendar.ExchangeBuenosAires, "2026-12-04 20:40", true, "2026-12-04 22:30"},
		{calendar.ExchangeMexico, "2026-12-04 21:40", true, "2026-12-04 22:30"},
		// Their runs at the new times.
		{calendar.ExchangeBudapest, "2026-12-04 17:30", false, ""},
		{calendar.ExchangeBuenosAires, "2026-12-04 22:30", false, ""},
		// During the session (Budapest closes 16:00 UTC), and NYSE's own run.
		{calendar.ExchangeBudapest, "2026-12-04 15:00", false, ""},
		{calendar.ExchangeNYSE, "2026-12-04 21:40", false, ""},
		// No session: Saturday, an unknown exchange.
		{calendar.ExchangeBuenosAires, "2026-12-05 20:40", false, ""},
		{"NOWHERE", "2026-12-04 20:40", false, ""},
	}
	for _, c := range cases {
		final, early := firedBeforeBarFinal(c.exchange, utc(c.now))
		if early != c.early {
			t.Errorf("%s at %s UTC: early = %v, want %v", c.exchange, c.now, early, c.early)
			continue
		}
		if c.early && !final.Equal(utc(c.final)) {
			t.Errorf("%s at %s UTC: bar final at %s, want %s UTC", c.exchange, c.now, final.UTC().Format("2006-01-02 15:04"), c.final)
		}
	}
}

func TestSkipEarlyScheduledRunLeavesManualRuns(t *testing.T) {
	c := &Common{Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	now := time.Date(2026, 12, 4, 20, 40, 0, 0, time.UTC) // Buenos Aires, close + 40
	if !c.skipEarlyScheduledRun(tasks.Payload{Exchange: calendar.ExchangeBuenosAires, Timeframe: "weekly"}, "weekly", now) {
		t.Error("a scheduled task at close + 40 should be skipped (bar final at + 150)")
	}
	if c.skipEarlyScheduledRun(tasks.Payload{Exchange: calendar.ExchangeBuenosAires, Timeframe: "weekly", Manual: true}, "weekly", now) {
		t.Error("a manual run should never be skipped")
	}
}
