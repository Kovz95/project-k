package main

import (
	"context"
	"fmt"
	"maps"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/database"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// TestInboxCountByTimeframeIntegration checks the counts on the Inbox's
// timeframe filter on a real Postgres: one channel's or "All alerts" (worker
// status events left out), counted after a read position. Runs only with
// INBOX_TEST_DATABASE_URL set; removes what it creates.
func TestInboxCountByTimeframeIntegration(t *testing.T) {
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

	s := NewInboxServer(pool, NewServer(pool))
	suffix := fmt.Sprint(time.Now().UnixNano())
	exchange := "ZZT" + suffix[len(suffix)-8:]
	var created []string
	t.Cleanup(func() {
		c := context.Background()
		_, _ = pool.Exec(c, `DELETE FROM inbox_notifications WHERE exchange = $1`, exchange)
		_, _ = pool.Exec(c, `DELETE FROM inbox_channels WHERE id::text = ANY($1)`, created)
	})
	must := func(step string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}
	newChannel := func(name string) string {
		t.Helper()
		ch, err := s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: name + "-" + suffix})
		must("create "+name, err)
		created = append(created, ch.GetChannel().GetId())
		return ch.GetChannel().GetId()
	}
	a, b := newChannel("tf-a"), newChannel("tf-b")

	before, err := s.queries().GetInboxMaxNotificationID(ctx)
	must("max id", err)
	write := func(source, timeframe, channel string) int64 {
		t.Helper()
		id, err := s.store.WriteTo(ctx, inbox.Notification{Source: source, Ticker: "ZZTF", Timeframe: timeframe, Exchange: exchange}, []string{channel})
		must("write "+timeframe, err)
		return id
	}
	firstDaily := write(inbox.SourceTest, "daily", a)
	write(inbox.SourceTest, "daily", a)
	write(inbox.SourceTest, "hourly", a)
	newestA := write(inbox.SourceSystem, "monthly", a) // a status event: in its channel, not in All alerts
	newest := write(inbox.SourceTest, "weekly", b)

	count := func(channel string, after int64) *inboxv1.CountByTimeframeResponse {
		t.Helper()
		res, err := s.CountByTimeframe(ctx, &inboxv1.CountByTimeframeRequest{ChannelId: channel, AfterId: after})
		must("count", err)
		return res
	}
	check := func(label string, res *inboxv1.CountByTimeframeResponse, want map[string]int32, wantNewest int64) {
		t.Helper()
		if !maps.Equal(res.GetCounts(), want) || res.GetNewestId() != wantNewest {
			t.Errorf("%s: counts %v newest %d; want %v newest %d", label, res.GetCounts(), res.GetNewestId(), want, wantNewest)
		}
	}

	check("channel a", count(a, before), map[string]int32{"daily": 2, "hourly": 1, "monthly": 1}, newestA)
	check("channel a after its first alert", count(a, firstDaily), map[string]int32{"daily": 1, "hourly": 1, "monthly": 1}, newestA)
	check("channel b", count(b, before), map[string]int32{"weekly": 1}, newest)
	check("all alerts", count("", before), map[string]int32{"daily": 2, "hourly": 1, "weekly": 1}, newest)
	check("nothing newer", count(a, newest), map[string]int32{}, newest)

	for _, tc := range []struct {
		label string
		req   *inboxv1.CountByTimeframeRequest
		code  codes.Code
	}{
		{"negative after_id", &inboxv1.CountByTimeframeRequest{AfterId: -1}, codes.InvalidArgument},
		{"bad channel id", &inboxv1.CountByTimeframeRequest{ChannelId: "nope"}, codes.InvalidArgument},
		{"unknown channel", &inboxv1.CountByTimeframeRequest{ChannelId: "00000000-0000-0000-0000-000000000001"}, codes.NotFound},
	} {
		if _, err := s.CountByTimeframe(ctx, tc.req); status.Code(err) != tc.code {
			t.Errorf("%s: err %v; want %s", tc.label, err, tc.code)
		}
	}
}
