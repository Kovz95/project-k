package main

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	db "stockalert/database/generated"
)

// Scheduled jobs load an exchange's alerts by alerts.exchange, and the job
// that prices a ticker is the one for its stock_metadata exchange. So the
// exchange stored on an alert must be its ticker's listing: a blank exchange
// means no job ever evaluates the alert, and a wrong one evaluates it against
// another exchange's run. Clients can't be trusted to send it: the Add Alert
// form used to send its Exchange *filter* (blank for "All") for single-ticker,
// pasted-list and ratio alerts. CreateAlert and UpdateAlert resolve it here.

// listingResolver is the slice of db.Queries resolveAlertListing needs.
type listingResolver interface {
	ResolveStockListing(ctx context.Context, ticker string) (db.ResolveStockListingRow, error)
}

// alertListingTicker is the ticker whose listing decides an alert's exchange:
// the first leg of a ratio alert (its primary ticker), otherwise its ticker.
func alertListingTicker(isRatio bool, ticker, ticker1 string) string {
	if isRatio && strings.TrimSpace(ticker1) != "" {
		return strings.TrimSpace(ticker1)
	}
	return strings.TrimSpace(ticker)
}

// resolveAlertListing returns the exchange and country to store for an alert
// on ticker. The ticker's stock_metadata listing wins over the client's
// values; the client's country is kept when the listing has none. With no
// listing (or no ticker), the client's values are returned unchanged and
// found is false.
func resolveAlertListing(ctx context.Context, q listingResolver, ticker, exchange, country string) (outExchange, outCountry string, found bool, err error) {
	exchange = strings.TrimSpace(exchange)
	country = strings.TrimSpace(country)
	if ticker == "" {
		return exchange, country, false, nil
	}
	row, err := q.ResolveStockListing(ctx, ticker)
	if errors.Is(err, pgx.ErrNoRows) {
		return exchange, country, false, nil
	}
	if err != nil {
		return "", "", false, fmt.Errorf("resolve listing for %q: %w", ticker, err)
	}
	if row.Country != "" {
		country = row.Country
	}
	return row.Exchange, country, true, nil
}

// unschedulableAlertMessage explains why CreateAlert refuses an alert whose
// exchange can't be determined.
func unschedulableAlertMessage(ticker string) string {
	if ticker == "" {
		return "alert has no ticker and no exchange, so no scheduled job would ever evaluate it"
	}
	return fmt.Sprintf("%s is not in the stock database, so its exchange is unknown and no scheduled job would ever evaluate this alert. Add the stock to the database first, or pick its exchange", ticker)
}
