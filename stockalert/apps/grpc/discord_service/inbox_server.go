package main

// InboxService: the API for in-app alert channels
// (docs/IN_APP_ALERT_CHANNELS_PLAN.md). It lives in this binary because the
// service already owns delivery config; the worker and alert_service write the
// notifications (stockalert/inbox), this serves and configures them.
//
// Files: inbox_server.go (type + helpers), inbox_channels.go (channel CRUD),
// inbox_routing.go (route matrix + rules), inbox_feed.go (feed, unread, read
// state), inbox_tools.go (preview, test message), inbox_import.go (import
// from Discord).

import (
	"context"
	"errors"
	"log/slog"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	db "stockalert/database/generated"
	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// InboxServer implements InboxService.
type InboxServer struct {
	inboxv1.UnimplementedInboxServiceServer
	pool    *pgxpool.Pool
	store   *inbox.Store
	discord *Server // reads the Discord config for ImportFromDiscord

	// Live delivery: StreamNotifications subscribes to broker (started by
	// RunLive) and backfills through loadAfter.
	broker    *liveBroker
	loadAfter inbox.LoadAfterFunc[*inboxv1.InboxNotification]
}

// NewInboxServer creates the InboxService server.
func NewInboxServer(pool *pgxpool.Pool, discord *Server) *InboxServer {
	q := db.New(pool)
	return &InboxServer{
		pool:    pool,
		store:   inbox.NewStore(pool, slog.Default()),
		discord: discord,
		broker:  newLiveBroker(pool),
		loadAfter: func(ctx context.Context, after int64, limit int32) ([]*inboxv1.InboxNotification, error) {
			return loadNotificationsAfter(ctx, q, after, limit)
		},
	}
}

func (s *InboxServer) queries() *db.Queries { return db.New(s.pool) }

// inTx runs fn in a transaction, committing when it returns nil.
func (s *InboxServer) inTx(ctx context.Context, fn func(q *db.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return inboxInternal("begin transaction", err)
	}
	defer tx.Rollback(ctx) // no-op once committed
	if err := fn(db.New(tx)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return inboxInternal("commit", err)
	}
	return nil
}

// Field limits.
const (
	maxInboxNameLen     = 80
	maxInboxDescLen     = 500
	maxInboxCategoryLen = 60
	maxRouteKeyLen      = 100
	maxRuleValueLen     = 500
	maxRulesPerSet      = 2000
	maxPlacements       = 1000
)

// readScopeAll is the read-state scope of the "All alerts" view.
const readScopeAll = "all"

var (
	uuidRE = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	// A channel color is empty, a hex color, or a palette token such as
	// "emerald" or "sky-500": safe to drop into a style or class name.
	colorRE = regexp.MustCompile(`^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|[a-z][a-z0-9-]{0,31})$`)
)

// parseChannelID validates a channel id (a UUID) and returns it lower-case.
func parseChannelID(id string) (string, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return "", status.Error(codes.InvalidArgument, "channel id is required")
	}
	if !uuidRE.MatchString(id) {
		return "", status.Errorf(codes.InvalidArgument, "channel id %q is not a UUID", id)
	}
	return strings.ToLower(id), nil
}

// pgUUID converts an id that passed parseChannelID.
func pgUUID(id string) pgtype.UUID {
	var u pgtype.UUID
	_ = u.Scan(id)
	return u
}

// parseChannelName validates and trims a channel name.
func parseChannelName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", status.Error(codes.InvalidArgument, "name is required")
	}
	if utf8.RuneCountInString(name) > maxInboxNameLen {
		return "", status.Errorf(codes.InvalidArgument, "name is longer than %d characters", maxInboxNameLen)
	}
	return name, nil
}

// trimLimited trims s and rejects it when longer than max characters.
func trimLimited(field, s string, max int) (string, error) {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) > max {
		return "", status.Errorf(codes.InvalidArgument, "%s is longer than %d characters", field, max)
	}
	return s, nil
}

// parseColor validates a channel color.
func parseColor(c string) (string, error) {
	c = strings.TrimSpace(c)
	if c != "" && !colorRE.MatchString(c) {
		return "", status.Errorf(codes.InvalidArgument, "color %q must be a hex color (#rgb or #rrggbb) or a palette name", c)
	}
	return c, nil
}

// parseTimeframe validates one timeframe (hourly, daily, weekly, monthly).
func parseTimeframe(tf string) (string, error) {
	v := strings.ToLower(strings.TrimSpace(tf))
	if !validTimeframes[v] {
		return "", status.Errorf(codes.InvalidArgument, "timeframe %q must be hourly, daily, weekly or monthly", tf)
	}
	return v, nil
}

// parseTimeframes validates a timeframe filter, de-duplicated in the
// canonical order. Empty, or all four, comes back empty (every timeframe).
// Never nil: pgx sends a nil slice as NULL, which the queries don't treat as
// "no filter".
func parseTimeframes(in []string) ([]string, error) {
	want := make(map[string]bool, len(in))
	for _, t := range in {
		v, err := parseTimeframe(t)
		if err != nil {
			return nil, err
		}
		want[v] = true
	}
	out := []string{}
	if len(want) == len(allTimeframes) {
		return out, nil
	}
	for _, tf := range allTimeframes {
		if want[tf] {
			out = append(out, tf)
		}
	}
	return out, nil
}

func pgErrCode(err error) string {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return pg.Code
	}
	return ""
}

func isUniqueViolation(err error) bool     { return pgErrCode(err) == "23505" }
func isForeignKeyViolation(err error) bool { return pgErrCode(err) == "23503" }

func inboxInternal(what string, err error) error {
	return status.Errorf(codes.Internal, "%s: %v", what, err)
}

func duplicateChannelName(name string) error {
	return status.Errorf(codes.AlreadyExists, "a channel named %q already exists", name)
}

func channelNotFound(id string) error {
	return status.Errorf(codes.NotFound, "channel %s not found", id)
}

// getChannel returns one channel with its counts, or NOT_FOUND. Channels
// number in the tens, so this reads the list rather than a query of its own.
func getChannel(ctx context.Context, q *db.Queries, id string) (*inboxv1.InboxChannel, error) {
	rows, err := q.ListInboxChannels(ctx)
	if err != nil {
		return nil, inboxInternal("list channels", err)
	}
	for _, r := range rows {
		if r.ID == id {
			return toProtoInboxChannel(r), nil
		}
	}
	return nil, channelNotFound(id)
}

func pbTime(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid {
		return nil
	}
	return timestamppb.New(t.Time)
}

func toProtoInboxChannel(r db.ListInboxChannelsRow) *inboxv1.InboxChannel {
	return &inboxv1.InboxChannel{
		Id:          r.ID,
		Name:        r.Name,
		Description: r.Description,
		Category:    r.Category,
		Color:       r.Color,
		Position:    r.Position,
		Enabled:     r.Enabled,
		Muted:       r.Muted,
		CreatedAt:   pbTime(r.CreatedAt),
		UpdatedAt:   pbTime(r.UpdatedAt),
		UnreadCount: r.UnreadCount,
		RuleCount:   r.RuleCount,
		RouteCount:  r.RouteCount,
	}
}

// Rule kinds: proto enum <-> inbox_channel_rules.kind.
var (
	ruleKindToDB = map[inboxv1.RuleKind]string{
		inboxv1.RuleKind_RULE_KIND_CONDITION: inbox.RuleCondition,
		inboxv1.RuleKind_RULE_KIND_TICKER:    inbox.RuleTicker,
		inboxv1.RuleKind_RULE_KIND_PAIR:      inbox.RulePair,
		inboxv1.RuleKind_RULE_KIND_PORTFOLIO: inbox.RulePortfolio,
		inboxv1.RuleKind_RULE_KIND_ALL:       inbox.RuleAll,
		inboxv1.RuleKind_RULE_KIND_SYSTEM:    inbox.RuleSystem,
		inboxv1.RuleKind_RULE_KIND_SCREEN:    inbox.RuleScreen,
	}
	ruleKindFromDB = func() map[string]inboxv1.RuleKind {
		m := make(map[string]inboxv1.RuleKind, len(ruleKindToDB))
		for k, v := range ruleKindToDB {
			m[v] = k
		}
		return m
	}()
)

func toProtoInboxRule(channelID, kind, value string, timeframes []string) *inboxv1.ChannelRule {
	return &inboxv1.ChannelRule{
		ChannelId:  channelID,
		Kind:       ruleKindFromDB[kind],
		Value:      value,
		Timeframes: append([]string{}, timeframes...),
	}
}

// likePattern turns a search string into a case-insensitive substring ILIKE
// pattern, escaping the wildcards. "" stays "" (no filter).
func likePattern(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(s) + "%"
}

// isNoRows reports whether err is pgx's "no rows".
func isNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }
