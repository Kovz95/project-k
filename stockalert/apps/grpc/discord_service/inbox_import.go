package main

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	"stockalert/discord"
	inboxv1 "stockalert/gen/go/inbox/v1"
)

// Import categories, one per kind of Discord channel.
const (
	importCategoryRouted     = "Routed"
	importCategoryConditions = "Conditions"
	importCategoryTickers    = "Tickers"
	importCategoryPortfolios = "Portfolios"
)

// importItem is one channel the import would create.
type importItem struct {
	pb     *inboxv1.ImportedChannel
	desc   string
	rules  []normalizedRule
	routes []*inboxv1.RouteCell // cells still unassigned at plan time
}

func (it *importItem) skip(reason string) {
	it.pb.Skipped = true
	it.pb.SkipReason = reason
}

// importPlanner builds the plan: it remembers names taken by existing
// channels and earlier items, and which route cells are already assigned.
type importPlanner struct {
	taken    map[string]bool // lower-case names
	assigned map[string]bool // route key + "\x00" + timeframe
	norm     *ruleNormalizer
	items    []*importItem
}

func (p *importPlanner) add(name, category, source, desc string, enabled bool) *importItem {
	name = strings.TrimSpace(name) // Discord keys can carry stray spaces ("Price levels ")
	it := &importItem{
		pb: &inboxv1.ImportedChannel{
			Name:     name,
			Category: category,
			Source:   source,
			Enabled:  enabled,
		},
		desc: desc,
	}
	p.items = append(p.items, it)
	lower := strings.ToLower(name)
	switch {
	case strings.TrimSpace(name) == "":
		it.skip("no name")
	case len([]rune(name)) > maxInboxNameLen:
		it.skip(fmt.Sprintf("name is longer than %d characters", maxInboxNameLen))
	case p.taken[lower]:
		it.skip("a channel with this name already exists")
	default:
		p.taken[lower] = true
	}
	return it
}

// rule validates a rule exactly as SetChannelRules would; an invalid one
// skips the item, naming the value.
func (p *importPlanner) rule(it *importItem, kind inboxv1.RuleKind, value string, timeframes []string) {
	if it.pb.Skipped {
		return
	}
	nr, err := p.norm.normalize(&inboxv1.ChannelRule{Kind: kind, Value: value, Timeframes: timeframes})
	if err != nil {
		it.skip(fmt.Sprintf("rule %q is not valid: %v", value, statusMessage(err)))
		return
	}
	it.rules = append(it.rules, nr)
	it.pb.Rules = append(it.pb.Rules, toProtoInboxRule("", nr.kind, nr.value, nr.timeframes))
}

func (p *importPlanner) route(it *importItem, key, tf string) {
	if p.assigned[key+"\x00"+tf] {
		return
	}
	it.routes = append(it.routes, &inboxv1.RouteCell{RouteKey: key, Timeframe: tf})
}

// planImport reads the Discord config and returns what the import would do.
func (s *InboxServer) planImport(ctx context.Context, q *db.Queries, split bool) ([]*importItem, error) {
	p := &importPlanner{
		taken:    make(map[string]bool),
		assigned: make(map[string]bool),
		norm:     &ruleNormalizer{ctx: ctx, q: q},
	}
	channels, err := q.ListInboxChannels(ctx)
	if err != nil {
		return nil, inboxInternal("list channels", err)
	}
	for _, c := range channels {
		p.taken[strings.ToLower(c.Name)] = true
	}
	routes, err := q.ListInboxRoutes(ctx)
	if err != nil {
		return nil, inboxInternal("list routes", err)
	}
	for _, r := range routes {
		p.assigned[r.RouteKey+"\x00"+r.Timeframe] = true
	}

	// Economy routing: the keys Discord sends to a webhook of their own, per
	// timeframe (discord.RouteTargets, pinned to the Router by its test).
	doc, err := q.GetAppDocument(ctx, discordConfigDocumentKey)
	switch {
	case err == nil:
		targets, err := discord.RouteTargets(doc.Payload)
		if err != nil {
			return nil, inboxInternal("parse Discord routing config", err)
		}
		planRouted(p, targets, split)
	case !isNoRows(err):
		return nil, inboxInternal("load Discord routing config", err)
	}

	// Custom condition channels.
	custom, err := s.discord.loadCustomChannels(ctx)
	if err != nil {
		return nil, err
	}
	for _, name := range sortedKeys(custom) {
		e, _ := getEntry(custom, name)
		it := p.add(name, importCategoryConditions, "custom", e.Description, e.Enabled && !isPlaceholderWebhook(e.WebhookURL))
		if strings.TrimSpace(e.Condition) == "" {
			it.skip("no condition")
			continue
		}
		p.rule(it, inboxv1.RuleKind_RULE_KIND_CONDITION, e.Condition, nil)
	}

	// Ticker channels: a ticker rule per ticker and a pair rule per pair, on
	// the channel's timeframes.
	tickers, err := s.discord.loadTickerChannels(ctx)
	if err != nil {
		return nil, err
	}
	for _, name := range sortedKeys(tickers) {
		e, _ := getTickerEntry(tickers, name)
		it := p.add(name, importCategoryTickers, "ticker", e.Description, e.Enabled && !isPlaceholderWebhook(e.WebhookURL))
		ts, ps := normalizeTickers(e.Tickers), normalizePairs(e.Pairs)
		if len(ts) == 0 && len(ps) == 0 {
			it.skip("no tickers or pairs")
			continue
		}
		tfs := normalizeTimeframes(e.Timeframes)
		for _, t := range ts {
			p.rule(it, inboxv1.RuleKind_RULE_KIND_TICKER, t, tfs)
		}
		for _, pr := range ps {
			p.rule(it, inboxv1.RuleKind_RULE_KIND_PAIR, pr, tfs)
		}
	}

	// Portfolios that post to Discord (enabled, with a webhook).
	portfolios, err := q.ListPortfoliosForFanout(ctx)
	if err != nil {
		return nil, inboxInternal("list portfolios", err)
	}
	sort.Slice(portfolios, func(i, j int) bool {
		return strings.ToLower(portfolios[i].Name) < strings.ToLower(portfolios[j].Name)
	})
	for _, pf := range portfolios {
		it := p.add(pf.Name, importCategoryPortfolios, "portfolio", "Alerts on tickers in portfolio "+pf.Name, true)
		p.rule(it, inboxv1.RuleKind_RULE_KIND_PORTFOLIO, pf.ID, nil)
	}
	return p.items, nil
}

// planRouted adds the economy-routed channels: one per Discord channel key
// covering every timeframe it routes, or one per key and timeframe (split).
// Economies come first, alphabetically, then ETFs, Pairs and the default.
func planRouted(p *importPlanner, targets map[string]map[string]discord.RouteTarget, split bool) {
	type group struct {
		configKey string
		desc      string
		cells     []*inboxv1.RouteCell // every timeframe Discord routes, assigned or not
	}
	groups := make(map[string]*group)
	order := func(configKey, routeKey string) string {
		switch routeKey {
		case discord.RouteKeyETFs:
			return "1"
		case discord.RouteKeyPairs:
			return "2"
		case discord.RouteKeyDefault:
			return "3"
		}
		return "0" + strings.ToLower(configKey)
	}
	sortKey := make(map[string]string)
	for _, tf := range allTimeframes {
		for routeKey, t := range targets[tf] {
			id := t.ConfigKey
			if split {
				id = t.ConfigKey + "\x00" + tf
			}
			g := groups[id]
			if g == nil {
				g = &group{configKey: t.ConfigKey}
				groups[id] = g
				sortKey[id] = order(t.ConfigKey, routeKey) + "\x00" + tfRank(tf)
			}
			if g.desc == "" {
				g.desc = t.Description
			}
			g.cells = append(g.cells, &inboxv1.RouteCell{RouteKey: routeKey, Timeframe: tf})
		}
	}
	ids := make([]string, 0, len(groups))
	for id := range groups {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return sortKey[ids[i]] < sortKey[ids[j]] })

	for _, id := range ids {
		g := groups[id]
		name := g.configKey
		if split {
			name = fmt.Sprintf("%s (%s)", g.configKey, g.cells[0].Timeframe)
		}
		it := p.add(name, importCategoryRouted, "economy", g.desc, true)
		if it.pb.Skipped {
			continue
		}
		for _, c := range g.cells {
			p.route(it, c.RouteKey, c.Timeframe)
		}
		if len(it.routes) == 0 {
			it.skip("its routing cells are already assigned to other channels")
			delete(p.taken, strings.ToLower(name))
		}
	}
}

func tfRank(tf string) string {
	for i, t := range allTimeframes {
		if t == tf {
			return fmt.Sprint(i)
		}
	}
	return "9"
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return strings.ToLower(keys[i]) < strings.ToLower(keys[j]) })
	return keys
}

// ImportFromDiscord creates in-app channels mirroring the Discord setup:
// economy routing (one channel per Discord channel, or per channel and
// timeframe), custom condition channels, ticker channels and portfolio
// channels. Existing channel names are skipped and existing route cells are
// never overwritten, so it can be re-run. A dry run reports the plan and
// changes nothing. The whole import is one transaction.
func (s *InboxServer) ImportFromDiscord(ctx context.Context, req *inboxv1.ImportFromDiscordRequest) (*inboxv1.ImportFromDiscordResponse, error) {
	resp := &inboxv1.ImportFromDiscordResponse{}
	if req.GetDryRun() {
		items, err := s.planImport(ctx, s.queries(), req.GetSplitByTimeframe())
		if err != nil {
			return nil, err
		}
		for _, it := range items {
			it.pb.Routes = it.routes
			resp.Channels = append(resp.Channels, it.pb)
			if it.pb.Skipped {
				resp.Skipped++
				continue
			}
			resp.Created++
			resp.RoutesSet += int32(len(it.routes))
		}
		return resp, nil
	}

	err := s.inTx(ctx, func(q *db.Queries) error {
		// Plan inside the transaction so names and cells are checked against
		// what this transaction sees.
		items, err := s.planImport(ctx, q, req.GetSplitByTimeframe())
		if err != nil {
			return err
		}
		for _, it := range items {
			resp.Channels = append(resp.Channels, it.pb)
			if it.pb.Skipped {
				resp.Skipped++
				continue
			}
			id, err := q.CreateInboxChannel(ctx, db.CreateInboxChannelParams{
				Name:        it.pb.Name,
				Description: truncateRunes(it.desc, maxInboxDescLen),
				Category:    it.pb.Category,
				Enabled:     it.pb.Enabled,
			})
			if err != nil {
				if isUniqueViolation(err) {
					return duplicateChannelName(it.pb.Name) // created concurrently; nothing is kept
				}
				return inboxInternal("create channel "+it.pb.Name, err)
			}
			it.pb.ChannelId = id
			resp.Created++
			for i := range it.pb.Rules {
				it.pb.Rules[i].ChannelId = id
			}
			for _, r := range it.rules {
				if err := q.InsertInboxRule(ctx, db.InsertInboxRuleParams{
					ChannelID: pgUUID(id), Kind: r.kind, Value: r.value, Timeframes: r.timeframes,
				}); err != nil {
					return inboxInternal("insert rule for "+it.pb.Name, err)
				}
			}
			for _, c := range it.routes {
				n, err := q.InsertInboxRouteIfAbsent(ctx, db.InsertInboxRouteIfAbsentParams{
					RouteKey: c.RouteKey, Timeframe: c.Timeframe, ChannelID: pgUUID(id),
				})
				if err != nil {
					return inboxInternal("set route for "+it.pb.Name, err)
				}
				if n == 1 {
					c.ChannelId = id
					it.pb.Routes = append(it.pb.Routes, c)
					resp.RoutesSet++
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return resp, nil
}

func truncateRunes(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= max {
		return string(r)
	}
	return string(r[:max])
}

// statusMessage is a gRPC status error's message without its code prefix.
func statusMessage(err error) string { return status.Convert(err).Message() }
