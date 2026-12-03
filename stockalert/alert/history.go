package alert

import (
	"time"

	db "stockalert/database/generated"
	"stockalert/expr"
)

// RequiredHistoryBars returns the deepest `history` (bars of the primary
// series) any of the alerts' conditions ask for, across plain and
// mixed-timeframe condition groups. Zero when no history-aware operand
// (ind_response_* / ind_leg_*) is referenced.
func RequiredHistoryBars(alerts []db.Alert) int {
	maxBars := 0
	for _, a := range alerts {
		if conds, err := ExtractConditions(a.Conditions); err == nil {
			if b := expr.RequiredHistoryBars(conds); b > maxBars {
				maxBars = b
			}
		}
		if HasMixedTimeframeGroups(a.MixedTimeframeParams) {
			if params, err := ParseMixedTimeframeParams(a.MixedTimeframeParams); err == nil && params != nil {
				for _, g := range params.TimeframeGroups {
					if b := expr.RequiredHistoryBars(g.Conditions); b > maxBars {
						maxBars = b
					}
				}
			}
		}
	}
	return maxBars
}

// historyWarmupBars is extra depth loaded beyond the requested history so the
// nested input indicator (rsi(14), harsi_rsi(14), even sma(200)) has settled
// before the history window starts.
const historyWarmupBars = 250

// SinceForHistoryBars converts a bar count on the given timeframe into the
// calendar date a price query must start from to return at least that many
// bars (plus warmup), allowing for weekends and holidays.
func SinceForHistoryBars(now time.Time, tf string, bars int) time.Time {
	if bars <= 0 {
		return now
	}
	total := bars + historyWarmupBars
	var days int
	switch NormalizeTimeframe(tf) {
	case "hourly":
		// ~6.5 regular-session bars per trading day.
		tradingDays := total/6 + 1
		days = tradingDays*7/5 + 10
	case "weekly":
		days = total*7 + 30
	case "monthly":
		days = total*31 + 30
	default: // daily
		days = total*7/5 + 30
	}
	return now.AddDate(0, 0, -days)
}

// EarliestSince returns whichever of the two dates is earlier. Loaders use it
// to widen a timeframe's default lookback when conditions need more history.
func EarliestSince(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}
