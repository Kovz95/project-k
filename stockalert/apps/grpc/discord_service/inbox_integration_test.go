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

	"stockalert/database"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// TestInboxServiceIntegration drives every InboxService RPC through a real
// Postgres. It runs only when INBOX_TEST_DATABASE_URL is set (e.g. the local
// docker postgres), refuses to run where inbox routes already exist (CopyRoutes
// replaces a whole timeframe column), and removes everything it creates.
func TestInboxServiceIntegration(t *testing.T) {
	dsn := os.Getenv("INBOX_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("INBOX_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close) // registered first, so it runs after the row cleanup
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	var existingRoutes int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM inbox_routes`).Scan(&existingRoutes); err != nil {
		t.Fatal(err)
	}
	if existingRoutes > 0 {
		t.Skipf("database has %d inbox routes; this test would overwrite some", existingRoutes)
	}

	s := NewInboxServer(pool, NewServer(pool))
	suffix := fmt.Sprint(time.Now().UnixNano())
	ticker := "ZZIT" + suffix[len(suffix)-8:]
	var created []string // channel ids to delete
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_notifications WHERE id IN (
			SELECT notification_id FROM inbox_deliveries WHERE channel_id::text = ANY($1))`, created)
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_notifications WHERE ticker = $1`, ticker)
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_read_state WHERE scope = ANY($1)`, created)
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_channels WHERE id::text = ANY($1)`, created)
	})
	wantCode := func(step string, err error, code codes.Code) {
		t.Helper()
		if status.Code(err) != code {
			t.Fatalf("%s: error = %v, want %v", step, err, code)
		}
	}
	must := func(step string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}
	unknownID := "00000000-0000-4000-8000-000000000000"

	// --- Channels ---
	nameA, nameB := "inbox-it-a-"+suffix, "inbox-it-b-"+suffix
	ca, err := s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: nameA, Category: "IT " + suffix, Color: "#123456"})
	must("create A", err)
	a := ca.GetChannel()
	created = append(created, a.GetId())
	if !a.GetEnabled() || a.GetColor() != "#123456" || a.GetCreatedAt() == nil {
		t.Fatalf("created A = %+v", a)
	}
	_, err = s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: strings.ToUpper(nameA)})
	wantCode("duplicate name", err, codes.AlreadyExists)
	_, err = s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: "x", Color: "red;"})
	wantCode("bad color", err, codes.InvalidArgument)
	off := false
	cb, err := s.CreateInboxChannel(ctx, &inboxv1.CreateInboxChannelRequest{Name: nameB, Category: "IT " + suffix, Enabled: &off})
	must("create B", err)
	b := cb.GetChannel()
	created = append(created, b.GetId())
	if b.GetEnabled() || b.GetPosition() != a.GetPosition()+1 {
		t.Fatalf("B = enabled %v position %d, want disabled after A (%d)", b.GetEnabled(), b.GetPosition(), a.GetPosition())
	}

	nameA2, muted := nameA+"-renamed", true
	ua, err := s.UpdateInboxChannel(ctx, &inboxv1.UpdateInboxChannelRequest{Id: a.GetId(), Name: &nameA2, Muted: &muted})
	must("rename A", err)
	if ua.GetChannel().GetName() != nameA2 || !ua.GetChannel().GetMuted() || ua.GetChannel().GetColor() != "#123456" {
		t.Fatalf("renamed A = %+v (unset fields must be kept)", ua.GetChannel())
	}
	_, err = s.UpdateInboxChannel(ctx, &inboxv1.UpdateInboxChannelRequest{Id: a.GetId(), Name: &nameB})
	wantCode("rename onto B", err, codes.AlreadyExists)
	_, err = s.UpdateInboxChannel(ctx, &inboxv1.UpdateInboxChannelRequest{Id: unknownID, Name: &nameA2})
	wantCode("update unknown", err, codes.NotFound)

	cat := "IT " + suffix
	_, err = s.ReorderInboxChannels(ctx, &inboxv1.ReorderInboxChannelsRequest{Placements: []*inboxv1.ChannelPlacement{
		{Id: b.GetId(), Category: cat, Position: 0}, {Id: a.GetId(), Category: cat, Position: 1},
	}})
	must("reorder", err)
	_, err = s.ReorderInboxChannels(ctx, &inboxv1.ReorderInboxChannelsRequest{Placements: []*inboxv1.ChannelPlacement{
		{Id: a.GetId(), Category: cat, Position: 7}, {Id: unknownID, Category: cat},
	}})
	wantCode("reorder unknown", err, codes.NotFound)
	list, err := s.ListInboxChannels(ctx, &inboxv1.ListInboxChannelsRequest{})
	must("list", err)
	var order []string
	for _, c := range list.GetChannels() {
		if c.GetCategory() == cat {
			order = append(order, fmt.Sprintf("%s@%d", c.GetName(), c.GetPosition()))
		}
	}
	if want := []string{nameB + "@0", nameA2 + "@1"}; strings.Join(order, ",") != strings.Join(want, ",") {
		t.Fatalf("order = %v, want %v (the failed reorder must not apply)", order, want)
	}

	// --- Routing ---
	matrix, err := s.GetRouteMatrix(ctx, &inboxv1.GetRouteMatrixRequest{})
	must("matrix", err)
	keys := matrix.GetRouteKeys()
	if len(keys) < 4 || strings.Join(keys[len(keys)-3:], ",") != "ETFs,Pairs,General" || len(matrix.GetTimeframes()) != 4 {
		t.Fatalf("matrix keys = %v timeframes = %v", keys, matrix.GetTimeframes())
	}
	econ := keys[0]
	must("set route", setRoute(ctx, s, econ, "daily", a.GetId()))
	wantCode("unknown key", setRoute(ctx, s, "NoSuchEconomy"+suffix, "daily", a.GetId()), codes.InvalidArgument)
	wantCode("unknown channel", setRoute(ctx, s, econ, "daily", unknownID), codes.NotFound)
	wantCode("bad timeframe", setRoute(ctx, s, econ, "1d", a.GetId()), codes.InvalidArgument)
	cp, err := s.CopyRoutes(ctx, &inboxv1.CopyRoutesRequest{FromTimeframe: "daily", ToTimeframe: "weekly"})
	must("copy routes", err)
	if cp.GetCopied() != 1 {
		t.Fatalf("copied = %d, want 1", cp.GetCopied())
	}
	must("clear route", setRoute(ctx, s, econ, "weekly", ""))
	got, err := getChannel(ctx, s.queries(), a.GetId())
	must("get A", err)
	if got.GetRouteCount() != 1 {
		t.Fatalf("A route_count = %d, want 1 (daily only)", got.GetRouteCount())
	}

	// --- Rules ---
	rules, err := s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: a.GetId(), Rules: []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: strings.ToLower(ticker)},
		{Kind: inboxv1.RuleKind_RULE_KIND_PAIR, Value: "bbb/aaa"},
		{Kind: inboxv1.RuleKind_RULE_KIND_PAIR, Value: "AAA/BBB"}, // same pair
		{Kind: inboxv1.RuleKind_RULE_KIND_CONDITION, Value: "price_level", Timeframes: []string{"weekly"}},
	}})
	must("set rules", err)
	if n := len(rules.GetRules()); n != 3 {
		t.Fatalf("rules = %v, want 3 (pair de-duplicated)", rules.GetRules())
	}
	rules, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{
		ChannelId:    a.GetId(),
		Rules:        []*inboxv1.ChannelRule{{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: ticker}},
		ReplaceKinds: []inboxv1.RuleKind{inboxv1.RuleKind_RULE_KIND_TICKER},
	})
	must("replace ticker rules", err)
	if n := len(rules.GetRules()); n != 3 {
		t.Fatalf("after replacing tickers: %v, want the pair and condition kept", rules.GetRules())
	}
	_, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{
		ChannelId:    a.GetId(),
		Rules:        []*inboxv1.ChannelRule{{Kind: inboxv1.RuleKind_RULE_KIND_PAIR, Value: "X/Y"}},
		ReplaceKinds: []inboxv1.RuleKind{inboxv1.RuleKind_RULE_KIND_TICKER},
	})
	wantCode("kind outside replace_kinds", err, codes.InvalidArgument)
	_, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: a.GetId(), Rules: []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_PORTFOLIO, Value: "no-such-portfolio-" + suffix},
	}})
	wantCode("unknown portfolio", err, codes.InvalidArgument)
	_, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: unknownID})
	wantCode("rules on unknown channel", err, codes.NotFound)
	// B is disabled: its rule must not route.
	_, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: b.GetId(), Rules: []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: ticker},
	}})
	must("rule on B", err)
	all, err := s.ListChannelRules(ctx, &inboxv1.ListChannelRulesRequest{})
	must("list all rules", err)
	if len(all.GetRules()) < 4 {
		t.Fatalf("all rules = %d, want at least 4", len(all.GetRules()))
	}

	// --- Preview ---
	pv, err := s.PreviewRouting(ctx, &inboxv1.PreviewRoutingRequest{Ticker: ticker, Timeframe: "1d"})
	must("preview ticker", err)
	if len(pv.GetMatches()) != 1 || pv.GetMatches()[0].GetChannelId() != a.GetId() || pv.GetMatches()[0].GetChannelName() != nameA2 ||
		strings.Join(pv.GetMatches()[0].GetReasons(), "|") != "ticker: "+ticker {
		t.Fatalf("preview %s = %+v, want only A by its ticker rule (B is disabled)", ticker, pv.GetMatches())
	}
	var econTicker string
	if err := pool.QueryRow(ctx, `SELECT symbol FROM stock_metadata WHERE rbics_economy = $1
		AND COALESCE(asset_type, '') <> 'ETF' ORDER BY symbol LIMIT 1`, econ).Scan(&econTicker); err != nil {
		t.Fatalf("find a %s ticker: %v", econ, err)
	}
	pv, err = s.PreviewRouting(ctx, &inboxv1.PreviewRoutingRequest{Ticker: econTicker, Timeframe: "daily"})
	must("preview economy", err)
	if pv.GetEconomy() != econ || pv.GetRouteKey() != econ || len(pv.GetMatches()) == 0 ||
		pv.GetMatches()[0].GetReasons()[0] != "route: "+econ+" (daily)" {
		t.Fatalf("preview %s = %+v", econTicker, pv)
	}
	pv, err = s.PreviewRouting(ctx, &inboxv1.PreviewRoutingRequest{Pair: "aaa/bbb", Timeframe: "weekly", Conditions: []string{"close[-1] > 100"}})
	must("preview pair", err)
	// close[-1] > 100 is a price level, so A's weekly price_level rule matches
	// too: both reasons, pair rules listed before condition rules.
	if len(pv.GetMatches()) != 1 || strings.Join(pv.GetMatches()[0].GetReasons(), "|") != "pair: BBB/AAA|condition: price_level" {
		t.Fatalf("preview pair matches = %+v, want A for its pair and price_level rules", pv.GetMatches())
	}
	_, err = s.PreviewRouting(ctx, &inboxv1.PreviewRoutingRequest{})
	wantCode("preview nothing", err, codes.InvalidArgument)

	// --- Feed, unread, read state ---
	tn, err := s.SendTestNotification(ctx, &inboxv1.SendTestNotificationRequest{ChannelId: a.GetId()})
	must("test notification", err)
	_, err = s.SendTestNotification(ctx, &inboxv1.SendTestNotificationRequest{ChannelId: unknownID})
	wantCode("test to unknown", err, codes.NotFound)
	store := inbox.NewStore(pool, nil)
	var batch []inbox.Notification
	for _, tf := range []string{"daily", "daily", "hourly"} {
		batch = append(batch, inbox.Notification{
			Source: inbox.SourceScheduler, AlertName: "IT " + tf, Ticker: ticker, Timeframe: tf,
			Conditions: []inbox.Condition{{Text: "close[-1] > 1", Met: true, ValuesText: "**2.00** vs **1**"}},
		})
	}
	if _, err := store.Write(ctx, batch); err != nil {
		t.Fatalf("store write: %v", err)
	}

	page1, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: a.GetId(), Limit: 2})
	must("page 1", err)
	if len(page1.GetNotifications()) != 2 || page1.GetNextBeforeId() == 0 {
		t.Fatalf("page 1 = %d rows, next %d", len(page1.GetNotifications()), page1.GetNextBeforeId())
	}
	if page1.GetLastReadId() != 0 {
		t.Fatalf("page 1 last_read_id = %d before anything was read", page1.GetLastReadId())
	}
	first := page1.GetNotifications()[0]
	if first.GetTimeframe() != "hourly" || first.GetConditions()[0].GetValuesText() != "**2.00** vs **1**" || first.GetChannelIds()[0] != a.GetId() {
		t.Fatalf("newest = %+v", first)
	}
	page2, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: a.GetId(), Limit: 2, BeforeId: page1.GetNextBeforeId()})
	must("page 2", err)
	if len(page2.GetNotifications()) != 2 || page2.GetNextBeforeId() != 0 {
		t.Fatalf("page 2 = %d rows, next %d; want the last 2 (one daily, then the test message)", len(page2.GetNotifications()), page2.GetNextBeforeId())
	}
	if last := page2.GetNotifications()[1]; last.GetId() != tn.GetNotificationId() || last.GetSource() != inbox.SourceTest {
		t.Fatalf("oldest = %+v, want the test notification %d", last, tn.GetNotificationId())
	}
	hourly, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{Timeframes: []string{"hourly"}, Ticker: strings.ToLower(ticker[:6])})
	must("filtered all-alerts feed", err)
	if len(hourly.GetNotifications()) != 1 {
		t.Fatalf("hourly %s feed = %d rows, want 1", ticker, len(hourly.GetNotifications()))
	}
	_, err = s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: unknownID})
	wantCode("feed of unknown channel", err, codes.NotFound)

	unread, err := s.GetUnreadCounts(ctx, &inboxv1.GetUnreadCountsRequest{})
	must("unread", err)
	if unread.GetChannelUnread()[a.GetId()] != 4 || unread.GetChannelUnread()[b.GetId()] != 0 {
		t.Fatalf("unread A=%d B=%d, want 4 and 0", unread.GetChannelUnread()[a.GetId()], unread.GetChannelUnread()[b.GetId()])
	}
	secondNewest := page1.GetNotifications()[1].GetId()
	_, err = s.MarkRead(ctx, &inboxv1.MarkReadRequest{Scope: a.GetId(), UpToId: secondNewest})
	must("mark read", err)
	_, err = s.MarkRead(ctx, &inboxv1.MarkReadRequest{Scope: a.GetId(), UpToId: tn.GetNotificationId()}) // backwards: ignored
	must("mark read backwards", err)
	if got, _ := getChannel(ctx, s.queries(), a.GetId()); got.GetUnreadCount() != 1 {
		t.Fatalf("A unread = %d, want 1", got.GetUnreadCount())
	}
	if p, err := s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: a.GetId(), Limit: 1}); err != nil || p.GetLastReadId() != secondNewest {
		t.Fatalf("channel feed last_read_id = %d (err %v), want %d", p.GetLastReadId(), err, secondNewest)
	}
	_, err = s.MarkRead(ctx, &inboxv1.MarkReadRequest{Scope: a.GetId()})
	must("mark all read", err)
	if got, _ := getChannel(ctx, s.queries(), a.GetId()); got.GetUnreadCount() != 0 {
		t.Fatalf("A unread = %d, want 0", got.GetUnreadCount())
	}
	_, err = s.MarkRead(ctx, &inboxv1.MarkReadRequest{Scope: "everything"})
	wantCode("bad scope", err, codes.InvalidArgument)
	_, err = s.MarkRead(ctx, &inboxv1.MarkReadRequest{Scope: unknownID})
	wantCode("unknown scope", err, codes.NotFound)

	// --- Import from Discord ---
	dry, err := s.ImportFromDiscord(ctx, &inboxv1.ImportFromDiscordRequest{DryRun: true})
	must("import dry run", err)
	var before int
	must("count", pool.QueryRow(ctx, `SELECT count(*) FROM inbox_channels`).Scan(&before))
	imp, err := s.ImportFromDiscord(ctx, &inboxv1.ImportFromDiscordRequest{})
	must("import", err)
	for _, c := range imp.GetChannels() {
		if c.GetChannelId() != "" {
			created = append(created, c.GetChannelId())
		}
	}
	var after int
	must("count", pool.QueryRow(ctx, `SELECT count(*) FROM inbox_channels`).Scan(&after))
	if imp.GetCreated() != dry.GetCreated() || imp.GetRoutesSet() != dry.GetRoutesSet() || after-before != int(imp.GetCreated()) {
		t.Fatalf("import created %d (%d routes), dry run said %d (%d); channels %d -> %d",
			imp.GetCreated(), imp.GetRoutesSet(), dry.GetCreated(), dry.GetRoutesSet(), before, after)
	}
	t.Logf("import: %d channels created, %d skipped, %d routes", imp.GetCreated(), imp.GetSkipped(), imp.GetRoutesSet())
	again, err := s.ImportFromDiscord(ctx, &inboxv1.ImportFromDiscordRequest{})
	must("import again", err)
	if again.GetCreated() != 0 || again.GetRoutesSet() != 0 {
		t.Fatalf("second import created %d channels, %d routes; want 0 (names and cells taken)", again.GetCreated(), again.GetRoutesSet())
	}
	if m, _ := s.GetRouteMatrix(ctx, &inboxv1.GetRouteMatrixRequest{}); m != nil {
		for _, r := range m.GetRoutes() {
			if r.GetRouteKey() == econ && r.GetTimeframe() == "daily" && r.GetChannelId() != a.GetId() {
				t.Fatalf("import overwrote %s/daily", econ)
			}
		}
	}

	// A full replace (no replace_kinds) drops every kind A had.
	rules, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: a.GetId(), Rules: []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_ALL, Timeframes: []string{"hourly"}},
	}})
	must("replace all rules", err)
	if len(rules.GetRules()) != 1 || rules.GetRules()[0].GetKind() != inboxv1.RuleKind_RULE_KIND_ALL ||
		strings.Join(rules.GetRules()[0].GetTimeframes(), ",") != "hourly" {
		t.Fatalf("after a full replace: %v, want the one hourly all-rule", rules.GetRules())
	}
	rules, err = s.SetChannelRules(ctx, &inboxv1.SetChannelRulesRequest{ChannelId: a.GetId()})
	must("clear rules", err)
	if len(rules.GetRules()) != 0 {
		t.Fatalf("after clearing: %v", rules.GetRules())
	}

	// --- Delete ---
	_, err = s.DeleteInboxChannel(ctx, &inboxv1.DeleteInboxChannelRequest{Id: b.GetId()})
	must("delete B", err)
	_, err = s.DeleteInboxChannel(ctx, &inboxv1.DeleteInboxChannelRequest{Id: b.GetId()})
	wantCode("delete B again", err, codes.NotFound)
	_, err = s.ListNotifications(ctx, &inboxv1.ListNotificationsRequest{ChannelId: b.GetId()})
	wantCode("feed of deleted channel", err, codes.NotFound)
}

func setRoute(ctx context.Context, s *InboxServer, key, tf, channelID string) error {
	_, err := s.SetRoute(ctx, &inboxv1.SetRouteRequest{RouteKey: key, Timeframe: tf, ChannelId: channelID})
	return err
}
