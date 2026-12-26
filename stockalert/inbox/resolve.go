package inbox

import (
	"sort"
	"strings"

	"stockalert/discord"
)

// Rule kinds (inbox_channel_rules.kind).
const (
	RuleCondition = "condition" // value: a condition string, or price_level / multi_timeframe
	RuleTicker    = "ticker"    // value: a ticker
	RulePair      = "pair"      // value: "T1/T2", matched order-insensitively
	RulePortfolio = "portfolio" // value: a portfolio id
	RuleAll       = "all"       // every alert
)

// Route is one economy-routing row: alerts whose route key is Key, on
// Timeframe, go to ChannelID.
type Route struct {
	Key       string
	Timeframe string
	ChannelID string
}

// Rule is one additive rule of a channel. Empty Timeframes means every
// timeframe.
type Rule struct {
	ChannelID  string
	Kind       string
	Value      string
	Timeframes []string
}

type compiledRule struct {
	channelID  string
	kind       string
	timeframes map[string]bool // nil = every timeframe
	cond       discord.CustomConditionMatcher
	value      string // uppercase ticker, pair key, or portfolio id
	display    string // the rule's value for Explain (tickers and pairs upper-cased)
}

// Match is one channel a notification lands in, and every reason why.
type Match struct {
	ChannelID string
	Reasons   []string // e.g. "route: Technology (daily)", "ticker: AAPL"
}

// ruleRank orders rule kinds for evaluation, so Resolve and Explain don't
// depend on the order the database returns rules in.
var ruleRank = map[string]int{RuleTicker: 0, RulePair: 1, RulePortfolio: 2, RuleCondition: 3, RuleAll: 4}

// Routing decides which channels a notification lands in. It mirrors Discord
// delivery: at most one economy-routed channel (discord.ChooseRoute), plus
// every channel with a matching additive rule. Build one per flush with
// NewRouting; it is read-only afterwards.
type Routing struct {
	routes     map[string]map[string]string // timeframe -> route key -> channel id
	rules      []compiledRule
	portfolios map[string]map[string]bool // portfolio id -> uppercase tickers
}

// NewRouting compiles routes and rules. portfolioTickers maps a portfolio id
// to its tickers and is only consulted by portfolio rules (nil is fine when
// there are none). Only enabled channels' routes and rules should be passed.
func NewRouting(routes []Route, rules []Rule, portfolioTickers map[string][]string) *Routing {
	r := &Routing{
		routes:     make(map[string]map[string]string),
		portfolios: make(map[string]map[string]bool, len(portfolioTickers)),
	}
	for _, rt := range routes {
		tf := discord.NormalizeTimeframe(rt.Timeframe)
		if r.routes[tf] == nil {
			r.routes[tf] = make(map[string]string)
		}
		r.routes[tf][rt.Key] = rt.ChannelID
	}
	for _, ru := range rules {
		cr := compiledRule{channelID: ru.ChannelID, kind: ru.Kind, display: strings.TrimSpace(ru.Value)}
		if len(ru.Timeframes) > 0 {
			cr.timeframes = make(map[string]bool, len(ru.Timeframes))
			for _, tf := range ru.Timeframes {
				cr.timeframes[discord.NormalizeTimeframe(tf)] = true
			}
		}
		switch ru.Kind {
		case RuleCondition:
			if strings.TrimSpace(ru.Value) == "" {
				continue
			}
			cr.cond = discord.NewCustomConditionMatcher(ru.Value)
		case RuleTicker:
			cr.value = strings.ToUpper(strings.TrimSpace(ru.Value))
			cr.display = cr.value
		case RulePair:
			cr.value = discord.PairKey(ru.Value)
			cr.display = strings.ToUpper(cr.display)
		case RulePortfolio:
			cr.value = strings.TrimSpace(ru.Value)
		case RuleAll:
		default:
			continue
		}
		if cr.kind != RuleAll && cr.kind != RuleCondition && cr.value == "" {
			continue
		}
		r.rules = append(r.rules, cr)
	}
	sort.SliceStable(r.rules, func(i, j int) bool {
		a, b := r.rules[i], r.rules[j]
		if ruleRank[a.kind] != ruleRank[b.kind] {
			return ruleRank[a.kind] < ruleRank[b.kind]
		}
		if la, lb := strings.ToLower(a.display), strings.ToLower(b.display); la != lb {
			return la < lb
		}
		return a.channelID < b.channelID
	})
	for id, tickers := range portfolioTickers {
		set := make(map[string]bool, len(tickers))
		for _, t := range tickers {
			set[strings.ToUpper(strings.TrimSpace(t))] = true
		}
		r.portfolios[id] = set
	}
	return r
}

// HasPortfolioRules reports whether any rule needs portfolio membership, so a
// caller can skip loading portfolios when none does.
func HasPortfolioRules(rules []Rule) bool {
	for _, ru := range rules {
		if ru.Kind == RulePortfolio {
			return true
		}
	}
	return false
}

// RouteKey is the economy-routing key n resolves to on its timeframe (Pairs,
// ETFs, its economy, or General), or "" when no route applies.
func (r *Routing) RouteKey(n Notification) string {
	byKey := r.routes[discord.NormalizeTimeframe(n.Timeframe)]
	return discord.ChooseRoute(n.IsRatio, n.IsETF, n.Economy, func(k string) bool {
		_, ok := byKey[k]
		return ok
	})
}

// Resolve returns the channel ids n lands in: the economy-routed channel
// first (if any), then rule matches (tickers, pairs, portfolios, conditions,
// all), each channel once.
func (r *Routing) Resolve(n Notification) []string {
	matches := r.Explain(n)
	out := make([]string, len(matches))
	for i, m := range matches {
		out[i] = m.ChannelID
	}
	return out
}

// Explain is Resolve with every reason each channel matched, in the same
// order.
func (r *Routing) Explain(n Notification) []Match {
	tf := discord.NormalizeTimeframe(n.Timeframe)
	var out []Match
	index := make(map[string]int)
	add := func(id, reason string) {
		if id == "" {
			return
		}
		i, ok := index[id]
		if !ok {
			index[id] = len(out)
			out = append(out, Match{ChannelID: id, Reasons: []string{reason}})
			return
		}
		for _, have := range out[i].Reasons {
			if have == reason {
				return // e.g. the same ticker on two timeframe-limited rules
			}
		}
		out[i].Reasons = append(out[i].Reasons, reason)
	}

	if key := r.RouteKey(n); key != "" {
		add(r.routes[tf][key], "route: "+key+" ("+tf+")")
	}

	ticker := strings.ToUpper(strings.TrimSpace(n.Ticker))
	pair := discord.PairKey(n.Pair)
	for _, ru := range r.rules {
		if ru.timeframes != nil && !ru.timeframes[tf] {
			continue
		}
		var match bool
		switch ru.kind {
		case RuleAll:
			match = true
		case RuleCondition:
			match = ru.cond.Match(n.RawConditions)
		case RuleTicker:
			match = ticker != "" && ru.value == ticker
		case RulePair:
			match = pair != "" && ru.value == pair
		case RulePortfolio:
			match = ticker != "" && r.portfolios[ru.value][ticker]
		}
		if match {
			reason := ru.kind + ": " + ru.display
			if ru.kind == RuleAll {
				reason = "all alerts"
			}
			add(ru.channelID, reason)
		}
	}
	return out
}
