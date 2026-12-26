// Package hourlyneed decides which tickers actually need hourly prices.
//
// Hourly bars cost one FMP /historical-chart/1hour request per ticker per run,
// so the hourly job only fetches tickers some alert will read at hourly
// resolution: alerts whose own timeframe is hourly, plus alerts on any other
// timeframe that reference hourly data (a `_1h` operand in their conditions or
// an hourly group in their mixed-timeframe params). With no such alerts on an
// exchange, the hourly job is not scheduled at all.
//
// The per-alert rule lives in the shared alert package (alert.NeedsHourly,
// alert.ReadTickers) so the scheduler gRPC service applies the same rule.
package hourlyneed

import (
	"context"
	"sort"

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
		if !alert.NeedsHourly(a.Timeframe.String, a.Conditions, a.MixedTimeframeParams, a.MultiTimeframeParams) {
			continue
		}
		for _, t := range alert.ReadTickers(a.IsRatio.Valid && a.IsRatio.Bool, a.Ticker.String, a.Ticker1.String, a.Ticker2.String) {
			if !seen[t] {
				seen[t] = true
				out = append(out, t)
			}
		}
	}
	sort.Strings(out)
	return out, nil
}
