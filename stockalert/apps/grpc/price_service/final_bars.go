package main

import (
	"time"

	"stockalert/calendar"
)

// The Price Database's manual update stores only final bars, the same rule as
// the scheduler worker (calendar/daily_final.go): no daily bar before the
// session's regular close + 40 minutes, and no weekly or monthly bar for a
// period that hasn't finished.

// finalDailyRows drops the FMP rows whose daily bar isn't final yet on the
// exchange (calendar.DailyBarFinal). Rows with an unparseable date are kept
// (the upserts skip them anyway).
func finalDailyRows(exchange string, rows []dailyRow, now time.Time) []dailyRow {
	out := make([]dailyRow, 0, len(rows))
	for _, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil && !calendar.DailyBarFinal(exchange, d, now) {
			continue
		}
		out = append(out, r)
	}
	return out
}

// storableWeeks returns the weekly bars from one fetch that are safe to store:
// weeks that have finished, without the oldest week of an incremental fetch.
// That fetch reaches only a few bars past the last stored week, so its oldest
// week usually starts mid-week; storing it would overwrite a complete week
// with part of one.
func storableWeeks(exchange string, bars []weeklyBar, incremental bool, now time.Time) []weeklyBar {
	oldest := -1
	for i, b := range bars {
		if oldest < 0 || b.WeekEnding.Before(bars[oldest].WeekEnding) {
			oldest = i
		}
	}
	out := make([]weeklyBar, 0, len(bars))
	for i, b := range bars {
		if incremental && i == oldest {
			continue
		}
		if !calendar.BarPeriodClosed(exchange, b.WeekEnding, now) {
			continue
		}
		out = append(out, b)
	}
	return out
}

// storableMonths is storableWeeks for monthly bars.
func storableMonths(exchange string, bars []monthlyBar, incremental bool, now time.Time) []monthlyBar {
	oldest := -1
	for i, b := range bars {
		if oldest < 0 || b.MonthEnding.Before(bars[oldest].MonthEnding) {
			oldest = i
		}
	}
	out := make([]monthlyBar, 0, len(bars))
	for i, b := range bars {
		if incremental && i == oldest {
			continue
		}
		if !calendar.BarPeriodClosed(exchange, calendar.MonthEnd(b.MonthEnding), now) {
			continue
		}
		out = append(out, b)
	}
	return out
}
