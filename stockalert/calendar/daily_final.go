package calendar

import "time"

// When a daily, weekly or monthly bar is final.
//
// FMP's daily bar for a session is treated as final once the daily job's run
// time has passed: the exchange's REGULAR session close + dailyRunOffset. On a
// half-day that is still the regular close, not the early one: on 2026-11-27
// (NYSE closed at 13:00) the bar FMP served at 13:40 was not final, and 23 of
// 25 US weekly closes stored by that run were intraday prices. So half-days run
// at the regular close + 40 minutes like any other day (GetNextDailyRunTime),
// and every writer of daily, weekly and monthly bars drops what is not final
// yet, so an alert's [-1] is never a partial candle.

// sessionLookback bounds the walk back to the last trading day, so malformed
// holiday data can't loop forever.
const sessionLookback = 31

// civilDate returns t's year, month and day as midnight UTC, the form dates
// parsed from "2006-01-02" and pgtype.Date values take.
func civilDate(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

// DailyBarFinalAt returns when the exchange's daily bar for the civil date day
// (its year, month and day; the clock and zone are ignored) is final: that
// date's regular session close in the exchange's zone plus DailyRunOffset, the
// time the daily job runs. ok is false for an exchange without session data.
func DailyBarFinalAt(exchange string, day time.Time) (time.Time, bool) {
	loc, h, m, ok := closeLocation(exchange)
	if !ok {
		return time.Time{}, false
	}
	return dailyRunForLocalDay(exchange, loc, day, h, m), true
}

// DailyBarFinal reports whether the exchange's daily bar dated date (a civil
// date, e.g. FMP's "2006-01-02" parsed in UTC) is final by now. An exchange
// without session data reports true, which keeps every bar, as before this rule.
func DailyBarFinal(exchange string, date, now time.Time) bool {
	f, ok := DailyBarFinalAt(exchange, date)
	return !ok || !now.Before(f)
}

// LastFinalSession returns the civil date (midnight UTC) of the exchange's most
// recent trading day whose daily bar is final by now. A daily job running at
// close + 40 minutes gets that day's date; a run during the session gets the
// previous trading day. ok is false for an exchange without session data.
func LastFinalSession(exchange string, now time.Time) (time.Time, bool) {
	loc, _, _, ok := closeLocation(exchange)
	if !ok {
		return time.Time{}, false
	}
	day := civilDate(now.In(loc))
	for i := 0; i < sessionLookback; i++ {
		if isTradingDay(exchange, day) && DailyBarFinal(exchange, day, now) {
			return day, true
		}
		day = day.AddDate(0, 0, -1)
	}
	return time.Time{}, false
}

// PreviousSession returns the civil date of the exchange's last trading day
// before the civil date day.
func PreviousSession(exchange string, day time.Time) time.Time {
	d := civilDate(day).AddDate(0, 0, -1)
	for i := 0; i < sessionLookback && !isTradingDay(exchange, d); i++ {
		d = d.AddDate(0, 0, -1)
	}
	return d
}

// BarPeriodClosed reports whether a weekly or monthly bar whose period ends on
// the civil date periodEnd (a week's Friday, a month's last calendar day) is
// complete by now: the period's last trading day, on or before periodEnd, has a
// final daily bar. Until then the bar would be built from part of the period.
// An exchange without session data reports true.
func BarPeriodClosed(exchange string, periodEnd, now time.Time) bool {
	last := civilDate(periodEnd)
	for i := 0; i < sessionLookback && !isTradingDay(exchange, last); i++ {
		last = last.AddDate(0, 0, -1)
	}
	return DailyBarFinal(exchange, last, now)
}

// MonthEnd returns the civil date of the last calendar day of t's month.
func MonthEnd(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month()+1, 0, 0, 0, 0, 0, time.UTC)
}
