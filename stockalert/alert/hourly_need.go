package alert

import "strings"

// Hourly bars cost one FMP /historical-chart/1hour request per ticker per run,
// so the hourly job only runs for tickers some alert reads at hourly
// resolution. These two functions are that rule. The worker's schedule loop
// uses them to decide whether an exchange gets an hourly task at all and which
// tickers it fetches. The scheduler gRPC service uses the same functions so the
// Scheduler Status page, and its Start button, follow the same rule.

// NeedsHourly reports whether an alert reads hourly bars: its own timeframe is
// hourly, one of its conditions has a `_hourly` operand, or it has an hourly
// group in its mixed-timeframe params.
func NeedsHourly(timeframe string, conditions, mixedParams, multiParams []byte) bool {
	primary := NormalizeTimeframe(timeframe)
	if primary == "hourly" {
		return true
	}
	for _, tf := range ReferencedTimeframes(conditions, primary) {
		if tf == "hourly" {
			return true
		}
	}
	if HasMixedTimeframeGroups(mixedParams) {
		params, err := ParseMixedTimeframeParams(mixedParams)
		if err != nil || params == nil {
			return true // unparseable: stay on the safe side and keep fetching
		}
		for _, g := range params.TimeframeGroups {
			gtf := NormalizeTimeframe(g.Timeframe)
			if gtf == "hourly" {
				return true
			}
			for _, tf := range ReferencedTimeframesFromStrings(g.Conditions, gtf) {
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

// ReadTickers returns the tickers an alert reads prices for: both legs of a
// ratio alert, otherwise its single ticker. Empty tickers are dropped.
func ReadTickers(isRatio bool, ticker, ticker1, ticker2 string) []string {
	var legs []string
	if isRatio {
		legs = []string{ticker1, ticker2}
	} else {
		legs = []string{ticker}
	}
	out := legs[:0]
	for _, t := range legs {
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}
