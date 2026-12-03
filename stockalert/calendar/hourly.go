package calendar

import (
	"sort"
	"time"
)

// SessionClose returns when the exchange's regular session closes on the local
// trading day containing t: the early close on a half-day, otherwise the
// regular close. ok is false for an exchange without session data, and on a
// weekend or holiday, when there is no session that day.
func SessionClose(exchange string, t time.Time) (time.Time, bool) {
	closeSpec, ok := RegularSessionClose[exchange]
	if !ok {
		return time.Time{}, false
	}
	loc, err := time.LoadLocation(closeSpec.TZ)
	if err != nil {
		return time.Time{}, false
	}
	local := t.In(loc)
	if !isTradingDay(exchange, local) {
		return time.Time{}, false
	}
	h, m := closeHMForDate(exchange, local, closeSpec.H, closeSpec.M)
	return time.Date(local.Year(), local.Month(), local.Day(), h, m, 0, 0, loc), true
}

// ClosedWithin reports whether the exchange's session on t's local day closed
// at or before t, and no more than d before it. The hourly job uses it to run
// the session's last candle, whose run lands just after the close.
func ClosedWithin(exchange string, t time.Time, d time.Duration) bool {
	c, ok := SessionClose(exchange, t)
	if !ok {
		return false
	}
	since := t.Sub(c)
	return since >= 0 && since <= d
}

// NextHourlyCandleClose returns the first hourly candle close after now, from
// the exchange's candle alignment: every 15 or 30 minutes for "quarter" and
// "half" exchanges, otherwise hourly at the exchange's open minute (NYSE opens
// at 9:30, so its candles close at 10:30, 11:30, …). While the session is open
// the result is capped at the session close, because the day's last candle can
// be shorter than the rest: NYSE's 15:30 candle closes at 16:00.
func NextHourlyCandleClose(exchange string, now time.Time) time.Time {
	var next time.Time
	switch GetHourlyAlignment(exchange) {
	case "quarter":
		next = nextMultiple(now, 15*time.Minute)
	case "half":
		next = nextMultiple(now, 30*time.Minute)
	default: // "hour"
		loc := LocationFor(exchange)
		local := now.In(loc)
		next = time.Date(local.Year(), local.Month(), local.Day(), local.Hour(), GetHourlyOpenMinute(exchange), 0, 0, loc)
		if !next.After(now) {
			next = next.Add(time.Hour)
		}
	}
	return CapAtSessionClose(exchange, now, next).UTC()
}

// CapAtSessionClose returns candleEnd, or the session close when the candle
// would run past it. It only caps a candle that starts while the session on
// ref's local day is still open (ref before the close).
func CapAtSessionClose(exchange string, ref, candleEnd time.Time) time.Time {
	if c, ok := SessionClose(exchange, ref); ok && ref.Before(c) && candleEnd.After(c) {
		return c
	}
	return candleEnd
}

// MinCandleGap is the shortest gap between candle opens counted as a candle
// duration; anything shorter is noise.
const MinCandleGap = 15 * time.Minute

// candleLookback is how many of the newest candles CandleDuration is measured
// over: enough to see a regular gap, few enough to stay in the current regime.
const candleLookback = 6

// CandleDuration returns the candle length shown by candle open times in
// newest-first order: the smallest gap between consecutive opens that is at
// least MinCandleGap. Lunch-break and overnight gaps are always longer than a
// candle, so they never win. Returns 0 when no gap qualifies.
func CandleDuration(newestFirst []time.Time) time.Duration {
	dur := time.Duration(0)
	for i := 0; i < len(newestFirst)-1; i++ {
		gap := newestFirst[i].Sub(newestFirst[i+1])
		if gap >= MinCandleGap && (dur == 0 || gap < dur) {
			dur = gap
		}
	}
	return dur
}

// HourlyCandleClosed returns a test for whether an FMP hourly candle has
// closed by now, given the open times of the candles fetched with it (any
// order).
//
// FMP's /historical-chart/1hour includes the candle still forming. Storing it
// would make an hourly alert evaluate [-1] on the first minutes of an hour
// rather than on the hour that just closed. A candle closes one candle
// duration after it opens (measured from the newest candles, or taken from the
// exchange's alignment when they don't show one), or at the session close if
// that comes first, so NYSE's 15:30 candle counts as closed from 16:00.
func HourlyCandleClosed(exchange string, opens []time.Time, now time.Time) func(open time.Time) bool {
	newest := append([]time.Time(nil), opens...)
	sort.Slice(newest, func(i, j int) bool { return newest[i].After(newest[j]) })
	if len(newest) > candleLookback {
		newest = newest[:candleLookback]
	}
	dur := CandleDuration(newest)
	if dur == 0 {
		dur = alignmentCandleDuration(exchange)
	}
	return func(open time.Time) bool {
		return !CapAtSessionClose(exchange, open, open.Add(dur)).After(now)
	}
}

// alignmentCandleDuration is the candle length implied by the exchange's
// hourly alignment.
func alignmentCandleDuration(exchange string) time.Duration {
	switch GetHourlyAlignment(exchange) {
	case "quarter":
		return 15 * time.Minute
	case "half":
		return 30 * time.Minute
	default:
		return time.Hour
	}
}

// nextMultiple returns the first UTC-aligned multiple of d strictly after t.
// For 15 and 30 minutes these fall on the same :00/:15/:30/:45 marks in every
// zone the quarter- and half-aligned exchanges use.
func nextMultiple(t time.Time, d time.Duration) time.Time {
	return t.Truncate(d).Add(d)
}
