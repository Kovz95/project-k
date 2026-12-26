package inbox

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"stockalert/discord"
)

func TestSystemChannelsLevelsAndTimeframes(t *testing.T) {
	rules := []SystemRule{
		{ChannelID: "all", MinLevel: ""},                                                // everything
		{ChannelID: "warn", MinLevel: LevelWarning},                                     // skips + errors
		{ChannelID: "err-daily", MinLevel: LevelError, Timeframes: []string{"daily"}},   // daily errors only
		{ChannelID: "weekly-info", MinLevel: LevelInfo, Timeframes: []string{"weekly"}}, // everything weekly
		{ChannelID: "all", MinLevel: LevelError},                                        // duplicate channel
	}
	run := time.Date(2026, 12, 3, 21, 40, 0, 0, time.UTC)
	cases := []struct {
		name string
		ev   SystemEvent
		want []string
	}{
		{"started", JobStarted("daily", "NYSE", run), []string{"all"}},
		{"skipped", JobSkipped("daily", "NYSE", run, "late"), []string{"all", "warn"}},
		{"daily error", JobFailed("daily", "NYSE", run, "boom"), []string{"all", "warn", "err-daily"}},
		{"weekly error", JobFailed("weekly", "NYSE", run, "boom"), []string{"all", "warn", "weekly-info"}},
		{"1d alias", JobFailed("1d", "NYSE", run, "boom"), []string{"all", "warn", "err-daily"}},
		// No timeframe: every info rule, whatever its timeframes.
		{"worker", WorkerLifecycle(true), []string{"all", "weekly-info"}},
	}
	for _, c := range cases {
		if got := SystemChannels(rules, c.ev); !slices.Equal(got, c.want) {
			t.Errorf("%s: channels = %v, want %v", c.name, got, c.want)
		}
	}
	if got := SystemChannels(nil, JobFailed("daily", "NYSE", run, "x")); got != nil {
		t.Errorf("no rules: %v, want none", got)
	}
}

func TestSystemEventText(t *testing.T) {
	run := time.Date(2026, 12, 3, 21, 40, 3, 0, time.UTC) // 4:40:03 PM ET
	ev := JobComplete("daily", "NYSE", run, 72*time.Second,
		&discord.PriceStats{Updated: 512, Total: 520, Failed: 3, Skipped: 5},
		&discord.AlertStats{Total: 120, Triggered: 4, NotTriggered: 110, Skipped: 2, NoData: 3, Errors: 1})
	if ev.Title != "NYSE daily check complete" || ev.Level != LevelInfo || ev.Kind != "job_complete" {
		t.Fatalf("complete = %+v", ev)
	}
	// The whole line, format included: viz finds the New York time in it and
	// rewrites it in the reader's zone (reit-viz/client/src/stock-alerts/lib/
	// time-format.ts localizeJobLine, tested on this same text).
	if want := "Started 2026-12-03 04:40:03 PM ET, took 1m 12s"; ev.Lines[0] != want {
		t.Errorf("complete line 1 = %q, want %q", ev.Lines[0], want)
	}
	joined := strings.Join(ev.Lines, "\n")
	for _, want := range []string{"04:40:03 PM ET", "1m 12s", "512 of 520 updated", "4 triggered", "1 error"} {
		if !strings.Contains(joined, want) {
			t.Errorf("complete lines %q missing %q", joined, want)
		}
	}
	if got := JobComplete("daily", "NYSE", run, time.Second, nil, nil).Lines; len(got) != 1 {
		t.Errorf("complete without stats: lines %v", got)
	}
	if ev := JobSkipped("daily", "LSE", run, "FMP late"); ev.Level != LevelWarning || ev.Lines[0] != "FMP late" {
		t.Errorf("skipped = %+v", ev)
	}
	if ev := JobFailed("weekly", "ASX", run, "timeout"); ev.Level != LevelError || ev.Title != "ASX weekly check failed" {
		t.Errorf("failed = %+v", ev)
	}
	if ev := WorkerLifecycle(false); ev.Title != "Worker stopped" || ev.Kind != "worker_stopped" || ev.Timeframe != "" {
		t.Errorf("stopped = %+v", ev)
	}

	// Timeframe and exchange live in the row's columns, not the payload.
	b, err := json.Marshal(ev)
	if err != nil {
		t.Fatal(err)
	}
	var keys map[string]any
	if err := json.Unmarshal(b, &keys); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"kind", "level", "title", "lines"} {
		if _, ok := keys[k]; !ok {
			t.Errorf("payload JSON %s lacks %q", b, k)
		}
	}
	if len(keys) != 4 {
		t.Errorf("payload JSON %s has extra keys", b)
	}
}

func TestLevels(t *testing.T) {
	if !(LevelRank(LevelInfo) < LevelRank(LevelWarning) && LevelRank(LevelWarning) < LevelRank(LevelError)) {
		t.Fatal("levels out of order")
	}
	if LevelRank("bogus") != LevelRank(LevelInfo) || ValidLevel("bogus") || !ValidLevel(LevelError) {
		t.Fatal("unknown level handling")
	}
	var r *SystemRecorder
	r.Record(t.Context(), WorkerLifecycle(true)) // nil recorder is a no-op
}
