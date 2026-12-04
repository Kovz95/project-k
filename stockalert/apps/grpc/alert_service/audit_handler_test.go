package main

import (
	"context"
	"testing"
	"time"

	alertv1 "stockalert/gen/go/alert/v1"
)

// A window with no price pulls used to fail with "cache stats: cannot scan
// NULL into *int64" (SUM over no rows), which broke Alert Monitoring's
// overview whenever the scheduler hadn't run for the chosen number of days.
func TestGetPerformanceMetrics_NoPullsInWindow(t *testing.T) {
	pool := testAlertPool(t)
	ctx := context.Background()

	var pulls int64
	cutoff := time.Now().UTC().AddDate(0, 0, -1)
	if err := pool.QueryRow(ctx,
		"SELECT COUNT(*) FROM alert_audits WHERE timestamp >= $1 AND price_data_pulled = true", cutoff,
	).Scan(&pulls); err != nil {
		t.Fatalf("count pulls: %v", err)
	}
	if pulls > 0 {
		t.Skipf("%d price pulls in the last day; this test needs a window without any", pulls)
	}

	res, err := testAlertServer(pool).GetPerformanceMetrics(ctx, &alertv1.GetPerformanceMetricsRequest{Days: 1})
	if err != nil {
		t.Fatalf("GetPerformanceMetrics: %v", err)
	}
	if res.GetCacheHitRate() != 0 {
		t.Errorf("cache hit rate = %v, want 0 with no pulls", res.GetCacheHitRate())
	}
}
