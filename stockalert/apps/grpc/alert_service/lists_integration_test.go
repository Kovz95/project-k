package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/database"
	db "stockalert/database/generated"
	alertv1 "stockalert/gen/go/alert/v1"
)

// TestListsCopyIntegration drives the lists copy (plan L2) through a real
// Postgres: ReplaceLists' writes, the complete delete with the webhook kept and
// given back within 30 days (and not after), the alert app's own portfolios
// untouched and their ids refused, SetListWebhook, the old writes refused on a
// viz row and everywhere with the switch on, and a ticker deletion leaving viz
// rows alone. It runs only when LISTS_TEST_DATABASE_URL is set (stockalert-ci.yml
// sets it to its throwaway database). ReplaceLists with complete deletes every
// viz row it isn't told about, so it refuses to run on a database that holds
// viz rows of its own. It removes what it writes.
func TestListsCopyIntegration(t *testing.T) {
	dsn := os.Getenv("LISTS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("LISTS_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	var vizRows int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM portfolios WHERE source = 'viz'`).Scan(&vizRows); err != nil {
		t.Fatal(err)
	}
	if vizRows > 0 {
		t.Fatalf("this database holds %d copied lists: run this test on a throwaway database only", vizRows)
	}

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	suffix := fmt.Sprintf("%012d", time.Now().UnixNano()%1e12)
	alertID := "zz" + suffix[len(suffix)-6:]                   // the alert app's own portfolio
	listA := "zzlist-a-" + suffix                              // a saved list
	listB := "zzbook:all-" + suffix                            // a Book list: a colon in the id
	tick := func(s string) string { return "ZZ" + s + suffix } // symbols no real listing has
	hookA := "https://discord.com/api/webhooks/1/zz-list-test-" + suffix
	hookAlert := "https://discord.com/api/webhooks/2/zz-alert-test-" + suffix

	// The switch's document, put back as it was.
	q := db.New(pool)
	before, err := q.GetAppDocument(ctx, portfolioWritesDocument)
	had := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		c := context.Background()
		ids := []string{alertID, listA, listB}
		for _, sql := range []string{
			`DELETE FROM portfolio_pairs WHERE portfolio_id = ANY($1)`,
			`DELETE FROM portfolio_stocks WHERE portfolio_id = ANY($1)`,
			`DELETE FROM portfolios WHERE id = ANY($1)`,
			`DELETE FROM list_webhooks_kept WHERE id = ANY($1)`,
		} {
			_, _ = pool.Exec(c, sql, ids)
		}
		if had {
			_ = q.UpsertAppDocument(c, db.UpsertAppDocumentParams{DocumentKey: before.DocumentKey, Payload: before.Payload, SourcePath: before.SourcePath})
		} else {
			_, _ = pool.Exec(c, `DELETE FROM app_documents WHERE document_key = $1`, portfolioWritesDocument)
		}
	})
	setSwitch := func(on bool) {
		t.Helper()
		if err := q.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{
			DocumentKey: portfolioWritesDocument, Payload: []byte(fmt.Sprintf(`{"refused": %v}`, on)),
		}); err != nil {
			t.Fatal(err)
		}
	}
	setSwitch(false)

	exec(`INSERT INTO portfolios (id, name, discord_webhook, enabled, created_date, last_updated) VALUES ($1, 'Alert app', $2, true, NOW(), NOW())`, alertID, hookAlert)
	exec(`INSERT INTO portfolio_stocks (portfolio_id, ticker) VALUES ($1, $2), ($1, $3)`, alertID, tick("A"), tick("SHARED"))

	s := &Server{pool: pool}
	holdings := func(id string) []string {
		t.Helper()
		rows, err := pool.Query(ctx, `SELECT ticker FROM portfolio_stocks WHERE portfolio_id = $1 ORDER BY ticker`, id)
		if err != nil {
			t.Fatal(err)
		}
		out, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	pairs := func(id string) [][2]string {
		t.Helper()
		rows, err := pool.Query(ctx, `SELECT ticker1, ticker2 FROM portfolio_pairs WHERE portfolio_id = $1 ORDER BY ticker1, ticker2`, id)
		if err != nil {
			t.Fatal(err)
		}
		var out [][2]string
		for rows.Next() {
			var p [2]string
			if err := rows.Scan(&p[0], &p[1]); err != nil {
				t.Fatal(err)
			}
			out = append(out, p)
		}
		return out
	}
	row := func(id string) (source, kind, digest, webhook string, enabled bool, found bool) {
		t.Helper()
		err := pool.QueryRow(ctx, `SELECT source, kind, digest, COALESCE(discord_webhook, ''), COALESCE(enabled, true) FROM portfolios WHERE id = $1`, id).
			Scan(&source, &kind, &digest, &webhook, &enabled)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", "", "", false, false
		}
		if err != nil {
			t.Fatal(err)
		}
		return source, kind, digest, webhook, enabled, true
	}
	replace := func(req *alertv1.ReplaceListsRequest) *alertv1.ReplaceListsResponse {
		t.Helper()
		resp, err := s.ReplaceLists(ctx, req)
		if err != nil {
			t.Fatalf("ReplaceLists: %v", err)
		}
		return resp
	}
	listAv1 := &alertv1.ListCopy{
		Id: listA, Name: "List A", Digest: "d1",
		Tickers: []string{tick("A"), tick("B"), tick("SHARED")},
		// (B, A) as given: the copy keeps the leg order, beside (A, B).
		Pairs: []*alertv1.ListCopyPair{{A: tick("B"), B: tick("A")}, {A: tick("A"), B: tick("B")}},
	}
	listBv1 := &alertv1.ListCopy{Id: listB, Name: "Book", Kind: "book", Digest: "b1", Enabled: true, Tickers: []string{tick("C")}}

	// ── First write: two lists, one refused for an alert portfolio's id, one for no name.
	resp := replace(&alertv1.ReplaceListsRequest{Complete: true, Lists: []*alertv1.ListCopy{
		listAv1, listBv1,
		{Id: alertID, Name: "Clash", Tickers: []string{tick("X")}},
		{Id: "zz-noname-" + suffix, Name: " "},
	}})
	if resp.Written != 2 || resp.Deleted != 0 || len(resp.Refused) != 2 {
		t.Fatalf("first write: %+v", resp)
	}
	if source, kind, digest, webhook, enabled, ok := row(listA); !ok || source != "viz" || kind != "list" || digest != "d1" || webhook != "" || enabled {
		t.Fatalf("list A: %v %v %v webhook=%v enabled=%v", source, kind, digest, webhook != "", enabled)
	}
	if source, kind, _, _, enabled, _ := row(listB); source != "viz" || kind != "book" || !enabled {
		t.Fatalf("list B: %v %v enabled=%v", source, kind, enabled)
	}
	if got := holdings(listA); !reflect.DeepEqual(got, []string{tick("A"), tick("B"), tick("SHARED")}) {
		t.Fatalf("list A's holdings: %v", got)
	}
	if got := pairs(listA); !reflect.DeepEqual(got, [][2]string{{tick("A"), tick("B")}, {tick("B"), tick("A")}}) {
		t.Fatalf("list A's pairs: %v", got)
	}
	// The alert app's own portfolio: untouched.
	if source, _, _, webhook, _, _ := row(alertID); source != "alert" || webhook != hookAlert {
		t.Fatalf("the alert portfolio changed: source %v", source)
	}
	if got := holdings(alertID); !reflect.DeepEqual(got, []string{tick("A"), tick("SHARED")}) {
		t.Fatalf("the alert portfolio's holdings changed: %v", got)
	}

	// ── The webhook: a bad URL refused without echoing it; a good one set; a missing id not found.
	_, err = s.SetListWebhook(ctx, &alertv1.SetListWebhookRequest{Id: listA, Url: "https://example.com/zz-secret-" + suffix})
	if status.Code(err) != codes.InvalidArgument || strings.Contains(err.Error(), "zz-secret") {
		t.Fatalf("a bad webhook: %v", status.Code(err))
	}
	if r, err := s.SetListWebhook(ctx, &alertv1.SetListWebhookRequest{Id: listA, Url: hookA}); err != nil || !r.WebhookSet {
		t.Fatalf("set the webhook: %v %v", r, err)
	}
	if _, err := s.SetListWebhook(ctx, &alertv1.SetListWebhookRequest{Id: "zz-none-" + suffix, Url: hookA}); status.Code(err) != codes.NotFound {
		t.Fatalf("a missing list: %v", status.Code(err))
	}

	// ── Digests: counts and whether a webhook is set, never the webhook.
	d, err := s.GetListDigests(ctx, &alertv1.GetListDigestsRequest{})
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]*alertv1.ListDigest{}
	for _, x := range d.Lists {
		byID[x.Id] = x
	}
	if x := byID[listA]; x == nil || x.Digest != "d1" || x.Source != "viz" || x.Members != 3 || x.Pairs != 2 || !x.WebhookSet {
		t.Fatalf("list A's digest: %+v", x)
	}
	if x := byID[alertID]; x == nil || x.Source != "alert" || x.Members != 2 || !x.WebhookSet {
		t.Fatalf("the alert portfolio's digest: %+v", x)
	}
	if d.PortfolioWritesRefused {
		t.Fatal("the switch reads on")
	}

	// ── A list written again: holdings and pairs replaced, the webhook kept.
	resp = replace(&alertv1.ReplaceListsRequest{Lists: []*alertv1.ListCopy{{Id: listA, Name: "List A2", Digest: "d2", Tickers: []string{tick("B")}}}})
	if resp.Written != 1 {
		t.Fatalf("second write: %+v", resp)
	}
	if _, _, digest, webhook, _, _ := row(listA); digest != "d2" || webhook != hookA {
		t.Fatalf("list A after a write: digest %v, webhook kept %v", digest, webhook == hookA)
	}
	if got := holdings(listA); !reflect.DeepEqual(got, []string{tick("B")}) || len(pairs(listA)) != 0 {
		t.Fatalf("list A after a write: %v %v", got, pairs(listA))
	}

	// ── Old writes: a viz row refuses them, the alert app's own takes them.
	if _, err := s.AddStocksToPortfolio(ctx, &alertv1.AddStocksToPortfolioRequest{PortfolioId: listA, Tickers: []string{tick("Z")}}); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("an old write on a viz row: %v", err)
	}
	if _, err := s.AddStocksToPortfolio(ctx, &alertv1.AddStocksToPortfolioRequest{PortfolioId: alertID, Tickers: []string{tick("Z")}}); err != nil {
		t.Fatalf("an old write on the alert app's portfolio: %v", err)
	}

	// ── A ticker deletion: the alert portfolio loses it, the viz list keeps it.
	exec(`INSERT INTO portfolio_stocks (portfolio_id, ticker) VALUES ($1, $2)`, listB, tick("SHARED"))
	counts, err := q.CountTickerReferences(ctx, tick("SHARED"))
	if err != nil {
		t.Fatal(err)
	}
	if counts.PortfolioStocks != 1 {
		t.Fatalf("a ticker deletion would remove %d holdings, want 1", counts.PortfolioStocks)
	}
	if n, err := q.DeleteTickerFromPortfolioStocks(ctx, tick("SHARED")); err != nil || n != 1 {
		t.Fatalf("ticker deletion: %d %v", n, err)
	}
	if got := holdings(listB); !reflect.DeepEqual(got, []string{tick("C"), tick("SHARED")}) {
		t.Fatalf("the viz list after a ticker deletion: %v", got)
	}

	// ── complete without list A: deleted, its webhook kept; B named in keep_ids stays; the alert row stays.
	resp = replace(&alertv1.ReplaceListsRequest{Complete: true, KeepIds: []string{listB}})
	if resp.Deleted != 1 || resp.WebhooksKept != 1 || resp.Written != 0 {
		t.Fatalf("complete delete: %+v", resp)
	}
	if _, _, _, _, _, ok := row(listA); ok {
		t.Fatal("list A still there")
	}
	if _, _, _, _, _, ok := row(listB); !ok {
		t.Fatal("list B, kept by id, was deleted")
	}
	if _, _, _, webhook, _, ok := row(alertID); !ok || webhook != hookAlert {
		t.Fatal("the alert portfolio went with a complete delete")
	}
	if d, _ := s.GetListDigests(ctx, &alertv1.GetListDigestsRequest{}); d.WebhooksKept < 1 {
		t.Fatalf("webhooks kept: %d", d.WebhooksKept)
	}

	// ── List A again within 30 days: its webhook comes back.
	resp = replace(&alertv1.ReplaceListsRequest{Lists: []*alertv1.ListCopy{listAv1}})
	if resp.WebhooksRestored != 1 {
		t.Fatalf("restore: %+v", resp)
	}
	if _, _, _, webhook, _, _ := row(listA); webhook != hookA {
		t.Fatal("list A's webhook didn't come back")
	}
	var kept int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM list_webhooks_kept WHERE id = $1`, listA).Scan(&kept); err != nil || kept != 0 {
		t.Fatalf("kept rows after the restore: %d %v", kept, err)
	}

	// ── Deleted again and back after 31 days: no webhook, and the kept row is gone.
	replace(&alertv1.ReplaceListsRequest{Complete: true, KeepIds: []string{listB}})
	exec(`UPDATE list_webhooks_kept SET removed_at = NOW() - INTERVAL '31 days' WHERE id = $1`, listA)
	resp = replace(&alertv1.ReplaceListsRequest{Lists: []*alertv1.ListCopy{listAv1}, KeepIds: []string{listB}})
	if resp.WebhooksRestored != 0 {
		t.Fatalf("a 31-day-old webhook came back: %+v", resp)
	}
	if _, _, _, webhook, _, _ := row(listA); webhook != "" {
		t.Fatal("list A has a webhook after 31 days")
	}
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM list_webhooks_kept WHERE id = $1`, listA).Scan(&kept); err != nil || kept != 0 {
		t.Fatalf("a 31-day-old kept webhook: %d %v", kept, err)
	}

	// ── Clearing a webhook.
	if r, err := s.SetListWebhook(ctx, &alertv1.SetListWebhookRequest{Id: listB, Url: hookA}); err != nil || !r.WebhookSet {
		t.Fatal(err)
	}
	if r, err := s.SetListWebhook(ctx, &alertv1.SetListWebhookRequest{Id: listB, Url: " "}); err != nil || r.WebhookSet {
		t.Fatal(err)
	}
	if _, _, _, webhook, _, _ := row(listB); webhook != "" {
		t.Fatal("list B's webhook wasn't cleared")
	}

	// ── The switch on: the eight old writes are refused, the alert app's own portfolio included.
	setSwitch(true)
	refused := func(name string, err error) {
		t.Helper()
		if status.Code(err) != codes.FailedPrecondition || status.Convert(err).Message() != portfolioWritesRefusedMessage {
			t.Errorf("%s with the switch on: %v", name, err)
		}
	}
	_, err = s.CreatePortfolio(ctx, &alertv1.CreatePortfolioRequest{Name: "zz-new-" + suffix})
	refused("CreatePortfolio", err)
	_, err = s.UpdatePortfolio(ctx, &alertv1.UpdatePortfolioRequest{PortfolioId: alertID, Name: "x", Enabled: true})
	refused("UpdatePortfolio", err)
	_, err = s.DeletePortfolio(ctx, &alertv1.DeletePortfolioRequest{PortfolioId: alertID})
	refused("DeletePortfolio", err)
	_, err = s.AddStocksToPortfolio(ctx, &alertv1.AddStocksToPortfolioRequest{PortfolioId: alertID, Tickers: []string{tick("Y")}})
	refused("AddStocksToPortfolio", err)
	_, err = s.RemoveStocksFromPortfolio(ctx, &alertv1.RemoveStocksFromPortfolioRequest{PortfolioId: alertID, Tickers: []string{tick("A")}})
	refused("RemoveStocksFromPortfolio", err)
	_, err = s.AddPairToPortfolio(ctx, &alertv1.AddPairToPortfolioRequest{PortfolioId: alertID, Ticker1: tick("A"), Ticker2: tick("Z")})
	refused("AddPairToPortfolio", err)
	_, err = s.RemovePairFromPortfolio(ctx, &alertv1.RemovePairFromPortfolioRequest{PortfolioId: alertID, Ticker1: tick("A"), Ticker2: tick("Z")})
	refused("RemovePairFromPortfolio", err)
	_, err = s.ImportPortfolioCsv(ctx, &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: alertID, Mode: alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS,
		Rows: []*alertv1.PortfolioImportRow{{RowNumber: 1, Symbol: tick("Y")}},
	})
	refused("ImportPortfolioCsv", err)
	if d, err := s.GetListDigests(ctx, &alertv1.GetListDigestsRequest{}); err != nil || !d.PortfolioWritesRefused {
		t.Fatalf("the switch reads off: %v", err)
	}
	if got := holdings(alertID); !reflect.DeepEqual(got, []string{tick("A"), tick("Z")}) {
		t.Fatalf("a refused write changed the alert portfolio: %v", got)
	}
	// ReplaceLists and SetListWebhook still work with the switch on.
	if r := replace(&alertv1.ReplaceListsRequest{Lists: []*alertv1.ListCopy{listBv1}}); r.Written != 1 {
		t.Fatalf("ReplaceLists with the switch on: %+v", r)
	}
}
