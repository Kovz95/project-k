package calendar

import "time"

// Price series that aren't listings.
//
// The worker keeps a few series beside the listings' bars, for viz, which drew
// them from Yahoo (reit-viz/docs/one-price-source-plan.md step 5 part 3; the
// list is apps/scheduler/internal/price/reference.go): FX rates, crypto and
// US indices. US indices take NYSE's calendar. FX and crypto aren't on any
// exchange, so the two "exchanges" here exist only to say when their daily
// bars are final and which days are sessions:
//
//   - FX: FMP's daily bar ends at 17:00 New York, Monday to Friday, holidays
//     included (GBPUSD's bar dated 2026-12-18 closes with its 16:00 hourly
//     candle). Since 2025-03-30 FMP also has a short Sunday-evening bar, whose
//     open is Monday's; Yahoo has none, and WeekendDuplicates drops it.
//   - CRYPTO: a UTC day, every day of the week.
//
// They are in no schedule (ExchangeSchedules): no job runs for them, and the
// worker refreshes them itself.
const (
	ExchangeFX     = "FX"
	ExchangeCrypto = "CRYPTO"
	// ExchangeAnyDay is the calendar of a kept series whose market isn't known
	// (kept.go): its day is final once that day has ended everywhere (midnight
	// at UTC-12), and any day of the week can be a session (a Sunday-to-Thursday
	// market keeps its Sundays).
	ExchangeAnyDay = "ANYDAY"
)

// ReferenceSeries are the series the worker keeps that are neither listings nor
// FX rates, by the calendar each takes.
var ReferenceSeries = map[string][]string{
	ExchangeNYSE:   {"^GSPC", "^TNX", "^VIX", "VXX"},
	ExchangeCrypto: {"BTCUSD", "ETHUSD"},
}

// SeriesExchange is the calendar of a series that isn't a listing: one of
// ReferenceSeries, or an FX rate (a dollar rate either way round: GBPUSD,
// USDJPY), whose rates the worker keeps for the listings' currencies.
func SeriesExchange(symbol string) (string, bool) {
	// RTYUSD, MGCUSD, SILUSD and ALIUSD read as dollar rates.
	if _, ok := FutureOf(symbol); ok {
		return ExchangeFutures, true
	}
	for ex, syms := range ReferenceSeries {
		for _, s := range syms {
			if s == symbol {
				return ex, true
			}
		}
	}
	if len(symbol) == 6 && (symbol[:3] == "USD") != (symbol[3:] == "USD") && isUpperLetters(symbol) {
		return ExchangeFX, true
	}
	return "", false
}

func isUpperLetters(s string) bool {
	for _, r := range s {
		if r < 'A' || r > 'Z' {
			return false
		}
	}
	return true
}

// seriesCloses are the series' closes in local time, read beside
// RegularSessionClose (closeLocation). Hour 24 is the next day's midnight.
var seriesCloses = map[string]localClose{
	ExchangeFX:     {"America/New_York", 17, 0},
	ExchangeCrypto: {"UTC", 24, 0},
	ExchangeAnyDay: {"Etc/GMT+12", 24, 0}, // IANA's sign: GMT+12 is UTC-12
}

// sevenDaySeries trade every day: their weekend bars are sessions, and their
// week ends on Sunday.
var sevenDaySeries = map[string]bool{ExchangeCrypto: true, ExchangeAnyDay: true}

// regularClose is the exchange's or series' regular close in local time.
func regularClose(exchange string) (localClose, bool) {
	if c, ok := RegularSessionClose[exchange]; ok {
		return c, true
	}
	c, ok := seriesCloses[exchange]
	return c, ok
}

// WeekClosed reports whether the weekly bar stamped weekEnding (the Friday of
// its Monday-to-Sunday week, WeekEndingFriday) is complete by now: as
// BarPeriodClosed, except that a series trading every day ends its week on the
// Sunday after the stamp.
func WeekClosed(exchange string, weekEnding, now time.Time) bool {
	end := weekEnding
	if sevenDaySeries[exchange] {
		end = civilDate(weekEnding).AddDate(0, 0, 2)
	}
	return BarPeriodClosed(exchange, end, now)
}
