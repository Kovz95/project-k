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
			want: []string{chPairs, chWatch, chPair, chPort, chAll, chTech},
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
			want: []string{chGeneral, chRSI, chPrice, chMTF, chPort, chAll},
		},
		{
			name: "hourly: ticker rule filtered out, hourly-only rule in",
			n:    Notification{Ticker: "AAPL", Timeframe: "hourly", Economy: "Technology"},
			want: []string{chPort, chAll, chHourly, chTech},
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
