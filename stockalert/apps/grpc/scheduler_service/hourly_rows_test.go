package main

import (
	"testing"
	"time"
)

// The status page's hourly Next Run follows the worker's timing: candle close
// + 10 minutes, with the session's last candle closing at the close.
func TestBuildHourlyRowsNextRun(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ now, want string }{
		{"2026-12-03 10:05", "10:40 AM"},
		{"2026-12-03 14:45", "3:40 PM"},
		{"2026-12-03 15:45", "4:10 PM"}, // 15:30 candle closes at the 16:00 close
	}
	for _, c := range cases {
		now, err := time.ParseInLocation("2006-01-02 15:04", c.now, ny)
		if err != nil {
			t.Fatal(err)
		}
		var got string
		for _, r := range buildHourlyRows(now.In(ny), now.UTC(), ny, nil) {
			if r.Symbol == "NYSE" {
				got = r.NextRunEt
			}
		}
		if got != c.want {
			t.Errorf("at %s ET: NYSE next run %q, want %q", c.now, got, c.want)
		}
	}
}
