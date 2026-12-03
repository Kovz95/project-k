package discord

import (
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
)

// fakeTickerChannelQueries is a test double for TickerChannelQueriesDB.
type fakeTickerChannelQueries struct {
	payload   map[string]interface{}
	loadCount int
	missing   bool // simulate pgx.ErrNoRows
}

func (f *fakeTickerChannelQueries) GetAppDocument(_ context.Context, key string) (db.AppDocument, error) {
	f.loadCount++
	if f.missing {
		return db.AppDocument{}, pgx.ErrNoRows
	}
	b, err := json.Marshal(f.payload)
	if err != nil {
		return db.AppDocument{}, err
	}
	return db.AppDocument{
		DocumentKey: key,
		Payload:     b,
		SourcePath:  pgtype.Text{},
	}, nil
}

func newTestTickerResolver(q TickerChannelQueriesDB, ttl time.Duration) *TickerChannelResolver {
	return NewTickerChannelResolverFromQueries(q, ttl, slog.Default())
}

func tickerEntry(webhook string, enabled bool, tickers ...string) map[string]interface{} {
	return map[string]interface{}{
		"webhook_url":  webhook,
		"channel_name": "#test",
		"tickers":      tickers,
		"enabled":      enabled,
	}
}

// tickerEntryTF is like tickerEntry but with an explicit timeframe filter.
func tickerEntryTF(webhook string, tickers []string, timeframes []string) map[string]interface{} {
	return map[string]interface{}{
		"webhook_url":  webhook,
		"channel_name": "#test",
		"tickers":      tickers,
		"enabled":      true,
		"timeframes":   timeframes,
	}
}

func TestTickerChannelResolver_Empty(t *testing.T) {
	fake := &fakeTickerChannelQueries{payload: map[string]interface{}{}}
	r := newTestTickerResolver(fake, time.Hour)

	urls, err := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(urls) != 0 {
		t.Errorf("expected empty, got %v", urls)
	}
}

func TestTickerChannelResolver_MissingDocument(t *testing.T) {
	fake := &fakeTickerChannelQueries{missing: true}
	r := newTestTickerResolver(fake, time.Hour)

	urls, err := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if err != nil {
		t.Fatalf("ErrNoRows should not propagate as error: %v", err)
	}
	if len(urls) != 0 {
		t.Errorf("expected empty, got %v", urls)
	}
}

func TestTickerChannelResolver_Match(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"mega": tickerEntry("W1", true, "AAPL", "MSFT", "NVDA"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, err := r.ResolveWebhooks(context.Background(), "MSFT", "", "daily")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(urls) != 1 || urls[0] != "W1" {
		t.Errorf("expected [W1], got %v", urls)
	}
}

func TestTickerChannelResolver_SingleTicker(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"apple": tickerEntry("WA", true, "AAPL"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if len(urls) != 1 || urls[0] != "WA" {
		t.Errorf("expected [WA], got %v", urls)
	}
	// A ticker not in the list must not match.
	urls, _ = r.ResolveWebhooks(context.Background(), "TSLA", "", "daily")
	if len(urls) != 0 {
		t.Errorf("expected no match for TSLA, got %v", urls)
	}
}

func TestTickerChannelResolver_CaseInsensitive(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("W1", true, "aapl"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if len(urls) != 1 || urls[0] != "W1" {
		t.Errorf("lowercase stored ticker should match uppercase query, got %v", urls)
	}
}

func TestTickerChannelResolver_ExchangeSuffixPreserved(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"lse": tickerEntry("WL", true, "SHEL.L"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	// Suffix must match verbatim: bare SHEL should not hit the SHEL.L channel.
	urls, _ := r.ResolveWebhooks(context.Background(), "SHEL", "", "daily")
	if len(urls) != 0 {
		t.Errorf("expected no match for bare SHEL, got %v", urls)
	}
	urls, _ = r.ResolveWebhooks(context.Background(), "SHEL.L", "", "daily")
	if len(urls) != 1 || urls[0] != "WL" {
		t.Errorf("expected [WL] for SHEL.L, got %v", urls)
	}
}

func TestTickerChannelResolver_DisabledSkipped(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("W1", false, "AAPL"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if len(urls) != 0 {
		t.Errorf("disabled channel should not match, got %v", urls)
	}
}

func TestTickerChannelResolver_EmptyWebhookSkipped(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("", true, "AAPL"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if len(urls) != 0 {
		t.Errorf("channel with empty webhook should not match, got %v", urls)
	}
}

func TestTickerChannelResolver_MultipleChannelsSameTicker(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"a": tickerEntry("W1", true, "AAPL"),
			"b": tickerEntry("W2", true, "AAPL", "TSLA"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if len(urls) != 2 {
		t.Fatalf("expected 2 webhooks for AAPL, got %v", urls)
	}
	set := map[string]bool{urls[0]: true, urls[1]: true}
	if !set["W1"] || !set["W2"] {
		t.Errorf("expected W1 and W2, got %v", urls)
	}
}

func TestTickerChannelResolver_TimeframeFilter(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntryTF("W1", []string{"AAPL"}, []string{"daily", "weekly"}),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	// Enabled timeframes match.
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily"); len(urls) != 1 {
		t.Errorf("daily should match, got %v", urls)
	}
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "weekly"); len(urls) != 1 {
		t.Errorf("weekly should match, got %v", urls)
	}
	// Disabled timeframes do not.
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "hourly"); len(urls) != 0 {
		t.Errorf("hourly should be filtered out, got %v", urls)
	}
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "monthly"); len(urls) != 0 {
		t.Errorf("monthly should be filtered out, got %v", urls)
	}
}

func TestTickerChannelResolver_TimeframeVariantsNormalized(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntryTF("W1", []string{"AAPL"}, []string{"weekly"}),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	// The worker may pass a timeframe variant like "1wk"; it must normalize to weekly.
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "1wk"); len(urls) != 1 {
		t.Errorf("1wk should normalize to weekly and match, got %v", urls)
	}
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "1d"); len(urls) != 0 {
		t.Errorf("1d (daily) should not match a weekly-only channel, got %v", urls)
	}
}

func TestTickerChannelResolver_EmptyTimeframesMatchesAll(t *testing.T) {
	// Legacy entry with no timeframes field: matches every timeframe.
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("W1", true, "AAPL"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	for _, tf := range []string{"hourly", "daily", "weekly", "monthly"} {
		if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", tf); len(urls) != 1 {
			t.Errorf("legacy channel should match %s, got %v", tf, urls)
		}
	}
}

// tickerEntryPairs builds an enabled entry carrying only pairs (no single tickers).
func tickerEntryPairs(webhook string, pairs ...string) map[string]interface{} {
	return map[string]interface{}{
		"webhook_url":  webhook,
		"channel_name": "#test",
		"enabled":      true,
		"pairs":        pairs,
	}
}

func TestTickerChannelResolver_PairMatch(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"pairch": tickerEntryPairs("WP", "AAPL/MSFT"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	// Exact pair matches (ticker arg is the ratio numerator).
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "AAPL/MSFT", "daily"); len(urls) != 1 || urls[0] != "WP" {
		t.Errorf("exact pair should match, got %v", urls)
	}
	// Reversed pair matches (order-insensitive).
	if urls, _ := r.ResolveWebhooks(context.Background(), "MSFT", "MSFT/AAPL", "daily"); len(urls) != 1 || urls[0] != "WP" {
		t.Errorf("reversed pair should match order-insensitively, got %v", urls)
	}
	// Lowercase pair normalizes.
	if urls, _ := r.ResolveWebhooks(context.Background(), "aapl", "aapl/msft", "daily"); len(urls) != 1 {
		t.Errorf("lowercase pair should normalize and match, got %v", urls)
	}
}

func TestTickerChannelResolver_PairNoMatchOnNonRatio(t *testing.T) {
	// A pair-only channel must not fire for a non-ratio alert (pair=""), even when
	// the alert's ticker equals one leg of the pair.
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"pairch": tickerEntryPairs("WP", "AAPL/MSFT"),
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily"); len(urls) != 0 {
		t.Errorf("pair-only channel should not match a single-ticker alert, got %v", urls)
	}
	// A different pair must not match.
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "AAPL/GOOG", "daily"); len(urls) != 0 {
		t.Errorf("non-listed pair should not match, got %v", urls)
	}
}

func TestTickerChannelResolver_PairTimeframeFiltered(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"pairch": map[string]interface{}{
				"webhook_url": "WP",
				"enabled":     true,
				"pairs":       []string{"AAPL/MSFT"},
				"timeframes":  []string{"weekly"},
			},
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "AAPL/MSFT", "weekly"); len(urls) != 1 {
		t.Errorf("weekly pair alert should match, got %v", urls)
	}
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "AAPL/MSFT", "daily"); len(urls) != 0 {
		t.Errorf("daily pair alert should be filtered out, got %v", urls)
	}
}

func TestTickerChannelResolver_TickersAndPairsCoexist(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": map[string]interface{}{
				"webhook_url": "W1",
				"enabled":     true,
				"tickers":     []string{"AAPL"},
				"pairs":       []string{"AAPL/MSFT"},
			},
		},
	}
	r := newTestTickerResolver(fake, time.Hour)

	// Single-ticker alert matches via the ticker list.
	if urls, _ := r.ResolveWebhooks(context.Background(), "AAPL", "", "daily"); len(urls) != 1 {
		t.Errorf("single ticker should match, got %v", urls)
	}
	// Ratio alert matches via the pair list.
	if urls, _ := r.ResolveWebhooks(context.Background(), "MSFT", "MSFT/AAPL", "daily"); len(urls) != 1 {
		t.Errorf("pair should match, got %v", urls)
	}
}

func TestTickerChannelResolver_CacheTTL(t *testing.T) {
	fake := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("W1", true, "AAPL"),
		},
	}
	// Long TTL: second call must be served from cache (no extra load).
	r := newTestTickerResolver(fake, time.Hour)

	_, _ = r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	_, _ = r.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if fake.loadCount != 1 {
		t.Errorf("expected 1 load with long TTL, got %d", fake.loadCount)
	}

	// Zero TTL: every call reloads.
	fake2 := &fakeTickerChannelQueries{
		payload: map[string]interface{}{
			"ch": tickerEntry("W1", true, "AAPL"),
		},
	}
	r2 := newTestTickerResolver(fake2, 0)
	_, _ = r2.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	_, _ = r2.ResolveWebhooks(context.Background(), "AAPL", "", "daily")
	if fake2.loadCount != 2 {
		t.Errorf("expected 2 loads with zero TTL, got %d", fake2.loadCount)
	}
}
