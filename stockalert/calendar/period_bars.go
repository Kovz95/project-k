package calendar

import (
	"time"

	"stockalert/calendar/periods"
)

// The one rule for weekly and monthly bars (reit-viz/docs/one-price-source-plan.md step 7) lives in package periods
// (calendar/periods/periods.go), which the engine built for the browser reads without this package's time zone
// database; these are its names here. testdata/period_bars.json holds it and viz's copy (reit-viz/shared/periodBars.ts)
// to the same bars.

// DayBar is a daily bar as the period rule reads it.
type DayBar = periods.DayBar

// PeriodBar is one week's or month's bar.
type PeriodBar = periods.PeriodBar

// WeeklyBars builds the weeks of `days` (any order), oldest first.
func WeeklyBars(days []DayBar) []PeriodBar { return periods.WeeklyBars(days) }

// MonthlyBars builds the calendar months of `days` (any order), oldest first.
func MonthlyBars(days []DayBar) []PeriodBar { return periods.MonthlyBars(days) }

// WeekEndingFriday is the Friday of date's Monday-to-Sunday week, which stamps its weekly bar (periods.WeekEndingFriday).
func WeekEndingFriday(date time.Time) time.Time { return periods.WeekEndingFriday(date) }
