package main

import (
	"context"
	"sort"
	"strconv"
	"strings"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	"stockalert/discord"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// specialRouteKeys are the non-economy route keys, in the order the matrix
// lists them (after the economies). General is the fallback, as in Discord.
var specialRouteKeys = []string{discord.RouteKeyETFs, discord.RouteKeyPairs, discord.RouteKeyDefault}

// routeKeys returns the matrix rows: RBICS economies from stock_metadata, then
// ETFs, Pairs, General, then any key a route still uses that is neither (an
// economy no longer in the metadata), so it can be seen and cleared.
func routeKeys(ctx context.Context, q *db.Queries, routes []db.ListInboxRoutesRow) ([]string, error) {
	econ, err := q.ListDistinctEconomies(ctx)
	if err != nil {
		return nil, inboxInternal("list economies", err)
	}
	seen := make(map[string]bool, len(econ)+len(specialRouteKeys))
	var keys []string
	add := func(k string) {
		if k != "" && !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	for _, e := range econ {
		if !isSpecialRouteKey(e) {
			add(e)
		}
	}
	for _, k := range specialRouteKeys {
		add(k)
	}
	var stale []string
	for _, r := range routes {
		if !seen[r.RouteKey] {
			stale = append(stale, r.RouteKey)
			seen[r.RouteKey] = true
		}
	}
	sort.Strings(stale)
	return append(keys, stale...), nil
}

func isSpecialRouteKey(k string) bool {
	for _, s := range specialRouteKeys {
		if k == s {
			return true
		}
	}
	return false
}

// GetRouteMatrix returns the economy-routing grid: route keys × timeframes and
// the cells that are assigned.
func (s *InboxServer) GetRouteMatrix(ctx context.Context, _ *inboxv1.GetRouteMatrixRequest) (*inboxv1.GetRouteMatrixResponse, error) {
	q := s.queries()
	routes, err := q.ListInboxRoutes(ctx)
	if err != nil {
		return nil, inboxInternal("list routes", err)
	}
	keys, err := routeKeys(ctx, q, routes)
	if err != nil {
		return nil, err
	}
	cells := make([]*inboxv1.RouteCell, len(routes))
	for i, r := range routes {
		cells[i] = &inboxv1.RouteCell{RouteKey: r.RouteKey, Timeframe: r.Timeframe, ChannelId: r.ChannelID}
	}
	return &inboxv1.GetRouteMatrixResponse{
		RouteKeys:  keys,
		Timeframes: append([]string{}, allTimeframes...),
		Routes:     cells,
	}, nil
}

// SetRoute points one cell at a channel, or clears it when channel_id is
// empty. A key must be one the matrix lists.
func (s *InboxServer) SetRoute(ctx context.Context, req *inboxv1.SetRouteRequest) (*inboxv1.SetRouteResponse, error) {
	key, err := trimLimited("route key", req.GetRouteKey(), maxRouteKeyLen)
	if err != nil {
		return nil, err
	}
	if key == "" {
		return nil, status.Error(codes.InvalidArgument, "route key is required")
	}
	tf, err := parseTimeframe(req.GetTimeframe())
	if err != nil {
		return nil, err
	}
	q := s.queries()
	if strings.TrimSpace(req.GetChannelId()) == "" {
		if err := q.DeleteInboxRoute(ctx, db.DeleteInboxRouteParams{RouteKey: key, Timeframe: tf}); err != nil {
			return nil, inboxInternal("clear route", err)
		}
		return &inboxv1.SetRouteResponse{}, nil
	}
	id, err := parseChannelID(req.GetChannelId())
	if err != nil {
		return nil, err
	}
	routes, err := q.ListInboxRoutes(ctx)
	if err != nil {
		return nil, inboxInternal("list routes", err)
	}
	keys, err := routeKeys(ctx, q, routes)
	if err != nil {
		return nil, err
	}
	known := false
	for _, k := range keys {
		if k == key {
			known = true
			break
		}
	}
	if !known {
		return nil, status.Errorf(codes.InvalidArgument, "unknown route key %q: use an RBICS economy, ETFs, Pairs or General", key)
	}
	if err := q.UpsertInboxRoute(ctx, db.UpsertInboxRouteParams{RouteKey: key, Timeframe: tf, ChannelID: pgUUID(id)}); err != nil {
		if isForeignKeyViolation(err) {
			return nil, channelNotFound(id)
		}
		return nil, inboxInternal("set route", err)
	}
	return &inboxv1.SetRouteResponse{}, nil
}

// CopyRoutes replaces one timeframe's column with another's.
func (s *InboxServer) CopyRoutes(ctx context.Context, req *inboxv1.CopyRoutesRequest) (*inboxv1.CopyRoutesResponse, error) {
	from, err := parseTimeframe(req.GetFromTimeframe())
	if err != nil {
		return nil, err
	}
	to, err := parseTimeframe(req.GetToTimeframe())
	if err != nil {
		return nil, err
	}
	if from == to {
		return nil, status.Error(codes.InvalidArgument, "from and to timeframes are the same")
	}
	var copied int64
	err = s.inTx(ctx, func(q *db.Queries) error {
		if err := q.DeleteInboxRoutesForTimeframe(ctx, to); err != nil {
			return inboxInternal("clear routes", err)
		}
		n, err := q.CopyInboxRoutes(ctx, db.CopyInboxRoutesParams{FromTimeframe: from, ToTimeframe: to})
		if err != nil {
			return inboxInternal("copy routes", err)
		}
		copied = n
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &inboxv1.CopyRoutesResponse{Copied: int32(copied)}, nil
}

// ListChannelRules returns one channel's rules, or every channel's.
func (s *InboxServer) ListChannelRules(ctx context.Context, req *inboxv1.ListChannelRulesRequest) (*inboxv1.ListChannelRulesResponse, error) {
	id := ""
	if strings.TrimSpace(req.GetChannelId()) != "" {
		var err error
		if id, err = parseChannelID(req.GetChannelId()); err != nil {
			return nil, err
		}
	}
	rows, err := s.queries().ListInboxRules(ctx, id)
	if err != nil {
		return nil, inboxInternal("list rules", err)
	}
	out := make([]*inboxv1.ChannelRule, len(rows))
	for i, r := range rows {
		out[i] = toProtoInboxRule(r.ChannelID, r.Kind, r.Value, r.Timeframes)
	}
	return &inboxv1.ListChannelRulesResponse{Rules: out}, nil
}

// normalizedRule is a validated rule ready to insert.
type normalizedRule struct {
	kind, value string
	timeframes  []string
}

// ruleNormalizer validates rule values, loading portfolio ids only when a
// portfolio rule needs them.
type ruleNormalizer struct {
	ctx        context.Context
	q          *db.Queries
	portfolios map[string]bool
}

func (n *ruleNormalizer) normalize(r *inboxv1.ChannelRule) (normalizedRule, error) {
	kind, ok := ruleKindToDB[r.GetKind()]
	if !ok {
		return normalizedRule{}, status.Errorf(codes.InvalidArgument, "rule kind %v is not valid", r.GetKind())
	}
	tfs, err := parseTimeframes(r.GetTimeframes())
	if err != nil {
		return normalizedRule{}, err
	}
	value, err := trimLimited("rule value", r.GetValue(), maxRuleValueLen)
	if err != nil {
		return normalizedRule{}, err
	}
	switch kind {
	case inbox.RuleAll:
		value = ""
	case inbox.RuleScreen:
		if value != "" {
			id, err := strconv.ParseInt(value, 10, 64)
			if err != nil || id <= 0 {
				return normalizedRule{}, status.Errorf(codes.InvalidArgument, "a screen rule's value must be a saved screen's id, or empty for every screen, not %q", r.GetValue())
			}
			value = strconv.FormatInt(id, 10) // "03" and "3" are one rule
		}
		tfs = []string{} // a screen's result has no timeframe
	case inbox.RuleSystem:
		value = strings.ToLower(value)
		if value == "" {
			value = inbox.LevelInfo
		}
		if !inbox.ValidLevel(value) {
			return normalizedRule{}, status.Errorf(codes.InvalidArgument, "a system rule's value must be info, warning or error, not %q", r.GetValue())
		}
	case inbox.RuleCondition:
		if value == "" {
			return normalizedRule{}, status.Error(codes.InvalidArgument, "a condition rule needs a condition")
		}
		if value, err = validateCondition(value); err != nil {
			return normalizedRule{}, status.Errorf(codes.InvalidArgument, "%v", err)
		}
	case inbox.RuleTicker:
		value = strings.ToUpper(value)
		if value == "" || strings.ContainsAny(value, "/ \t") || len(value) > 40 {
			return normalizedRule{}, status.Errorf(codes.InvalidArgument, "ticker %q is not valid (use a pair rule for T1/T2)", r.GetValue())
		}
	case inbox.RulePair:
		ps := normalizePairs([]string{value})
		if len(ps) != 1 {
			return normalizedRule{}, status.Errorf(codes.InvalidArgument, "pair %q must look like T1/T2", r.GetValue())
		}
		value = ps[0]
	case inbox.RulePortfolio:
		if n.portfolios == nil {
			rows, err := n.q.ListPortfolioIDNames(n.ctx)
			if err != nil {
				return normalizedRule{}, inboxInternal("list portfolios", err)
			}
			n.portfolios = make(map[string]bool, len(rows))
			for _, p := range rows {
				n.portfolios[p.ID] = true
			}
		}
		if !n.portfolios[value] {
			return normalizedRule{}, status.Errorf(codes.InvalidArgument, "portfolio %q not found", value)
		}
	}
	return normalizedRule{kind: kind, value: value, timeframes: tfs}, nil
}

// SetChannelRules replaces a channel's rules (of replace_kinds, or all of
// them) in one transaction and returns the channel's rules afterwards.
func (s *InboxServer) SetChannelRules(ctx context.Context, req *inboxv1.SetChannelRulesRequest) (*inboxv1.SetChannelRulesResponse, error) {
	id, err := parseChannelID(req.GetChannelId())
	if err != nil {
		return nil, err
	}
	if len(req.GetRules()) > maxRulesPerSet {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d rules per call", maxRulesPerSet)
	}
	kinds := []string{} // never nil: pgx would send NULL
	replacing := make(map[string]bool)
	for _, k := range req.GetReplaceKinds() {
		dbk, ok := ruleKindToDB[k]
		if !ok {
			return nil, status.Errorf(codes.InvalidArgument, "replace kind %v is not valid", k)
		}
		if !replacing[dbk] {
			replacing[dbk] = true
			kinds = append(kinds, dbk)
		}
	}

	q := s.queries()
	if _, err := getChannel(ctx, q, id); err != nil {
		return nil, err
	}
	norm := &ruleNormalizer{ctx: ctx, q: q}
	var rules []normalizedRule
	dedup := make(map[string]bool)
	for _, r := range req.GetRules() {
		nr, err := norm.normalize(r)
		if err != nil {
			return nil, err
		}
		if len(replacing) > 0 && !replacing[nr.kind] {
			return nil, status.Errorf(codes.InvalidArgument, "rule kind %q is not in replace_kinds", nr.kind)
		}
		v := strings.ToUpper(nr.value)
		if nr.kind == inbox.RulePair {
			v = discord.PairKey(nr.value) // AAPL/MSFT and MSFT/AAPL are one rule
		}
		key := nr.kind + "\x00" + v + "\x00" + strings.Join(nr.timeframes, ",")
		if dedup[key] {
			continue
		}
		dedup[key] = true
		rules = append(rules, nr)
	}

	err = s.inTx(ctx, func(q *db.Queries) error {
		if err := q.DeleteInboxRules(ctx, db.DeleteInboxRulesParams{ChannelID: pgUUID(id), Kinds: kinds}); err != nil {
			return inboxInternal("clear rules", err)
		}
		for _, r := range rules {
			if err := q.InsertInboxRule(ctx, db.InsertInboxRuleParams{
				ChannelID:  pgUUID(id),
				Kind:       r.kind,
				Value:      r.value,
				Timeframes: r.timeframes,
			}); err != nil {
				if isForeignKeyViolation(err) {
					return channelNotFound(id)
				}
				return inboxInternal("insert rule", err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	resp, err := s.ListChannelRules(ctx, &inboxv1.ListChannelRulesRequest{ChannelId: id})
	if err != nil {
		return nil, err
	}
	return &inboxv1.SetChannelRulesResponse{Rules: resp.GetRules()}, nil
}
