package main

import (
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
)

// The Price Database's manual update stores only final bars, the same rule as
// the scheduler worker (calendar/daily_final.go): no daily bar before the
// session's regular close + 40 minutes, and no weekly or monthly bar for a
// period that hasn't finished.

// storableDailyRows drops the FMP rows the scheduler worker drops too: a daily
// bar that isn't final yet on the exchange (calendar.DailyBarFinal), and a
// weekend-dated bar on an exchange that never trades at weekends
// (calendar.WeekendDuplicates: FMP's ASX history and others carry a weekend
// copy of a weekday bar, or of a suspended listing's frozen price), and a bar FMP holds for a day the
// exchange was closed (calendar.ClosedDayBar), and one dated before the
// database's first day (calendar.BeforeHistoryStart, 2003). Rows with an
// unparseable date are kept (the upserts skip them anyway).
func storableDailyRows(exchange string, rows []dailyRow, now time.Time) []dailyRow {
	dates := make([]time.Time, len(rows))
	parsed := make([]bool, len(rows))
	for i, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil {
			dates[i], parsed[i] = d, true
		}
	}
	dup := calendar.WeekendDuplicates(exchange, dates)
	out := make([]dailyRow, 0, len(rows))
	for i, r := range rows {
		if parsed[i] && (dup[i] || calendar.ClosedDayBar(exchange, dates[i]) || calendar.BeforeHistoryStart(dates[i]) ||
			!calendar.DailyBarFinal(exchange, dates[i], now) ||
			calendar.UnfinishedFuturesDay(exchange, dates[i], r.Open, r.High, r.Low, r.Close, now)) {
			continue
		}
		out = append(out, r)
	}
	return out
}

// weekendDuplicateDates returns, as pgtype dates for DeleteDailyPricesOnDates,
// the dates of the rows that are weekend-dated bars on an exchange that never
// trades at weekends (calendar.WeekendDuplicates), so a stored copy goes.
func weekendDuplicateDates(exchange string, rows []dailyRow) []pgtype.Date {
	dates := make([]time.Time, 0, len(rows))
	for _, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil {
			dates = append(dates, d)
		}
	}
	var out []pgtype.Date
	for i, dup := range calendar.WeekendDuplicates(exchange, dates) {
		if dup {
			out = append(out, pgtype.Date{Time: dates[i], Valid: true})
		}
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
