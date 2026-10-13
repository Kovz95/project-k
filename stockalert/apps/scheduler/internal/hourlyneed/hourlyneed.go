// Package hourlyneed decides which tickers actually need hourly prices.
//
// Hourly bars cost one FMP /historical-chart/1hour request per ticker per run,
// so the hourly job only fetches tickers some alert will read at hourly
// resolution: alerts whose own timeframe is hourly, plus alerts on any other
// timeframe that reference hourly data (a `_1h` operand in their conditions or
// an hourly group in their mixed-timeframe params). With no such alerts on an
// exchange, the hourly job is not scheduled at all.
package hourlyneed

import (
	"context"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	"stockalert/calendar"
	db "stockalert/database/generated"
)

// ExchangeNames returns the names an alert may be stored under for an exchange
// (calendar symbol and display name).
func ExchangeNames(exchange string) []string {
	names := []string{exchange}
	if sched, ok := calendar.ExchangeSchedules[exchange]; ok && sched.Name != "" && sched.Name != exchange {
		names = append(names, sched.Name)
	}
	return names
}

// Tickers returns the sorted, de-duplicated tickers on the exchange that some
// alert needs hourly data for. Ratio alerts contribute both legs.
func Tickers(ctx context.Context, q *db.Queries, exchange string) ([]string, error) {
	alerts, err := q.ListAlertsByExchange(ctx, ExchangeNames(exchange))
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []string
	for _, a := range alerts {
		if !NeedsHourly(a.Timeframe.String, a.Conditions, a.MixedTimeframeParams, a.MultiTimeframeParams) {
			continue
		}
		for _, t := range alertTickers(a.IsRatio, a.Ticker, a.Ticker1, a.Ticker2) {
			if t != "" && !seen[t] {
				seen[t] = true
				out = append(out, t)
			}
		}
	}
	sort.Strings(out)
	return out, nil
}

// NeedsHourly reports whether an alert reads hourly bars.
func NeedsHourly(timeframe string, conditions, mixedParams, multiParams []byte) bool {
	primary := alert.NormalizeTimeframe(timeframe)
	if primary == "hourly" {
		return true
	}
	for _, tf := range alert.ReferencedTimeframes(conditions, primary) {
		if tf == "hourly" {
			return true
		}
	}
	if alert.HasMixedTimeframeGroups(mixedParams) {
		params, err := alert.ParseMixedTimeframeParams(mixedParams)
		if err != nil || params == nil {
			return true // unparseable: stay on the safe side and keep fetching
		}
		for _, g := range params.TimeframeGroups {
			gtf := alert.NormalizeTimeframe(g.Timeframe)
			if gtf == "hourly" {
				return true
			}
			for _, tf := range alert.ReferencedTimeframesFromStrings(g.Conditions, gtf) {
				if tf == "hourly" {
					return true
				}
			}
		}
	}
	// Legacy multi-timeframe params aren't evaluated by the Go checker, but if
	// one ever names an hourly frame keep its data warm rather than guess.
	if len(multiParams) > 0 {
		s := strings.ToLower(string(multiParams))
		if strings.Contains(s, `"1h"`) || strings.Contains(s, `"1hr"`) || strings.Contains(s, "hourly") {
			return true
		}
	}
	return false
}

func alertTickers(isRatio pgtype.Bool, ticker, ticker1, ticker2 pgtype.Text) []string {
	if isRatio.Valid && isRatio.Bool {
		return []string{ticker1.String, ticker2.String}
	}
	return []string{ticker.String}
}
