package inbox

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Live delivery (P5, docs/IN_APP_ALERT_CHANNELS_PLAN.md §8).
//
// A Broker fans newly stored notifications out to live subscribers, the
// InboxService StreamNotifications streams. One listener holds a Postgres
// LISTEN on NotifyChannel; each NOTIFY, and a safety poll, makes the broker
// read every row after the last one it sent and hand those rows to every
// subscriber in id order. Store.Write commits ids in order, so reading "after
// the last id" never skips a row.

const (
	// DefaultBrokerPoll is the safety poll: rows still go out this often when a
	// NOTIFY is missed, e.g. while the LISTEN connection reconnects.
	DefaultBrokerPoll = 30 * time.Second
	// DefaultSubscriberBuffer is how many rows a subscriber may fall behind
	// before it is dropped. A dropped stream reconnects and backfills.
	DefaultSubscriberBuffer = 256

	brokerBatch = 200
)

// Retry delays for the LISTEN connection and the startup read; variables so
// tests can shorten them.
var (
	brokerRetryMin = time.Second
	brokerRetryMax = 30 * time.Second
)

// ErrBrokerStopped is returned by Subscribe once the broker has stopped.
var ErrBrokerStopped = errors.New("inbox broker stopped")

// LoadAfterFunc returns up to limit rows with an id greater than afterID,
// oldest first.
type LoadAfterFunc[T any] func(ctx context.Context, afterID int64, limit int32) ([]T, error)

// ListenFunc holds a notification listener open until ctx ends or the
// connection fails, and returns why. It calls notify once it is listening
// (to catch up on anything stored while it wasn't) and on every notification.
type ListenFunc func(ctx context.Context, notify func()) error

// BrokerConfig configures NewBroker.
type BrokerConfig[T any] struct {
	LoadAfter LoadAfterFunc[T]
	// LatestID returns the newest stored id: the broker starts after it, and
	// subscribers fetch anything older through their own backfill.
	LatestID func(ctx context.Context) (int64, error)
	ID       func(T) int64
	Poll     time.Duration // 0 = DefaultBrokerPoll
	Buffer   int           // per subscriber; 0 = DefaultSubscriberBuffer
	Logger   *slog.Logger
}

// Broker fans stored rows out to subscribers. Create it with NewBroker and
// start it with Run.
type Broker[T any] struct {
	cfg   BrokerConfig[T]
	wake  chan struct{} // buffered 1: a pending catch-up
	ready chan struct{} // closed once lastSent is known
	done  chan struct{} // closed when Run returns

	mu       sync.Mutex
	lastSent int64
	subs     map[*Subscription[T]]struct{}
	stopped  bool
}

// Subscription receives rows on C, in id order. C is closed when the
// subscriber falls more than its buffer behind or the broker stops.
type Subscription[T any] struct {
	C      <-chan T
	c      chan T
	b      *Broker[T]
	closed bool // guarded by b.mu
}

// NewBroker returns a Broker; nothing runs until Run.
func NewBroker[T any](cfg BrokerConfig[T]) *Broker[T] {
	if cfg.Poll <= 0 {
		cfg.Poll = DefaultBrokerPoll
	}
	if cfg.Buffer <= 0 {
		cfg.Buffer = DefaultSubscriberBuffer
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Broker[T]{
		cfg:   cfg,
		wake:  make(chan struct{}, 1),
		ready: make(chan struct{}),
		done:  make(chan struct{}),
		subs:  make(map[*Subscription[T]]struct{}),
	}
}

// Notify asks the broker to read new rows now. It never blocks.
func (b *Broker[T]) Notify() {
	select {
	case b.wake <- struct{}{}:
	default:
	}
}

// Subscribe registers a subscriber and returns it with the broker's position:
// every row after that id will arrive on the subscription. It waits until the
// broker has started.
func (b *Broker[T]) Subscribe(ctx context.Context) (*Subscription[T], int64, error) {
	select {
	case <-b.ready:
	case <-b.done:
		return nil, 0, ErrBrokerStopped
	case <-ctx.Done():
		return nil, 0, ctx.Err()
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.stopped {
		return nil, 0, ErrBrokerStopped
	}
	c := make(chan T, b.cfg.Buffer)
	s := &Subscription[T]{C: c, c: c, b: b}
	b.subs[s] = struct{}{}
	return s, b.lastSent, nil
}

// Close unsubscribes. Safe to call more than once.
func (s *Subscription[T]) Close() {
	s.b.mu.Lock()
	defer s.b.mu.Unlock()
	s.b.dropLocked(s)
}

func (b *Broker[T]) dropLocked(s *Subscription[T]) {
	if s.closed {
		return
	}
	s.closed = true
	delete(b.subs, s)
	close(s.c)
}

// Subscribers returns how many subscriptions are open.
func (b *Broker[T]) Subscribers() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.subs)
}

// Run starts the broker and blocks until ctx ends. listen may be nil, leaving
// only the safety poll and Notify. When Run returns, every subscription is
// closed and Subscribe fails.
func (b *Broker[T]) Run(ctx context.Context, listen ListenFunc) {
	defer b.stop()

	// Start after the newest row.
	delay := brokerRetryMin
	for {
		id, err := b.cfg.LatestID(ctx)
		if err == nil {
			b.mu.Lock()
			b.lastSent = id
			b.mu.Unlock()
			close(b.ready)
			break
		}
		if ctx.Err() != nil {
			return
		}
		b.cfg.Logger.Warn("inbox broker: reading the newest id failed; retrying", "err", err, "in", delay)
		if !sleepCtx(ctx, delay) {
			return
		}
		delay = min(delay*2, brokerRetryMax)
	}

	if listen != nil {
		go b.listenLoop(ctx, listen)
	}
	t := time.NewTicker(b.cfg.Poll)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-b.wake:
		case <-t.C:
		}
		b.catchUp(ctx)
	}
}

func (b *Broker[T]) stop() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.stopped = true
	for s := range b.subs {
		b.dropLocked(s)
	}
	close(b.done)
}

// catchUp publishes every row after lastSent. Only Run's goroutine calls it,
// so lastSent has a single writer.
func (b *Broker[T]) catchUp(ctx context.Context) {
	for {
		b.mu.Lock()
		after := b.lastSent
		b.mu.Unlock()
		rows, err := b.cfg.LoadAfter(ctx, after, brokerBatch)
		if err != nil {
			if ctx.Err() == nil {
				b.cfg.Logger.Warn("inbox broker: reading new notifications failed", "after_id", after, "err", err)
			}
			return
		}
		b.publish(rows)
		if len(rows) < brokerBatch {
			return
		}
	}
}

func (b *Broker[T]) publish(rows []T) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, r := range rows {
		id := b.cfg.ID(r)
		if id <= b.lastSent {
			continue
		}
		b.lastSent = id
		for s := range b.subs {
			select {
			case s.c <- r:
			default:
				// Too far behind: drop it rather than stall everyone. The
				// client reconnects and backfills from its last id.
				b.cfg.Logger.Warn("inbox broker: dropping a slow subscriber", "at_id", id)
				b.dropLocked(s)
			}
		}
	}
}

func (b *Broker[T]) listenLoop(ctx context.Context, listen ListenFunc) {
	delay := brokerRetryMin
	for ctx.Err() == nil {
		started := time.Now()
		err := listen(ctx, b.Notify)
		if ctx.Err() != nil {
			return
		}
		if time.Since(started) > time.Minute {
			delay = brokerRetryMin // it had been working: retry quickly
		}
		b.cfg.Logger.Warn("inbox broker: LISTEN connection lost; the safety poll covers the gap", "err", err, "retry_in", delay)
		if !sleepCtx(ctx, delay) {
			return
		}
		delay = min(delay*2, brokerRetryMax)
	}
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// PoolListener LISTENs for Store.Write's NOTIFY on a connection taken out of
// pool for good (a LISTENing connection can't be shared), and closes it when
// it returns.
func PoolListener(pool *pgxpool.Pool) ListenFunc {
	return func(ctx context.Context, notify func()) error {
		pc, err := pool.Acquire(ctx)
		if err != nil {
			return fmt.Errorf("acquire connection: %w", err)
		}
		conn := pc.Hijack()
		defer func() {
			closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_ = conn.Close(closeCtx)
		}()
		if _, err := conn.Exec(ctx, "LISTEN "+NotifyChannel); err != nil {
			return fmt.Errorf("LISTEN %s: %w", NotifyChannel, err)
		}
		notify()
		for {
			if _, err := conn.WaitForNotification(ctx); err != nil {
				return fmt.Errorf("wait for notification: %w", err)
			}
			notify()
		}
	}
}
