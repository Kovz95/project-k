package inbox

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"sync"
	"testing"

	"stockalert/discord"
)

func TestFromAlertInfo(t *testing.T) {
	info := discord.AlertInfo{
		Name:      " Pullback in uptrend ",
		Ticker:    "AAPL",
		StockName: "Apple Inc.",
		Timeframe: "1d",
		Exchange:  "NASDAQ",
		Economy:   "Technology",
		ISIN:      "US0378331005",
		Conditions: []string{
			discord.TagTimeframe("1wk", "close > sma(50)"),
			"rsi(14)[-1] < 35",
			"close > 100", // no values for this one
		},
		Values: []discord.ConditionValues{
			{Met: true, Readings: []discord.Reading{{Op: ">", Left: 231.1, Right: 224.8}}},
			{Met: true, Readings: []discord.Reading{{Op: "<", Left: math.NaN(), Right: 35, RightLiteral: true}}},
		},
	}
	n := FromAlertInfo(info, Meta{Source: SourceScheduler, AlertID: "id-1", IsETF: true})

	if n.Timeframe != "daily" {
		t.Errorf("Timeframe = %q, want daily", n.Timeframe)
	}
	if n.AlertName != "Pullback in uptrend" {
		t.Errorf("AlertName = %q, want trimmed", n.AlertName)
	}
	if !n.IsETF || n.Source != SourceScheduler || n.AlertID != "id-1" {
		t.Errorf("meta not carried over: %+v", n)
	}
	if len(n.Conditions) != 3 {
		t.Fatalf("got %d conditions, want 3", len(n.Conditions))
	}
	c0 := n.Conditions[0]
	if c0.Text != "close > sma(50)" || c0.Timeframe != "1wk" {
		t.Errorf("tag not split: %+v", c0)
	}
	if want := info.Values[0].Text(); c0.ValuesText != want || want == "" {
		t.Errorf("ValuesText = %q, want the embed's %q", c0.ValuesText, want)
	}
	if c1 := n.Conditions[1]; c1.Timeframe != "" || len(c1.Readings) != 1 || c1.Readings[0].Left != nil || c1.Readings[0].Right == nil {
		t.Errorf("NaN reading not nil'd or literal lost: %+v", c1)
	}
	if c2 := n.Conditions[2]; c2.Met || c2.ValuesText != "" || c2.Readings != nil {
		t.Errorf("condition without values got some: %+v", c2)
	}
	// The raw (tagged) strings are kept for condition rules.
	if !strings.HasPrefix(n.RawConditions[0], "[1wk] ") {
		t.Errorf("RawConditions lost the tag: %v", n.RawConditions)
	}
	// It must encode: NaN would make json.Marshal fail.
	if _, err := json.Marshal(n.Conditions); err != nil {
		t.Errorf("conditions don't encode: %v", err)
	}
}

func TestEnabled(t *testing.T) {
	for v, want := range map[string]bool{"": true, "true": true, "1": true, "false": false, "0": false, "OFF": false, "no": false} {
		t.Setenv("INBOX_ENABLED", v)
		if got := Enabled(); got != want {
			t.Errorf("INBOX_ENABLED=%q: Enabled() = %v, want %v", v, got, want)
		}
	}
}

type recordingWriter struct {
	mu      sync.Mutex
	batches [][]Notification
	err     error
}

func (w *recordingWriter) Write(_ context.Context, ns []Notification) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.batches = append(w.batches, ns)
	if w.err != nil {
		return 0, w.err
	}
	return len(ns), nil
}

func TestAccumulatorFlush(t *testing.T) {
	w := &recordingWriter{}
	a := NewAccumulator(w)

	if n, err := a.Flush(context.Background()); n != 0 || err != nil || len(w.batches) != 0 {
		t.Fatalf("empty flush wrote: n=%d err=%v batches=%d", n, err, len(w.batches))
	}
	a.Add(Notification{Ticker: "AAPL"})
	a.Add(Notification{Ticker: "MSFT"})
	if n, err := a.Flush(context.Background()); n != 2 || err != nil {
		t.Fatalf("flush = %d, %v; want 2, nil", n, err)
	}
	if n, _ := a.Flush(context.Background()); n != 0 {
		t.Errorf("second flush re-sent %d", n)
	}

	// A failed write drops the batch rather than re-queueing it.
	w.err = errors.New("db down")
	a.Add(Notification{Ticker: "JPM"})
	if _, err := a.Flush(context.Background()); err == nil {
		t.Error("write error not returned")
	}
	w.err = nil
	if n, _ := a.Flush(context.Background()); n != 0 {
		t.Errorf("failed batch was re-queued (%d)", n)
	}
}
