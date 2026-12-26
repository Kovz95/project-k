package inbox

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"stockalert/discord"
)

func TestScreenChannels(t *testing.T) {
	rules := []ScreenRule{
		{ChannelID: "all"},
		{ChannelID: "slope", ScreenID: "3"},
		{ChannelID: "all", ScreenID: "3"}, // a second rule of the same channel
		{ChannelID: "other", ScreenID: "30"},
	}
	for _, tc := range []struct {
		id   int64
		want []string
	}{
		{3, []string{"all", "slope"}},
		{30, []string{"all", "other"}},
		{7, []string{"all"}},
	} {
		if got := ScreenChannels(rules, tc.id); !slices.Equal(got, tc.want) {
			t.Errorf("screen %d: got %v, want %v", tc.id, got, tc.want)
		}
	}
	if got := ScreenChannels([]ScreenRule{{ChannelID: "slope", ScreenID: "3"}}, 4); len(got) != 0 {
		t.Errorf("a rule for another screen took the result: %v", got)
	}
}

// A screen rule must never catch a triggered alert, nor an alert rule be
// changed by one sitting beside it.
func TestScreenRulesLeaveAlertRoutingAlone(t *testing.T) {
	n := FromAlertInfo(discord.AlertInfo{Ticker: "PLD", Timeframe: "1d", Conditions: []string{"rsi(14)[-1] < 30"}}, Meta{Source: SourceScheduler})
	r := NewRouting(nil, []Rule{
		{ChannelID: "screens", Kind: RuleScreen},
		{ChannelID: "one", Kind: RuleScreen, Value: "3"},
		{ChannelID: "pld", Kind: RuleTicker, Value: "PLD"},
	}, nil)
	if got := r.Resolve(n); !slices.Equal(got, []string{"pld"}) {
		t.Errorf("got %v, want only the ticker rule's channel", got)
	}
}

// The feed's ticker search reads subjects out of this JSON by name
// (inbox_queries.sql), so the key must stay "subjects".
func TestScreenResultJSON(t *testing.T) {
	in := ScreenResult{
		ScreenID: 3, RunID: 512, Name: "My slopes", Kind: "MA Slope", Route: "/ma-slope", NewCount: 2,
		Hits:     []ScreenHit{{Subject: "PLD", Label: "▲ flip", Direction: 1, Date: "2026-12-11", Detail: "EMA 50"}, {Subject: "O/ADC"}},
		Subjects: []string{"PLD", "O/ADC"},
		RanAt:    time.Date(2026, 12, 11, 22, 47, 3, 0, time.UTC), DataDate: "2026-12-11",
	}
	b, err := json.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	if err := json.Unmarshal(b, &raw); err != nil {
		t.Fatal(err)
	}
	if s, ok := raw["subjects"].([]any); !ok || len(s) != 2 || s[0] != "PLD" {
		t.Errorf("subjects = %v", raw["subjects"])
	}
	var out ScreenResult
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	if out.Hits[0] != in.Hits[0] || !out.RanAt.Equal(in.RanAt) || out.NewCount != 2 {
		t.Errorf("round trip: %+v", out)
	}
}
