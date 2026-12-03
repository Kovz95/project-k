package discord

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
)

// routingReloadInterval is how often the Router refreshes its config + stock
// metadata from the database, so changes (webhook edits in the UI, newly
// classified tickers) take effect without a worker restart.
const routingReloadInterval = 5 * time.Minute

// WebhookRouter resolves the Discord webhook URL for an alert and provides
// ticker metadata lookups. *Router satisfies this interface.
type WebhookRouter interface {
	ResolveWebhookURL(ticker, timeframe, exchange string, isRatio bool) string
	GetEconomy(ticker string) string
	GetISIN(ticker string) string
	GetName(ticker string) string
	IsETF(ticker string) bool
}

// Economy-routing keys that aren't economies.
const (
	RouteKeyPairs   = "Pairs"   // ratio alerts
	RouteKeyETFs    = "ETFs"    // tickers whose asset type is ETF
	RouteKeyDefault = "General" // fallback when nothing else is configured
)

// ChooseRoute picks the economy-routing key for an alert from the keys that
// are configured (has), in the order ResolveWebhookURL uses: Pairs for a ratio
// alert, ETFs for an ETF, then the ticker's economy. A preferred key that
// isn't configured falls back to the default key before the next one is
// tried, as ResolveWebhookURL's per-key fallback does. Returns "" when nothing
// applies. The in-app inbox routes with this; TestChooseRouteMatchesRouter
// keeps it in step with ResolveWebhookURL.
func ChooseRoute(isRatio, isETF bool, economy string, has func(key string) bool) string {
	var preferred []string
	if isRatio {
		preferred = append(preferred, RouteKeyPairs)
	}
	if isETF {
		preferred = append(preferred, RouteKeyETFs)
	}
	if economy != "" {
		preferred = append(preferred, economy)
	}
	for _, k := range preferred {
		if has(k) {
			return k
		}
		if has(RouteKeyDefault) {
			return RouteKeyDefault
		}
	}
	if has(RouteKeyDefault) {
		return RouteKeyDefault
	}
	return ""
}

// Router determines which Discord webhook URL to use for a given alert
// based on its economy classification, asset type (ETF), and timeframe.
//
// Configuration is loaded from the "discord_channels_config" app_documents row,
// which contains channel_mappings, channel_mappings_daily, channel_mappings_hourly,
// and channel_mappings_weekly entries.
type Router struct {
	queries *db.Queries

	mu       sync.RWMutex         // guards config + metadata (read by routing, swapped by reload)
	config   routerConfig         // protected by mu
	metadata map[string]stockMeta // symbol -> metadata; protected by mu

	reloadInterval time.Duration // 0 disables the background reloader (e.g. in tests)
}

type stockMeta struct {
	Name      string
	Economy   string
	AssetType string
	ISIN      string
	Exchange  string
	Country   string
}

// channelMapping holds the Discord webhook URL and display name for one channel.
type channelMapping struct {
	WebhookURL  string `json:"webhook_url"`
	ChannelName string `json:"channel_name"`
	Description string `json:"description"`
}

type routerConfig struct {
	EnableIndustryRouting  bool                      `json:"enable_industry_routing"`
	DefaultChannel         string                    `json:"default_channel"`
	LogRoutingDecisions    bool                      `json:"log_routing_decisions"`
	ChannelMappings        map[string]channelMapping `json:"channel_mappings"`
	ChannelMappingsDaily   map[string]channelMapping `json:"channel_mappings_daily"`
	ChannelMappingsWeekly  map[string]channelMapping `json:"channel_mappings_weekly"`
	ChannelMappingsMonthly map[string]channelMapping `json:"channel_mappings_monthly"`
	ChannelMappingsHourly  map[string]channelMapping `json:"channel_mappings_hourly"`
}

// NewRouter creates a Router, loading config from app_documents and stock
// metadata, and starts a background reloader that refreshes both every
// routingReloadInterval so config/metadata changes apply without a restart.
func NewRouter(ctx context.Context, queries *db.Queries) (*Router, error) {
	r := &Router{
		queries:        queries,
		metadata:       make(map[string]stockMeta),
		reloadInterval: routingReloadInterval,
	}

	cfg, err := r.fetchConfig(ctx)
	if err != nil {
		log.Printf("discord/routing: failed to load config, using defaults: %v", err)
		cfg = defaultConfig()
	}
	r.config = cfg

	if md, err := r.fetchMetadata(ctx); err != nil {
		log.Printf("discord/routing: failed to load metadata: %v", err)
	} else {
		r.metadata = md
	}

	if r.reloadInterval > 0 {
		go r.reloadLoop()
	}
	return r, nil
}

// reloadLoop periodically refreshes config + metadata until the process exits.
func (r *Router) reloadLoop() {
	t := time.NewTicker(r.reloadInterval)
	defer t.Stop()
	for range t.C {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		r.reload(ctx)
		cancel()
	}
}

// reload fetches fresh config + metadata OUTSIDE the lock (DB queries are slow),
// then swaps them in under a brief write lock. On a fetch error the existing
// data is kept rather than clobbered.
func (r *Router) reload(ctx context.Context) {
	cfg, cfgErr := r.fetchConfig(ctx)
	md, mdErr := r.fetchMetadata(ctx)

	r.mu.Lock()
	defer r.mu.Unlock()
	if cfgErr != nil {
		log.Printf("discord/routing: config reload failed, keeping existing: %v", cfgErr)
	} else {
		r.config = cfg
	}
	if mdErr != nil {
		log.Printf("discord/routing: metadata reload failed, keeping existing: %v", mdErr)
	} else {
		r.metadata = md
	}
}

// ResolveWebhookURL determines the webhook URL for a triggered alert.
// Returns empty string if no valid webhook is configured.
func (r *Router) ResolveWebhookURL(ticker, timeframe, exchange string, isRatio bool) string {
	// Hold a read lock for the whole resolution so config + metadata are a
	// consistent snapshot even if the background reloader swaps them. Internal
	// helpers (getEconomy/getChannelInfo/getMappingForTimeframe) assume the lock
	// is held and never lock themselves.
	r.mu.RLock()
	defer r.mu.RUnlock()

	if !r.config.EnableIndustryRouting {
		_, url := r.getChannelInfo(r.config.DefaultChannel, "")
		return url
	}

	normalizedTF := normalizeTimeframe(timeframe)

	// Ratio alerts go to Pairs channel
	if isRatio {
		_, url := r.getChannelInfo(RouteKeyPairs, normalizedTF)
		if url != "" {
			return url
		}
	}

	// Check if ETF
	if meta, ok := r.metadata[ticker]; ok {
		if strings.EqualFold(meta.AssetType, "ETF") {
			_, url := r.getChannelInfo(RouteKeyETFs, normalizedTF)
			if url != "" {
				return url
			}
		}
	}

	// Route by economy
	economy := r.getEconomy(ticker)
	if economy != "" {
		mapping := r.getMappingForTimeframe(normalizedTF)
		if _, ok := mapping[economy]; ok {
			_, url := r.getChannelInfo(economy, normalizedTF)
			if url != "" {
				return url
			}
		}
	}

	// Fallback to the default channel. This is where a ticker with no economy
	// (or an economy missing from the timeframe mapping) lands — the usual cause
	// of "why did this trigger go to #general?".
	name, url := r.getChannelInfo(r.config.DefaultChannel, normalizedTF)
	if r.config.LogRoutingDecisions {
		reason := "economy not in mapping"
		if economy == "" {
			reason = "ticker has no economy"
		}
		log.Printf("discord/routing: %s (%s) -> default channel %q [%s, economy=%q]",
			ticker, normalizedTF, name, reason, economy)
	}
	return url
}

// GetEconomy returns the RBICS economy classification for a ticker.
func (r *Router) GetEconomy(ticker string) string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.getEconomy(ticker)
}

// getEconomy is the unlocked implementation; callers must hold at least RLock.
func (r *Router) getEconomy(ticker string) string {
	if meta, ok := r.metadata[ticker]; ok && meta.Economy != "" {
		return meta.Economy
	}
	// Try with -US suffix
	if !strings.Contains(ticker, "-") {
		if meta, ok := r.metadata[ticker+"-US"]; ok && meta.Economy != "" {
			return meta.Economy
		}
	}
	return ""
}

// IsETF reports whether the ticker's asset type is ETF, the test
// ResolveWebhookURL uses to send it to the ETFs channel.
func (r *Router) IsETF(ticker string) bool {
	r.mu.RLock()
	defer r.mu.RUnlock()
	meta, ok := r.metadata[ticker]
	return ok && strings.EqualFold(meta.AssetType, "ETF")
}

// GetISIN returns the ISIN for a ticker from cached metadata.
func (r *Router) GetISIN(ticker string) string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if meta, ok := r.metadata[ticker]; ok {
		return meta.ISIN
	}
	if !strings.Contains(ticker, "-") {
		if meta, ok := r.metadata[ticker+"-US"]; ok {
			return meta.ISIN
		}
	}
	return ""
}

// GetName returns the company name for a ticker from cached metadata.
func (r *Router) GetName(ticker string) string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if meta, ok := r.metadata[ticker]; ok && meta.Name != "" {
		return meta.Name
	}
	// Try with -US suffix
	if !strings.Contains(ticker, "-") {
		if meta, ok := r.metadata[ticker+"-US"]; ok && meta.Name != "" {
			return meta.Name
		}
	}
	return ""
}

// GetMetadata returns the cached stock metadata for a ticker.
func (r *Router) GetMetadata(ticker string) (stockMeta, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	m, ok := r.metadata[ticker]
	return m, ok
}

// MetadataMap returns a copy of the metadata map (safe for the caller to read
// after the reloader swaps the internal map).
func (r *Router) MetadataMap() map[string]stockMeta {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make(map[string]stockMeta, len(r.metadata))
	for k, v := range r.metadata {
		out[k] = v
	}
	return out
}

// fetchConfig reads and parses the routing config from app_documents (no mutation).
func (r *Router) fetchConfig(ctx context.Context) (routerConfig, error) {
	doc, err := r.queries.GetAppDocument(ctx, "discord_channels_config")
	if err != nil {
		return routerConfig{}, err
	}
	return parseRouterConfig(doc.Payload)
}

// parseRouterConfig decodes a discord_channels_config document and fills the
// defaults the Router relies on.
func parseRouterConfig(payload []byte) (routerConfig, error) {
	var cfg routerConfig
	if err := json.Unmarshal(payload, &cfg); err != nil {
		return routerConfig{}, err
	}

	// Inherit base mappings into daily/weekly/hourly if not set
	if cfg.ChannelMappingsDaily == nil {
		cfg.ChannelMappingsDaily = inheritMappings(cfg.ChannelMappings, "daily")
	}
	if cfg.ChannelMappingsWeekly == nil {
		cfg.ChannelMappingsWeekly = inheritMappings(cfg.ChannelMappings, "weekly")
	}
	if cfg.ChannelMappingsMonthly == nil {
		cfg.ChannelMappingsMonthly = inheritMappings(cfg.ChannelMappings, "monthly")
	}
	if cfg.ChannelMappingsHourly == nil {
		cfg.ChannelMappingsHourly = inheritMappings(cfg.ChannelMappings, "hourly")
	}
	if cfg.DefaultChannel == "" {
		cfg.DefaultChannel = "General"
	}

	return cfg, nil
}

// fetchMetadata loads stock metadata into a FRESH map (no mutation), so a reload
// drops tickers that no longer exist instead of accumulating stale entries.
func (r *Router) fetchMetadata(ctx context.Context) (map[string]stockMeta, error) {
	rows, err := r.queries.ListStockMetadataForAlerts(ctx)
	if err != nil {
		return nil, err
	}

	md := make(map[string]stockMeta, len(rows))
	for _, row := range rows {
		md[row.Symbol] = stockMeta{
			Name:      textVal(row.Name),
			Economy:   textVal(row.RbicsEconomy),
			AssetType: textVal(row.AssetType),
			ISIN:      textVal(row.Isin),
			Exchange:  textVal(row.Exchange),
			Country:   textVal(row.Country),
		}
	}

	log.Printf("discord/routing: loaded %d stock metadata entries", len(md))
	return md, nil
}

func (r *Router) getMappingForTimeframe(normalizedTF string) map[string]channelMapping {
	switch normalizedTF {
	case "daily":
		if len(r.config.ChannelMappingsDaily) > 0 {
			return r.config.ChannelMappingsDaily
		}
	case "weekly":
		if len(r.config.ChannelMappingsWeekly) > 0 {
			return r.config.ChannelMappingsWeekly
		}
	case "monthly":
		if len(r.config.ChannelMappingsMonthly) > 0 {
			return r.config.ChannelMappingsMonthly
		}
	case "hourly":
		if len(r.config.ChannelMappingsHourly) > 0 {
			return r.config.ChannelMappingsHourly
		}
	}
	return r.config.ChannelMappings
}

func (r *Router) getChannelInfo(channelName, normalizedTF string) (string, string) {
	mapping := r.getMappingForTimeframe(normalizedTF)

	if info, ok := mapping[channelName]; ok {
		if info.WebhookURL != "" && !strings.Contains(info.WebhookURL, "YOUR_") {
			return info.ChannelName, info.WebhookURL
		}
	}

	// Fallback to base mapping
	if info, ok := r.config.ChannelMappings[channelName]; ok {
		if info.WebhookURL != "" && !strings.Contains(info.WebhookURL, "YOUR_") {
			return info.ChannelName, info.WebhookURL
		}
	}

	// Ultimate fallback to default channel in base mapping
	if channelName != r.config.DefaultChannel {
		return r.getChannelInfo(r.config.DefaultChannel, normalizedTF)
	}

	return "#general-alerts", ""
}

// RouteTarget is the Discord channel a route key's alerts go to on one
// timeframe.
type RouteTarget struct {
	ConfigKey   string // the key in the config's channel mappings (the default channel's own key for RouteKeyDefault)
	ChannelName string
	Description string
	WebhookURL  string
}

// routeKeysNotRouted are mapping keys ResolveWebhookURL never chooses as an
// economy: the special channels, and channels used only for status pings.
var routeKeysNotRouted = map[string]bool{
	RouteKeyPairs: true, RouteKeyETFs: true, RouteKeyDefault: true,
	"Futures": true, "Failed_Price_Updates": true,
}

// RouteTargets reads a discord_channels_config document and returns, per
// timeframe (hourly, daily, weekly, monthly), every route key Discord sends
// to a webhook of its own: economies the timeframe's mapping lists, ETFs,
// Pairs, and RouteKeyDefault for the configured default channel. With these
// keys as the configured set, ChooseRoute picks the same channel
// ResolveWebhookURL does (TestRouteTargetsMatchRouter), which is how in-app
// channels are imported from Discord.
func RouteTargets(payload []byte) (map[string]map[string]RouteTarget, error) {
	cfg, err := parseRouterConfig(payload)
	if err != nil {
		return nil, err
	}
	r := &Router{config: cfg}
	valid := func(url string) bool { return url != "" && !strings.Contains(url, "YOUR_") }
	// own mirrors getChannelInfo without its fall-through to the default
	// channel: the key's webhook on tf, else its base-mapping webhook.
	own := func(key, tf string) (RouteTarget, bool) {
		if info, ok := r.getMappingForTimeframe(tf)[key]; ok && valid(info.WebhookURL) {
			return RouteTarget{key, info.ChannelName, info.Description, info.WebhookURL}, true
		}
		if info, ok := cfg.ChannelMappings[key]; ok && valid(info.WebhookURL) {
			return RouteTarget{key, info.ChannelName, info.Description, info.WebhookURL}, true
		}
		return RouteTarget{}, false
	}

	out := make(map[string]map[string]RouteTarget, 4)
	for _, tf := range []string{"hourly", "daily", "weekly", "monthly"} {
		keys := make(map[string]RouteTarget)
		out[tf] = keys
		if !cfg.EnableIndustryRouting {
			// Everything goes to the default channel, resolved on the base
			// mapping whatever the timeframe.
			if t, ok := own(cfg.DefaultChannel, ""); ok {
				keys[RouteKeyDefault] = t
			}
			continue
		}
		if t, ok := own(cfg.DefaultChannel, tf); ok {
			keys[RouteKeyDefault] = t
		}
		for _, k := range []string{RouteKeyPairs, RouteKeyETFs} {
			if k == cfg.DefaultChannel {
				continue
			}
			if t, ok := own(k, tf); ok {
				keys[k] = t
			}
		}
		for k := range r.getMappingForTimeframe(tf) {
			if routeKeysNotRouted[k] || k == cfg.DefaultChannel {
				continue
			}
			if t, ok := own(k, tf); ok {
				keys[k] = t
			}
		}
	}
	return out, nil
}

func defaultConfig() routerConfig {
	return routerConfig{
		DefaultChannel:        "General",
		EnableIndustryRouting: false,
		ChannelMappings: map[string]channelMapping{
			"General": {
				ChannelName: "#general-alerts",
				Description: "General alerts and fallback",
			},
		},
	}
}

func inheritMappings(base map[string]channelMapping, suffix string) map[string]channelMapping {
	if len(base) == 0 {
		return nil
	}
	out := make(map[string]channelMapping, len(base))
	for key, val := range base {
		out[key] = channelMapping{
			WebhookURL:  val.WebhookURL,
			ChannelName: val.ChannelName + "-" + suffix,
			Description: val.Description,
		}
	}
	return out
}

// NormalizeTimeframe maps a timeframe spelling ("1d", "1wk", "hourly", …) to
// hourly, daily, weekly or monthly. Anything unrecognised counts as daily.
func NormalizeTimeframe(tf string) string { return normalizeTimeframe(tf) }

func normalizeTimeframe(tf string) string {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "1wk", "1w", "weekly", "week":
		return "weekly"
	case "1mo", "1m", "monthly", "month":
		return "monthly"
	case "1h", "1hr", "hourly", "hour":
		return "hourly"
	default:
		return "daily"
	}
}

func textVal(t pgtype.Text) string {
	if t.Valid {
		return t.String
	}
	return ""
}
