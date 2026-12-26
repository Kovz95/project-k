package discord

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	db "stockalert/database/generated"
)

func TestParseDeliverySettings(t *testing.T) {
	cases := []struct {
		payload string
		want    DeliverySettings
		bad     bool
	}{
		{"", DeliverySettings{true, true}, false},
		{"{}", DeliverySettings{true, true}, false},
		{"null", DeliverySettings{true, true}, false},
		{`{"alerts":false}`, DeliverySettings{false, true}, false},
		{`{"status":false}`, DeliverySettings{true, false}, false},
		{`{"alerts":false,"status":false}`, DeliverySettings{false, false}, false},
		{`{"alerts":null,"status":true,"extra":1}`, DeliverySettings{true, true}, false},
		{`{"alerts":`, DeliverySettings{true, true}, true},
	}
	for _, c := range cases {
		got, err := ParseDeliverySettings([]byte(c.payload))
		if (err != nil) != c.bad {
			t.Errorf("%q: err = %v, want bad=%v", c.payload, err, c.bad)
		}
		if got != c.want {
			t.Errorf("%q: got %+v, want %+v", c.payload, got, c.want)
		}
	}
}

// fakeDocs answers GetAppDocument with whatever payload/err it holds.
type fakeDocs struct {
	payload atomic.Value // string
	err     atomic.Value // error wrapper
	calls   atomic.Int32
}

type errBox struct{ err error }

func newFakeDocs(payload string, err error) *fakeDocs {
	f := &fakeDocs{}
	f.set(payload, err)
	return f
}

func (f *fakeDocs) set(payload string, err error) {
	f.payload.Store(payload)
	f.err.Store(errBox{err})
}

func (f *fakeDocs) GetAppDocument(_ context.Context, key string) (db.AppDocument, error) {
	f.calls.Add(1)
	if key != DeliveryDocumentKey {
		return db.AppDocument{}, errors.New("wrong key " + key)
	}
	if e := f.err.Load().(errBox).err; e != nil {
		return db.AppDocument{}, e
	}
	return db.AppDocument{DocumentKey: key, Payload: []byte(f.payload.Load().(string))}, nil
}

func TestDeliveryGateDefaultsAndCache(t *testing.T) {
	docs := newFakeDocs("", pgx.ErrNoRows)
	g := NewDeliveryGate(docs, time.Hour, nil)
	if !g.AlertsEnabled() || !g.StatusEnabled() {
		t.Fatal("no document should mean both on")
	}
	docs.set(`{"alerts":false}`, nil)
	if !g.AlertsEnabled() {
		t.Fatal("within the TTL the gate should keep its last read")
	}
	if n := docs.calls.Load(); n != 1 {
		t.Fatalf("reads = %d, want 1 (cached)", n)
	}
}

func TestDeliveryGateRereadsAfterTTL(t *testing.T) {
	docs := newFakeDocs(`{"alerts":false,"status":true}`, nil)
	g := NewDeliveryGate(docs, 20*time.Millisecond, nil)
	if g.AlertsEnabled() || !g.StatusEnabled() {
		t.Fatalf("got %+v, want alerts off, status on", g.Settings(context.Background()))
	}
	docs.set(`{"alerts":true,"status":false}`, nil)
	time.Sleep(30 * time.Millisecond)
	if !g.AlertsEnabled() {
		t.Fatal("after the TTL the gate should see alerts back on")
	}
	if g.StatusEnabled() {
		t.Fatal("after the TTL the gate should see status off")
	}
}

func TestDeliveryGateKeepsLastOnError(t *testing.T) {
	docs := newFakeDocs(`{"alerts":false}`, nil)
	g := NewDeliveryGate(docs, time.Millisecond, nil)
	if g.AlertsEnabled() {
		t.Fatal("want alerts off")
	}
	docs.set("", errors.New("connection refused"))
	time.Sleep(3 * time.Millisecond)
	if g.AlertsEnabled() {
		t.Fatal("a read error must keep the last switches (off), not turn alerts back on")
	}
	docs.set(`{"alerts":`, nil) // a bad document is kept out too
	time.Sleep(3 * time.Millisecond)
	if g.AlertsEnabled() {
		t.Fatal("a bad document must keep the last switches")
	}
}

func TestDeliveryGateErrorBeforeFirstReadIsOn(t *testing.T) {
	g := NewDeliveryGate(newFakeDocs("", errors.New("down")), time.Hour, nil)
	if !g.AlertsEnabled() || !g.StatusEnabled() {
		t.Fatal("with nothing read yet, the gate should send as before the switches existed")
	}
}

// webhook counts the posts it receives.
func webhook(t *testing.T) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var n atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(srv.Close)
	return srv, &n
}

func quickNotifier(docs DocumentGetter) *Notifier {
	n := NewNotifier()
	n.MinInterval = 0
	if docs != nil {
		n.Delivery = NewDeliveryGate(docs, time.Millisecond, nil)
	}
	return n
}

func TestNotifierHonoursDeliverySwitches(t *testing.T) {
	t.Setenv("DISCORD_SEND_ENABLED", "true")
	srv, posts := webhook(t)
	docs := newFakeDocs(`{"alerts":false,"status":true}`, nil)
	n := quickNotifier(docs)

	if err := n.SendEmbeds(srv.URL, []Embed{{Title: "AAPL"}}); err != nil {
		t.Fatal(err)
	}
	if got := posts.Load(); got != 0 {
		t.Fatalf("alerts off: %d posts, want 0", got)
	}
	if err := n.SendMessage(srv.URL, "Daily Alert Check Started"); err != nil {
		t.Fatal(err)
	}
	if got := posts.Load(); got != 1 {
		t.Fatalf("status on: %d posts, want 1", got)
	}

	docs.set(`{"alerts":true,"status":false}`, nil)
	time.Sleep(3 * time.Millisecond)
	_ = n.SendMessage(srv.URL, "Daily Alert Check Complete")
	if got := posts.Load(); got != 1 {
		t.Fatalf("status off: %d posts, want still 1", got)
	}
	_ = n.SendEmbeds(srv.URL, []Embed{{Title: "MSFT"}})
	if got := posts.Load(); got != 2 {
		t.Fatalf("alerts on: %d posts, want 2", got)
	}
}

func TestNotifierWithoutGateSendsAsBefore(t *testing.T) {
	t.Setenv("DISCORD_SEND_ENABLED", "true")
	srv, posts := webhook(t)
	n := quickNotifier(nil)
	_ = n.SendEmbeds(srv.URL, []Embed{{Title: "AAPL"}})
	_ = n.SendMessage(srv.URL, "hi")
	if got := posts.Load(); got != 2 {
		t.Fatalf("%d posts, want 2", got)
	}
}

func TestServerSwitchStillWins(t *testing.T) {
	t.Setenv("DISCORD_SEND_ENABLED", "false")
	srv, posts := webhook(t)
	n := quickNotifier(newFakeDocs(`{"alerts":true,"status":true}`, nil))
	_ = n.SendEmbeds(srv.URL, []Embed{{Title: "AAPL"}})
	_ = n.SendMessage(srv.URL, "hi")
	if got := posts.Load(); got != 0 {
		t.Fatalf("DISCORD_SEND_ENABLED=false: %d posts, want 0", got)
	}
}

func TestAccumulatorDropsWhileAlertsOff(t *testing.T) {
	t.Setenv("DISCORD_SEND_ENABLED", "true")
	srv, posts := webhook(t)
	docs := newFakeDocs(`{"alerts":false}`, nil)
	a := NewAccumulator(quickNotifier(docs))
	for i := 0; i < 12; i++ {
		a.Add(srv.URL, Embed{Title: "T"})
	}
	if sent, errs := a.FlushAll(); sent != 0 || errs != 0 {
		t.Fatalf("FlushAll = %d sent, %d errors; want 0, 0", sent, errs)
	}
	if posts.Load() != 0 {
		t.Fatal("alerts off: nothing should be posted")
	}
	if a.Len() != 0 {
		t.Fatal("the dropped batch must not stay queued")
	}

	// Back on: only what's added from now on is sent, not the dropped batch.
	docs.set(`{"alerts":true}`, nil)
	time.Sleep(3 * time.Millisecond)
	a.Add(srv.URL, Embed{Title: "NEW"})
	if sent, _ := a.FlushAll(); sent != 1 {
		t.Fatalf("sent = %d, want 1", sent)
	}
	if got := posts.Load(); got != 1 {
		t.Fatalf("%d posts, want 1", got)
	}
}
