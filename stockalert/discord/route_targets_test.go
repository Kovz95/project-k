package discord

import (
	"encoding/json"
	"testing"
)

// TestRouteTargetsMatchRouter pins the import of economy routing into in-app
// channels to Discord: for every config, ticker, ratio flag and timeframe,
// ChooseRoute over RouteTargets' keys lands on the webhook ResolveWebhookURL
// returns.
func TestRouteTargetsMatchRouter(t *testing.T) {
	keys := []string{RouteKeyPairs, RouteKeyETFs, "Technology", "Finance", RouteKeyDefault}
	// Per key: 0 absent, 1 base only, 2 daily only, 3 base + daily (different
	// webhooks), 4 placeholder webhook in base, 5 daily entry with no webhook
	// (listed, so an economy is "in the daily mapping") + base webhook.
	const states = 6
	tickers := []string{"AAPL", "SPY", "JPM", "ZZZZ", "MSFT"}
	meta := map[string]stockMeta{
		"AAPL":    {Economy: "Technology", AssetType: "Stock"},
		"SPY":     {Economy: "Finance", AssetType: "ETF"},
		"JPM":     {Economy: "Finance", AssetType: "Stock"},
		"MSFT-US": {Economy: "Technology", AssetType: "Stock"}, // found via the -US suffix
	}

	total := 1
	for range keys {
		total *= states
	}
	checked := 0
	for combo := 0; combo < total; combo++ {
		base := map[string]channelMapping{}
		daily := map[string]channelMapping{}
		c := combo
		for _, k := range keys {
			switch c % states {
			case 1:
				base[k] = channelMapping{WebhookURL: "https://x/base/" + k, ChannelName: k}
			case 2:
				daily[k] = channelMapping{WebhookURL: "https://x/daily/" + k, ChannelName: k + "-daily"}
			case 3:
				base[k] = channelMapping{WebhookURL: "https://x/base/" + k, ChannelName: k}
				daily[k] = channelMapping{WebhookURL: "https://x/daily/" + k, ChannelName: k + "-daily"}
			case 4:
				base[k] = channelMapping{WebhookURL: "YOUR_WEBHOOK_URL", ChannelName: k}
			case 5:
				base[k] = channelMapping{WebhookURL: "https://x/base/" + k, ChannelName: k}
				daily[k] = channelMapping{ChannelName: k + "-daily"}
			}
			c /= states
		}
		for _, industry := range []bool{true, false} {
			for _, def := range []string{RouteKeyDefault, "Technology"} {
				doc := map[string]any{
					"enable_industry_routing": industry,
					"default_channel":         def,
					"channel_mappings":        base,
				}
				if len(daily) > 0 {
					doc["channel_mappings_daily"] = daily
				}
				payload, err := json.Marshal(doc)
				if err != nil {
					t.Fatal(err)
				}
				cfg, err := parseRouterConfig(payload)
				if err != nil {
					t.Fatal(err)
				}
				r := &Router{metadata: meta, config: cfg}
				targets, err := RouteTargets(payload)
				if err != nil {
					t.Fatal(err)
				}
				for _, tf := range []string{"hourly", "daily", "weekly", "monthly"} {
					byKey := targets[tf]
					has := func(k string) bool { _, ok := byKey[k]; return ok }
					for _, ticker := range tickers {
						for _, isRatio := range []bool{false, true} {
							want := r.ResolveWebhookURL(ticker, tf, "NYSE", isRatio)
							key := ChooseRoute(isRatio, r.IsETF(ticker), r.GetEconomy(ticker), has)
							got := byKey[key].WebhookURL
							if got != want {
								t.Fatalf("base=%v daily=%v industry=%v default=%s tf=%s ticker=%s ratio=%v: ChooseRoute -> %q (%q), router -> %q",
									base, daily, industry, def, tf, ticker, isRatio, key, got, want)
							}
							checked++
						}
					}
				}
			}
		}
	}
	if checked == 0 {
		t.Fatal("no cases checked")
	}
	t.Logf("%d cases", checked)
}

func TestRouteTargetsNames(t *testing.T) {
	payload := []byte(`{
		"enable_industry_routing": true,
		"default_channel": "General",
		"channel_mappings": {
			"Technology": {"webhook_url": "https://x/tech", "channel_name": "#tech", "description": "Tech stocks"},
			"General": {"webhook_url": "https://x/gen", "channel_name": "#general"},
			"Futures": {"webhook_url": "https://x/fut", "channel_name": "#futures"},
			"Failed_Price_Updates": {"webhook_url": "https://x/fail", "channel_name": "#fail"}
		},
		"channel_mappings_weekly": {
			"Technology": {"webhook_url": "https://x/tech-wk", "channel_name": "#tech-weekly"}
		}
	}`)
	targets, err := RouteTargets(payload)
	if err != nil {
		t.Fatal(err)
	}
	if got := targets["daily"]["Technology"]; got.ChannelName != "#tech-daily" || got.WebhookURL != "https://x/tech" {
		t.Errorf("daily Technology = %+v, want the inherited #tech-daily on the base webhook", got)
	}
	if got := targets["weekly"]["Technology"]; got.ChannelName != "#tech-weekly" || got.ConfigKey != "Technology" {
		t.Errorf("weekly Technology = %+v", got)
	}
	if got := targets["weekly"][RouteKeyDefault]; got.WebhookURL != "https://x/gen" {
		t.Errorf("weekly General = %+v, want the base fallback", got)
	}
	for _, tf := range []string{"hourly", "daily", "weekly", "monthly"} {
		if _, ok := targets[tf]["Futures"]; ok {
			t.Errorf("%s: Futures is a status channel, not a route", tf)
		}
		if _, ok := targets[tf]["Failed_Price_Updates"]; ok {
			t.Errorf("%s: Failed_Price_Updates is a status channel, not a route", tf)
		}
	}
	if _, err := RouteTargets([]byte(`not json`)); err == nil {
		t.Error("bad JSON: want an error")
	}
}
