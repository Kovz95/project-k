package discord

import (
	"sync"
	"testing"
)

func testRouter() *Router {
	return &Router{
		metadata: map[string]stockMeta{
			"AAPL": {Economy: "Technology", AssetType: "Stock", Name: "Apple"},
		},
		config: routerConfig{
			EnableIndustryRouting: true,
			DefaultChannel:        "General",
			ChannelMappings: map[string]channelMapping{
				"Technology": {WebhookURL: "https://x/tech", ChannelName: "tech"},
				"General":    {WebhookURL: "https://x/general", ChannelName: "general"},
			},
		},
	}
}

func TestRouterRouting(t *testing.T) {
	r := testRouter()
	// Known economy -> economy channel.
	if got := r.ResolveWebhookURL("AAPL", "daily", "NASDAQ", false); got != "https://x/tech" {
		t.Errorf("AAPL -> %q, want https://x/tech", got)
	}
	// Unknown ticker (no economy) -> default channel.
	if got := r.ResolveWebhookURL("ZZZZ", "daily", "NASDAQ", false); got != "https://x/general" {
		t.Errorf("ZZZZ (no economy) -> %q, want https://x/general (default)", got)
	}
}

// TestRouterConcurrentResolveAndReload runs ResolveWebhookURL and the public
// readers concurrently with config/metadata swaps. Run with -race to verify the
// locking (no data races between routing and the background reloader).
func TestRouterConcurrentResolveAndReload(t *testing.T) {
	r := testRouter()
	var wg sync.WaitGroup

	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 2000; j++ {
				_ = r.ResolveWebhookURL("AAPL", "daily", "NASDAQ", false)
				_ = r.GetEconomy("AAPL")
				_ = r.GetISIN("AAPL")
				_ = r.GetName("AAPL")
				_ = r.MetadataMap()
			}
		}()
	}
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 2000; j++ {
				r.mu.Lock()
				r.metadata = map[string]stockMeta{"AAPL": {Economy: "Technology", AssetType: "Stock"}}
				r.config.DefaultChannel = "General"
				r.mu.Unlock()
			}
		}()
	}
	wg.Wait()
}

// TestChooseRouteMatchesRouter pins ChooseRoute (the in-app inbox's economy
// routing) to ResolveWebhookURL: for every combination of configured channels,
// ticker kind and ratio flag, both must pick the same channel.
func TestChooseRouteMatchesRouter(t *testing.T) {
	keys := []string{RouteKeyPairs, RouteKeyETFs, "Technology", RouteKeyDefault}
	tickers := []string{
		"AAPL", // economy Technology
		"SPY",  // ETF, economy Finance (never configured)
		"JPM",  // economy Finance (never configured)
		"ZZZZ", // no metadata
	}
	for mask := 0; mask < 1<<len(keys); mask++ {
		configured := map[string]bool{}
		mappings := map[string]channelMapping{}
		for i, k := range keys {
			if mask&(1<<i) != 0 {
				configured[k] = true
				mappings[k] = channelMapping{WebhookURL: "https://x/" + k, ChannelName: k}
			}
		}
		r := &Router{
			metadata: map[string]stockMeta{
				"AAPL": {Economy: "Technology", AssetType: "Stock"},
				"SPY":  {Economy: "Finance", AssetType: "ETF"},
				"JPM":  {Economy: "Finance", AssetType: "Stock"},
			},
			config: routerConfig{
				EnableIndustryRouting: true,
				DefaultChannel:        RouteKeyDefault,
				ChannelMappings:       mappings,
			},
		}
		has := func(k string) bool { return configured[k] }
		for _, ticker := range tickers {
			for _, isRatio := range []bool{false, true} {
				want := r.ResolveWebhookURL(ticker, "daily", "NYSE", isRatio)
				key := ChooseRoute(isRatio, r.IsETF(ticker), r.GetEconomy(ticker), has)
				got := ""
				if key != "" {
					got = "https://x/" + key
				}
				if got != want {
					t.Errorf("configured=%v ticker=%s ratio=%v: ChooseRoute -> %q (%q), router -> %q",
						configured, ticker, isRatio, key, got, want)
				}
			}
		}
	}
}
