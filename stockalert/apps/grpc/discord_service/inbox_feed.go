package main

import (
	"context"
	"encoding/json"
	"log"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	"stockalert/discord"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

const (
	defaultFeedLimit = 50
	maxFeedLimit     = 200
)

// notificationRow is the shape both feed queries return.
type notificationRow struct {
	ID         int64
	CreatedAt  pgtype.Timestamptz
	Source     string
	AlertID    pgtype.Text
	AlertName  string
	Ticker     string
	Pair       pgtype.Text
	StockName  string
	Timeframe  string
	Exchange   string
	Economy    string
	Isin       string
	Conditions []byte
	Starred    bool
	System     []byte
	Screen     []byte
	ChannelIds []string
}

func toProtoNotification(r notificationRow) *inboxv1.InboxNotification {
	var conds []inbox.Condition
	if len(r.Conditions) > 0 {
		if err := json.Unmarshal(r.Conditions, &conds); err != nil {
			// A row we can't decode still shows, without its conditions.
			log.Printf("inbox: notification %d: bad conditions JSON: %v", r.ID, err)
			conds = nil
		}
	}
	pc := make([]*inboxv1.InboxCondition, len(conds))
	for i, c := range conds {
		tf := ""
		if strings.TrimSpace(c.Timeframe) != "" {
			tf = discord.NormalizeTimeframe(c.Timeframe)
		}
		readings := make([]*inboxv1.InboxReading, len(c.Readings))
		for j, rd := range c.Readings {
			readings[j] = &inboxv1.InboxReading{
				Op:           rd.Op,
				Left:         rd.Left,
				Right:        rd.Right,
				LeftLiteral:  rd.LeftLiteral,
				RightLiteral: rd.RightLiteral,
			}
		}
		pc[i] = &inboxv1.InboxCondition{
			Text:       c.Text,
			Timeframe:  tf,
			Met:        c.Met,
			ValuesText: c.ValuesText,
			Readings:   readings,
		}
	}
	var sys *inboxv1.InboxSystemEvent
	if len(r.System) > 0 {
		var ev inbox.SystemEvent
		if err := json.Unmarshal(r.System, &ev); err != nil {
			log.Printf("inbox: notification %d: bad system JSON: %v", r.ID, err)
		} else {
			sys = &inboxv1.InboxSystemEvent{Kind: ev.Kind, Level: ev.Level, Title: ev.Title, Lines: ev.Lines}
		}
	}
	var screen *inboxv1.InboxScreenResult
	if len(r.Screen) > 0 {
		var res inbox.ScreenResult
		if err := json.Unmarshal(r.Screen, &res); err != nil {
			log.Printf("inbox: notification %d: bad screen JSON: %v", r.ID, err)
		} else {
			screen = toProtoScreenResult(res)
		}
	}
	return &inboxv1.InboxNotification{
		Id:         r.ID,
		CreatedAt:  pbTime(r.CreatedAt),
		Source:     r.Source,
		AlertId:    r.AlertID.String,
		AlertName:  r.AlertName,
		Ticker:     r.Ticker,
		Pair:       r.Pair.String,
		StockName:  r.StockName,
		Timeframe:  r.Timeframe,
		Exchange:   r.Exchange,
		Economy:    r.Economy,
		Isin:       r.Isin,
		Conditions: pc,
		ChannelIds: append([]string{}, r.ChannelIds...),
		System:     sys,
		Screen:     screen,
		Starred:    r.Starred,
	}
}

// ListNotifications pages through a channel's feed, or every notification,
// newest first. Pass next_before_id back as before_id for the next page.
func (s *InboxServer) ListNotifications(ctx context.Context, req *inboxv1.ListNotificationsRequest) (*inboxv1.ListNotificationsResponse, error) {
	limit := int(req.GetLimit())
	switch {
	case limit < 0:
		return nil, status.Error(codes.InvalidArgument, "limit is negative")
	case limit == 0:
		limit = defaultFeedLimit
	case limit > maxFeedLimit:
		limit = maxFeedLimit
	}
	if req.GetBeforeId() < 0 {
		return nil, status.Error(codes.InvalidArgument, "before_id is negative")
	}
	tfs, err := parseTimeframes(req.GetTimeframes())
	if err != nil {
		return nil, err
	}
	pattern := likePattern(req.GetTicker())
	fetch := int32(limit + 1) // one extra row tells whether there's another page

	q := s.queries()
	var rows []notificationRow
	scope := readScopeAll
	if req.GetStarred() {
		if strings.TrimSpace(req.GetChannelId()) != "" {
			return nil, status.Error(codes.InvalidArgument, "starred lists every channel's starred notifications; leave channel_id empty")
		}
		got, err := q.ListInboxStarredNotifications(ctx, db.ListInboxStarredNotificationsParams{
			BeforeID:      req.GetBeforeId(),
			Timeframes:    tfs,
			TickerPattern: pattern,
			RowLimit:      fetch,
		})
		if err != nil {
			return nil, inboxInternal("list starred notifications", err)
		}
		rows = make([]notificationRow, len(got))
		for i, g := range got {
			rows[i] = notificationRow(g)
		}
		scope = "" // no read position: the Starred view isn't read-tracked
	} else if strings.TrimSpace(req.GetChannelId()) == "" {
		got, err := q.ListInboxNotifications(ctx, db.ListInboxNotificationsParams{
			BeforeID:      req.GetBeforeId(),
			Timeframes:    tfs,
			TickerPattern: pattern,
			RowLimit:      fetch,
		})
		if err != nil {
			return nil, inboxInternal("list notifications", err)
		}
		rows = make([]notificationRow, len(got))
		for i, g := range got {
			rows[i] = notificationRow(g)
		}
	} else {
		id, err := parseChannelID(req.GetChannelId())
		if err != nil {
			return nil, err
		}
		scope = id
		got, err := q.ListInboxChannelNotifications(ctx, db.ListInboxChannelNotificationsParams{
			ChannelID:     pgUUID(id),
			BeforeID:      req.GetBeforeId(),
			Timeframes:    tfs,
			TickerPattern: pattern,
			RowLimit:      fetch,
		})
		if err != nil {
			return nil, inboxInternal("list channel notifications", err)
		}
		if len(got) == 0 {
			// Empty could mean an unknown channel: say so rather than show
			// an empty feed for a typo.
			if _, err := getChannel(ctx, q, id); err != nil {
				return nil, err
			}
		}
		rows = make([]notificationRow, len(got))
		for i, g := range got {
			rows[i] = notificationRow(g)
		}
	}

	// The view's read position, for the client's "new since you last looked"
	// line. A MarkRead racing with this page only shifts that line.
	var lastRead int64
	if scope != "" {
		if lastRead, err = q.GetInboxLastReadID(ctx, scope); err != nil {
			return nil, inboxInternal("read position", err)
		}
	}
	resp := &inboxv1.ListNotificationsResponse{LastReadId: lastRead}
	if len(rows) > limit {
		rows = rows[:limit]
		resp.NextBeforeId = rows[len(rows)-1].ID
	}
	resp.Notifications = make([]*inboxv1.InboxNotification, len(rows))
	for i, r := range rows {
		resp.Notifications[i] = toProtoNotification(r)
	}
	return resp, nil
}

// StarNotification stars or unstars a notification. Starred ones are listed
// in the Starred view and kept past retention.
func (s *InboxServer) StarNotification(ctx context.Context, req *inboxv1.StarNotificationRequest) (*inboxv1.StarNotificationResponse, error) {
	if req.GetId() <= 0 {
		return nil, status.Error(codes.InvalidArgument, "id is required")
	}
	n, err := s.queries().SetInboxNotificationStarred(ctx, db.SetInboxNotificationStarredParams{
		Starred: req.GetStarred(),
		ID:      req.GetId(),
	})
	if err != nil {
		return nil, inboxInternal("star notification", err)
	}
	if n == 0 {
		return nil, status.Errorf(codes.NotFound, "notification %d not found", req.GetId())
	}
	return &inboxv1.StarNotificationResponse{}, nil
}

// GetUnreadCounts returns every channel's unread count and the "All alerts"
// count.
func (s *InboxServer) GetUnreadCounts(ctx context.Context, _ *inboxv1.GetUnreadCountsRequest) (*inboxv1.GetUnreadCountsResponse, error) {
	q := s.queries()
	rows, err := q.ListInboxUnreadCounts(ctx)
	if err != nil {
		return nil, inboxInternal("count unread", err)
	}
	all, err := q.InboxAllUnreadCount(ctx)
	if err != nil {
		return nil, inboxInternal("count unread", err)
	}
	m := make(map[string]int32, len(rows))
	for _, r := range rows {
		m[r.ChannelID] = r.Unread
	}
	return &inboxv1.GetUnreadCountsResponse{ChannelUnread: m, AllUnread: all}, nil
}

// CountByTimeframe counts one view's notifications newer than after_id by
// timeframe: "All alerts" (without worker status events) or one channel's.
// The Inbox shows the counts on its timeframe filter, from the read position
// the view had when it opened.
func (s *InboxServer) CountByTimeframe(ctx context.Context, req *inboxv1.CountByTimeframeRequest) (*inboxv1.CountByTimeframeResponse, error) {
	if req.GetAfterId() < 0 {
		return nil, status.Error(codes.InvalidArgument, "after_id is negative")
	}
	q := s.queries()
	type group struct {
		timeframe string
		total     int32
		newest    int64
	}
	var groups []group
	if strings.TrimSpace(req.GetChannelId()) == "" {
		rows, err := q.CountInboxNotificationsByTimeframe(ctx, req.GetAfterId())
		if err != nil {
			return nil, inboxInternal("count by timeframe", err)
		}
		for _, r := range rows {
			groups = append(groups, group{r.Timeframe, r.Total, r.Newest})
		}
	} else {
		id, err := parseChannelID(req.GetChannelId())
		if err != nil {
			return nil, err
		}
		rows, err := q.CountInboxChannelNotificationsByTimeframe(ctx, db.CountInboxChannelNotificationsByTimeframeParams{
			ChannelID: pgUUID(id),
			AfterID:   req.GetAfterId(),
		})
		if err != nil {
			return nil, inboxInternal("count channel by timeframe", err)
		}
		if len(rows) == 0 {
			// Nothing could mean an unknown channel: say so, as the feed does.
			if _, err := getChannel(ctx, q, id); err != nil {
				return nil, err
			}
		}
		for _, r := range rows {
			groups = append(groups, group{r.Timeframe, r.Total, r.Newest})
		}
	}
	resp := &inboxv1.CountByTimeframeResponse{Counts: make(map[string]int32, len(groups)), NewestId: req.GetAfterId()}
	for _, g := range groups {
		resp.Counts[g.timeframe] += g.total
		resp.NewestId = max(resp.NewestId, g.newest)
	}
	return resp, nil
}

// MarkRead moves a view's read position forward to up_to_id (0 = everything
// so far). It never moves back and never past what exists, so marking "up to
// the newest I saw" can't swallow a notification that arrives meanwhile.
func (s *InboxServer) MarkRead(ctx context.Context, req *inboxv1.MarkReadRequest) (*inboxv1.MarkReadResponse, error) {
	if req.GetUpToId() < 0 {
		return nil, status.Error(codes.InvalidArgument, "up_to_id is negative")
	}
	q := s.queries()
	scope := strings.TrimSpace(req.GetScope())
	var newest int64
	var err error
	if strings.EqualFold(scope, readScopeAll) {
		scope = readScopeAll
		newest, err = q.MaxInboxNotificationID(ctx)
	} else {
		if scope, err = parseChannelID(scope); err != nil {
			return nil, status.Errorf(codes.InvalidArgument, "scope must be %q or a channel id: %v", readScopeAll, status.Convert(err).Message())
		}
		if _, err := getChannel(ctx, q, scope); err != nil {
			return nil, err
		}
		newest, err = q.MaxInboxChannelNotificationID(ctx, pgUUID(scope))
	}
	if err != nil {
		return nil, inboxInternal("read newest id", err)
	}
	upTo := req.GetUpToId()
	if upTo == 0 || upTo > newest {
		upTo = newest
	}
	if upTo == 0 {
		return &inboxv1.MarkReadResponse{}, nil // nothing to read yet
	}
	if err := q.MarkInboxRead(ctx, db.MarkInboxReadParams{Scope: scope, LastReadID: upTo}); err != nil {
		return nil, inboxInternal("mark read", err)
	}
	return &inboxv1.MarkReadResponse{}, nil
}
