package main

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/database"
	db "stockalert/database/generated"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// TestInboxSystemAndStarredIntegration covers P6 on a real Postgres: system
// events reach only channels whose system rule takes them and stay out of
// "All alerts", and starred notifications are listed, counted and kept by
// retention. Runs only with INBOX_TEST_DATABASE_URL set; removes what it
// creates.
func TestInboxSystemAndStarredIntegration(t *testing.T) {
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
	var sysRules int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM inbox_channel_rules WHERE kind = 'system'`).Scan(&sysRules); err != nil {
		t.Fatal(err)
	}
	if sysRules > 0 {
		t.Skipf("database has %d system rules; this test would write events to them", sysRules)
	}

	s := NewInboxServer(pool, NewServer(pool))
	suffix := fmt.Sprint(time.Now().UnixNano())
	exchange := "ZZX" + suffix[len(suffix)-8:]
	var created []string
	var written []int64
	t.Cleanup(func() {
		c := context.Background()
		_, _ = pool.Exec(c, `DELETE FROM inbox_notifications WHERE id = ANY($1) OR exchange = $2`, written, exchange)
		_, _ = pool.Exec(c, `DELETE FROM inbox_read_state WHERE scope = ANY($1)`, created)
		_, _ = pool.Exec(c, `DELETE FROM inbox_channels WHERE id::text = ANY($1)`, created)
	})
	must := func(step string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}

	// A channel showing warnings and errors from daily jobs.
	ch, err := s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: "p6-system-" + suffix})
	must("create channel", err)
	id := ch.GetChannel().GetId()
	created = append(created, id)
	_, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: id, Rules: []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_SYSTEM, Value: "warning", Timeframes: []string{"daily"}},
	}})
	must("set system rule", err)
	rules, err := s.ListChannelRules(ctx, &inboxv1.ListChannelRulesRequest{ChannelId: id})
	must("list rules", err)
	if r := rules.GetRules(); len(r) != 1 || r[0].GetKind() != inboxv1.RuleKind_RULE_KIND_SYSTEM || r[0].GetValue() != "warning" {
		t.Fatalf("rules = %v", r)
	}

	run := time.Now().UTC()
	if n, err := s.store.WriteSystem(ctx, inbox.JobStarted("daily", exchange, run)); err != nil || n != 0 {
		t.Fatalf("info event: id %d, err %v; want nothing stored", n, err)
	}
	if n, err := s.store.WriteSystem(ctx, inbox.JobFailed("weekly", exchange, run, "boom")); err != nil || n != 0 {
		t.Fatalf("weekly event: id %d, err %v; want nothing stored", n, err)
	}
	sysID, err := s.store.WriteSystem(ctx, inbox.JobFailed("daily", exchange, run, "FMP timeout"))
	must("write system event", err)
	if sysID == 0 {
		t.Fatal("daily error not stored")
	}
	written = append(written, sysID)

	// In the channel, with its payload; not in All alerts or its count.
	feed, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: id})
	must("channel feed", err)
	if len(feed.GetNotifications()) != 1 {
		t.Fatalf("channel feed has %d rows", len(feed.GetNotifications()))
	}
	got := feed.GetNotifications()[0]
	if got.GetSource() != inbox.SourceSystem || got.GetSystem().GetLevel() != inbox.LevelError ||
		got.GetSystem().GetTitle() != exchange+" daily check failed" || got.GetSystem().GetLines()[0] != "FMP timeout" ||
		got.GetExchange() != exchange || got.GetTimeframe() != "daily" || got.GetStarred() {
		t.Fatalf("system row = %v", got)
	}
	all, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{Limit: 200})
	must("all feed", err)
	for _, n := range all.GetNotifications() {
		if n.GetId() == sysID {
			t.Fatal("system event listed in All alerts")
		}
	}
	allUnreadBefore := mustAllUnread(t, ctx, s)

	// An ordinary alert, then star the system event.
	alertID, err := s.store.WriteTo(ctx, inbox.Notification{Source: inbox.SourceTest, Ticker: "ZZP6", Timeframe: "daily", Exchange: exchange}, []string{id})
	must("write alert", err)
	written = append(written, alertID)
	if after := mustAllUnread(t, ctx, s); after != allUnreadBefore+1 {
		t.Fatalf("all unread %d -> %d, want +1 for the alert only", allUnreadBefore, after)
	}
	_, err = s.StarNotification(ctx, &inboxv1.StarNotificationRequest{Id: sysID, Starred: true})
	must("star", err)
	_, err = s.StarNotification(ctx, &inboxv1.StarNotificationRequest{Id: 0, Starred: true})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("star id 0: %v", err)
	}
	_, err = s.StarNotification(ctx, &inboxv1.StarNotificationRequest{Id: 1 << 60, Starred: true})
	if status.Code(err) != codes.NotFound {
		t.Fatalf("star unknown id: %v", err)
	}
	starred, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{Starred: true, Limit: 200})
	must("starred feed", err)
	found := false
	for _, n := range starred.GetNotifications() {
		if !n.GetStarred() {
			t.Fatalf("unstarred row %d in the starred feed", n.GetId())
		}
		found = found || n.GetId() == sysID
	}
	if !found || starred.GetLastReadId() != 0 {
		t.Fatalf("starred feed: found %v, last_read_id %d", found, starred.GetLastReadId())
	}
	_, err = s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{Starred: true, ChannelId: id})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("starred with a channel: %v", err)
	}
	chans, err := s.ListInboxChannels(ctx, &inboxv1.ListInboxChannelsRequest{})
	must("list channels", err)
	if chans.GetStarredCount() < 1 {
		t.Fatalf("starred_count = %d", chans.GetStarredCount())
	}

	// Retention keeps the starred row. Both rows are backdated to 2000 and
	// the cutoff is just after, so nothing else in the database qualifies.
	_, err = pool.Exec(ctx, `UPDATE inbox_notifications SET created_at = '2000-01-01T00:00:00Z' WHERE id = ANY($1)`, written)
	must("backdate", err)
	pruned, err := inbox.Prune(ctx, db.New(pool), time.Date(2000, 1, 1, 0, 0, 1, 0, time.UTC))
	must("prune", err)
	if pruned != 1 {
		t.Fatalf("pruned %d rows, want 1 (the unstarred alert)", pruned)
	}
	var left []int64
	rows, err := pool.Query(ctx, `SELECT id FROM inbox_notifications WHERE id = ANY($1)`, written)
	must("query left", err)
	for rows.Next() {
		var v int64
		must("scan", rows.Scan(&v))
		left = append(left, v)
	}
	if len(left) != 1 || left[0] != sysID {
		t.Fatalf("after prune: %v, want only the starred %d", left, sysID)
	}

	// Unstarring removes it from the view.
	_, err = s.StarNotification(ctx, &inboxv1.StarNotificationRequest{Id: sysID, Starred: false})
	must("unstar", err)
	starred, err = s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{Starred: true, Limit: 200})
	must("starred feed after unstar", err)
	for _, n := range starred.GetNotifications() {
		if n.GetId() == sysID {
			t.Fatal("unstarred row still in the starred feed")
		}
	}
}

func mustAllUnread(t *testing.T, ctx context.Context, s *InboxServer) int32 {
	t.Helper()
	u, err := s.GetUnreadCounts(ctx, &inboxv1.GetUnreadCountsRequest{})
	if err != nil {
		t.Fatalf("unread counts: %v", err)
	}
	return u.GetAllUnread()
}
