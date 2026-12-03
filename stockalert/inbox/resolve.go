package inbox

import (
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
}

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
		cr := compiledRule{channelID: ru.ChannelID, kind: ru.Kind}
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
		case RulePair:
			cr.value = discord.PairKey(ru.Value)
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

// Resolve returns the channel ids n lands in: the economy-routed channel
// first (if any), then rule matches in rule order, each channel once.
func (r *Routing) Resolve(n Notification) []string {
	tf := discord.NormalizeTimeframe(n.Timeframe)
	var out []string
	seen := make(map[string]bool)
	add := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}

	byKey := r.routes[tf]
	if key := discord.ChooseRoute(n.IsRatio, n.IsETF, n.Economy, func(k string) bool {
		_, ok := byKey[k]
		return ok
	}); key != "" {
		add(byKey[key])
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
			add(ru.channelID)
		}
	}
	return out
}
