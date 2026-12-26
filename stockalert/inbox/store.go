package inbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	db "stockalert/database/generated"
)

// NotifyChannel is the Postgres NOTIFY channel a write announces itself on.
// The payload is {"max_id": <newest id>, "count": <rows>}; listeners read the
// rows themselves from inbox_notifications.
const NotifyChannel = "inbox_new"

// Sink collects triggered alerts during a job and stores them at the end.
// *Accumulator satisfies it; tests can inject a recording fake.
type Sink interface {
	Add(n Notification)
	Flush(ctx context.Context) (int, error)
}

// Writer stores a batch of notifications. *Store satisfies it.
type Writer interface {
	Write(ctx context.Context, ns []Notification) (int, error)
}

// Accumulator queues notifications until Flush, like discord.Accumulator does
// for embeds. Safe for concurrent use: the worker runs jobs in parallel, and a
// Flush stores whatever is queued at that moment.
type Accumulator struct {
	mu      sync.Mutex
	pending []Notification
	w       Writer
}

// NewAccumulator returns an Accumulator that stores through w.
func NewAccumulator(w Writer) *Accumulator { return &Accumulator{w: w} }

// NewPoolSink is the production Sink: an Accumulator over a Store on pool.
func NewPoolSink(pool *pgxpool.Pool, logger *slog.Logger) *Accumulator {
	return NewAccumulator(NewStore(pool, logger))
}

// Add queues n.
func (a *Accumulator) Add(n Notification) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.pending = append(a.pending, n)
}

// Flush stores everything queued and returns how many were stored. On error
// the batch is dropped (and the error returned for logging) rather than
// re-queued, so a database outage can't grow the queue without bound.
func (a *Accumulator) Flush(ctx context.Context) (int, error) {
	a.mu.Lock()
	batch := a.pending
	a.pending = nil
	a.mu.Unlock()
	if len(batch) == 0 {
		return 0, nil
	}
	n, err := a.w.Write(ctx, batch)
	if err != nil {
		return n, fmt.Errorf("store %d inbox notifications: %w", len(batch), err)
	}
	return n, nil
}

// TxBeginner is the database handle a Store needs. *pgxpool.Pool satisfies it.
type TxBeginner interface {
	db.DBTX
	Begin(ctx context.Context) (pgx.Tx, error)
}

// Store writes notifications and their channel deliveries to Postgres.
type Store struct {
	pool   TxBeginner
	logger *slog.Logger
}

// NewStore returns a Store on pool.
func NewStore(pool TxBeginner, logger *slog.Logger) *Store {
	if logger == nil {
		logger = slog.Default()
	}
	return &Store{pool: pool, logger: logger}
}

// LoadRouting reads the routes and rules of enabled channels, plus portfolio
// membership when a portfolio rule needs it.
func LoadRouting(ctx context.Context, q *db.Queries) (*Routing, error) {
	routeRows, err := q.ListInboxRoutesForRouting(ctx)
	if err != nil {
		return nil, fmt.Errorf("list inbox routes: %w", err)
	}
	ruleRows, err := q.ListInboxRulesForRouting(ctx)
	if err != nil {
		return nil, fmt.Errorf("list inbox rules: %w", err)
	}
	routes := make([]Route, len(routeRows))
	for i, r := range routeRows {
		routes[i] = Route{Key: r.RouteKey, Timeframe: r.Timeframe, ChannelID: r.ChannelID}
	}
	rules := make([]Rule, len(ruleRows))
	for i, r := range ruleRows {
		rules[i] = Rule{ChannelID: r.ChannelID, Kind: r.Kind, Value: r.Value, Timeframes: r.Timeframes}
	}
	var portfolios map[string][]string
	if HasPortfolioRules(rules) {
		stocks, err := q.ListPortfolioStocks(ctx)
		if err != nil {
			return nil, fmt.Errorf("list portfolio stocks: %w", err)
		}
		portfolios = make(map[string][]string)
		for _, s := range stocks {
			portfolios[s.PortfolioID] = append(portfolios[s.PortfolioID], s.Ticker)
		}
	}
	return NewRouting(routes, rules, portfolios), nil
}

// Write stores ns in one transaction: each notification, a delivery row per
// channel it routes to, then a NOTIFY that fires on commit. An advisory lock
// held for the transaction makes concurrent writers commit in id order, so a
// listener that reads "every id after the last one I saw" never skips a row.
//
// If the routing config can't be read, the notifications are still stored
// (they show in "All alerts") without channel deliveries.
func (s *Store) Write(ctx context.Context, ns []Notification) (int, error) {
	if len(ns) == 0 {
		return 0, nil
	}
	routing, err := LoadRouting(ctx, db.New(s.pool))
	if err != nil {
		s.logger.Warn("inbox: routing config unavailable; storing without channel deliveries", "error", err)
		routing = NewRouting(nil, nil, nil)
	}
	_, added, err := s.write(ctx, ns, routing.Resolve)
	return added, err
}

// WriteTo stores one notification delivered to exactly channelIDs, bypassing
// routing (a test message for a channel). Returns the notification's id.
func (s *Store) WriteTo(ctx context.Context, n Notification, channelIDs []string) (int64, error) {
	ids, _, err := s.write(ctx, []Notification{n}, func(Notification) []string { return channelIDs })
	if err != nil {
		return 0, err
	}
	return ids[0], nil
}

// write stores ns in one transaction, delivering each to resolve(n). It
// returns their ids in order and how many were added: one whose DedupKey is
// already stored keeps its old row, id and deliveries.
func (s *Store) write(ctx context.Context, ns []Notification, resolve func(Notification) []string) ([]int64, int, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, 0, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback(ctx) // no-op once committed

	q := db.New(tx)
	if err := q.LockInboxWrites(ctx); err != nil {
		return nil, 0, fmt.Errorf("lock: %w", err)
	}

	var (
		channelIDs []string
		notifIDs   []int64
		ids        = make([]int64, 0, len(ns))
		maxID      int64
		added      int
	)
	for _, n := range ns {
		if n.DedupKey != "" {
			id, err := q.GetInboxNotificationByDedupKey(ctx, n.DedupKey)
			if err == nil {
				ids = append(ids, id)
				continue
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return nil, 0, fmt.Errorf("look up %s: %w", n.DedupKey, err)
			}
		}
		conds := n.Conditions
		if conds == nil {
			conds = []Condition{}
		}
		condJSON, err := json.Marshal(conds)
		if err != nil {
			return nil, 0, fmt.Errorf("encode conditions for %s: %w", n.Ticker, err)
		}
		var sysJSON, screenJSON []byte // NULL for an alert
		if n.System != nil {
			if sysJSON, err = json.Marshal(n.System); err != nil {
				return nil, 0, fmt.Errorf("encode system event: %w", err)
			}
		}
		if n.Screen != nil {
			if screenJSON, err = json.Marshal(n.Screen); err != nil {
				return nil, 0, fmt.Errorf("encode screen result: %w", err)
			}
		}
		id, err := q.InsertInboxNotification(ctx, db.InsertInboxNotificationParams{
			Source:     n.Source,
			AlertID:    optText(n.AlertID),
			AlertName:  n.AlertName,
			Ticker:     n.Ticker,
			Pair:       optText(n.Pair),
			StockName:  n.StockName,
			Timeframe:  n.Timeframe,
			Exchange:   n.Exchange,
			Economy:    n.Economy,
			Isin:       n.ISIN,
			Conditions: condJSON,
			System:     sysJSON,
			Screen:     screenJSON,
			DedupKey:   optText(n.DedupKey),
		})
		if err != nil {
			return nil, 0, fmt.Errorf("insert notification for %s: %w", n.Ticker, err)
		}
		maxID = id
		added++
		ids = append(ids, id)
		for _, ch := range resolve(n) {
			channelIDs = append(channelIDs, ch)
			notifIDs = append(notifIDs, id)
		}
	}
	if added == 0 {
		return ids, 0, nil // every one was stored before: nothing to announce
	}
	if len(channelIDs) > 0 {
		if err := q.InsertInboxDeliveries(ctx, db.InsertInboxDeliveriesParams{
			ChannelIds:      channelIDs,
			NotificationIds: notifIDs,
		}); err != nil {
			return nil, 0, fmt.Errorf("insert deliveries: %w", err)
		}
	}
	payload, _ := json.Marshal(struct {
		MaxID int64 `json:"max_id"`
		Count int   `json:"count"`
	}{maxID, added})
	if err := q.NotifyInboxNew(ctx, string(payload)); err != nil {
		return nil, 0, fmt.Errorf("notify: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, 0, fmt.Errorf("commit: %w", err)
	}
	s.logger.Debug("inbox: stored notifications", "count", added, "deliveries", len(channelIDs), "max_id", maxID)
	return ids, added, nil
}

// pruneBatch caps one retention DELETE, so a large backlog is removed in
// short transactions instead of one long one.
const pruneBatch = 5000

// Prune deletes notifications created before cutoff (their deliveries go
// with them) and returns how many it removed.
func Prune(ctx context.Context, q *db.Queries, cutoff time.Time) (int64, error) {
	var total int64
	for {
		n, err := q.DeleteOldInboxNotifications(ctx, db.DeleteOldInboxNotificationsParams{
			Before:   pgtype.Timestamptz{Time: cutoff, Valid: true},
			RowLimit: pruneBatch,
		})
		if err != nil {
			return total, fmt.Errorf("prune inbox notifications: %w", err)
		}
		total += n
		if n < pruneBatch {
			return total, nil
		}
	}
}

func optText(s string) pgtype.Text {
	return pgtype.Text{String: s, Valid: s != ""}
}
