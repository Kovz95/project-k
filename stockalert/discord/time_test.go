package discord

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
)

// No message may carry a clock time written out in one zone: "4:40 PM", "ET".
var writtenOutTime = regexp.MustCompile(`\d{1,2}:\d{2}|\b(AM|PM|ET|EST|EDT|UTC|GMT)\b`)

// timestampMarkup is Discord's own time, which each reader sees in their zone.
var timestampMarkup = regexp.MustCompile(`<t:\d+:f>`)

func TestReaderTime(t *testing.T) {
	ny := time.FixedZone("EST", -5*3600)
	if got := ReaderTime(time.Date(2026, 12, 10, 16, 40, 3, 0, ny)); got != "<t:1796938803:f>" {
		t.Errorf("ReaderTime = %s", got)
	}
	if got := ReaderTime(time.Date(2026, 12, 10, 21, 40, 3, 0, time.UTC)); got != "<t:1796938803:f>" {
		t.Errorf("the same moment in UTC = %s", got)
	}
}

func TestStatusMessagesUseReaderTime(t *testing.T) {
	t.Setenv("DISCORD_SEND_ENABLED", "true")
	t.Setenv("DISCORD_ENVIRONMENT", "")
	var sent []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Content string }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("body: %v", err)
		}
		sent = append(sent, body.Content)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	run := time.Date(2026, 12, 10, 21, 40, 3, 0, time.UTC)
	s := NewStatusNotifier(quickNotifier(nil), srv.URL, "Daily", "1d")
	s.NotifyStart(run, "NYSE")
	s.NotifyComplete(run, 72, "NYSE", &PriceStats{Updated: 1, Total: 2}, &AlertStats{Total: 3})
	s.NotifySkipped(run, "FMP hasn't published the 2026-12-10 daily bar")
	s.NotifyError(run, "timed out")
	s.NotifySchedulerStart("hourly, daily")
	s.NotifySchedulerStop()
	if len(sent) != 6 {
		t.Fatalf("sent %d messages, want 6", len(sent))
	}
	for i, m := range sent {
		if len(timestampMarkup.FindAllString(m, -1)) != 1 {
			t.Errorf("message %d has no Discord timestamp:\n%s", i, m)
		}
		if bad := writtenOutTime.FindString(m); bad != "" {
			t.Errorf("message %d writes out a time (%q):\n%s", i, bad, m)
		}
		if i < 4 && !strings.Contains(m, "Run Time: <t:1796938803:f>") {
			t.Errorf("message %d doesn't give the run's own time:\n%s", i, m)
		}
	}
}

func TestAlertEmbedLeavesTheTimeToDiscord(t *testing.T) {
	before := time.Now().Add(-time.Second)
	e := FormatAlertEmbed(AlertInfo{Ticker: "AAPL", StockName: "Apple Inc.", Timeframe: "daily", Exchange: "NASDAQ", Conditions: []string{"Close[-1] > 10"}})
	if e.Footer == nil || e.Footer.Text != "Triggered" {
		t.Errorf("footer = %+v, want Triggered", e.Footer)
	}
	at, err := time.Parse(time.RFC3339, e.Timestamp)
	if err != nil || at.Before(before) || at.After(time.Now().Add(time.Second)) {
		t.Errorf("timestamp = %q (%v), want now", e.Timestamp, err)
	}
	b, _ := json.Marshal(Embed{Title: e.Title, Description: e.Description, Fields: e.Fields, Footer: e.Footer})
	if bad := writtenOutTime.FindString(string(b)); bad != "" {
		t.Errorf("the embed writes out a time (%q): %s", bad, b)
	}
}
