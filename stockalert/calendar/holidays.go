package calendar

import (
	"fmt"
	"time"
)

// ExchangeDayInfo describes holiday / half-day status for an exchange on a given
// local trading day.
type ExchangeDayInfo struct {
	IsHoliday       bool   // fully closed today for a holiday
	IsHalfDay       bool   // early-close (half-day) session today
	EarlyCloseLocal string // "HH:MM" local early close; empty unless IsHalfDay
	EarlyCloseET    string // "HH:MM" ET early close; empty unless IsHalfDay
}

// ExchangeDayStatus reports holiday / half-day status for the exchange on the
// LOCAL date of instant t, using the same local-day determination (closeLocation)
// as the rest of the trading-calendar logic. Returns a zero value (no holiday, no
// half-day) for exchanges/dates without generated calendar data, so callers
// gracefully fall back to plain open/closed.
func ExchangeDayStatus(exchange string, t time.Time) ExchangeDayInfo {
	loc, _, _, ok := closeLocation(exchange)
	if !ok {
		loc = eastern
	}
	local := t.In(loc)
	dateStr := local.Format(dateLayout)

	info := ExchangeDayInfo{IsHoliday: isHoliday(exchange, dateStr)}
	if c, found := earlyCloseFor(exchange, dateStr); found {
		info.IsHalfDay = true
		info.EarlyCloseLocal = fmt.Sprintf("%02d:%02d", c.H, c.M)
		// Build the early-close instant in local time, then convert to ET.
		ec := time.Date(local.Year(), local.Month(), local.Day(), c.H, c.M, 0, 0, loc)
		info.EarlyCloseET = ec.In(eastern).Format("15:04")
	}
	return info
}

// clockHM is a wall-clock hour:minute in an exchange's local timezone. It is the
// value type of the generated ExchangeEarlyCloses map (holidays_generated.go).
type clockHM struct {
	H int
	M int
}

const dateLayout = "2006-01-02"

// isHoliday reports whether the exchange is fully closed on the given LOCAL date
// (YYYY-MM-DD). Returns false where there is no generated holiday data — beyond
// HolidayDataThrough (HolidayDataShortThrough for India and Singapore), or for
// exchanges not in exchange_calendars (listed in holidays_generated.go) — so
// callers gracefully fall back to weekday-only logic.
func isHoliday(exchange, localDate string) bool {
	if exchange == ExchangeFutures {
		d, err := time.Parse(dateLayout, localDate)
		return err == nil && futuresHoliday(d)
	}
	if days, ok := ExchangeHolidays[exchange]; ok {
		return days[localDate]
	}
	return false
}

// earlyCloseFor returns the early (half-day) local close for the exchange on the
// given LOCAL date; ok is false for a normal full session.
func earlyCloseFor(exchange, localDate string) (clockHM, bool) {
	if days, ok := ExchangeEarlyCloses[exchange]; ok {
		c, found := days[localDate]
		return c, found
	}
	return clockHM{}, false
}

// isTradingDay reports whether the exchange trades on the given local day
// (a weekday that is not a holiday; any day for a series trading every day).
func isTradingDay(exchange string, dayLocal time.Time) bool {
	if wd := dayLocal.Weekday(); (wd == time.Saturday || wd == time.Sunday) && !sevenDaySeries[exchange] {
		return false
	}
	return !isHoliday(exchange, dayLocal.Format(dateLayout))
}

// nextTradingDayOnOrAfter returns the first trading day at or after dayLocal,
// skipping weekends and holidays. Capped so malformed holiday data cannot loop
// forever (after the cap it just returns the day, treating it as tradeable).
func nextTradingDayOnOrAfter(exchange string, dayLocal time.Time) time.Time {
	for i := 0; i < 30; i++ {
		if isTradingDay(exchange, dayLocal) {
			return dayLocal
		}
		dayLocal = dayLocal.AddDate(0, 0, 1)
	}
	return dayLocal
}

// closeHMForDate returns the exchange's local close (hour, minute) for the given
// local day: the early close on a half-day session, otherwise the regular close.
func closeHMForDate(exchange string, dayLocal time.Time, regularH, regularM int) (int, int) {
	if ec, ok := earlyCloseFor(exchange, dayLocal.Format(dateLayout)); ok {
		return ec.H, ec.M
	}
	return regularH, regularM
}

// lastTradingDayOfWeekFor walks back from the given (Friday) local day to the
// week's final trading day — Friday normally, or an earlier day when Friday (and
// possibly Thursday…) is a holiday.
func lastTradingDayOfWeekFor(exchange string, friday time.Time) time.Time {
	d := friday
	for i := 0; i < 7; i++ {
		if isTradingDay(exchange, d) {
			return d
		}
		d = d.AddDate(0, 0, -1)
	}
	return friday
}

// IsLastTradingDayOfWeek reports whether the exchange's local date for instant t
// is the final trading day of its week (no trading day falls after it before the
// weekend). The scheduler uses this to decide when the weekly job runs: normally
// Friday, but the preceding trading day when Friday is a holiday.
func IsLastTradingDayOfWeek(exchange string, t time.Time) bool {
	loc, _, _, ok := closeLocation(exchange)
	if !ok {
		loc = eastern
	}
	day := t.In(loc)
	if !isTradingDay(exchange, day) {
		return false
	}
	for d := day.AddDate(0, 0, 1); d.Weekday() != time.Saturday && d.Weekday() != time.Sunday; d = d.AddDate(0, 0, 1) {
		if isTradingDay(exchange, d) {
			return false
		}
	}
	return true
}

// lastTradingDayOfMonthFor returns the final trading day of the calendar month
// containing dayLocal — the last calendar day of the month, walked back to a
// trading day when it lands on a weekend or holiday.
func lastTradingDayOfMonthFor(exchange string, dayLocal time.Time) time.Time {
	firstOfNext := time.Date(dayLocal.Year(), dayLocal.Month(), 1, 0, 0, 0, 0, dayLocal.Location()).AddDate(0, 1, 0)
	d := firstOfNext.AddDate(0, 0, -1) // last calendar day of dayLocal's month
	last := d
	for i := 0; i < 10; i++ {
		if isTradingDay(exchange, d) {
			return d
		}
		d = d.AddDate(0, 0, -1)
	}
	return last
}

// IsLastTradingDayOfMonth reports whether the exchange's local date for instant t
// is the final trading day of its calendar month (no trading day falls after it
// within the same month). The scheduler uses this to decide when the monthly job runs.
func IsLastTradingDayOfMonth(exchange string, t time.Time) bool {
	loc, _, _, ok := closeLocation(exchange)
	if !ok {
		loc = eastern
	}
	day := t.In(loc)
	if !isTradingDay(exchange, day) {
		return false
	}
	for d := day.AddDate(0, 0, 1); d.Month() == day.Month(); d = d.AddDate(0, 0, 1) {
		if isTradingDay(exchange, d) {
			return false
		}
	}
	return true
}
