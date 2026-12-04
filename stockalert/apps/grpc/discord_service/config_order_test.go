package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
)

// The channel list used to follow map iteration order, so it changed from one
// request to the next and the Discord page's cards reshuffled on every load.
func TestBuildConfigResponse_SortedByName(t *testing.T) {
	mapping := map[string]ChannelEntry{}
	for i := 0; i < 20; i++ {
		mapping[fmt.Sprintf("Economy%02d", 19-i)] = ChannelEntry{WebhookURL: "https://discord.com/api/webhooks/1/x"}
	}
	mapping["General"] = ChannelEntry{}
	cfg := &DiscordChannelsConfig{}

	var first []string
	for run := 0; run < 5; run++ {
		res := buildConfigResponse(cfg, mapping)
		var names []string
		for _, ch := range res.GetChannels() {
			names = append(names, ch.GetName())
		}
		if !slices.IsSorted(names) {
			t.Fatalf("run %d: channels not sorted: %v", run, names)
		}
		if run == 0 {
			first = names
		} else if !slices.Equal(first, names) {
			t.Fatalf("run %d: order changed: %v vs %v", run, names, first)
		}
		if res.GetTotalCount() != 21 || res.GetConfiguredCount() != 20 {
			t.Fatalf("counts = %d/%d, want 20/21", res.GetConfiguredCount(), res.GetTotalCount())
		}
	}
}

// A timeframe with no mapping yet lists nothing (the hourly handler used to
// substitute an empty map; ranging over a nil map is the same).
func TestBuildConfigResponse_NilMapping(t *testing.T) {
	res := buildConfigResponse(&DiscordChannelsConfig{}, nil)
	if len(res.GetChannels()) != 0 || res.GetTotalCount() != 0 {
		t.Fatalf("got %d channels, want none", len(res.GetChannels()))
	}
}

// The custom and ticker channel lists had the same map-order problem.
func TestChannelLists_SortedByName(t *testing.T) {
	raw := map[string]json.RawMessage{}
	for i := 0; i < 20; i++ {
		raw[fmt.Sprintf("Channel %02d", 19-i)] = json.RawMessage(`{"enabled":true}`)
	}
	for run := 0; run < 5; run++ {
		var custom, ticker []string
		for _, ch := range customChannelList(raw) {
			custom = append(custom, ch.GetName())
		}
		for _, ch := range tickerChannelList(raw) {
			ticker = append(ticker, ch.GetName())
		}
		if len(custom) != 20 || !slices.IsSorted(custom) {
			t.Fatalf("run %d: custom channels not sorted: %v", run, custom)
		}
		if len(ticker) != 20 || !slices.IsSorted(ticker) {
			t.Fatalf("run %d: ticker channels not sorted: %v", run, ticker)
		}
	}
}
