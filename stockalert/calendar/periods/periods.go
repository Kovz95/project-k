// Package periods is the one rule for weekly and monthly bars, apart from package calendar so that code built for the
// browser (the engine, apps/engine_wasm) can use it without calendar's time zone database and exchange tables.
// Package calendar gives the same names (calendar.WeeklyBars, calendar.WeekEndingFriday, …).
package periods

import (
	"math"
	"sort"
	"time"
)

// The one rule for weekly and monthly bars (reit-viz/docs/one-price-source-plan.md step 7): every writer of the
// weekly and monthly tables builds them with it (the worker, price_service's manual update, alert_service's
// updater), and viz's copy of it is reit-viz/shared/periodBars.ts. testdata/period_bars.json holds both to the same
// bars.
//
//   - A week runs Monday to Sunday and is stamped with its Friday (WeekEndingFriday): a real weekend session (India,
//     crypto) joins the week it ends.
//   - A month is the calendar month, stamped with its last daily bar's date.
//   - A period's bar is its first open above 0, its highest high, its lowest low above 0, its last close and its
//     volumes summed. FMP writes 0 for a value it lacks, and the writers read a NULL as 0: the open and the low skip
//     such a day (0 when no day has one).
//
// Until 2026-12-19 each writer had its own copy: the worker's let a 0 low give way to the next day's (losing the
// days before it), the others took the plain minimum, and none returned the periods in order. Until the same day a
// period whose first day had no open opened at 0. The worker's period rebuild (apps/scheduler/internal/price,
// period_rebuild.go) builds every stored week and month again by this rule once for each version: raise
// periodRebuildVersion after changing the rule.

// DayBar is a daily bar as the period rule reads it.
type DayBar struct {
	Date                   string // YYYY-MM-DD; a bar whose date doesn't parse is left out
	Open, High, Low, Close float64
	Volume                 int64
}

// PeriodBar is one week's or month's bar.
type PeriodBar struct {
	End                    time.Time // a week's Friday; a month's last daily bar
	Open, High, Low, Close float64
	Volume                 int64
}

// WeeklyBars builds the weeks of `days` (any order), oldest first.
func WeeklyBars(days []DayBar) []PeriodBar {
	return periodBars(days, func(d time.Time) (string, time.Time) {
		f := WeekEndingFriday(d)
		return f.Format("2006-01-02"), f
	})
}

// MonthlyBars builds the calendar months of `days` (any order), oldest first.
func MonthlyBars(days []DayBar) []PeriodBar {
	return periodBars(days, func(d time.Time) (string, time.Time) { return d.Format("2006-01"), d })
}

type datedBar struct {
	date time.Time
	bar  DayBar
}

func periodBars(days []DayBar, period func(time.Time) (key string, end time.Time)) []PeriodBar {
	list := make([]datedBar, 0, len(days))
	for _, b := range days {
		d, err := time.Parse("2006-01-02", b.Date)
		if err != nil {
			continue
		}
		list = append(list, datedBar{d, b})
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].date.Before(list[j].date) })
	var out []PeriodBar
	for i := 0; i < len(list); {
		key, _ := period(list[i].date)
		j := i
		for j < len(list) {
			if k, _ := period(list[j].date); k != key {
				break
			}
			j++
		}
		_, end := period(list[j-1].date)
		out = append(out, periodOf(list[i:j], end))
		i = j
	}
	return out
}

// periodOf is one period's bar from its days, oldest first.
func periodOf(days []datedBar, end time.Time) PeriodBar {
	first := days[0].bar
	p := PeriodBar{End: end, Open: first.Open, High: first.High, Close: days[len(days)-1].bar.Close}
	for _, d := range days {
		if d.bar.Open > 0 {
			p.Open = d.bar.Open
			break
		}
	}
	low, lowAbove0 := 0.0, math.NaN()
	for i, d := range days {
		b := d.bar
		if i > 0 && b.High > p.High {
			p.High = b.High
		}
		if i == 0 || b.Low < low {
			low = b.Low
		}
		if b.Low > 0 && (math.IsNaN(lowAbove0) || b.Low < lowAbove0) {
			lowAbove0 = b.Low
		}
		p.Volume += b.Volume
	}
	p.Low = low
	if lowAbove0 > 0 {
		p.Low = lowAbove0
	}
	return p
}

// WeekEndingFriday returns the Friday that stamps the weekly bar a daily bar
// dated date belongs to: the Friday of its Monday-to-Sunday week. A weekend
// session (NSE India's special Saturday or Budget-day Sunday) joins the week it
// ends, as charting platforms show it. (The old bucketing sent a weekend date
// to date + 7, a weekend stamp, making a one-day weekly bar.)
func WeekEndingFriday(date time.Time) time.Time {
	wd := int(date.Weekday())
	if wd == 0 {
		wd = 7
	}
	return date.AddDate(0, 0, int(time.Friday)-wd)
}
