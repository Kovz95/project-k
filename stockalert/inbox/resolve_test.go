package inbox

import (
	"reflect"
	"testing"
)

// Channel ids used across the routing tests.
const (
	chTech    = "tech"
	chGeneral = "general"
	chPairs   = "pairs"
	chETFs    = "etfs"
	chRSI     = "rsi"
	chPrice   = "price"
	chMTF     = "mtf"
	chWatch   = "watch"
	chPair    = "pair"
	chPort    = "port"
	chAll     = "all"
	chHourly  = "hourly-only"
)

func testRouting() *Routing {
	routes := []Route{
		{Key: "Technology", Timeframe: "daily", ChannelID: chTech},
		{Key: "Technology", Timeframe: "1wk", ChannelID: chTech}, // spelling normalized
		{Key: "General", Timeframe: "daily", ChannelID: chGeneral},
		{Key: "Pairs", Timeframe: "daily", ChannelID: chPairs},
		{Key: "ETFs", Timeframe: "daily", ChannelID: chETFs},
	}
	rules := []Rule{
		{ChannelID: chRSI, Kind: RuleCondition, Value: "rsi(14)[-1] < 30"},
		{ChannelID: chPrice, Kind: RuleCondition, Value: "price_level"},
		{ChannelID: chMTF, Kind: RuleCondition, Value: "multi_timeframe"},
		{ChannelID: chWatch, Kind: RuleTicker, Value: "aapl", Timeframes: []string{"daily", "weekly"}},
		{ChannelID: chPair, Kind: RulePair, Value: "MSFT/AAPL"},
		{ChannelID: chPort, Kind: RulePortfolio, Value: "p1"},
		{ChannelID: chAll, Kind: RuleAll},
		{ChannelID: chHourly, Kind: RuleAll, Timeframes: []string{"1h"}},
		{ChannelID: chTech, Kind: RuleTicker, Value: "AAPL"}, // same channel as the route: delivered once
	}
	return NewRouting(routes, rules, map[string][]string{"p1": {"aapl", "JPM"}})
}

// TestResolve: the routed channel comes first, then rule matches by kind
// (tickers, pairs, portfolios, conditions, all), then value, then channel id.
func TestResolve(t *testing.T) {
	r := testRouting()
	cases := []struct {
		name string
		n    Notification
		want []string
	}{
		{
			name: "economy route, ticker rules, portfolio, all; route channel only once",
			n:    Notification{Ticker: "AAPL", Timeframe: "daily", Economy: "Technology", RawConditions: []string{"close > sma(50)"}},
			want: []string{chTech, chWatch, chPort, chAll},
		},
		{
			name: "economy without a route falls back to General",
			n:    Notification{Ticker: "XOM", Timeframe: "daily", Economy: "Energy"},
			want: []string{chGeneral, chAll},
		},
		{
			name: "no General route on this timeframe: nothing routed",
			n:    Notification{Ticker: "XOM", Timeframe: "monthly", Economy: "Energy"},
			want: []string{chAll},
		},
		{
			name: "weekly route spelled 1wk; ticker rule admits weekly",
			n:    Notification{Ticker: "AAPL", Timeframe: "1wk", Economy: "Technology"},
			want: []string{chTech, chWatch, chPort, chAll},
		},
		{
			name: "ratio alert goes to Pairs; pair rule matches either order",
			n:    Notification{Ticker: "AAPL", Pair: "AAPL/MSFT", IsRatio: true, Timeframe: "daily", Economy: "Technology"},
			want: []string{chPairs, chTech, chWatch, chPair, chPort, chAll},
		},
		{
			name: "ETF goes to ETFs",
			n:    Notification{Ticker: "SPY", IsETF: true, Timeframe: "daily", Economy: "Finance"},
			want: []string{chETFs, chAll},
		},
		{
			name: "condition rules: exact (normalized), price_level, multi_timeframe",
			n: Notification{Ticker: "JPM", Timeframe: "daily", Economy: "Finance", RawConditions: []string{
				"RSI(14)[-1]<30", "Close[-1] > 150", "[1wk] close > sma(20)",
			}},
			want: []string{chGeneral, chPort, chMTF, chPrice, chRSI, chAll},
		},
		{
			name: "hourly: ticker rule filtered out, hourly-only rule in",
			n:    Notification{Ticker: "AAPL", Timeframe: "hourly", Economy: "Technology"},
			want: []string{chTech, chPort, chAll, chHourly},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := r.Resolve(tc.n); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("Resolve = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestResolveEmptyRouting(t *testing.T) {
	r := NewRouting(nil, nil, nil)
	if got := r.Resolve(Notification{Ticker: "AAPL", Timeframe: "daily", Economy: "Technology"}); len(got) != 0 {
		t.Errorf("empty routing resolved to %v, want nothing", got)
	}
}

func TestNewRoutingSkipsUnusableRules(t *testing.T) {
	r := NewRouting(nil, []Rule{
		{ChannelID: "a", Kind: RuleCondition, Value: "  "},
		{ChannelID: "b", Kind: RuleTicker, Value: ""},
		{ChannelID: "c", Kind: RulePair, Value: "AAPL"}, // not a pair
		{ChannelID: "d", Kind: "bogus", Value: "x"},
	}, nil)
	if len(r.rules) != 0 {
		t.Errorf("kept %d unusable rules, want 0", len(r.rules))
	}
}

func TestHasPortfolioRules(t *testing.T) {
	if HasPortfolioRules([]Rule{{Kind: RuleTicker}}) {
		t.Error("ticker rule reported as portfolio rule")
	}
	if !HasPortfolioRules([]Rule{{Kind: RuleTicker}, {Kind: RulePortfolio}}) {
		t.Error("portfolio rule not reported")
	}
}

// TestExplainOrderIndependent: Explain lists every reason a channel matched,
// and neither its output nor Resolve's depends on the order rules arrive in
// (the routing query has no ORDER BY).
func TestExplainOrderIndependent(t *testing.T) {
	routes := []Route{{Key: "Technology", Timeframe: "weekly", ChannelID: "routed"}}
	rules := []Rule{
		{ChannelID: "watch", Kind: RuleCondition, Value: "price_level", Timeframes: []string{"weekly"}},
		{ChannelID: "watch", Kind: RulePair, Value: "bbb/aaa"},
		{ChannelID: "watch", Kind: RuleTicker, Value: "AAA", Timeframes: []string{"weekly"}},
		{ChannelID: "watch", Kind: RuleTicker, Value: "aaa", Timeframes: []string{"daily", "weekly"}}, // same reason twice
		{ChannelID: "everything", Kind: RuleAll},
		{ChannelID: "routed", Kind: RuleTicker, Value: "AAA"},
	}
	// A ratio alert with no Pairs or General route falls through to its
	// economy, as in Discord (ResolveWebhookURL moves on when Pairs has no
	// webhook and neither does the default channel).
	n := Notification{
		Ticker: "AAA", Pair: "AAA/BBB", IsRatio: true, Timeframe: "1wk", Economy: "Technology",
		RawConditions: []string{"close[-1] > 100"},
	}
	want := []Match{
		{ChannelID: "routed", Reasons: []string{"route: Technology (weekly)", "ticker: AAA"}},
		{ChannelID: "watch", Reasons: []string{"ticker: AAA", "pair: BBB/AAA", "condition: price_level"}},
		{ChannelID: "everything", Reasons: []string{"all alerts"}},
	}
	for i := 0; i < len(rules); i++ {
		rotated := append(append([]Rule{}, rules[i:]...), rules[:i]...)
		reversed := make([]Rule, len(rotated))
		for j := range rotated {
			reversed[len(rotated)-1-j] = rotated[j]
		}
		for _, in := range [][]Rule{rotated, reversed} {
			if got := NewRouting(routes, in, nil).Explain(n); !reflect.DeepEqual(got, want) {
				t.Fatalf("order %d: Explain = %+v\nwant %+v", i, got, want)
			}
		}
	}

	// Daily: no route, and the weekly-only rules drop out.
	n.Timeframe = "daily"
	want = []Match{
		{ChannelID: "routed", Reasons: []string{"ticker: AAA"}},
		{ChannelID: "watch", Reasons: []string{"ticker: AAA", "pair: BBB/AAA"}},
		{ChannelID: "everything", Reasons: []string{"all alerts"}},
	}
	if got := NewRouting(routes, rules, nil).Explain(n); !reflect.DeepEqual(got, want) {
		t.Fatalf("daily: Explain = %+v\nwant %+v", got, want)
	}
}
