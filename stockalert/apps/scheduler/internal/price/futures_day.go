package price

import (
	"context"
	"math"
	"time"

	"stockalert/calendar"
)

// Futures days FMP hasn't filled in yet (reit-viz/docs/futures-plan.md).
//
// The futures job runs 90 minutes after the close, before the next session is
// far along, but FMP's daily bar can still be a stub then: one price, often the
// next session's (calendar.UnfinishedFuturesDay). FMP's hourly candles for the
// session are complete by that time, so the day is built from them. The tail
// covers the day again in the next runs, so FMP's own bar replaces this one as
// soon as it is whole.

// fillFuturesDays returns rows with each unfinished futures day built from the
// ticker's hourly candles. A day without candles is left as it was, and
// storableDailyRows drops it. The rows given are not changed.
func (u *Updater) fillFuturesDays(ctx context.Context, exchange, ticker string, rows []DailyRow, now time.Time) []DailyRow {
	var stubs []int
	for i, r := range rows {
		d, err := time.Parse("2006-01-02", r.Date)
		if err == nil && calendar.DailyBarFinal(exchange, d, now) && !calendar.ClosedDayBar(exchange, d) &&
			calendar.UnfinishedFuturesDay(exchange, d, r.Open, r.High, r.Low, r.Close, now) {
			stubs = append(stubs, i)
		}
	}
	if len(stubs) == 0 {
		return rows
	}
	hourly, err := u.fmp.FetchHourly(ctx, ticker)
	if err != nil {
		u.logger.Warn("hourly candles for an unfinished futures day failed; the day is left out", "ticker", ticker, "error", err)
		return rows
	}
	days := futuresDaysFromHourly(ClosedHourlyRows(hourly, exchange, fmpTimezoneFor(exchange), now), exchange)
	out := append([]DailyRow(nil), rows...)
	for _, i := range stubs {
		if d, ok := days[out[i].Date]; ok {
			out[i] = d
		}
	}
	return out
}

// futuresDaysFromHourly groups hourly candles, in any order, into the daily bars
// of the sessions they belong to (calendar.HourlyBarDay), by date.
func futuresDaysFromHourly(rows []HourlyRow, exchange string) map[string]DailyRow {
	loc := fmpTimezoneFor(exchange)
	type span struct {
		first, last time.Time
		volume      float64
	}
	days, spans := map[string]DailyRow{}, map[string]*span{}
	for _, r := range rows {
		t, err := parseHourlyCandleDate(r.Date, loc)
		if err != nil || r.Open <= 0 || r.High <= 0 || r.Low <= 0 || r.Close <= 0 {
			continue
		}
		date := calendar.HourlyBarDay(exchange, t)
		d, s := days[date], spans[date]
		if s == nil {
			d = DailyRow{Date: date, Open: r.Open, High: r.High, Low: r.Low, Close: r.Close}
			s = &span{first: t, last: t}
			spans[date] = s
		}
		if t.Before(s.first) {
			s.first, d.Open = t, r.Open
		}
		if t.After(s.last) {
			s.last, d.Close = t, r.Close
		}
		d.High, d.Low = math.Max(d.High, r.High), math.Min(d.Low, r.Low)
		s.volume += r.Volume
		d.Volume = int64(s.volume)
		days[date] = d
	}
	return days
}
