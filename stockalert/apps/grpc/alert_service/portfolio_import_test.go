package main

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertv1 "stockalert/gen/go/alert/v1"
)

func testAlertPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		t.Skip("DATABASE_URL not set; skipping integration test")
	}

	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Fatalf("failed to create pool: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func testAlertServer(pool *pgxpool.Pool) *Server {
	return &Server{pool: pool}
}

func seedPortfolio(t *testing.T, pool *pgxpool.Pool, portfolioID string, tickers []string, pairs [][2]string) {
	t.Helper()
	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, `
		INSERT INTO portfolios (id, name, enabled, created_date, last_updated)
		VALUES ($1, $2, true, NOW(), NOW())
		ON CONFLICT DO NOTHING
	`, portfolioID, portfolioID); err != nil {
		t.Fatalf("insert portfolio: %v", err)
	}

	for _, ticker := range tickers {
		if _, err := conn.Exec(ctx, `
			INSERT INTO portfolio_stocks (portfolio_id, ticker)
			VALUES ($1, $2)
			ON CONFLICT DO NOTHING
		`, portfolioID, ticker); err != nil {
			t.Fatalf("insert holding %q: %v", ticker, err)
		}
	}

	for _, pair := range pairs {
		left, right, err := normalizePair(pair[0], pair[1])
		if err != nil {
			t.Fatalf("normalize pair: %v", err)
		}
		if _, err := conn.Exec(ctx, `
			INSERT INTO portfolio_pairs (portfolio_id, ticker1, ticker2)
			VALUES ($1, $2, $3)
			ON CONFLICT DO NOTHING
		`, portfolioID, left, right); err != nil {
			t.Fatalf("insert pair %q/%q: %v", left, right, err)
		}
	}

	t.Cleanup(func() {
		cleanupConn, cleanupErr := pool.Acquire(ctx)
		if cleanupErr != nil {
			return
		}
		defer cleanupConn.Release()

		cleanupConn.Exec(ctx, `DELETE FROM portfolio_pairs WHERE portfolio_id = $1`, portfolioID)
		cleanupConn.Exec(ctx, `DELETE FROM portfolio_stocks WHERE portfolio_id = $1`, portfolioID)
		cleanupConn.Exec(ctx, `DELETE FROM portfolios WHERE id = $1`, portfolioID)
	})
}

func TestImportPortfolioCsv_HoldingsWithDuplicates(t *testing.T) {
	pool := testAlertPool(t)
	server := testAlertServer(pool)

	portfolioID := "test-import-holdings"
	seedPortfolio(t, pool, portfolioID, []string{"AAPL"}, nil)

	resp, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: portfolioID,
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS,
		Rows: []*alertv1.PortfolioImportRow{
			{RowNumber: 1, Symbol: "msft"},
			{RowNumber: 2, Symbol: "AAPL"},
			{RowNumber: 3, Symbol: "  "},
			{RowNumber: 4, Symbol: "MSFT"},
		},
	})
	if err != nil {
		t.Fatalf("ImportPortfolioCsv error: %v", err)
	}

	if got, want := resp.GetSummary().GetHoldingsAdded(), int32(1); got != want {
		t.Fatalf("holdings_added=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetDuplicateHoldingsSkipped(), int32(2); got != want {
		t.Fatalf("duplicate_holdings_skipped=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetInvalidRows(), int32(1); got != want {
		t.Fatalf("invalid_rows=%d, want %d", got, want)
	}
	if len(resp.GetErrors()) != 1 {
		t.Fatalf("errors len=%d, want 1", len(resp.GetErrors()))
	}
	if len(resp.GetPortfolio().GetTickers()) != 2 {
		t.Fatalf("portfolio tickers len=%d, want 2", len(resp.GetPortfolio().GetTickers()))
	}
}

func TestImportPortfolioCsv_PairsAutoAddsHoldings(t *testing.T) {
	pool := testAlertPool(t)
	server := testAlertServer(pool)

	portfolioID := "test-import-pairs"
	seedPortfolio(t, pool, portfolioID, []string{"AAPL"}, nil)

	resp, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: portfolioID,
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_PAIRS,
		Rows: []*alertv1.PortfolioImportRow{
			{RowNumber: 1, Ticker1: "aapl", Ticker2: "msft"},
			{RowNumber: 2, Ticker1: "NVDA", Ticker2: "AMD"},
			{RowNumber: 3, Ticker1: "MSFT", Ticker2: "AAPL"},
			{RowNumber: 4, Ticker1: "SHOP", Ticker2: "SHOP"},
		},
	})
	if err != nil {
		t.Fatalf("ImportPortfolioCsv error: %v", err)
	}

	if got, want := resp.GetSummary().GetPairsAdded(), int32(2); got != want {
		t.Fatalf("pairs_added=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetAutoAddedHoldings(), int32(3); got != want {
		t.Fatalf("auto_added_holdings=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetDuplicatePairsSkipped(), int32(1); got != want {
		t.Fatalf("duplicate_pairs_skipped=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetInvalidRows(), int32(1); got != want {
		t.Fatalf("invalid_rows=%d, want %d", got, want)
	}
	if len(resp.GetPortfolio().GetPairs()) != 2 {
		t.Fatalf("portfolio pairs len=%d, want 2", len(resp.GetPortfolio().GetPairs()))
	}
	if len(resp.GetPortfolio().GetTickers()) != 4 {
		t.Fatalf("portfolio tickers len=%d, want 4", len(resp.GetPortfolio().GetTickers()))
	}
}

func TestImportPortfolioCsv_SameTickerPairRejected(t *testing.T) {
	pool := testAlertPool(t)
	server := testAlertServer(pool)

	portfolioID := "test-import-same-ticker"
	seedPortfolio(t, pool, portfolioID, nil, nil)

	resp, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: portfolioID,
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_PAIRS,
		Rows: []*alertv1.PortfolioImportRow{
			{RowNumber: 1, Ticker1: "QQQ", Ticker2: "qqq"},
		},
	})
	if err != nil {
		t.Fatalf("ImportPortfolioCsv error: %v", err)
	}

	if got, want := resp.GetSummary().GetInvalidRows(), int32(1); got != want {
		t.Fatalf("invalid_rows=%d, want %d", got, want)
	}
	if len(resp.GetErrors()) != 1 {
		t.Fatalf("errors len=%d, want 1", len(resp.GetErrors()))
	}
	if resp.GetErrors()[0].GetCode() != "SAME_TICKER" {
		t.Fatalf("error code=%q, want SAME_TICKER", resp.GetErrors()[0].GetCode())
	}
}

func TestImportPortfolioCsv_UnknownPortfolio(t *testing.T) {
	server := testAlertServer(testAlertPool(t))

	_, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: "does-not-exist",
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS,
		Rows: []*alertv1.PortfolioImportRow{
			{RowNumber: 1, Symbol: "AAPL"},
		},
	})
	if err == nil {
		t.Fatal("expected error for unknown portfolio")
	}

	st, ok := status.FromError(err)
	if !ok {
		t.Fatalf("expected grpc status error, got %T", err)
	}
	if st.Code() != codes.NotFound {
		t.Fatalf("status code=%v, want %v", st.Code(), codes.NotFound)
	}
}

func TestImportPortfolioCsv_RowLimitRejected(t *testing.T) {
	server := testAlertServer(testAlertPool(t))
	rows := make([]*alertv1.PortfolioImportRow, 1001)
	for index := range rows {
		rows[index] = &alertv1.PortfolioImportRow{
			RowNumber: int32(index + 1),
			Symbol:    "AAPL",
		}
	}

	_, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: "ignored",
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS,
		Rows:        rows,
	})
	if err == nil {
		t.Fatal("expected error for row limit")
	}

	st, ok := status.FromError(err)
	if !ok {
		t.Fatalf("expected grpc status error, got %T", err)
	}
	if st.Code() != codes.InvalidArgument {
		t.Fatalf("status code=%v, want %v", st.Code(), codes.InvalidArgument)
	}
}

func TestImportPortfolioCsv_NoOpWhenRowsAreDuplicateOrInvalid(t *testing.T) {
	pool := testAlertPool(t)
	server := testAlertServer(pool)

	portfolioID := "test-import-noop"
	seedPortfolio(t, pool, portfolioID, []string{"AAPL"}, nil)

	before, err := server.GetPortfolio(context.Background(), &alertv1.GetPortfolioRequest{
		PortfolioId: portfolioID,
	})
	if err != nil {
		t.Fatalf("GetPortfolio before import: %v", err)
	}

	resp, err := server.ImportPortfolioCsv(context.Background(), &alertv1.ImportPortfolioCsvRequest{
		PortfolioId: portfolioID,
		Mode:        alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS,
		Rows: []*alertv1.PortfolioImportRow{
			{RowNumber: 1, Symbol: "AAPL"},
			{RowNumber: 2, Symbol: ""},
		},
	})
	if err != nil {
		t.Fatalf("ImportPortfolioCsv error: %v", err)
	}

	if got, want := resp.GetSummary().GetHoldingsAdded(), int32(0); got != want {
		t.Fatalf("holdings_added=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetDuplicateHoldingsSkipped(), int32(1); got != want {
		t.Fatalf("duplicate_holdings_skipped=%d, want %d", got, want)
	}
	if got, want := resp.GetSummary().GetInvalidRows(), int32(1); got != want {
		t.Fatalf("invalid_rows=%d, want %d", got, want)
	}
	if resp.GetPortfolio().GetLastUpdated() != before.GetPortfolio().GetLastUpdated() {
		t.Fatalf("last_updated changed on no-op import: before=%q after=%q",
			before.GetPortfolio().GetLastUpdated(),
			resp.GetPortfolio().GetLastUpdated(),
		)
	}
}
