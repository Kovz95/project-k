package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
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

func normalizeTicker(raw string) string {
	return strings.TrimSpace(strings.ToUpper(raw))
}

func makeImportRowError(rowNumber int32, code string, message string, rawValue string) *alertv1.PortfolioImportRowError {
	return &alertv1.PortfolioImportRowError{
		RowNumber: rowNumber,
		Code:      code,
		Message:   message,
		RawValue:  rawValue,
	}
}

func formatImportRawValue(parts ...string) string {
	trimmed := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed = append(trimmed, strings.TrimSpace(part))
	}
	return strings.Join(trimmed, ",")
}

func portfolioExists(ctx context.Context, tx pgx.Tx, portfolioID string) (bool, error) {
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM portfolios WHERE id = $1)`, portfolioID).Scan(&exists); err != nil {
		return false, err
	}
	return exists, nil
}

func loadPortfolioHoldings(ctx context.Context, tx pgx.Tx, portfolioID string) (map[string]struct{}, error) {
	rows, err := tx.Query(ctx, `SELECT ticker FROM portfolio_stocks WHERE portfolio_id = $1`, portfolioID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	holdings := make(map[string]struct{})
	for rows.Next() {
		var ticker string
		if err := rows.Scan(&ticker); err != nil {
			return nil, err
		}
		holdings[ticker] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return holdings, nil
}

func loadPortfolioPairs(ctx context.Context, tx pgx.Tx, portfolioID string) (map[string]struct{}, error) {
	rows, err := tx.Query(ctx, `SELECT ticker1, ticker2 FROM portfolio_pairs WHERE portfolio_id = $1`, portfolioID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	pairs := make(map[string]struct{})
	for rows.Next() {
		var ticker1, ticker2 string
		if err := rows.Scan(&ticker1, &ticker2); err != nil {
			return nil, err
		}
		pairs[ticker1+"/"+ticker2] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return pairs, nil
}

type portfolioExecer interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
}

func insertPortfolioHoldingIfMissing(ctx context.Context, db portfolioExecer, portfolioID string, ticker string) error {
	_, err := db.Exec(ctx, `
		INSERT INTO portfolio_stocks (portfolio_id, ticker)
		SELECT $1, $2
		WHERE NOT EXISTS (
			SELECT 1
			FROM portfolio_stocks
			WHERE portfolio_id = $1 AND ticker = $2
		)
	`, portfolioID, ticker)
	return err
}

func insertPortfolioPairIfMissing(ctx context.Context, db portfolioExecer, portfolioID string, ticker1 string, ticker2 string) (int64, error) {
	tag, err := db.Exec(ctx, `
		INSERT INTO portfolio_pairs (portfolio_id, ticker1, ticker2)
		SELECT $1, $2, $3
		WHERE NOT EXISTS (
			SELECT 1
			FROM portfolio_pairs
			WHERE portfolio_id = $1 AND ticker1 = $2 AND ticker2 = $3
		)
	`, portfolioID, ticker1, ticker2)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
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
	if err := s.guardPortfolioWrite(ctx, ""); err != nil {
		return nil, err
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
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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
		err = insertPortfolioHoldingIfMissing(ctx, conn, pid, t)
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
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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

	rowsAffected, err := insertPortfolioPairIfMissing(ctx, conn, pid, ticker1, ticker2)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "add pair: %v", err)
	}
	if rowsAffected == 0 {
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

func (s *Server) ImportPortfolioCsv(ctx context.Context, req *alertv1.ImportPortfolioCsvRequest) (*alertv1.ImportPortfolioCsvResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
	}
	if req.GetMode() == alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_UNSPECIFIED {
		return nil, status.Error(codes.InvalidArgument, "mode is required")
	}
	rows := req.GetRows()
	if len(rows) == 0 {
		return nil, status.Error(codes.InvalidArgument, "rows is required")
	}
	if len(rows) > 1000 {
		return nil, status.Error(codes.InvalidArgument, "rows must not exceed 1000")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	tx, err := conn.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "begin import transaction: %v", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	exists, err := portfolioExists(ctx, tx, pid)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "validate portfolio: %v", err)
	}
	if !exists {
		return nil, status.Errorf(codes.NotFound, "portfolio %q not found", pid)
	}

	holdingsSet, err := loadPortfolioHoldings(ctx, tx, pid)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "load portfolio holdings: %v", err)
	}

	summary := &alertv1.ImportPortfolioCsvSummary{
		RowsReceived: int32(len(rows)),
	}
	errors := make([]*alertv1.PortfolioImportRowError, 0)
	now := time.Now().UTC().Format(time.RFC3339)

	switch req.GetMode() {
	case alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_HOLDINGS:
		pendingHoldings := make([]string, 0, len(rows))
		seenHoldings := make(map[string]struct{}, len(holdingsSet))
		for ticker := range holdingsSet {
			seenHoldings[ticker] = struct{}{}
		}

		for _, row := range rows {
			if strings.TrimSpace(row.GetTicker1()) != "" || strings.TrimSpace(row.GetTicker2()) != "" {
				errors = append(errors, makeImportRowError(
					row.GetRowNumber(),
					"UNEXPECTED_PAIR_COLUMNS",
					"holdings rows must only provide symbol",
					formatImportRawValue(row.GetSymbol(), row.GetTicker1(), row.GetTicker2()),
				))
				continue
			}

			symbol := normalizeTicker(row.GetSymbol())
			if symbol == "" {
				errors = append(errors, makeImportRowError(
					row.GetRowNumber(),
					"INVALID_SYMBOL",
					"symbol is required",
					row.GetSymbol(),
				))
				continue
			}

			if _, exists := seenHoldings[symbol]; exists {
				summary.DuplicateHoldingsSkipped++
				continue
			}

			seenHoldings[symbol] = struct{}{}
			pendingHoldings = append(pendingHoldings, symbol)
		}

		for _, ticker := range pendingHoldings {
			if err := insertPortfolioHoldingIfMissing(ctx, tx, pid, ticker); err != nil {
				return nil, status.Errorf(codes.Internal, "insert portfolio holding %q: %v", ticker, err)
			}
			summary.HoldingsAdded++
		}

	case alertv1.PortfolioImportMode_PORTFOLIO_IMPORT_MODE_PAIRS:
		pairsSet, err := loadPortfolioPairs(ctx, tx, pid)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "load portfolio pairs: %v", err)
		}

		type normalizedPair struct {
			left  string
			right string
		}

		pendingPairs := make([]normalizedPair, 0, len(rows))
		seenPairs := make(map[string]struct{}, len(pairsSet))
		for pairKey := range pairsSet {
			seenPairs[pairKey] = struct{}{}
		}

		autoAddedHoldings := make([]string, 0)
		autoAddedSet := make(map[string]struct{})

		for _, row := range rows {
			if strings.TrimSpace(row.GetSymbol()) != "" {
				errors = append(errors, makeImportRowError(
					row.GetRowNumber(),
					"UNEXPECTED_SYMBOL_COLUMN",
					"pairs rows must only provide ticker1 and ticker2",
					formatImportRawValue(row.GetSymbol(), row.GetTicker1(), row.GetTicker2()),
				))
				continue
			}

			left := normalizeTicker(row.GetTicker1())
			right := normalizeTicker(row.GetTicker2())
			rawValue := formatImportRawValue(row.GetTicker1(), row.GetTicker2())
			if left == "" || right == "" {
				errors = append(errors, makeImportRowError(
					row.GetRowNumber(),
					"MISSING_TICKER",
					"ticker1 and ticker2 are required",
					rawValue,
				))
				continue
			}
			if left == right {
				errors = append(errors, makeImportRowError(
					row.GetRowNumber(),
					"SAME_TICKER",
					"ticker1 and ticker2 must be different",
					rawValue,
				))
				continue
			}

			left, right, err = normalizePair(left, right)
			if err != nil {
				return nil, err
			}
			pairKey := left + "/" + right
			if _, exists := seenPairs[pairKey]; exists {
				summary.DuplicatePairsSkipped++
				continue
			}

			seenPairs[pairKey] = struct{}{}
			pendingPairs = append(pendingPairs, normalizedPair{left: left, right: right})

			for _, ticker := range []string{left, right} {
				if _, exists := holdingsSet[ticker]; exists {
					continue
				}
				if _, exists := autoAddedSet[ticker]; exists {
					continue
				}
				autoAddedSet[ticker] = struct{}{}
				autoAddedHoldings = append(autoAddedHoldings, ticker)
			}
		}

		for _, ticker := range autoAddedHoldings {
			if err := insertPortfolioHoldingIfMissing(ctx, tx, pid, ticker); err != nil {
				return nil, status.Errorf(codes.Internal, "insert auto-added holding %q: %v", ticker, err)
			}
			holdingsSet[ticker] = struct{}{}
			summary.AutoAddedHoldings++
			summary.HoldingsAdded++
		}

		for _, pair := range pendingPairs {
			if _, err := insertPortfolioPairIfMissing(ctx, tx, pid, pair.left, pair.right); err != nil {
				return nil, status.Errorf(codes.Internal, "insert portfolio pair %q/%q: %v", pair.left, pair.right, err)
			}
			summary.PairsAdded++
		}

	default:
		return nil, status.Error(codes.InvalidArgument, "unsupported import mode")
	}

	summary.InvalidRows = int32(len(errors))
	if summary.HoldingsAdded > 0 || summary.PairsAdded > 0 {
		if _, err := tx.Exec(ctx, `UPDATE portfolios SET last_updated = $2 WHERE id = $1`, pid, now); err != nil {
			return nil, status.Errorf(codes.Internal, "update last_updated: %v", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, status.Errorf(codes.Internal, "commit import transaction: %v", err)
	}

	p, err := s.loadPortfolio(ctx, pid)
	if err != nil {
		return nil, err
	}

	return &alertv1.ImportPortfolioCsvResponse{
		Portfolio: p,
		Summary:   summary,
		Errors:    errors,
	}, nil
}

func (s *Server) RemovePairFromPortfolio(ctx context.Context, req *alertv1.RemovePairFromPortfolioRequest) (*alertv1.RemovePairFromPortfolioResponse, error) {
	pid := strings.TrimSpace(req.GetPortfolioId())
	if pid == "" {
		return nil, status.Error(codes.InvalidArgument, "portfolio_id is required")
	}
	if err := s.guardPortfolioWrite(ctx, pid); err != nil {
		return nil, err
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
