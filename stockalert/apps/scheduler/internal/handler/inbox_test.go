package handler

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"

	"stockalert/alert"
	"stockalert/inbox"
	"stockalert/indicator"
)

// recordingInbox is an inbox.Sink that records what it receives.
type recordingInbox struct {
	mu       sync.Mutex
	added    []inbox.Notification
	flushes  int
	flushCtx error // ctx.Err() seen by the last Flush
	err      error // returned by Flush
}

func (r *recordingInbox) Add(n inbox.Notification) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.added = append(r.added, n)
}

func (r *recordingInbox) Flush(ctx context.Context) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.flushes++
	r.flushCtx = ctx.Err()
	if r.err != nil {
		return 0, r.err
	}
	return len(r.added), nil
}

// TestDispatch_Inbox: a triggered alert reaches the inbox with the same data
// as the Discord embed (live values included), and Discord still gets its add.
func TestDispatch_Inbox(t *testing.T) {
	const economyURL = "https://discord.com/webhooks/W1"
	accum := &recordingAccum{}
	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, emptyDoc(), emptyDoc(), accum)
	box := &recordingInbox{}
	c.Inbox = box

	ev := alert.NewEvaluator(indicator.NewDefaultRegistry())
	closes := []float64{190, 185}
	daily := &indicator.OHLCV{Open: closes, High: closes, Low: closes, Close: closes,
		Volume: make([]float64, 2), Dates: []string{"2024-01-11 00:00:00", "2024-01-12 00:00:00"}}
	conds := []string{"Close[-1] < 200"}
	a := makeAlert("AAPL", "")
	a.Name = "Under 200"
	a.Conditions, _ = json.Marshal(conds)
	result := alert.CheckResult{AlertID: "alert-1", Triggered: true,
		Readings: ev.ReadConditions(daily, conds, "", "AAPL", map[string]*indicator.OHLCV{"daily": daily})}

	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	if urls := accum.URLs(); len(urls) != 1 || urls[0] != economyURL {
		t.Fatalf("Discord adds = %v, want just the economy webhook", urls)
	}
	if len(box.added) != 1 {
		t.Fatalf("inbox got %d notifications, want 1", len(box.added))
	}
	n := box.added[0]
	if n.Source != inbox.SourceScheduler || n.AlertID != "alert-1" || n.Ticker != "AAPL" ||
		n.Timeframe != "daily" || n.Exchange != "NYSE" || n.AlertName != "Under 200" || n.IsRatio || n.Pair != "" {
		t.Errorf("notification fields: %+v", n)
	}
	if len(n.Conditions) != 1 || n.Conditions[0].Text != "Close[-1] < 200" || n.Conditions[0].ValuesText != "**185**" || !n.Conditions[0].Met {
		t.Errorf("conditions: %+v", n.Conditions)
	}
}

// TestDispatch_InboxRatioPair: a ratio alert's notification carries the pair.
func TestDispatch_InboxRatioPair(t *testing.T) {
	c := buildFanoutCommon("https://discord.com/webhooks/W1", &fakePortfolioQueriesFanout{}, emptyDoc(), emptyDoc(), &recordingAccum{})
	box := &recordingInbox{}
	c.Inbox = box
	c.dispatchTriggered(context.Background(), makeRatioAlert("AAPL", "MSFT"),
		alert.CheckResult{AlertID: "r", Triggered: true}, "NYSE", "daily")
	if len(box.added) != 1 || !box.added[0].IsRatio || box.added[0].Pair != "AAPL/MSFT" || box.added[0].Ticker != "AAPL" {
		t.Fatalf("ratio notification: %+v", box.added)
	}
}

// TestDispatch_NoInbox: with the inbox disabled (nil), dispatch works as before.
func TestDispatch_NoInbox(t *testing.T) {
	accum := &recordingAccum{}
	c := buildFanoutCommon("https://discord.com/webhooks/W1", &fakePortfolioQueriesFanout{}, emptyDoc(), emptyDoc(), accum)
	c.dispatchTriggered(context.Background(), makeAlert("AAPL", "close > 100"),
		alert.CheckResult{AlertID: "x", Triggered: true}, "NYSE", "daily")
	if len(accum.URLs()) != 1 {
		t.Fatalf("Discord adds = %v", accum.URLs())
	}
	c.flushInbox(context.Background(), c.Logger) // must not panic
}

// TestFlushInbox: the flush runs even when the job's context is already done
// (deadline spent by a long price update), and a failing flush is only logged.
func TestFlushInbox(t *testing.T) {
	c := buildFanoutCommon("", &fakePortfolioQueriesFanout{}, emptyDoc(), emptyDoc(), &recordingAccum{})
	box := &recordingInbox{}
	c.Inbox = box

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	c.flushInbox(ctx, c.Logger)
	if box.flushes != 1 || box.flushCtx != nil {
		t.Fatalf("flushes=%d ctxErr=%v; want 1 flush on a live context", box.flushes, box.flushCtx)
	}

	box.err = errors.New("db down")
	c.flushInbox(context.Background(), c.Logger) // logged, no panic
	if box.flushes != 2 {
		t.Fatalf("flushes=%d, want 2", box.flushes)
	}
}
