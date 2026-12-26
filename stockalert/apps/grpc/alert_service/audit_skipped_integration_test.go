package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/alert"
	"stockalert/database"
	alertv1 "stockalert/gen/go/alert/v1"
)

// TestAuditSkippedIntegration holds the audit pages to one rule through a real
// Postgres: a check the checker skipped (the alert already fired that day, or
// is off) is not a failed price read. An hourly alert that fires at 10:40 is
// skipped six more times that session, and each of those rows was counted as a
// price failure (2026-12-26: 456 of 4,120 hourly checks in 14 days, none of
// them a real one). It runs only when LISTS_TEST_DATABASE_URL is set
// (stockalert-ci.yml sets it to its throwaway database). It removes what it
// writes.
func TestAuditSkippedIntegration(t *testing.T) {
	dsn := os.Getenv("LISTS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("LISTS_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	s := testAlertServer(pool)

	const ticker, alertID = "ZZAUDITSKIP", "00000000-0000-4000-8000-0000000a5d17"
	clean := func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM alert_audits WHERE ticker = $1`, ticker); err != nil {
			t.Errorf("clean up: %v", err)
		}
	}
	clean()
	t.Cleanup(clean)

	before, err := s.GetPerformanceMetrics(ctx, &alertv1.GetPerformanceMetricsRequest{Days: 1})
	if err != nil {
		t.Fatalf("GetPerformanceMetrics before: %v", err)
	}

	// Two checks that read prices (one fired), two skipped (one as the checker
	// writes it now, one as it wrote it before the reason was kept), and one
	// whose prices really were missing.
	now := time.Now().UTC()
	rows := []struct {
		pulled, evaluated, triggered bool
		reason, errMsg               any
	}{
		{true, true, false, nil, nil},
		{true, true, true, "conditions_met", nil},
		{false, false, false, alert.SkipAlreadyTriggered, nil},
		{false, false, false, nil, nil},
		{false, false, false, nil, "no price data available"},
	}
	for i, r := range rows {
		if _, err := pool.Exec(ctx, `
			INSERT INTO alert_audits (timestamp, alert_id, ticker, exchange, timeframe, evaluation_type,
				price_data_pulled, conditions_evaluated, alert_triggered, trigger_reason, error_message)
			VALUES ($1, $2, $3, 'NYSE', '1h', 'hourly', $4, $5, $6, $7, $8)`,
			now.Add(-time.Duration(i)*time.Minute), alertID, ticker, r.pulled, r.evaluated, r.triggered, r.reason, r.errMsg,
		); err != nil {
			t.Fatalf("insert row %d: %v", i, err)
		}
	}

	logCount := func(statusFilter string) int64 {
		t.Helper()
		res, err := s.GetAuditLog(ctx, &alertv1.GetAuditLogRequest{Days: 1, Ticker: ticker, StatusFilter: statusFilter})
		if err != nil {
			t.Fatalf("GetAuditLog %q: %v", statusFilter, err)
		}
		if int64(len(res.GetRows())) != res.GetTotalCount() {
			t.Fatalf("GetAuditLog %q: %d rows, total %d", statusFilter, len(res.GetRows()), res.GetTotalCount())
		}
		return res.GetTotalCount()
	}
	for filter, want := range map[string]int64{"": 5, "success": 2, "error": 1, "skipped": 2, "triggered": 1} {
		if got := logCount(filter); got != want {
			t.Errorf("the audit log's %q filter lists %d of the five checks, want %d", filter, got, want)
		}
	}
	errs, err := s.GetAuditLog(ctx, &alertv1.GetAuditLogRequest{Days: 1, Ticker: ticker, StatusFilter: "error"})
	if err != nil {
		t.Fatal(err)
	}
	if len(errs.GetRows()) != 1 || errs.GetRows()[0].GetErrorMessage() != "no price data available" {
		t.Errorf("the error filter must list the check whose prices were missing and no skipped one: %v", errs.GetRows())
	}

	failed, err := s.GetFailedPriceData(ctx, &alertv1.GetFailedPriceDataRequest{Days: 1})
	if err != nil {
		t.Fatalf("GetFailedPriceData: %v", err)
	}
	var failures int64 = -1
	for _, r := range failed.GetRows() {
		if r.GetTicker() == ticker {
			failures = r.GetFailureCount()
		}
	}
	if failures != 1 {
		t.Errorf("failed price reads for the alert = %d, want 1: a skipped check is not a failed read", failures)
	}

	after, err := s.GetPerformanceMetrics(ctx, &alertv1.GetPerformanceMetricsRequest{Days: 1})
	if err != nil {
		t.Fatalf("GetPerformanceMetrics after: %v", err)
	}
	if d := after.GetTotalChecks() - before.GetTotalChecks(); d != 3 {
		t.Errorf("checks made rose by %d, want 3 (the two skipped ones are not checks made)", d)
	}
	if d := after.GetSuccessfulPricePulls() - before.GetSuccessfulPricePulls(); d != 2 {
		t.Errorf("price reads rose by %d, want 2", d)
	}
	if d := after.GetTotalErrors() - before.GetTotalErrors(); d != 1 {
		t.Errorf("errors rose by %d, want 1", d)
	}

	summary, err := s.GetAuditSummary(ctx, &alertv1.GetAuditSummaryRequest{Days: 1})
	if err != nil {
		t.Fatalf("GetAuditSummary: %v", err)
	}
	found := false
	for _, r := range summary.GetRows() {
		if r.GetTicker() != ticker {
			continue
		}
		found = true
		if r.GetTotalChecks() != 3 || r.GetSuccessfulPricePulls() != 2 || r.GetSuccessfulEvaluations() != 2 {
			t.Errorf("the alert's summary: %d checks, %d price reads, %d evaluations, want 3, 2 and 2",
				r.GetTotalChecks(), r.GetSuccessfulPricePulls(), r.GetSuccessfulEvaluations())
		}
	}
	if !found {
		t.Error("the alert is missing from the audit summary")
	}
}
