package main

import (
	"testing"
	"time"

	schedulerv1 "stockalert/gen/go/scheduler/v1"
)

// The page shows each run in the reader's own time zone from next_run_unix /
// next_candle_unix. They must be the same moments as the New York and UTC text,
// for every exchange on every tab, in winter, in summer and in the weeks when
// the US and European clocks disagree.
func TestRunMomentsMatchText(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	const clock = "3:04 PM"
	type build func(nowET, now time.Time, eastern *time.Location, lastRuns map[string]lastRunInfo) []*schedulerv1.ExchangeScheduleRow
	session := map[string]build{"daily": buildDailyRows, "weekly": buildWeeklyRows, "monthly": buildMonthlyRows}

	open := 0
	for _, at := range []string{
		"2026-12-10T15:05:00Z", // winter
		"2026-12-10T02:20:00Z", // Asia open
		"2027-03-16T15:05:00Z", // US clocks changed, European not
		"2027-07-01T15:05:00Z", // summer
	} {
		now, err := time.Parse(time.RFC3339, at)
		if err != nil {
			t.Fatal(err)
		}
		for name, rows := range session {
			for _, r := range rows(now.In(ny), now, ny, nil) {
				run := time.Unix(r.NextRunUnix, 0)
				if run.In(ny).Format(clock) != r.RunTimeEt || run.UTC().Format(clock) != r.RunTimeUtc {
					t.Errorf("%s %s %s: next_run_unix = %s, text says %s ET / %s UTC", at, name, r.Symbol, run.UTC(), r.RunTimeEt, r.RunTimeUtc)
				}
				if got := r.NextRunUnix - now.Unix(); got != r.TimeRemainingSeconds {
					t.Errorf("%s %s %s: %d s until next_run_unix, countdown says %d", at, name, r.Symbol, got, r.TimeRemainingSeconds)
				}
				if r.NextCandleUnix != 0 {
					t.Errorf("%s %s %s: next_candle_unix set on a row without candles", at, name, r.Symbol)
				}
			}
		}
		for _, r := range buildHourlyRows(now.In(ny), now, ny, nil) {
			if !r.IsOpen {
				if r.NextRunUnix != 0 || r.NextCandleUnix != 0 {
					t.Errorf("%s hourly %s: closed, but next run %d candle %d", at, r.Symbol, r.NextRunUnix, r.NextCandleUnix)
				}
				continue
			}
			open++
			run, candle := time.Unix(r.NextRunUnix, 0), time.Unix(r.NextCandleUnix, 0)
			if run.In(ny).Format(clock) != r.NextRunEt {
				t.Errorf("%s hourly %s: next_run_unix = %s, text says %s ET", at, r.Symbol, run.UTC(), r.NextRunEt)
			}
			if candle.In(ny).Format(clock) != r.RunTimeEt || candle.UTC().Format(clock) != r.RunTimeUtc {
				t.Errorf("%s hourly %s: next_candle_unix = %s, text says %s ET / %s UTC", at, r.Symbol, candle.UTC(), r.RunTimeEt, r.RunTimeUtc)
			}
			if run.Sub(candle) != hourlyRunOffset {
				t.Errorf("%s hourly %s: run %s after the candle, want %s", at, r.Symbol, run.Sub(candle), hourlyRunOffset)
			}
		}
	}
	if open < 20 {
		t.Errorf("only %d open hourly rows checked", open)
	}
}
