package handler

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	db "stockalert/database/generated"
)

// Hourly alerts on futures (reit-viz/docs/futures-plan.md).
//
// The futures session runs 23 hours, and the hourly job with it, but corn
// doesn't trade from 14:20 to 20:00 New York and coffee only from 4:15 to
// 13:30. In an hour its contract didn't trade, an alert's newest candle is one
// an earlier run has read. Checked again after midnight, when the once-a-day cap
// has lifted, it would fire a second time on the same candle: Friday's
// afternoon candle again on Sunday evening. So an alert is checked only when
// every ticker it reads has the candle that has just closed.

// hourTraded holds which tickers have the candle that closed last.
type hourTraded struct {
	open   time.Time            // the candle's open
	newest map[string]time.Time // ticker -> newest stored candle's open
}

// lastClosedHour is the open of the newest whole-hour candle closed by now.
func lastClosedHour(now time.Time) time.Time {
	return now.UTC().Truncate(time.Hour).Add(-time.Hour)
}

func (c *Common) loadHourTraded(ctx context.Context, alerts []db.Alert, now time.Time) (*hourTraded, error) {
	h := &hourTraded{open: lastClosedHour(now), newest: map[string]time.Time{}}
	seen := map[string]bool{}
	var tickers []string
	for i := range alerts {
		for _, t := range alertTickers(&alerts[i]) {
			if !seen[t] {
				seen[t] = true
				tickers = append(tickers, t)
			}
		}
	}
	rows, err := c.Queries.GetHourlyPricesBatch(ctx, db.GetHourlyPricesBatchParams{
		Tickers: tickers,
		SinceTs: pgtype.Timestamptz{Time: h.open, Valid: true},
	})
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r.Datetime.Valid && r.Datetime.Time.After(h.newest[r.Ticker]) {
			h.newest[r.Ticker] = r.Datetime.Time
		}
	}
	return h, nil
}

// skip is the alert.WithSkip hook.
func (h *hourTraded) skip(a *db.Alert) string {
	for _, t := range alertTickers(a) {
		if at, ok := h.newest[t]; !ok || at.Before(h.open) {
			return alert.SkipNoNewBar
		}
	}
	return ""
}
