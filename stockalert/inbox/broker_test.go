package inbox

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// fakeRows is an in-memory table of ids standing in for inbox_notifications.
type fakeRows struct {
	mu        sync.Mutex
	ids       []int64
	failLoads int // fail this many LoadAfter calls first
}

func (f *fakeRows) add(n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	next := int64(1)
	if len(f.ids) > 0 {
		next = f.ids[len(f.ids)-1] + 1
	}
	for i := 0; i < n; i++ {
		f.ids = append(f.ids, next+int64(i))
	}
}

func (f *fakeRows) loadAfter(_ context.Context, after int64, limit int32) ([]int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failLoads > 0 {
		f.failLoads--
		return nil, errors.New("db down")
	}
	var out []int64
	for _, id := range f.ids {
		if id > after && len(out) < int(limit) {
			out = append(out, id)
		}
	}
	return out, nil
}

func (f *fakeRows) latest(context.Context) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.ids) == 0 {
		return 0, nil
	}
	return f.ids[len(f.ids)-1], nil
}

func newTestBroker(t *testing.T, rows *fakeRows, cfg BrokerConfig[int64], listen ListenFunc) (*Broker[int64], context.CancelFunc) {
	t.Helper()
	cfg.LoadAfter = rows.loadAfter
	if cfg.LatestID == nil {
		cfg.LatestID = rows.latest
	}
	cfg.ID = func(id int64) int64 { return id }
	if cfg.Poll == 0 {
		cfg.Poll = time.Hour // tests drive catch-ups through Notify
	}
	b := NewBroker(cfg)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { b.Run(ctx, listen); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	return b, cancel
}

func subscribe(t *testing.T, b *Broker[int64]) (*Subscription[int64], int64) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	s, start, err := b.Subscribe(ctx)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	return s, start
}

// receive reads n rows, failing on a closed channel or a timeout.
func receive(t *testing.T, s *Subscription[int64], n int) []int64 {
	t.Helper()
	var got []int64
	deadline := time.After(5 * time.Second)
	for len(got) < n {
		select {
		case id, ok := <-s.C:
			if !ok {
				t.Fatalf("subscription closed after %v, want %d rows", got, n)
			}
			got = append(got, id)
		case <-deadline:
			t.Fatalf("timed out with %v, want %d rows", got, n)
		}
	}
	return got
}

func wantIDs(t *testing.T, got []int64, from int64) {
	t.Helper()
	for i, id := range got {
		if id != from+int64(i) {
			t.Fatalf("rows = %v, want consecutive ids from %d", got, from)
		}
	}
}

func TestBrokerStartsAfterNewestAndDeliversInOrder(t *testing.T) {
	rows := &fakeRows{}
	rows.add(3)
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{}, nil)
	s1, start := subscribe(t, b)
	s2, _ := subscribe(t, b)
	if start != 3 {
		t.Fatalf("start = %d, want 3 (the newest row when the broker started)", start)
	}
	rows.add(2)
	b.Notify()
	wantIDs(t, receive(t, s1, 2), 4)
	wantIDs(t, receive(t, s2, 2), 4)

	// A catch-up with nothing new sends nothing.
	b.Notify()
	rows.add(1)
	b.Notify()
	wantIDs(t, receive(t, s1, 1), 6)
}

func TestBrokerCatchUpSpansBatches(t *testing.T) {
	rows := &fakeRows{}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{Buffer: 1000}, nil)
	s, start := subscribe(t, b)
	if start != 0 {
		t.Fatalf("start = %d, want 0 on an empty table", start)
	}
	rows.add(brokerBatch*2 + 7)
	b.Notify()
	wantIDs(t, receive(t, s, brokerBatch*2+7), 1)
}

func TestBrokerDropsSlowSubscriber(t *testing.T) {
	rows := &fakeRows{}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{Buffer: 2}, nil)
	slow, _ := subscribe(t, b)
	rows.add(2)
	b.Notify()
	// Wait for the broker to fill slow's buffer before adding more.
	deadline := time.Now().Add(5 * time.Second)
	for len(slow.C) < 2 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	fast, _ := subscribe(t, b)
	rows.add(3)
	b.Notify()
	wantIDs(t, receive(t, fast, 3), 3)

	// slow keeps what it had buffered, then its channel is closed.
	wantIDs(t, receive(t, slow, 2), 1)
	if _, ok := <-slow.C; ok {
		t.Fatal("slow subscriber still open after overflowing its buffer")
	}
	if n := b.Subscribers(); n != 1 {
		t.Fatalf("subscribers = %d, want 1", n)
	}
	slow.Close() // closing a dropped subscription is fine
}

func TestBrokerSafetyPollWithoutNotify(t *testing.T) {
	rows := &fakeRows{}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{Poll: 20 * time.Millisecond}, nil)
	s, _ := subscribe(t, b)
	rows.add(1)
	wantIDs(t, receive(t, s, 1), 1)
}

func TestBrokerRetriesFailedLoad(t *testing.T) {
	rows := &fakeRows{failLoads: 1}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{}, nil)
	s, _ := subscribe(t, b)
	rows.add(1)
	// The first catch-up fails; later ones (pokes can coalesce) deliver.
	deadline := time.After(5 * time.Second)
	for {
		b.Notify()
		select {
		case id, ok := <-s.C:
			if !ok || id != 1 {
				t.Fatalf("got %d (open %v), want row 1", id, ok)
			}
			return
		case <-time.After(20 * time.Millisecond):
		case <-deadline:
			t.Fatal("row never delivered after a failed load")
		}
	}
}

func TestBrokerListenerNotifiesAndReconnects(t *testing.T) {
	old := brokerRetryMin
	brokerRetryMin = 10 * time.Millisecond
	t.Cleanup(func() { brokerRetryMin = old })

	rows := &fakeRows{}
	var calls atomic.Int32
	pokes := make(chan struct{})
	listen := func(ctx context.Context, notify func()) error {
		if calls.Add(1) == 1 {
			return errors.New("connection refused") // first attempt fails
		}
		notify()
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-pokes:
				notify()
			}
		}
	}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{}, listen)
	s, _ := subscribe(t, b)
	rows.add(1)
	pokes <- struct{}{} // blocks until the second listen attempt is up
	wantIDs(t, receive(t, s, 1), 1)
	if calls.Load() < 2 {
		t.Fatalf("listen called %d times, want a retry", calls.Load())
	}
}

func TestBrokerStopClosesSubscribers(t *testing.T) {
	rows := &fakeRows{}
	b, cancel := newTestBroker(t, rows, BrokerConfig[int64]{}, nil)
	s, _ := subscribe(t, b)
	cancel()
	select {
	case _, ok := <-s.C:
		if ok {
			t.Fatal("got a row, want the subscription closed")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("subscription not closed after the broker stopped")
	}
	if _, _, err := b.Subscribe(context.Background()); !errors.Is(err, ErrBrokerStopped) {
		t.Fatalf("Subscribe after stop: err = %v, want ErrBrokerStopped", err)
	}
}

func TestBrokerSubscribeWaitsForStart(t *testing.T) {
	old := brokerRetryMin
	brokerRetryMin = 10 * time.Millisecond
	t.Cleanup(func() { brokerRetryMin = old })

	rows := &fakeRows{}
	rows.add(5)
	var failures atomic.Int32
	latest := func(ctx context.Context) (int64, error) {
		if failures.Add(1) <= 2 {
			return 0, errors.New("db starting")
		}
		return rows.latest(ctx)
	}
	b, _ := newTestBroker(t, rows, BrokerConfig[int64]{LatestID: latest}, nil)
	_, start := subscribe(t, b)
	if start != 5 {
		t.Fatalf("start = %d, want 5", start)
	}

	// A subscriber that gives up before the broker starts gets its ctx error.
	never := NewBroker(BrokerConfig[int64]{LoadAfter: rows.loadAfter, LatestID: rows.latest, ID: func(id int64) int64 { return id }})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if _, _, err := never.Subscribe(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Subscribe before Run: err = %v, want DeadlineExceeded", err)
	}
}
