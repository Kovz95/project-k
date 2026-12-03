package inbox

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
)

// TestStoreWriteIntegration writes through a real Postgres: migrations, routing
// from the tables, deliveries, and the NOTIFY. It runs only when
// INBOX_TEST_DATABASE_URL is set (e.g. the local docker postgres) and removes
// everything it creates.
func TestStoreWriteIntegration(t *testing.T) {
	dsn := os.Getenv("INBOX_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("INBOX_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	// A cleanup, not a defer: the row cleanup below must run before the pool
	// closes, and cleanups run after defers, last registered first.
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	suffix := fmt.Sprint(time.Now().UnixNano())
	economy := "InboxTestEconomy" + suffix
	ticker := "ZZINBOX" + suffix

	var routed, watched string
	for name, dst := range map[string]*string{"inbox-test-routed-" + suffix: &routed, "inbox-test-watch-" + suffix: &watched} {
		if err := pool.QueryRow(ctx, `INSERT INTO inbox_channels (name) VALUES ($1) RETURNING id::text`, name).Scan(dst); err != nil {
			t.Fatalf("create channel: %v", err)
		}
	}
	var notifIDs []int64
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_notifications WHERE id = ANY($1)`, notifIDs)
		_, _ = pool.Exec(ctx, `DELETE FROM inbox_channels WHERE id::text = ANY($1)`, []string{routed, watched})
	})
	if _, err := pool.Exec(ctx, `INSERT INTO inbox_routes (route_key, timeframe, channel_id) VALUES ($1, 'daily', $2::uuid)`, economy, routed); err != nil {
		t.Fatalf("create route: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO inbox_channel_rules (channel_id, kind, value) VALUES ($1::uuid, 'ticker', $2)`, watched, ticker); err != nil {
		t.Fatalf("create rule: %v", err)
	}

	listener, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire listener: %v", err)
	}
	defer listener.Release()
	if _, err := listener.Exec(ctx, "LISTEN "+NotifyChannel); err != nil {
		t.Fatalf("listen: %v", err)
	}

	ns := []Notification{
		{Source: SourceTest, AlertID: "a1", Ticker: ticker, Timeframe: "daily", Economy: economy,
			Conditions: []Condition{{Text: "close > 1", Met: true, ValuesText: "**2**"}}},
		{Source: SourceTest, Ticker: "ZZOTHER" + suffix, Timeframe: "daily", Economy: "NoSuchEconomy" + suffix},
	}
	n, err := NewStore(pool, nil).Write(ctx, ns)
	if err != nil || n != 2 {
		t.Fatalf("Write = %d, %v; want 2, nil", n, err)
	}

	rows, err := pool.Query(ctx, `SELECT id, ticker, conditions FROM inbox_notifications WHERE ticker = ANY($1) ORDER BY id`,
		[]string{ticker, "ZZOTHER" + suffix})
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	var condJSON [][]byte
	for rows.Next() {
		var id int64
		var tk string
		var c []byte
		if err := rows.Scan(&id, &tk, &c); err != nil {
			t.Fatalf("scan: %v", err)
		}
		notifIDs = append(notifIDs, id)
		condJSON = append(condJSON, c)
	}
	rows.Close()
	if len(notifIDs) != 2 {
		t.Fatalf("stored %d notifications, want 2", len(notifIDs))
	}
	var conds []Condition
	if err := json.Unmarshal(condJSON[0], &conds); err != nil || len(conds) != 1 || conds[0].ValuesText != "**2**" {
		t.Errorf("conditions round-trip: %s (%v)", condJSON[0], err)
	}
	if string(condJSON[1]) != "[]" {
		t.Errorf("empty conditions stored as %s, want []", condJSON[1])
	}

	var got []string
	drows, err := pool.Query(ctx, `SELECT channel_id::text FROM inbox_deliveries WHERE notification_id = $1 ORDER BY channel_id`, notifIDs[0])
	if err != nil {
		t.Fatalf("read deliveries: %v", err)
	}
	for drows.Next() {
		var ch string
		_ = drows.Scan(&ch)
		got = append(got, ch)
	}
	drows.Close()
	if len(got) != 2 || !(contains(got, routed) && contains(got, watched)) {
		t.Errorf("first notification delivered to %v, want routed %s + watched %s", got, routed, watched)
	}
	var otherDeliveries int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM inbox_deliveries WHERE notification_id = $1`, notifIDs[1]).Scan(&otherDeliveries)
	if otherDeliveries != 0 {
		t.Errorf("unrouted notification has %d deliveries, want 0", otherDeliveries)
	}

	waitCtx, waitCancel := context.WithTimeout(ctx, 5*time.Second)
	defer waitCancel()
	note, err := listener.Conn().WaitForNotification(waitCtx)
	if err != nil {
		t.Fatalf("no NOTIFY received: %v", err)
	}
	var payload struct {
		MaxID int64 `json:"max_id"`
		Count int   `json:"count"`
	}
	if err := json.Unmarshal([]byte(note.Payload), &payload); err != nil || payload.MaxID != notifIDs[1] || payload.Count != 2 {
		t.Errorf("NOTIFY payload %q, want max_id=%d count=2", note.Payload, notifIDs[1])
	}
}

func contains(xs []string, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}
