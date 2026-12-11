package main

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"stockalert/database"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

func screenRequest(key string) *inboxv1.PostScreenResultRequest {
	return &inboxv1.PostScreenResultRequest{
		Key: key,
		Result: &inboxv1.InboxScreenResult{
			ScreenId: 3, RunId: 512, Name: " My slopes ", Kind: "MA Slope", Route: "/ma-slope", NewCount: 4,
			Hits:     []*inboxv1.InboxScreenHit{{Subject: "PLD", Label: "▲ flip", Direction: 1, Detail: "EMA 50"}, {Subject: "EQR", Direction: -5}},
			Subjects: []string{"PLD", "EQR", "", "AVB", "O"},
			RanAt:    timestamppb.New(time.Date(2026, 12, 11, 22, 47, 3, 0, time.UTC)),
			DataDate: "2026-12-11",
		},
	}
}

func TestParseScreenResult(t *testing.T) {
	key, res, err := parseScreenResult(screenRequest(" screen:3:512 "))
	if err != nil {
		t.Fatal(err)
	}
	if key != "screen:3:512" || res.Name != "My slopes" || res.NewCount != 4 || len(res.Hits) != 2 {
		t.Errorf("got key %q, %+v", key, res)
	}
	if res.Hits[1].Direction != -1 {
		t.Errorf("direction %d, want it held to -1", res.Hits[1].Direction)
	}
	if got := strings.Join(res.Subjects, ","); got != "PLD,EQR,AVB,O" {
		t.Errorf("subjects %s", got)
	}

	// What the Inbox is sent back is what was stored.
	pb := toProtoScreenResult(res)
	if pb.GetScreenId() != 3 || pb.GetHits()[0].GetLabel() != "▲ flip" || !pb.GetRanAt().AsTime().Equal(res.RanAt) || pb.GetRoute() != "/ma-slope" {
		t.Errorf("back to proto: %v", pb)
	}

	// No subjects sent: the hits' own.
	req := screenRequest("k")
	req.Result.Subjects = nil
	if _, res, err = parseScreenResult(req); err != nil || strings.Join(res.Subjects, ",") != "PLD,EQR" {
		t.Errorf("subjects from hits: %v, %v", res.Subjects, err)
	}
	// Text jsonb can't hold, or too long to show.
	req = screenRequest("k")
	req.Result.Hits[0].Detail = "a\x00b" + strings.Repeat("é", 500)
	if _, res, err = parseScreenResult(req); err != nil || strings.Contains(res.Hits[0].Detail, "\x00") || len([]rune(res.Hits[0].Detail)) != maxScreenFieldLen {
		t.Errorf("detail not cleaned: %d characters, %v", len([]rune(res.Hits[0].Detail)), err)
	}
}

func TestParseScreenResultRejects(t *testing.T) {
	for name, change := range map[string]func(*inboxv1.PostScreenResultRequest){
		"no key":         func(r *inboxv1.PostScreenResultRequest) { r.Key = " " },
		"no result":      func(r *inboxv1.PostScreenResultRequest) { r.Result = nil },
		"no screen":      func(r *inboxv1.PostScreenResultRequest) { r.Result.ScreenId = 0 },
		"no name":        func(r *inboxv1.PostScreenResultRequest) { r.Result.Name = "" },
		"no hits":        func(r *inboxv1.PostScreenResultRequest) { r.Result.Hits = nil },
		"nameless hit":   func(r *inboxv1.PostScreenResultRequest) { r.Result.Hits[1].Subject = " " },
		"another site":   func(r *inboxv1.PostScreenResultRequest) { r.Result.Route = "https://example.com" },
		"//another site": func(r *inboxv1.PostScreenResultRequest) { r.Result.Route = "//example.com" },
		"too many hits": func(r *inboxv1.PostScreenResultRequest) {
			for range maxScreenHits {
				r.Result.Hits = append(r.Result.Hits, &inboxv1.InboxScreenHit{Subject: "X"})
			}
		},
	} {
		req := screenRequest("k")
		change(req)
		if _, _, err := parseScreenResult(req); status.Code(err) != codes.InvalidArgument {
			t.Errorf("%s: got %v, want INVALID_ARGUMENT", name, err)
		}
	}
}

func TestNormalizeScreenRule(t *testing.T) {
	n := &ruleNormalizer{ctx: context.Background()}
	for value, want := range map[string]string{"": "", " 3 ": "3", "03": "3"} {
		got, err := n.normalize(&inboxv1.ChannelRule{Kind: inboxv1.RuleKind_RULE_KIND_SCREEN, Value: value, Timeframes: []string{"daily"}})
		if err != nil || got.kind != inbox.RuleScreen || got.value != want || len(got.timeframes) != 0 {
			t.Errorf("value %q: got %+v, %v", value, got, err)
		}
	}
	for _, value := range []string{"ma-slope", "0", "-1", "3.5"} {
		if _, err := n.normalize(&inboxv1.ChannelRule{Kind: inboxv1.RuleKind_RULE_KIND_SCREEN, Value: value}); status.Code(err) != codes.InvalidArgument {
			t.Errorf("value %q: got %v, want INVALID_ARGUMENT", value, err)
		}
	}
}

// Through a real Postgres (INBOX_TEST_DATABASE_URL, as the other integration
// tests): migration 022, the Screens channel it makes, one card per key, the
// feeds that show it, and the ticker search inside it.
func TestPostScreenResultIntegration(t *testing.T) {
	dsn := os.Getenv("INBOX_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("INBOX_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	s := NewInboxServer(pool, nil)

	suffix := fmt.Sprint(time.Now().UnixNano())
	ticker := "ZZSCREEN" + suffix
	created, err := s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: "screen-test-" + suffix})
	if err != nil {
		t.Fatalf("create channel: %v", err)
	}
	channel := created.GetChannel().GetId()
	var id int64
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_notifications WHERE id = $1`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_channels WHERE id::text = $1`, channel)
	})
	if _, err := s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: channel, Rules: []*inboxv1.ChannelRule{{Kind: inboxv1.RuleKind_RULE_KIND_SCREEN, Value: "987654"}}}); err != nil {
		t.Fatalf("set rules: %v", err)
	}

	req := screenRequest("screen-test:" + suffix)
	req.Result.ScreenId = 987654
	req.Result.Subjects = []string{"PLD", ticker}
	first, err := s.PostScreenResult(ctx, req)
	if err != nil {
		t.Fatalf("post: %v", err)
	}
	id = first.GetNotificationId()
	if id == 0 || first.GetAlreadyPosted() {
		t.Fatalf("first post: %v", first)
	}
	again, err := s.PostScreenResult(ctx, req)
	if err != nil || again.GetNotificationId() != id || !again.GetAlreadyPosted() {
		t.Fatalf("second post: %v, %v; want the same id, already posted", again, err)
	}

	// In its channel, and in "All alerts", found there by a name past the hits.
	for where, list := range map[string]*inboxv1.ListNotificationsRequest{
		"channel":    {ChannelId: channel},
		"all alerts": {Ticker: ticker},
	} {
		got, err := s.ListNotifications(ctx, list)
		if err != nil {
			t.Fatalf("%s: %v", where, err)
		}
		ns := got.GetNotifications()
		if len(ns) != 1 || ns[0].GetId() != id || ns[0].GetSource() != inbox.SourceScreen || ns[0].GetScreen().GetName() != "My slopes" {
			t.Errorf("%s: %v", where, ns)
		}
	}
}
