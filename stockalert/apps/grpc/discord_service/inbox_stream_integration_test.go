package main

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// TestStreamNotificationsIntegration checks live delivery end to end on a real
// Postgres: Store.Write's NOTIFY reaches the broker's LISTEN connection and the
// stream, and a reconnect with after_id backfills what was missed. Runs only
// with INBOX_TEST_DATABASE_URL set; removes the rows it writes.
func TestStreamNotificationsIntegration(t *testing.T) {
	dsn := os.Getenv("INBOX_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("INBOX_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	suffix := fmt.Sprint(time.Now().UnixNano())
	ticker := "ZZST" + suffix[len(suffix)-8:]
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM inbox_notifications WHERE ticker = $1`, ticker)
	})

	s := NewInboxServer(pool, NewServer(pool))
	liveCtx, stopLive := context.WithCancel(ctx)
	liveDone := make(chan struct{})
	go func() { s.RunLive(liveCtx); close(liveDone) }()
	t.Cleanup(func() { stopLive(); <-liveDone })

	write := func(name string) {
		t.Helper()
		_, err := s.store.Write(ctx, []inbox.Notification{{
			Source: inbox.SourceTest, AlertName: name, Ticker: ticker, StockName: "Stream test",
			Timeframe: "daily", Conditions: []inbox.Condition{{Text: "Close[-1] > 1", Met: true}},
		}})
		if err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	open := func(after int64) (*fakeEventStream, context.CancelFunc, <-chan error) {
		sctx, scancel := context.WithCancel(ctx)
		st := &fakeEventStream{ctx: sctx, events: make(chan *inboxv1.StreamNotificationsResponse, 100)}
		errc := make(chan error, 1)
		go func() { errc <- s.StreamNotifications(&inboxv1.StreamNotificationsRequest{AfterId: after}, st) }()
		return st, scancel, errc
	}
	next := func(st *fakeEventStream) *inboxv1.StreamNotificationsResponse {
		t.Helper()
		select {
		case ev := <-st.events:
			return ev
		case <-time.After(10 * time.Second):
			t.Fatal("no event within 10s")
			return nil
		}
	}

	// Live: the first event is the caught-up heartbeat, then the write.
	st, closeStream, errc := open(0)
	hb := next(st).GetHeartbeat()
	if hb == nil {
		t.Fatal("first event is not a heartbeat")
	}
	sent := time.Now()
	write("live one")
	n := next(st).GetNotification()
	if n.GetTicker() != ticker || n.GetAlertName() != "live one" || n.GetId() <= hb.GetLatestId() {
		t.Fatalf("live event = %v (after heartbeat %d)", n, hb.GetLatestId())
	}
	if d := time.Since(sent); d > 5*time.Second {
		t.Fatalf("live event took %v; LISTEN isn't delivering (the 30 s poll did)", d)
	}
	t.Logf("live event after %v", time.Since(sent).Round(time.Millisecond))

	// Missed while disconnected: a reconnect with after_id backfills it. The
	// first stream stays open until it has seen the write, so the broker has
	// published it and the reconnect must take it from the backfill.
	write("missed one")
	missed := next(st).GetNotification()
	if missed.GetAlertName() != "missed one" {
		t.Fatalf("second live event = %v", missed)
	}
	closeStream()
	if err := <-errc; err != nil {
		t.Fatalf("stream end: %v", err)
	}
	st, closeStream, _ = open(n.GetId())
	defer closeStream()
	if got := next(st).GetNotification(); got.GetId() != missed.GetId() {
		t.Fatalf("backfill event = %v, want notification %d", got, missed.GetId())
	}
	if hb := next(st).GetHeartbeat(); hb.GetLatestId() != missed.GetId() || hb.GetResync() {
		t.Fatalf("heartbeat after backfill = %v, want latest %d", hb, missed.GetId())
	}
}
