package calendar

import "time"

// HourlyBarDay is the day of the daily bar an hourly candle opening at open
// belongs to, as "2006-01-02". For a listing it is the exchange's local date
// (an ASX candle opening 10:00 in Sydney is that Sydney day, though it opened
// the day before in UTC and New York). For a series that isn't a listing it is
// the day its daily bar ends: FX's at 17:00 New York, so a candle from 17:00 is
// the next day's (the Sunday-evening candles are Monday's); crypto's at midnight
// UTC (reit-viz/docs/one-price-source-plan.md step 7 part 3).
// Futures' session opens at 18:00 New York the evening before its day, and a
// holiday's morning is the next session's, but Good Friday's (futures.go).
func HourlyBarDay(exchange string, open time.Time) string {
	if exchange == ExchangeFutures {
		return futuresBarDay(open.In(LocationFor(exchange))).Format(dateLayout)
	}
	if c, ok := seriesCloses[exchange]; ok {
		loc, err := time.LoadLocation(c.TZ)
		if err != nil {
			loc = time.UTC
		}
		local := open.In(loc)
		if c.H < 24 && (local.Hour() > c.H || (local.Hour() == c.H && local.Minute() >= c.M)) {
			local = local.AddDate(0, 0, 1)
		}
		return local.Format("2006-01-02")
	}
	return open.In(LocationFor(exchange)).Format("2006-01-02")
}

// HourlyCandleLength is the length of the exchange's hourly candles by its
// alignment: an hour, or 15 or 30 minutes where FMP's hourly candles are that.
func HourlyCandleLength(exchange string) time.Duration {
	return alignmentCandleDuration(exchange)
}
