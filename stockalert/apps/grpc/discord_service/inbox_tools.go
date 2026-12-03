package main

import (
	"context"
	"strings"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	"stockalert/discord"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

const (
	maxPreviewConditions   = 50
	maxPreviewConditionLen = 500
)

// timeframeAliases are the alert-table spellings PreviewRouting also accepts.
var timeframeAliases = map[string]bool{"1h": true, "1d": true, "1wk": true, "1mo": true}

// tickerMeta mirrors the worker's discord.Router lookups: the economy of the
// symbol, else of symbol+"-US" (Router.GetEconomy), and ETF status from the
// exact symbol only (Router.IsETF).
func tickerMeta(ctx context.Context, q *db.Queries, ticker string) (economy string, isETF bool, err error) {
	if ticker == "" {
		return "", false, nil
	}
	row, err := q.GetStockEconomyBySymbol(ctx, ticker)
	switch {
	case err == nil:
		isETF = row.AssetType.Valid && strings.EqualFold(row.AssetType.String, "ETF")
		if row.RbicsEconomy.Valid {
			economy = row.RbicsEconomy.String
		}
	case !isNoRows(err):
		return "", false, err
	}
	if economy == "" && !strings.Contains(ticker, "-") {
		row, err := q.GetStockEconomyBySymbol(ctx, ticker+"-US")
		switch {
		case err == nil:
			if row.RbicsEconomy.Valid {
				economy = row.RbicsEconomy.String
			}
		case !isNoRows(err):
			return "", false, err
		}
	}
	return economy, isETF, nil
}

// PreviewRouting answers "where would this alert land?" with the live
// routing config (enabled channels only), and why.
func (s *InboxServer) PreviewRouting(ctx context.Context, req *inboxv1.PreviewRoutingRequest) (*inboxv1.PreviewRoutingResponse, error) {
	ticker := strings.ToUpper(strings.TrimSpace(req.GetTicker()))
	pair := ""
	if strings.TrimSpace(req.GetPair()) != "" {
		ps := normalizePairs([]string{req.GetPair()})
		if len(ps) != 1 {
			return nil, status.Errorf(codes.InvalidArgument, "pair %q must look like T1/T2", req.GetPair())
		}
		pair = ps[0]
		if ticker == "" {
			ticker = strings.SplitN(pair, "/", 2)[0] // a ratio alert's ticker is its first leg
		}
	}
	if ticker == "" {
		return nil, status.Error(codes.InvalidArgument, "ticker or pair is required")
	}
	tf := strings.ToLower(strings.TrimSpace(req.GetTimeframe()))
	switch {
	case tf == "":
		tf = "daily"
	case timeframeAliases[tf]:
		tf = discord.NormalizeTimeframe(tf)
	default:
		var err error
		if tf, err = parseTimeframe(tf); err != nil {
			return nil, err
		}
	}
	if len(req.GetConditions()) > maxPreviewConditions {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d conditions", maxPreviewConditions)
	}
	conds := make([]string, 0, len(req.GetConditions()))
	for _, c := range req.GetConditions() {
		c, err := trimLimited("condition", c, maxPreviewConditionLen)
		if err != nil {
			return nil, err
		}
		if c != "" {
			conds = append(conds, c)
		}
	}

	q := s.queries()
	economy, isETF, err := tickerMeta(ctx, q, ticker)
	if err != nil {
		return nil, inboxInternal("look up ticker", err)
	}
	routing, err := inbox.LoadRouting(ctx, q)
	if err != nil {
		return nil, inboxInternal("load routing", err)
	}
	names, err := q.ListInboxChannels(ctx)
	if err != nil {
		return nil, inboxInternal("list channels", err)
	}
	nameByID := make(map[string]string, len(names))
	for _, c := range names {
		nameByID[c.ID] = c.Name
	}

	n := inbox.Notification{
		Ticker:        ticker,
		Pair:          pair,
		Timeframe:     tf,
		Economy:       economy,
		IsRatio:       pair != "",
		IsETF:         isETF,
		RawConditions: conds,
	}
	resp := &inboxv1.PreviewRoutingResponse{
		Economy:  economy,
		IsEtf:    isETF,
		RouteKey: routing.RouteKey(n),
	}
	var portfolioNames map[string]string // loaded only if a portfolio rule matched
	portfolioPrefix := inbox.RulePortfolio + ": "
	for _, m := range routing.Explain(n) {
		reasons := append([]string{}, m.Reasons...)
		for i, r := range reasons {
			id, ok := strings.CutPrefix(r, portfolioPrefix)
			if !ok {
				continue
			}
			if portfolioNames == nil {
				portfolioNames = map[string]string{}
				rows, err := q.ListPortfolioIDNames(ctx)
				if err != nil {
					return nil, inboxInternal("list portfolios", err)
				}
				for _, p := range rows {
					portfolioNames[p.ID] = p.Name
				}
			}
			if name := portfolioNames[id]; name != "" {
				reasons[i] = portfolioPrefix + name
			}
		}
		resp.Matches = append(resp.Matches, &inboxv1.RoutingMatch{
			ChannelId:   m.ChannelID,
			ChannelName: nameByID[m.ChannelID],
			Reasons:     reasons,
		})
	}
	return resp, nil
}

// SendTestNotification delivers a test notification to one channel (enabled
// or not), so its feed and the live stream can be checked end to end.
func (s *InboxServer) SendTestNotification(ctx context.Context, req *inboxv1.SendTestNotificationRequest) (*inboxv1.SendTestNotificationResponse, error) {
	id, err := parseChannelID(req.GetChannelId())
	if err != nil {
		return nil, err
	}
	ch, err := getChannel(ctx, s.queries(), id)
	if err != nil {
		return nil, err
	}
	n := inbox.Notification{
		Source:    inbox.SourceTest,
		AlertName: "Test notification",
		Ticker:    "TEST",
		StockName: "Test message for " + ch.GetName(),
		Timeframe: "daily",
		Conditions: []inbox.Condition{{
			Text: "Test message from the channel settings",
			Met:  true,
		}},
	}
	nid, err := s.store.WriteTo(ctx, n, []string{id})
	if err != nil {
		if isForeignKeyViolation(err) {
			return nil, channelNotFound(id) // deleted in the meantime
		}
		return nil, inboxInternal("store test notification", err)
	}
	return &inboxv1.SendTestNotificationResponse{NotificationId: nid}, nil
}
