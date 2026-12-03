package inbox

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
	db "stockalert/database/generated"
)

func TestRetentionFromEnv(t *testing.T) {
	day := 24 * time.Hour
	cases := map[string]time.Duration{"": 90 * day, "30": 30 * day, " 7 ": 7 * day, "0": 0, "-5": 0, "abc": 90 * day}
	for v, want := range cases {
		t.Setenv("INBOX_RETENTION_DAYS", v)
		if got := RetentionFromEnv(nil); got != want {
			t.Errorf("INBOX_RETENTION_DAYS=%q: %v, want %v", v, got, want)
		}
	}
}

// TestPruneIntegration deletes a notification dated 2000 and keeps one from
// now. Opt-in like TestStoreWriteIntegration; the cutoff (2000-01-02) can't
// touch real data.
func TestPruneIntegration(t *testing.T) {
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
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	var oldID, newID int64
	if err := pool.QueryRow(ctx, `INSERT INTO inbox_notifications (source, ticker, timeframe, created_at)
		VALUES ('test', 'ZZPRUNE', 'daily', '2000-01-01T00:00:00Z') RETURNING id`).Scan(&oldID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO inbox_notifications (source, ticker, timeframe)
		VALUES ('test', 'ZZPRUNE', 'daily') RETURNING id`).Scan(&newID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM inbox_notifications WHERE id = ANY($1)`, []int64{oldID, newID})
	})
	n, err := Prune(ctx, db.New(pool), time.Date(2000, 1, 2, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatalf("prune: %v", err)
	}
	if n < 1 {
		t.Errorf("pruned %d, want at least the 2000 row", n)
	}
	var left []int64
	rows, err := pool.Query(ctx, `SELECT id FROM inbox_notifications WHERE id = ANY($1) ORDER BY id`, []int64{oldID, newID})
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id int64
		_ = rows.Scan(&id)
		left = append(left, id)
	}
	if len(left) != 1 || left[0] != newID {
		t.Errorf("left %v, want only the new row %d", left, newID)
	}
}
