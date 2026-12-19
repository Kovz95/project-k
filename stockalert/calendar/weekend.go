package calendar

import "time"

// Weekend-dated daily bars.
//
// FMP's daily history for exchanges that never trade at weekends holds
// weekend-dated bars anyway: ASX above all (around daylight-saving changes, a
// Sunday row for nearly every ticker), also Hong Kong, Taiwan, Tokyo, Malaysia,
// London and others. Each sits next to the real weekday bar of the same
// session: a Sunday row next to Monday's, a Saturday row next to Friday's. It
// is an identical copy, an early snapshot (same open, part of the volume), or
// the same bar under a different price adjustment (Taiwan). Stored, it is a
// second copy of one session: [-2] equals [-1] on that Monday, and the
// session's volume counts twice in a month.
//
// Indian exchanges are the exception: NSE and BSE hold real weekend sessions
// (Muhurat trading on a weekend Diwali, special Saturday sessions, Budget-day
// sessions on 2025-02-01 and 2026-02-01), so their weekend bars are kept.
//
// Every other exchange with session data trades Monday to Friday, so none of
// its weekend bars is a session, with or without the weekday bar beside it: a
// suspended ASX listing got a Sunday copy of its frozen price on 2026-12-13
// with no Monday bar next to it. Migration 029 removed what was stored before.

// weekendSessionExchanges hold real weekend sessions that FMP reports.
var weekendSessionExchanges = map[string]bool{
	"NSE INDIA": true,
	"BSE INDIA": true,
}

// WeekendDuplicates reports, for each date, whether its bar is a weekend-dated
// bar to drop: every Saturday and Sunday on an exchange that never trades at
// weekends. Exchanges without session data, and those with real weekend
// sessions (India), report none. FX (series.go) counts as an exchange here:
// its Sunday-evening bars go; crypto trades every day.
func WeekendDuplicates(exchange string, dates []time.Time) []bool {
	out := make([]bool, len(dates))
	if _, ok := regularClose(exchange); !ok || weekendSessionExchanges[exchange] || sevenDaySeries[exchange] {
		return out
	}
	for i, d := range dates {
		if wd := civilDate(d).Weekday(); wd == time.Saturday || wd == time.Sunday {
			out[i] = true
		}
	}
	return out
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
