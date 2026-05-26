package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertv1 "stockalert/gen/go/alert/v1"
)

func shortID() string {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func normalizePair(ticker1 string, ticker2 string) (string, string, error) {
	left := strings.TrimSpace(strings.ToUpper(ticker1))
	right := strings.TrimSpace(strings.ToUpper(ticker2))
	if left == "" || right == "" {
		return "", "", status.Error(codes.InvalidArgument, "ticker1 and ticker2 are required")
	}
	if left == right {
		return "", "", status.Error(codes.InvalidArgument, "ticker1 and ticker2 must be different")
	}
	pair := []string{left, right}
	slices.Sort(pair)
	return pair[0], pair[1], nil
}

// loadPortfolio is a helper that loads a single portfolio (with tickers) from the DB.
func (s *Server) loadPortfolio(ctx context.Context, portfolioID string) (*alertv1.Portfolio, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	var name, webhook, createdDate, lastUpdated string
	var enabled bool
	err = conn.QueryRow(ctx, `
		SELECT name, COALESCE(discord_webhook,''), COALESCE(enabled, true),
		       COALESCE(created_date::text,''), COALESCE(last_updated::text,'')
		FROM portfolios WHERE id = $1
	`, portfolioID).Scan(&name, &webhook, &enabled, &createdDate, &lastUpdated)
	if err != nil {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", portfolioID)
	}

	tickerRows, err := conn.Query(ctx, `
		SELECT ticker FROM portfolio_stocks WHERE portfolio_id = $1 ORDER BY ticker
	`, portfolioID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "portfolio tickers query: %v", err)
	}
	defer tickerRows.Close()

	var tickers []string
	for tickerRows.Next() {
		var t string
		if err := tickerRows.Scan(&t); err != nil {
			return nil, status.Errorf(codes.Internal, "scan portfolio ticker: %v", err)
		}
		tickers = append(tickers, t)
	}
	if err := tickerRows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "portfolio tickers rows: %v", err)
	}

	pairRows, err := conn.Query(ctx, `
		SELECT ticker1, ticker2, COALESCE(created_date::text, '')
		FROM portfolio_pairs
		WHERE portfolio_id = $1
		ORDER BY ticker1, ticker2
	`, portfolioID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "portfolio pairs query: %v", err)
	}
	defer pairRows.Close()

	var pairs []*alertv1.PortfolioPair
	for pairRows.Next() {
		var ticker1, ticker2, createdDate string
		if err := pairRows.Scan(&ticker1, &ticker2, &createdDate); err != nil {
			return nil, status.Errorf(codes.Internal, "scan portfolio pair: %v", err)
		}
		pairs = append(pairs, &alertv1.PortfolioPair{
			Ticker1:     ticker1,
			Ticker2:     ticker2,
			CreatedDate: createdDate,
		})
	}
	if err := pairRows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "portfolio pairs rows: %v", err)
	}

	return &alertv1.Portfolio{
		PortfolioId:    portfolioID,
		Name:           name,
		Tickers:        tickers,
		DiscordWebhook: webhook,
		Enabled:        enabled,
		CreatedDate:    createdDate,
		LastUpdated:    lastUpdated,
		Pairs:          pairs,
	}, nil
}

func (s *Server) GetPortfolio(ctx context.Context, req *alertv1.GetPortfolioRequest) (*alertv1.GetPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}

	p, err := s.loadPortfolio(ctx, pid)
	if err != nil {
		return nil, err
	}
	return &alertv1.GetPortfolioResponse{Portfolio: p}, nil
}

func (s *Server) CreatePortfolio(ctx context.Context, req *alertv1.CreatePortfolioRequest) (*alertv1.CreatePortfolioResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}
	webhook := strings.TrimSpace(req.GetDiscordWebhook())

	portfolioID := shortID()
	now := time.Now().UTC().Format(time.RFC3339)

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	_, err = conn.Exec(ctx, `
		INSERT INTO portfolios (id, name, discord_webhook, enabled, created_date, last_updated)
		VALUES ($1, $2, $3, true, $4, $5)
	`, portfolioID, name, webhook, now, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "create portfolio: %v", err)
	}

	p, err := s.loadPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}
	return &alertv1.CreatePortfolioResponse{Portfolio: p}, nil
}

func (s *Server) UpdatePortfolio(ctx context.Context, req *alertv1.UpdatePortfolioRequest) (*alertv1.UpdatePortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}

	name := strings.TrimSpace(req.GetName())
	webhook := strings.TrimSpace(req.GetDiscordWebhook())
	enabled := req.GetEnabled()
	now := time.Now().UTC().Format(time.RFC3339)

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	tag, err := conn.Exec(ctx, `
		UPDATE portfolios
		SET name = $2, discord_webhook = $3, enabled = $4, last_updated = $5
		WHERE id = $1
	`, pid, name, webhook, enabled, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "update portfolio: %v", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", pid)
	}

	p, err := s.loadPortfolio(ctx, pid)
	if err != nil {
		return nil, err
	}
	return &alertv1.UpdatePortfolioResponse{Portfolio: p}, nil
}

func (s *Server) DeletePortfolio(ctx context.Context, req *alertv1.DeletePortfolioRequest) (*alertv1.DeletePortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	_, err = conn.Exec(ctx, `DELETE FROM portfolio_pairs WHERE portfolio_id = $1`, pid)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "delete portfolio pairs: %v", err)
	}

	_, err = conn.Exec(ctx, `DELETE FROM portfolio_stocks WHERE portfolio_id = $1`, pid)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "delete portfolio stocks: %v", err)
	}

	tag, err := conn.Exec(ctx, `DELETE FROM portfolios WHERE id = $1`, pid)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "delete portfolio: %v", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", pid)
	}

	return &alertv1.DeletePortfolioResponse{}, nil
}

func (s *Server) AddStocksToPortfolio(ctx context.Context, req *alertv1.AddStocksToPortfolioRequest) (*alertv1.AddStocksToPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	tickers := req.GetTickers()
	if len(tickers) == 0 {
		return nil, status.Error(codes.InvalidArgument, "tickers is required")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Verify portfolio exists
	var exists bool
	err = conn.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM portfolios WHERE id = $1)`, pid).Scan(&exists)
	if err != nil || !exists {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", pid)
	}

	// Insert tickers, ignoring duplicates
	for _, ticker := range tickers {
		t := strings.TrimSpace(strings.ToUpper(ticker))
		if t == "" {
			continue
		}
		_, err = conn.Exec(ctx, `
			INSERT INTO portfolio_stocks (portfolio_id, ticker)
			VALUES ($1, $2)
			ON CONFLICT (portfolio_id, ticker) DO NOTHING
		`, pid, t)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "add stock %q: %v", t, err)
		}
	}

	// Update last_updated
	now := time.Now().UTC().Format(time.RFC3339)
	_, err = conn.Exec(ctx, `UPDATE portfolios SET last_updated = $2 WHERE id = $1`, pid, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "update last_updated: %v", err)
	}

	p, loadErr := s.loadPortfolio(ctx, pid)
	if loadErr != nil {
		return nil, loadErr
	}
	return &alertv1.AddStocksToPortfolioResponse{Portfolio: p}, nil
}

func (s *Server) RemoveStocksFromPortfolio(ctx context.Context, req *alertv1.RemoveStocksFromPortfolioRequest) (*alertv1.RemoveStocksFromPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	tickers := req.GetTickers()
	if len(tickers) == 0 {
		return nil, status.Error(codes.InvalidArgument, "tickers is required")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Build parameterized DELETE
	args := []interface{}{pid}
	placeholders := make([]string, len(tickers))
	normalizedTickers := make([]string, 0, len(tickers))
	for i, ticker := range tickers {
		t := strings.TrimSpace(strings.ToUpper(ticker))
		args = append(args, t)
		placeholders[i] = fmt.Sprintf("$%d", i+2)
		normalizedTickers = append(normalizedTickers, t)
	}

	query := fmt.Sprintf(`DELETE FROM portfolio_stocks WHERE portfolio_id = $1 AND ticker IN (%s)`,
		strings.Join(placeholders, ","))
	_, err = conn.Exec(ctx, query, args...)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "remove stocks: %v", err)
	}

	_, err = conn.Exec(ctx, `
		DELETE FROM portfolio_pairs
		WHERE portfolio_id = $1
		  AND (ticker1 = ANY($2::text[]) OR ticker2 = ANY($2::text[]))
	`, pid, normalizedTickers)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "remove affected pairs: %v", err)
	}

	// Update last_updated
	now := time.Now().UTC().Format(time.RFC3339)
	_, err = conn.Exec(ctx, `UPDATE portfolios SET last_updated = $2 WHERE id = $1`, pid, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "update last_updated: %v", err)
	}

	p, loadErr := s.loadPortfolio(ctx, pid)
	if loadErr != nil {
		return nil, loadErr
	}
	return &alertv1.RemoveStocksFromPortfolioResponse{Portfolio: p}, nil
}

func (s *Server) AddPairToPortfolio(ctx context.Context, req *alertv1.AddPairToPortfolioRequest) (*alertv1.AddPairToPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	ticker1, ticker2, err := normalizePair(req.GetTicker1(), req.GetTicker2())
	if err != nil {
		return nil, err
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	var portfolioExists bool
	err = conn.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM portfolios WHERE id = $1)`, pid).Scan(&portfolioExists)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "validate portfolio: %v", err)
	}
	if !portfolioExists {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", pid)
	}

	var holdingCount int
	err = conn.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM portfolio_stocks
		WHERE portfolio_id = $1 AND ticker = ANY($2::text[])
	`, pid, []string{ticker1, ticker2}).Scan(&holdingCount)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "validate pair holdings: %v", err)
	}
	if holdingCount != 2 {
		return nil, status.Error(codes.InvalidArgument, "both tickers must already exist in the portfolio holdings")
	}

	tag, err := conn.Exec(ctx, `
		INSERT INTO portfolio_pairs (portfolio_id, ticker1, ticker2)
		VALUES ($1, $2, $3)
		ON CONFLICT DO NOTHING
	`, pid, ticker1, ticker2)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "add pair: %v", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, status.Error(codes.InvalidArgument, "pair already exists in this portfolio")
	}

	now := time.Now().UTC().Format(time.RFC3339)
	_, err = conn.Exec(ctx, `UPDATE portfolios SET last_updated = $2 WHERE id = $1`, pid, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "update last_updated: %v", err)
	}

	p, loadErr := s.loadPortfolio(ctx, pid)
	if loadErr != nil {
		return nil, loadErr
	}
	return &alertv1.AddPairToPortfolioResponse{Portfolio: p}, nil
}

func (s *Server) RemovePairFromPortfolio(ctx context.Context, req *alertv1.RemovePairFromPortfolioRequest) (*alertv1.RemovePairFromPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	ticker1, ticker2, err := normalizePair(req.GetTicker1(), req.GetTicker2())
	if err != nil {
		return nil, err
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	_, err = conn.Exec(ctx, `
		DELETE FROM portfolio_pairs
		WHERE portfolio_id = $1 AND ticker1 = $2 AND ticker2 = $3
	`, pid, ticker1, ticker2)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "remove pair: %v", err)
	}

	now := time.Now().UTC().Format(time.RFC3339)
	_, err = conn.Exec(ctx, `UPDATE portfolios SET last_updated = $2 WHERE id = $1`, pid, now)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "update last_updated: %v", err)
	}

	p, loadErr := s.loadPortfolio(ctx, pid)
	if loadErr != nil {
		return nil, loadErr
	}
	return &alertv1.RemovePairFromPortfolioResponse{Portfolio: p}, nil
}
