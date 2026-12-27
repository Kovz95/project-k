package expr

import (
	"math"
	"strings"
)

// Cross-timeframe alignment: which bar of another timeframe a primary bar may
// see.
//
// Bar stamps come in three shapes, all UTC: "YYYY-MM-DD" (scanner daily,
// weekly, monthly), "YYYY-MM-DD HH:MM:SS" (alert checker, every timeframe) and
// RFC3339 "YYYY-MM-DDTHH:MM:SSZ" (scanner hourly). Intraday stamps mark the
// bar's open. Daily, weekly and monthly stamps carry only a date: the
// exchange-local trading date (or week/month ending date) at midnight.
//
// Comparing a date-only stamp with an intraday one by plain string order lets
// an hourly bar on day D see day D's daily bar, a value that doesn't exist
// until D's close (look-ahead). The rules below place date-only bars at
// rolloverClock instead.

// rolloverClock is the UTC time of day at which a date-only bar counts as
// complete when compared with intraday bars. Every supported exchange's
// sessions dated D lie inside the UTC window [D-1 22:00, D 22:00]: the
// Americas' stocks close by 21:00 UTC, futures at 17:00 New York (21:00 or
// 22:00 UTC) having opened at 18:00 the evening before (22:00 or 23:00 UTC), and
// the earliest Asia-Pacific open (ASX, 10:00 AEDT) is 23:00 UTC the evening
// before. So 22:00 UTC on D is at or after the close of every session dated D
// and at or before the open of every session dated D+1, whatever the exchange's
// time zone. It was 21:00 until futures were added; no exchange has an hourly
// bar that opens between the two but futures. New Zealand, if added, would not
// fit: it opens at 21:00 UTC under NZDT. calendar's TestSessionsFitRolloverWindow
// checks this against the generated sessions.
const rolloverClock = "22:00:00"

// stampDate returns the "YYYY-MM-DD" part of a bar stamp.
func stampDate(s string) string {
	if len(s) < 10 {
		return s
	}
	return s[:10]
}

// stampClock returns the "HH:MM:SS" part of a bar stamp ("00:00:00" for a
// date-only stamp). It ignores the separator and any zone suffix, so the
// checker's and the scanner's formats compare alike.
func stampClock(s string) string {
	if len(s) < 19 {
		return "00:00:00"
	}
	return s[11:19]
}

// compareStamps orders two bar stamps chronologically, whatever their format.
func compareStamps(a, b string) int {
	if c := strings.Compare(stampDate(a), stampDate(b)); c != 0 {
		return c
	}
	return strings.Compare(stampClock(a), stampClock(b))
}

// isIntraday reports whether a series holds intraday bars: any stamp with a
// time of day other than midnight. It is decided per series, not per stamp,
// because Tokyo's first hourly bar opens at 00:00 UTC and looks date-only on
// its own.
func isIntraday(dates []string) bool {
	for _, d := range dates {
		if stampClock(d) != "00:00:00" {
			return true
		}
	}
	return false
}

// visibilityRule returns visible(other, primary): whether the other-timeframe
// bar stamped other is complete as of the primary bar stamped primary. The
// result is monotonic in both arguments, so callers can sweep or binary-search.
func visibilityRule(otherDates, primaryDates []string) func(other, primary string) bool {
	primaryIntraday, otherIntraday := isIntraday(primaryDates), isIntraday(otherDates)
	switch {
	case primaryIntraday && !otherIntraday:
		// Hourly primary, daily/weekly/monthly other: the bar dated D completes
		// at D 22:00 UTC, so it is visible to intraday bars opening at or after
		// that, and never to the intraday bars of its own session.
		return func(o, p string) bool {
			if c := strings.Compare(stampDate(o), stampDate(p)); c != 0 {
				return c < 0
			}
			return stampClock(p) >= rolloverClock
		}
	case !primaryIntraday && otherIntraday:
		// Daily/weekly/monthly primary, hourly other: the bar dated D includes
		// every intraday bar that opened before D 22:00 UTC (its whole session,
		// including Australia's evening-UTC bars, which carry the previous UTC
		// date).
		return func(o, p string) bool {
			if c := strings.Compare(stampDate(o), stampDate(p)); c != 0 {
				return c < 0
			}
			return stampClock(o) < rolloverClock
		}
	default:
		// Same kind on both sides: visible once its stamp is at or before the
		// primary's. A Friday daily bar sees the week ending that Friday, since
		// both complete at the same close.
		return func(o, p string) bool { return compareStamps(o, p) <= 0 }
	}
}

// VisibleCounts returns, for each primary bar i, how many leading bars of
// otherDates are complete as of it (see visibilityRule), in one pass. Both date
// slices must be ascending. Callers that rebuild a series as it stood on an
// earlier bar (the alert checker's previous-bar view, the mixed-timeframe
// scanner) slice the other series to counts[i] bars, so they agree with how
// cross-timeframe operands align.
func VisibleCounts(otherDates, primaryDates []string) []int {
	counts := make([]int, len(primaryDates))
	if len(otherDates) == 0 || len(primaryDates) == 0 {
		return counts
	}
	visible := visibilityRule(otherDates, primaryDates)
	j := 0
	for i, pd := range primaryDates {
		for j < len(otherDates) && visible(otherDates[j], pd) {
			j++
		}
		counts[i] = j
	}
	return counts
}

// alignSeries carries each other-timeframe value forward onto the primary bars:
// aligned[i] is the value of the latest other-timeframe bar that is complete as
// of primary bar i (see visibilityRule). Primary bars before the first visible
// other-bar (or when either date slice is empty) are NaN. The result length
// matches primaryDates so the bracket specifier indexes primary bars.
func alignSeries(otherDates []string, otherSeries []float64, primaryDates []string) []float64 {
	out := make([]float64, len(primaryDates))
	for i, k := range VisibleCounts(otherDates, primaryDates) {
		if k > 0 && k <= len(otherSeries) {
			out[i] = otherSeries[k-1]
		} else {
			out[i] = math.NaN()
		}
	}
	return out
}
