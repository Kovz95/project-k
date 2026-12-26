package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/discord"
	"stockalert/indicator"
)

// ---- Recording accumulator ----

type recordingAccum struct {
	mu    sync.Mutex
	calls []accumCall
}

type accumCall struct {
	url   string
	embed discord.Embed
}

func (a *recordingAccum) Add(url string, embed discord.Embed) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.calls = append(a.calls, accumCall{url: url, embed: embed})
}

func (a *recordingAccum) FlushAll() (int, int) { return 0, 0 }

func (a *recordingAccum) URLs() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := make([]string, len(a.calls))
	for i, c := range a.calls {
		out[i] = c.url
	}
	return out
}

// ---- Fake WebhookRouter ----

type fixedRouter struct{ url string }

func (f *fixedRouter) ResolveWebhookURL(_, _, _ string, _ bool) string { return f.url }
func (f *fixedRouter) GetEconomy(_ string) string                      { return "" }
func (f *fixedRouter) GetISIN(_ string) string                         { return "" }
func (f *fixedRouter) GetName(_ string) string                         { return "" }
func (f *fixedRouter) IsETF(_ string) bool                             { return false }

// ---- Fake portfolio queries ----

type fakePortfolioQueriesFanout struct {
	portfolios []db.ListPortfoliosForFanoutRow
	stocks     []db.PortfolioStock
}

func (f *fakePortfolioQueriesFanout) ListPortfoliosForFanout(_ context.Context) ([]db.ListPortfoliosForFanoutRow, error) {
	return f.portfolios, nil
}
func (f *fakePortfolioQueriesFanout) ListPortfolioStocks(_ context.Context) ([]db.PortfolioStock, error) {
	return f.stocks, nil
}

// ---- Fake custom channel queries ----

type fakeCustomQueriesFanout struct {
	payload map[string]interface{}
}

func (f *fakeCustomQueriesFanout) GetAppDocument(_ context.Context, _ string) (db.AppDocument, error) {
	if f.payload == nil {
		return db.AppDocument{}, pgx.ErrNoRows
	}
	b, _ := json.Marshal(f.payload)
	return db.AppDocument{Payload: b}, nil
}

// ---- Helpers ----

func textPF(s string) pgtype.Text { return pgtype.Text{String: s, Valid: true} }
func boolPF(b bool) pgtype.Bool   { return pgtype.Bool{Bool: b, Valid: true} }

func makeAlert(ticker, condition string) db.Alert {
	conds, _ := json.Marshal([]string{condition})
	return db.Alert{
		Ticker:     pgtype.Text{String: ticker, Valid: true},
		StockName:  pgtype.Text{String: "Test Stock", Valid: true},
		Action:     pgtype.Text{String: "Buy", Valid: true},
		Timeframe:  pgtype.Text{String: "daily", Valid: true},
		Exchange:   pgtype.Text{String: "NYSE", Valid: true},
		Conditions: conds,
	}
}

func buildFanoutCommon(
	economyURL string,
	pq discord.PortfolioQueriesDB,
	cq discord.CustomChannelQueriesDB,
	tq discord.TickerChannelQueriesDB,
	accum discord.AccumFlusher,
) *Common {
	registry := indicator.NewDefaultRegistry()
	// Use a stub Queries that never executes real SQL (alert checker is not called in these tests).
	queries := db.New(&fakeQueriesDBTX{})

	return &Common{
		Queries:        queries,
		Checker:        alert.NewChecker(queries, registry),
		Router:         &fixedRouter{url: economyURL},
		Accum:          accum,
		Notifier:       discord.NewNotifier(),
		Portfolios:     discord.NewPortfolioResolverFromQueries(pq, time.Hour, slog.Default()),
		CustomChannels: discord.NewCustomChannelResolverFromQueries(cq, time.Hour, slog.Default()),
		TickerChannels: discord.NewTickerChannelResolverFromQueries(tq, time.Hour, slog.Default()),
		Logger:         slog.Default(),
		JobTimeout:     30 * time.Second,
	}
}

// emptyDoc returns a fake app-document query whose doc does not exist, so the
// backing resolver resolves to zero webhooks.
func emptyDoc() *fakeCustomQueriesFanout { return &fakeCustomQueriesFanout{} }

func countURL(urls []string, target string) int {
	n := 0
	for _, u := range urls {
		if u == target {
			n++
		}
	}
	return n
}

// ---- Tests ----

// TestFanout_ThreeDestinations: economy W1, portfolio W2, custom W3 — all unique.
// Expects exactly 3 Add calls.
func TestFanout_ThreeDestinations(t *testing.T) {
	const (
		economyURL   = "https://discord.com/webhooks/W1"
		portfolioURL = "https://discord.com/webhooks/W2"
		customURL    = "https://discord.com/webhooks/W3"
		testTicker   = "AAPL"
		testCond     = "close > 100"
	)

	accum := &recordingAccum{}
	pq := &fakePortfolioQueriesFanout{
		portfolios: []db.ListPortfoliosForFanoutRow{
			{ID: "p1", Name: "P1", DiscordWebhook: textPF(portfolioURL), Enabled: boolPF(true)},
		},
		stocks: []db.PortfolioStock{{PortfolioID: "p1", Ticker: testTicker}},
	}
	cq := &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"ch1": map[string]interface{}{
				"webhook_url": customURL,
				"condition":   testCond,
				"enabled":     true,
			},
		},
	}

	c := buildFanoutCommon(economyURL, pq, cq, emptyDoc(), accum)

	a := makeAlert(testTicker, testCond)
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 3 {
		t.Fatalf("expected 3 Add calls, got %d: %v", len(urls), urls)
	}
	for _, want := range []string{economyURL, portfolioURL, customURL} {
		if countURL(urls, want) != 1 {
			t.Errorf("expected %s exactly once, got %d occurrences in %v", want, countURL(urls, want), urls)
		}
	}

	// All calls should have received the same embed pointer value (built once).
	if len(accum.calls) == 3 {
		e0 := accum.calls[0].embed
		for i, call := range accum.calls[1:] {
			if call.embed.Title != e0.Title || call.embed.Color != e0.Color {
				t.Errorf("embed at index %d differs from embed[0]", i+1)
			}
		}
	}
}

// TestFanout_Dedup: economy=W1, portfolio p1=W1 (shared), portfolio p2=W2, custom=W1 (shared).
// Expects exactly 2 Add calls: W1 once, W2 once.
func TestFanout_Dedup(t *testing.T) {
	const (
		sharedURL    = "https://discord.com/webhooks/W1"
		portfolioURL = "https://discord.com/webhooks/W2"
		testTicker   = "AAPL"
		testCond     = "close > 100"
	)

	accum := &recordingAccum{}
	pq := &fakePortfolioQueriesFanout{
		portfolios: []db.ListPortfoliosForFanoutRow{
			{ID: "p1", Name: "P1", DiscordWebhook: textPF(sharedURL), Enabled: boolPF(true)},    // same as economy
			{ID: "p2", Name: "P2", DiscordWebhook: textPF(portfolioURL), Enabled: boolPF(true)}, // unique
		},
		stocks: []db.PortfolioStock{
			{PortfolioID: "p1", Ticker: testTicker},
			{PortfolioID: "p2", Ticker: testTicker},
		},
	}
	cq := &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"ch1": map[string]interface{}{
				"webhook_url": sharedURL, // same as economy — should be deduped
				"condition":   testCond,
				"enabled":     true,
			},
		},
	}

	c := buildFanoutCommon(sharedURL, pq, cq, emptyDoc(), accum)

	a := makeAlert(testTicker, testCond)
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 2 {
		t.Fatalf("expected 2 Add calls (dedup), got %d: %v", len(urls), urls)
	}
	if countURL(urls, sharedURL) != 1 {
		t.Errorf("W1 should appear exactly once, got %d in %v", countURL(urls, sharedURL), urls)
	}
	if countURL(urls, portfolioURL) != 1 {
		t.Errorf("W2 should appear exactly once, got %d in %v", countURL(urls, portfolioURL), urls)
	}
}

// tickerDoc builds a ticker_discord_channels fake with one enabled channel
// routing the given tickers to webhookURL.
func tickerDoc(webhookURL string, tickers ...string) *fakeCustomQueriesFanout {
	return &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"ch": map[string]interface{}{
				"webhook_url": webhookURL,
				"tickers":     tickers,
				"enabled":     true,
			},
		},
	}
}

// tickerDocTF builds a ticker_discord_channels fake with one enabled channel
// restricted to the given timeframes.
func tickerDocTF(webhookURL string, tickers []string, timeframes []string) *fakeCustomQueriesFanout {
	return &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"ch": map[string]interface{}{
				"webhook_url": webhookURL,
				"tickers":     tickers,
				"timeframes":  timeframes,
				"enabled":     true,
			},
		},
	}
}

// TestFanout_TickerChannel: economy W1 + ticker channel W4 for AAPL — both unique.
// Expects exactly 2 Add calls (no portfolio / custom channels configured).
func TestFanout_TickerChannel(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		tickerURL  = "https://discord.com/webhooks/W4"
		testTicker = "AAPL"
		testCond   = "close > 100"
	)

	accum := &recordingAccum{}
	pq := &fakePortfolioQueriesFanout{} // no portfolios
	cq := emptyDoc()                     // no custom channels
	tq := tickerDoc(tickerURL, testTicker)

	c := buildFanoutCommon(economyURL, pq, cq, tq, accum)

	a := makeAlert(testTicker, testCond)
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 2 {
		t.Fatalf("expected 2 Add calls, got %d: %v", len(urls), urls)
	}
	for _, want := range []string{economyURL, tickerURL} {
		if countURL(urls, want) != 1 {
			t.Errorf("expected %s exactly once, got %d in %v", want, countURL(urls, want), urls)
		}
	}
}

// TestFanout_TickerChannel_NoMatch: the ticker channel targets a different ticker,
// so only the economy webhook fires.
func TestFanout_TickerChannel_NoMatch(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		tickerURL  = "https://discord.com/webhooks/W4"
	)

	accum := &recordingAccum{}
	tq := tickerDoc(tickerURL, "TSLA") // channel is for TSLA, alert is AAPL

	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, emptyDoc(), tq, accum)

	a := makeAlert("AAPL", "close > 100")
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 1 || countURL(urls, economyURL) != 1 {
		t.Fatalf("expected only economy webhook, got %v", urls)
	}
}

// TestFanout_TickerChannel_TimeframeFilter: the ticker channel is restricted to
// weekly, but the job is daily — so only the economy webhook fires.
func TestFanout_TickerChannel_TimeframeFilter(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		tickerURL  = "https://discord.com/webhooks/W4"
	)

	accum := &recordingAccum{}
	tq := tickerDocTF(tickerURL, []string{"AAPL"}, []string{"weekly"})

	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, emptyDoc(), tq, accum)

	a := makeAlert("AAPL", "close > 100")
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 1 || countURL(urls, economyURL) != 1 {
		t.Fatalf("weekly-only ticker channel must not fire on a daily job; got %v", urls)
	}
}

// TestFanout_TickerChannel_TimeframeMatch: ticker channel includes daily, job is
// daily — the ticker webhook fires alongside economy.
func TestFanout_TickerChannel_TimeframeMatch(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		tickerURL  = "https://discord.com/webhooks/W4"
	)

	accum := &recordingAccum{}
	tq := tickerDocTF(tickerURL, []string{"AAPL"}, []string{"daily", "weekly"})

	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, emptyDoc(), tq, accum)

	a := makeAlert("AAPL", "close > 100")
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 2 {
		t.Fatalf("expected economy + ticker webhook, got %v", urls)
	}
	if countURL(urls, tickerURL) != 1 {
		t.Errorf("expected ticker webhook to fire on daily, got %v", urls)
	}
}

// makeRatioAlert builds a ratio (pair) alert on ticker1/ticker2.
func makeRatioAlert(ticker1, ticker2 string) db.Alert {
	conds, _ := json.Marshal([]string{"ratio > 1"})
	return db.Alert{
		Ticker1:    pgtype.Text{String: ticker1, Valid: true},
		Ticker2:    pgtype.Text{String: ticker2, Valid: true},
		IsRatio:    pgtype.Bool{Bool: true, Valid: true},
		StockName:  pgtype.Text{String: ticker1 + "/" + ticker2, Valid: true},
		Timeframe:  pgtype.Text{String: "daily", Valid: true},
		Exchange:   pgtype.Text{String: "NYSE", Valid: true},
		Conditions: conds,
	}
}

// TestFanout_TickerChannel_PairMatch: a ratio alert AAPL/MSFT hits a channel whose
// pair list contains MSFT/AAPL (order-insensitive), alongside the economy webhook.
func TestFanout_TickerChannel_PairMatch(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		pairURL    = "https://discord.com/webhooks/W5"
	)

	accum := &recordingAccum{}
	tq := &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"pairs": map[string]interface{}{
				"webhook_url": pairURL,
				"pairs":       []string{"MSFT/AAPL"}, // reversed vs the alert
				"enabled":     true,
			},
		},
	}

	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, emptyDoc(), tq, accum)

	a := makeRatioAlert("AAPL", "MSFT")
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if countURL(urls, pairURL) != 1 {
		t.Fatalf("expected pair channel to fire for AAPL/MSFT ratio alert, got %v", urls)
	}
}

// TestFanout_TickerChannel_Dedup: ticker channel shares the economy webhook URL,
// so it must be deduped to a single Add call.
func TestFanout_TickerChannel_Dedup(t *testing.T) {
	const sharedURL = "https://discord.com/webhooks/W1"

	accum := &recordingAccum{}
	tq := tickerDoc(sharedURL, "AAPL") // same URL as economy

	c := buildFanoutCommon(sharedURL, &fakePortfolioQueriesFanout{}, emptyDoc(), tq, accum)

	a := makeAlert("AAPL", "close > 100")
	result := alert.CheckResult{AlertID: "test-id", Triggered: true}
	c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 1 || countURL(urls, sharedURL) != 1 {
		t.Fatalf("expected deduped single webhook, got %v", urls)
	}
}

// fakeQueriesDBTX implements db.DBTX for creating a stub *db.Queries.
// All methods panic — they should never be called in the fanout tests.
type fakeQueriesDBTX struct{}

func (f *fakeQueriesDBTX) Exec(_ context.Context, _ string, _ ...interface{}) (pgconn.CommandTag, error) {
	panic("fakeQueriesDBTX.Exec should not be called in fanout test")
}
func (f *fakeQueriesDBTX) Query(_ context.Context, _ string, _ ...interface{}) (pgx.Rows, error) {
	panic("fakeQueriesDBTX.Query should not be called in fanout test")
}
func (f *fakeQueriesDBTX) QueryRow(_ context.Context, _ string, _ ...interface{}) pgx.Row {
	panic("fakeQueriesDBTX.QueryRow should not be called in fanout test")
}
func (f *fakeQueriesDBTX) CopyFrom(_ context.Context, _ pgx.Identifier, _ []string, _ pgx.CopyFromSource) (int64, error) {
	panic("fakeQueriesDBTX.CopyFrom should not be called in fanout test")
}

// TestFanout_PullbackAlert: a "Pullback in trend" preset alert reaches a
// multi_timeframe custom channel, and its embed carries the alert name and the
// conditions grouped as trend (weekly) and pullback (daily).
func TestFanout_PullbackAlert(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		mtfURL     = "https://discord.com/webhooks/MTF"
	)
	accum := &recordingAccum{}
	cq := &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"pullbacks": map[string]interface{}{"webhook_url": mtfURL, "condition": "multi_timeframe", "enabled": true},
		},
	}
	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, cq, emptyDoc(), accum)

	conds, _ := json.Marshal([]string{
		"Close[-1] > ema(20)_weekly[-1]",
		"ema(10)_weekly[-1] > ema(20)_weekly[-1]",
		"rsi(14)[-1] < 40",
	})
	a := makeAlert("AAPL", "")
	a.Name = "AAPL - Pullback in uptrend · Weekly→Daily"
	a.Action = pgtype.Text{}
	a.Conditions = conds
	c.dispatchTriggered(context.Background(), a, alert.CheckResult{AlertID: "id", Triggered: true}, "NYSE", "daily")

	urls := accum.URLs()
	if len(urls) != 2 || countURL(urls, economyURL) != 1 || countURL(urls, mtfURL) != 1 {
		t.Fatalf("want the economy and multi_timeframe webhooks once each, got %v", urls)
	}
	want := "**Pullback in uptrend · Weekly→Daily**\n\n" +
		"**Trend (Weekly)**\n• Close[-1] > ema(20)_weekly[-1]\n• ema(10)_weekly[-1] > ema(20)_weekly[-1]\n\n" +
		"**Pullback (Daily)**\n• rsi(14)[-1] < 40"
	if got := accum.calls[0].embed.Description; got != want {
		t.Errorf("description:\n got: %q\nwant: %q", got, want)
	}
	for _, f := range accum.calls[0].embed.Fields {
		if f.Value == "" {
			t.Errorf("field %q is empty", f.Name)
		}
	}
}

// TestFanout_MixedTimeframeGroups: conditions from mixed-timeframe groups are
// tagged with their group's timeframe, so the embed groups them and a
// multi_timeframe channel matches.
func TestFanout_MixedTimeframeGroups(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		mtfURL     = "https://discord.com/webhooks/MTF"
	)
	accum := &recordingAccum{}
	cq := &fakeCustomQueriesFanout{
		payload: map[string]interface{}{
			"mtf": map[string]interface{}{"webhook_url": mtfURL, "condition": "multi_timeframe", "enabled": true},
		},
	}
	c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, cq, emptyDoc(), accum)

	mixed, _ := json.Marshal(alert.MixedTimeframeParams{
		TimeframeGroups: []alert.TimeframeGroup{
			{Timeframe: "1d", CombinationLogic: "AND", Conditions: []string{"rsi(14)[-1] < 40"}},
			{Timeframe: "1wk", CombinationLogic: "AND", Conditions: []string{"ema(10)[-1] > ema(20)[-1]"}},
		},
		InterGroupLogic: "AND",
	})
	a := makeAlert("AAPL", "")
	a.Conditions = []byte(`[]`)
	a.MixedTimeframeParams = mixed
	c.dispatchTriggered(context.Background(), a, alert.CheckResult{AlertID: "id", Triggered: true}, "NYSE", "daily")

	urls := accum.URLs()
	if countURL(urls, mtfURL) != 1 {
		t.Fatalf("multi_timeframe channel should match a mixed-group alert, got %v", urls)
	}
	want := "**Weekly**\n• ema(10)[-1] > ema(20)[-1]\n\n**Daily**\n• rsi(14)[-1] < 40"
	if got := accum.calls[0].embed.Description; got != want {
		t.Errorf("description:\n got: %q\nwant: %q", got, want)
	}
}

// TestFanout_LiveValues: the checker's readings put each condition's values on
// the triggering bar into the embed, and a mixed-timeframe group's readings are
// tagged so they group (and match multi_timeframe channels) as before.
func TestFanout_LiveValues(t *testing.T) {
	const (
		economyURL = "https://discord.com/webhooks/W1"
		mtfURL     = "https://discord.com/webhooks/MTF"
	)
	ev := alert.NewEvaluator(indicator.NewDefaultRegistry())
	bars := func(dates []string, closes []float64) *indicator.OHLCV {
		return &indicator.OHLCV{Open: closes, High: closes, Low: closes, Close: closes,
			Volume: make([]float64, len(closes)), Dates: dates}
	}
	daily := bars([]string{"2024-01-11 00:00:00", "2024-01-12 00:00:00"}, []float64{190, 185})
	weekly := bars([]string{"2024-01-05 00:00:00", "2024-01-12 00:00:00"}, []float64{150, 160})
	tfData := map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}

	t.Run("cross-timeframe alert", func(t *testing.T) {
		accum := &recordingAccum{}
		cq := &fakeCustomQueriesFanout{payload: map[string]interface{}{
			"mtf": map[string]interface{}{"webhook_url": mtfURL, "condition": "multi_timeframe", "enabled": true},
		}}
		c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, cq, emptyDoc(), accum)
		conds := []string{"Close[-1] > Close_weekly[-1]", "Close[-1] < 200"}
		a := makeAlert("AAPL", "")
		a.Name = "AAPL - Pullback in uptrend · Weekly→Daily"
		a.Action = pgtype.Text{}
		a.Conditions, _ = json.Marshal(conds)
		result := alert.CheckResult{AlertID: "id", Triggered: true,
			Readings: ev.ReadConditions(daily, conds, "", "AAPL", tfData)}
		c.dispatchTriggered(context.Background(), a, result, "NYSE", "daily")

		if urls := accum.URLs(); countURL(urls, mtfURL) != 1 {
			t.Fatalf("multi_timeframe channel should still match, got %v", urls)
		}
		want := "**Pullback in uptrend · Weekly→Daily**\n\n" +
			"**Trend (Weekly)**\n• Close[-1] > Close_weekly[-1] → **185** vs **160** (+15.6%)\n\n" +
			"**Pullback (Daily)**\n• Close[-1] < 200 → **185**"
		if got := accum.calls[0].embed.Description; got != want {
			t.Errorf("description:\n got: %q\nwant: %q", got, want)
		}
	})

	t.Run("mixed-timeframe groups", func(t *testing.T) {
		accum := &recordingAccum{}
		cq := &fakeCustomQueriesFanout{payload: map[string]interface{}{
			"mtf": map[string]interface{}{"webhook_url": mtfURL, "condition": "multi_timeframe", "enabled": true},
		}}
		c := buildFanoutCommon(economyURL, &fakePortfolioQueriesFanout{}, cq, emptyDoc(), accum)
		a := makeAlert("AAPL", "")
		a.Conditions = []byte(`[]`)
		readings := append(
			ev.ReadConditions(daily, []string{"Close[-1] < 200"}, "1d", "AAPL", tfData),
			ev.ReadConditions(weekly, []string{"Close[-1] > 150"}, "1wk", "AAPL", tfData)...)
		c.dispatchTriggered(context.Background(), a,
			alert.CheckResult{AlertID: "id", Triggered: true, Readings: readings}, "NYSE", "daily")

		if urls := accum.URLs(); countURL(urls, mtfURL) != 1 {
			t.Fatalf("multi_timeframe channel should match tagged readings, got %v", urls)
		}
		want := "**Weekly**\n• Close[-1] > 150 → **160**\n\n**Daily**\n• Close[-1] < 200 → **185**"
		if got := accum.calls[0].embed.Description; got != want {
			t.Errorf("description:\n got: %q\nwant: %q", got, want)
		}
	})
}
