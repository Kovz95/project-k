package main

import (
	"context"
	"strconv"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// fakeFeed is an in-memory inbox_notifications for the stream tests.
type fakeFeed struct {
	mu  sync.Mutex
	ids []int64
	// onLoad runs inside each backfill read, before the rows are picked.
	onLoad func()
}

func (f *fakeFeed) add(n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	next := int64(len(f.ids)) + 1
	for i := 0; i < n; i++ {
		f.ids = append(f.ids, next+int64(i))
	}
}

func (f *fakeFeed) load(_ context.Context, after int64, limit int32) ([]*inboxv1.InboxNotification, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []*inboxv1.InboxNotification
	for _, id := range f.ids {
		if id > after && len(out) < int(limit) {
			out = append(out, &inboxv1.InboxNotification{Id: id, Ticker: "T"})
		}
	}
	return out, nil
}

func (f *fakeFeed) latest(context.Context) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return int64(len(f.ids)), nil
}

type fakeEventStream struct {
	grpc.ServerStream
	ctx    context.Context
	events chan *inboxv1.StreamNotificationsResponse
}

func (f *fakeEventStream) Context() context.Context { return f.ctx }
func (f *fakeEventStream) Send(m *inboxv1.StreamNotificationsResponse) error {
	f.events <- m
	return nil
}

type streamHarness struct {
	t      *testing.T
	feed   *fakeFeed
	broker *liveBroker
	srv    *InboxServer
	stop   context.CancelFunc // stops the broker
}

func newStreamHarness(t *testing.T, rows int) *streamHarness {
	t.Helper()
	feed := &fakeFeed{}
	feed.add(rows)
	b := inbox.NewBroker(inbox.BrokerConfig[*inboxv1.InboxNotification]{
		LoadAfter: feed.load,
		LatestID:  feed.latest,
		ID:        (*inboxv1.InboxNotification).GetId,
		Poll:      time.Hour,
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { b.Run(ctx, nil); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	srv := &InboxServer{broker: b, loadAfter: func(ctx context.Context, after int64, limit int32) ([]*inboxv1.InboxNotification, error) {
		if feed.onLoad != nil {
			feed.onLoad()
		}
		return feed.load(ctx, after, limit)
	}}
	return &streamHarness{t: t, feed: feed, broker: b, srv: srv, stop: cancel}
}

// open starts StreamNotifications; cancel ends the client side, and err
// receives the handler's result.
func (h *streamHarness) open(afterID int64) (*fakeEventStream, context.CancelFunc, <-chan error) {
	ctx, cancel := context.WithCancel(context.Background())
	h.t.Cleanup(cancel)
	st := &fakeEventStream{ctx: ctx, events: make(chan *inboxv1.StreamNotificationsResponse, 1000)}
	errc := make(chan error, 1)
	go func() { errc <- h.srv.StreamNotifications(&inboxv1.StreamNotificationsRequest{AfterId: afterID}, st) }()
	return st, cancel, errc
}

// next returns the next event as "n<id>" or "hb<latest>[r]".
func (h *streamHarness) next(st *fakeEventStream) string {
	h.t.Helper()
	select {
	case ev := <-st.events:
		if n := ev.GetNotification(); n != nil {
			return "n" + itoa(n.GetId())
		}
		hb := ev.GetHeartbeat()
		s := "hb" + itoa(hb.GetLatestId())
		if hb.GetResync() {
			s += "r"
		}
		return s
	case <-time.After(5 * time.Second):
		h.t.Fatal("no event within 5s")
		return ""
	}
}

func (h *streamHarness) expect(st *fakeEventStream, want ...string) {
	h.t.Helper()
	for _, w := range want {
		if got := h.next(st); got != w {
			h.t.Fatalf("event = %s, want %s (sequence %v)", got, w, want)
		}
	}
}

func (h *streamHarness) expectQuiet(st *fakeEventStream) {
	h.t.Helper()
	select {
	case ev := <-st.events:
		h.t.Fatalf("unexpected event %v", ev)
	case <-time.After(50 * time.Millisecond):
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

func TestStreamLiveOnly(t *testing.T) {
	h := newStreamHarness(t, 3)
	st, _, _ := h.open(0)
	h.expect(st, "hb3") // caught up at the newest row; nothing older is sent
	h.feed.add(2)
	h.broker.Notify()
	h.expect(st, "n4", "n5")
}

func TestStreamBackfillThenLive(t *testing.T) {
	h := newStreamHarness(t, 3)
	st, _, _ := h.open(1)
	h.expect(st, "n2", "n3", "hb3")
	h.feed.add(1)
	h.broker.Notify()
	h.expect(st, "n4")
}

func TestStreamSkipsRowsSentInBackfill(t *testing.T) {
	h := newStreamHarness(t, 3)
	// A write lands while the backfill is read: row 4 is both in the
	// backfill and published to the subscription.
	var once sync.Once
	h.feed.onLoad = func() {
		once.Do(func() {
			h.feed.add(1)
			h.broker.Notify()
			time.Sleep(20 * time.Millisecond) // let the broker publish it
		})
	}
	st, _, _ := h.open(1)
	h.expect(st, "n2", "n3", "n4", "hb4")
	h.expectQuiet(st) // no second n4
	h.feed.add(1)
	h.broker.Notify()
	h.expect(st, "n5")
}

func TestStreamResyncWhenTooFarBehind(t *testing.T) {
	h := newStreamHarness(t, streamBackfillLimit+50)
	st, _, _ := h.open(10)
	h.expect(st, "hb"+itoa(streamBackfillLimit+50)+"r")
	h.expectQuiet(st)
}

func TestStreamHeartbeats(t *testing.T) {
	old := streamHeartbeatEvery
	streamHeartbeatEvery = 20 * time.Millisecond
	t.Cleanup(func() { streamHeartbeatEvery = old })
	h := newStreamHarness(t, 2)
	st, _, _ := h.open(0)
	h.expect(st, "hb2", "hb2")
	h.feed.add(1)
	h.broker.Notify()
	// The next heartbeat carries the new position.
	for {
		if ev := h.next(st); ev == "hb3" {
			return
		}
	}
}

func TestStreamEnds(t *testing.T) {
	h := newStreamHarness(t, 1)

	if err := h.srv.StreamNotifications(&inboxv1.StreamNotificationsRequest{AfterId: -1}, &fakeEventStream{ctx: context.Background()}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("negative after_id: err = %v, want InvalidArgument", err)
	}

	st, cancel, errc := h.open(0)
	h.expect(st, "hb1")
	cancel()
	if err := <-errc; err != nil {
		t.Fatalf("client cancel: err = %v, want nil", err)
	}

	st, _, errc = h.open(0)
	h.expect(st, "hb1")
	h.stop()
	if err := <-errc; status.Code(err) != codes.Unavailable {
		t.Fatalf("broker stop: err = %v, want Unavailable", err)
	}
	if n := h.broker.Subscribers(); n != 0 {
		t.Fatalf("subscribers = %d after the streams ended", n)
	}
}
