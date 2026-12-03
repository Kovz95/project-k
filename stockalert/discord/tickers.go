package discord

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	db "stockalert/database/generated"
)

// tickerChannelsDocKey is the app_documents key holding ticker-keyed channels.
const tickerChannelsDocKey = "ticker_discord_channels"

// TickerChannelQueriesDB is the minimal DB interface needed by TickerChannelResolver.
// *db.Queries satisfies it; tests can inject a fake.
type TickerChannelQueriesDB interface {
	GetAppDocument(ctx context.Context, documentKey string) (db.AppDocument, error)
}

// tickerChannelEntry is the JSON shape of a single entry in the ticker_discord_channels
// doc. Fields must match the gRPC handler's on-disk schema exactly.
type tickerChannelEntry struct {
	WebhookURL  string   `json:"webhook_url"`
	ChannelName string   `json:"channel_name"`
	Description string   `json:"description"`
	Tickers     []string `json:"tickers"`
	Enabled     bool     `json:"enabled"`
	Created     string   `json:"created"`
	// Timeframes whose alerts route to this channel (normalized: hourly/daily/
	// weekly/monthly). Empty/absent means all timeframes (legacy channels).
	Timeframes []string `json:"timeframes"`
	// Pairs routed to this channel, each "TICKER1/TICKER2". Matched
	// order-insensitively against ratio alerts.
	Pairs []string `json:"pairs"`
}

// PairKey is pairKey for other packages (the in-app inbox's pair rules).
func PairKey(pair string) string { return pairKey(pair) }

// pairKey normalizes a "T1/T2" pair to an order-insensitive uppercase key so
// AAPL/MSFT and MSFT/AAPL collide. Returns "" if the input is not two non-empty
// tickers separated by a single "/".
func pairKey(pair string) string {
	parts := strings.Split(pair, "/")
	if len(parts) != 2 {
		return ""
	}
	a := strings.ToUpper(strings.TrimSpace(parts[0]))
	b := strings.ToUpper(strings.TrimSpace(parts[1]))
	if a == "" || b == "" {
		return ""
	}
	if a > b {
		a, b = b, a
	}
	return a + "/" + b
}

// tickerRoute is a single cached routing target: a webhook plus the set of
// timeframes it accepts. A nil timeframes set means "all timeframes".
type tickerRoute struct {
	webhook    string
	timeframes map[string]bool // nil = all timeframes
}

// TickerChannelResolver resolves Discord webhook URLs for ticker-keyed channels that
// contain a given ticker. Results are cached in memory with a configurable TTL; a
// sync.Mutex serializes reloads. Mirrors PortfolioResolver, but keyed off a single
// app_documents JSON doc rather than the portfolio tables.
type TickerChannelResolver struct {
	queries  TickerChannelQueriesDB
	ttl      time.Duration
	logger   *slog.Logger
	mu       sync.Mutex
	loadedAt time.Time
	byTicker map[string][]tickerRoute // uppercase ticker -> routing targets
	byPair   map[string][]tickerRoute // order-insensitive pair key -> routing targets
}

// NewTickerChannelResolver creates a TickerChannelResolver backed by the given pool.
// The cache is populated lazily on the first ResolveWebhooks call.
func NewTickerChannelResolver(pool *pgxpool.Pool, ttl time.Duration, logger *slog.Logger) *TickerChannelResolver {
	return NewTickerChannelResolverFromQueries(db.New(pool), ttl, logger)
}

// NewTickerChannelResolverFromQueries creates a TickerChannelResolver using a custom
// query implementation. Useful for testing or dependency injection.
func NewTickerChannelResolverFromQueries(q TickerChannelQueriesDB, ttl time.Duration, logger *slog.Logger) *TickerChannelResolver {
	return &TickerChannelResolver{
		queries: q,
		ttl:     ttl,
		logger:  logger,
	}
}

// ResolveWebhooks returns the Discord webhook URLs for every enabled ticker channel
// that matches the alert AND whose timeframe filter admits the given timeframe. A
// channel matches when its ticker list contains ticker (uppercase-insensitive), or
// — for a ratio alert — when its pair list contains pair (order-insensitive). Pass
// pair as "TICKER1/TICKER2" for ratio alerts, or "" otherwise. Exchange suffixes
// (e.g. ".L") are preserved verbatim. A channel with no timeframe filter (legacy)
// matches every timeframe.
//
// Duplicates in the returned slice are allowed; the caller (onTriggered) deduplicates.
// Returns a partial list plus a non-nil error if the DB load failed; callers should
// log and continue with whatever URLs were returned.
func (r *TickerChannelResolver) ResolveWebhooks(ctx context.Context, ticker, pair, timeframe string) ([]string, error) {
	upper := strings.ToUpper(ticker)
	normTF := normalizeTimeframe(timeframe)

	r.mu.Lock()
	defer r.mu.Unlock()

	var loadErr error
	if r.loadedAt.IsZero() || time.Since(r.loadedAt) >= r.ttl {
		loadErr = r.loadLocked(ctx)
	}

	if r.byTicker == nil {
		return nil, loadErr
	}

	var out []string
	appendMatching := func(routes []tickerRoute) {
		for _, rt := range routes {
			if rt.timeframes == nil || rt.timeframes[normTF] {
				out = append(out, rt.webhook)
			}
		}
	}
	appendMatching(r.byTicker[upper])
	if pk := pairKey(pair); pk != "" {
		appendMatching(r.byPair[pk])
	}
	return out, loadErr
}

// loadLocked rebuilds the byTicker cache from the database. Must be called with mu held.
func (r *TickerChannelResolver) loadLocked(ctx context.Context) error {
	start := time.Now()

	doc, err := r.queries.GetAppDocument(ctx, tickerChannelsDocKey)
	if err != nil {
		if err == pgx.ErrNoRows {
			// Document does not exist yet — treat as empty, not an error.
			r.byTicker = map[string][]tickerRoute{}
			r.byPair = map[string][]tickerRoute{}
			r.loadedAt = time.Now()
			r.logger.Debug("ticker_channel_resolver: no document found")
			return nil
		}
		r.logger.Warn("ticker_channel_resolver: failed to load document",
			"error", err,
			"duration_ms", time.Since(start).Milliseconds(),
		)
		// Update loadedAt so we don't hammer the DB on every call during an outage.
		r.loadedAt = time.Now()
		return err
	}

	// The document is a JSON object keyed by channel name.
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(doc.Payload, &raw); err != nil {
		r.logger.Warn("ticker_channel_resolver: failed to parse document",
			"error", err,
			"duration_ms", time.Since(start).Milliseconds(),
		)
		r.loadedAt = time.Now()
		return err
	}

	byTicker := make(map[string][]tickerRoute)
	byPair := make(map[string][]tickerRoute)
	for _, entryBytes := range raw {
		var entry tickerChannelEntry
		if err := json.Unmarshal(entryBytes, &entry); err != nil {
			r.logger.Warn("ticker_channel_resolver: skipping unparseable entry", "error", err)
			continue
		}
		if !entry.Enabled || entry.WebhookURL == "" {
			continue
		}
		// Build the timeframe filter: nil (all) when the entry lists none (legacy),
		// otherwise the normalized set of enabled timeframes.
		var tfSet map[string]bool
		if len(entry.Timeframes) > 0 {
			tfSet = make(map[string]bool, len(entry.Timeframes))
			for _, tf := range entry.Timeframes {
				tfSet[normalizeTimeframe(tf)] = true
			}
		}
		route := tickerRoute{webhook: entry.WebhookURL, timeframes: tfSet}
		for _, t := range entry.Tickers {
			upper := strings.ToUpper(strings.TrimSpace(t))
			if upper == "" {
				continue
			}
			byTicker[upper] = append(byTicker[upper], route)
		}
		for _, p := range entry.Pairs {
			if pk := pairKey(p); pk != "" {
				byPair[pk] = append(byPair[pk], route)
			}
		}
	}

	r.byTicker = byTicker
	r.byPair = byPair
	r.loadedAt = time.Now()
	r.logger.Debug("ticker_channel_resolver: loaded",
		"tickers", len(byTicker),
		"pairs", len(byPair),
		"duration_ms", time.Since(start).Milliseconds(),
	)
	return nil
}
