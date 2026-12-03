package price

import (
	"context"
	"fmt"
	"sort"
	"time"

	"stockalert/calendar"
)

// ExchangeRepresentativeTicker maps each exchange to a liquid FMP ticker used
// to probe current hourly candle timing. The ticker must be traded on that
// exchange so its candle boundaries reflect actual market hours.
//
// Note: FMP ticker formats vary by market (e.g. ".L" suffix for LSE, ".DE"
// for Xetra). Verify against the FMP symbol search if a ticker stops returning
// data.
var ExchangeRepresentativeTicker = map[string]string{
	// North America
	calendar.ExchangeNYSE:         "AAPL",
	calendar.ExchangeNASDAQ:       "AAPL",
	calendar.ExchangeNYSEAmerican: "SPY",
	calendar.ExchangeNYSEArca:     "SPY",
	calendar.ExchangeCBOEBZX:      "SPY",
	calendar.ExchangeToronto:      "SHOP.TO",
	calendar.ExchangeSaoPaulo:     "PETR4.SA",
	calendar.ExchangeMexico:       "AMX.MX",
	calendar.ExchangeBuenosAires:  "GGAL.BA",
	calendar.ExchangeSantiago:     "ITAUCL.SN",

	// Europe
	calendar.ExchangeLondon:              "SHEL.L",
	calendar.ExchangeEuronextDublin:      "CRH.IE",
	calendar.ExchangeXetra:               "SAP.DE",
	calendar.ExchangeEuronextParis:       "MC.PA",
	calendar.ExchangeEuronextAmsterdam:   "ASML.AS",
	calendar.ExchangeEuronextBrussels:    "AB.BR",
	calendar.ExchangeEuronextLisbon:      "EDP.LS",
	calendar.ExchangeMilan:               "ENI.MI",
	calendar.ExchangeSpain:               "ITX.MC",
	calendar.ExchangeSixSwiss:            "NESN.SW",
	calendar.ExchangeVienna:              "OMV.VI",
	calendar.ExchangeOMXNordicStockholm:  "ERIC-B.ST",
	calendar.ExchangeOMXNordicCopenhagen: "NOVO-B.CO",
	calendar.ExchangeOMXNordicHelsinki:   "NOKIA.HE",
	calendar.ExchangeOMXNordicIceland:    "MAREL.IC",
	calendar.ExchangeOslo:                "EQNR.OL",
	calendar.ExchangeWarsaw:              "PKN.WA",
	calendar.ExchangePrague:              "CEZ.PR",
	calendar.ExchangeBudapest:            "OTP.BD",
	calendar.ExchangeBucharestSpot:       "TLV.RO",
	calendar.ExchangeAthens:              "OPAP.AT",
	calendar.ExchangeIstanbul:            "GARAN.IS",

	// Africa
	calendar.ExchangeJSE: "NPN.JO",

	// Asia / Pacific
	calendar.ExchangeTokyo:     "7203.T",
	calendar.ExchangeHongKong:  "0700.HK",
	calendar.ExchangeSingapore: "D05.SI",
	calendar.ExchangeASX:       "BHP.AX",
	calendar.ExchangeTaiwan:    "2330.TW",
	calendar.ExchangeKorea:     "005930.KS",
	calendar.ExchangeNSEIndia:  "RELIANCE.NS",
	calendar.ExchangeBSEIndia:  "RELIANCE.BO",
	calendar.ExchangeIndonesia: "BBCA.JK",
	calendar.ExchangeThailand:  "AOT.BK",
	calendar.ExchangeMalaysia:  "PBBANK.KL",

	// Other
	calendar.ExchangeColombia: "PFBCOLOM.CL",

	// Smaller venues. SIX shares the Zurich session with SIX SWISS.
	// Ljubljana is intentionally omitted: its FMP suffix (.SI) collides with
	// Singapore's namespace, so it falls back to arithmetic candle timing.
	calendar.ExchangeSIX:       "VONN.SW",
	calendar.ExchangeBulgaria:  "GR6.BG",
	calendar.ExchangeSpotlight: "PLEJD.ST",
	calendar.ExchangeZagreb:    "KOEI.HR",
}

// fmpCandleTimezone is the IANA timezone name used to interpret FMP candle
// date strings for each exchange. FMP returns candle timestamps in the
// exchange's local time (not UTC).
var fmpCandleTimezone = map[string]string{
	calendar.ExchangeNYSE:                "America/New_York",
	calendar.ExchangeNASDAQ:              "America/New_York",
	calendar.ExchangeNYSEAmerican:        "America/New_York",
	calendar.ExchangeNYSEArca:            "America/New_York",
	calendar.ExchangeCBOEBZX:             "America/New_York",
	calendar.ExchangeToronto:             "America/New_York",
	calendar.ExchangeMexico:              "America/Mexico_City",
	calendar.ExchangeSaoPaulo:            "America/Sao_Paulo",
	calendar.ExchangeBuenosAires:         "America/Argentina/Buenos_Aires",
	calendar.ExchangeSantiago:            "America/Santiago",
	calendar.ExchangeColombia:            "America/Bogota",
	calendar.ExchangeLondon:              "Europe/London",
	calendar.ExchangeEuronextDublin:      "Europe/Dublin",
	calendar.ExchangeXetra:               "Europe/Berlin",
	calendar.ExchangeEuronextParis:       "Europe/Paris",
	calendar.ExchangeEuronextAmsterdam:   "Europe/Amsterdam",
	calendar.ExchangeEuronextBrussels:    "Europe/Brussels",
	calendar.ExchangeEuronextLisbon:      "Europe/Lisbon",
	calendar.ExchangeMilan:               "Europe/Rome",
	calendar.ExchangeSpain:               "Europe/Madrid",
	calendar.ExchangeSixSwiss:            "Europe/Zurich",
	calendar.ExchangeVienna:              "Europe/Vienna",
	calendar.ExchangeOMXNordicStockholm:  "Europe/Stockholm",
	calendar.ExchangeOMXNordicCopenhagen: "Europe/Copenhagen",
	calendar.ExchangeOMXNordicHelsinki:   "Europe/Helsinki",
	calendar.ExchangeOMXNordicIceland:    "Atlantic/Reykjavik",
	calendar.ExchangeOslo:                "Europe/Oslo",
	calendar.ExchangeWarsaw:              "Europe/Warsaw",
	calendar.ExchangePrague:              "Europe/Prague",
	calendar.ExchangeBudapest:            "Europe/Budapest",
	calendar.ExchangeBucharestSpot:       "Europe/Bucharest",
	calendar.ExchangeAthens:              "Europe/Athens",
	calendar.ExchangeIstanbul:            "Europe/Istanbul",
	calendar.ExchangeJSE:                 "Africa/Johannesburg",
	calendar.ExchangeTokyo:               "Asia/Tokyo",
	calendar.ExchangeHongKong:            "Asia/Hong_Kong",
	calendar.ExchangeSingapore:           "Asia/Singapore",
	calendar.ExchangeASX:                 "Australia/Sydney",
	calendar.ExchangeTaiwan:              "Asia/Taipei",
	calendar.ExchangeKorea:               "Asia/Seoul",
	calendar.ExchangeNSEIndia:            "Asia/Kolkata",
	calendar.ExchangeBSEIndia:            "Asia/Kolkata",
	calendar.ExchangeIndonesia:           "Asia/Jakarta",
	calendar.ExchangeThailand:            "Asia/Bangkok",
	calendar.ExchangeMalaysia:            "Asia/Kuala_Lumpur",
	calendar.ExchangeSIX:                 "Europe/Zurich",
	calendar.ExchangeBulgaria:            "Europe/Sofia",
	calendar.ExchangeLjubljana:           "Europe/Ljubljana",
	calendar.ExchangeSpotlight:           "Europe/Stockholm",
	calendar.ExchangeZagreb:              "Europe/Zagreb",
}

// NextHourlyCandleEnd detects the true candle duration for the exchange by
// examining the gaps between the most recent candles returned by FMP's
// /historical-chart/1hour endpoint, then returns when the next candle closes
// in UTC.
//
// Why look at multiple candles instead of assuming 1 hour:
//   - Some exchanges (e.g. Hong Kong, Euronext Paris) publish 30-minute bars.
//   - Lunch breaks create a 90+ minute gap between the last pre-lunch candle
//     and the first post-lunch candle, which would inflate a naïve 2-row diff.
//
// The standard candle duration is the minimum gap (≥ 15 min) found across the
// last candleLookback consecutive pairs. Lunch-break gaps are always ≥ 90 min
// and are never the minimum, so they are naturally filtered out.
//
// Returns an error if the exchange has no representative ticker, FMP returns
// fewer than candleLookback+1 rows, the dates cannot be parsed, or no valid
// gap is found.
const candleLookback = 5 // number of recent candles inspected to find the duration

func NextHourlyCandleEnd(ctx context.Context, exchange string, now time.Time, fetcher FMPFetcher) (time.Time, error) {
	ticker, ok := ExchangeRepresentativeTicker[exchange]
	if !ok {
		return time.Time{}, fmt.Errorf("no representative ticker configured for exchange %q", exchange)
	}

	rows, err := fetcher.FetchHourly(ctx, ticker)
	if err != nil {
		return time.Time{}, fmt.Errorf("FMP fetch %s (%s): %w", exchange, ticker, err)
	}
	need := candleLookback + 1
	if len(rows) < need {
		return time.Time{}, fmt.Errorf("FMP returned %d candle(s) for %s (%s), need ≥%d", len(rows), exchange, ticker, need)
	}

	loc := fmpTimezoneFor(exchange)

	// Parse the first (need) candle timestamps. FMP returns newest-first.
	times := make([]time.Time, need)
	for i := range times {
		t, err := parseHourlyCandleDate(rows[i].Date, loc)
		if err != nil {
			return time.Time{}, fmt.Errorf("parse candle[%d] date for %s: %w", i, exchange, err)
		}
		times[i] = t
	}

	candleDur := candleDuration(times)
	if candleDur == 0 {
		return time.Time{}, fmt.Errorf("could not determine candle duration for %s: no gap ≥ %s found", exchange, minCandleGap)
	}

	// times[0] is the open of the most recently started candle (FMP includes
	// the candle still forming). It closes one duration later, or at the
	// session close if that comes first: NYSE's 15:30 candle closes at 16:00,
	// so the day's last run fires at 16:10 rather than after the session.
	candleEnd := calendar.CapAtSessionClose(exchange, times[0], times[0].Add(candleDur)).UTC()
	if candleEnd.After(now) {
		return candleEnd, nil
	}
	// That candle has already closed; the next one closes one duration later.
	next := calendar.CapAtSessionClose(exchange, now, candleEnd.Add(candleDur)).UTC()
	if next.After(now) {
		return next, nil
	}
	// FMP's newest candle is older than that, typically the previous session's
	// last candle just after the open, before FMP has published today's first.
	// Returning a past time would run the job at once on yesterday's bars, so
	// let the caller fall back to the calendar.
	return time.Time{}, fmt.Errorf("newest FMP candle for %s (%s) opened %s: too old to time the next close",
		exchange, ticker, times[0].UTC().Format(time.RFC3339))
}

// minCandleGap is the shortest gap between candle opens counted as a candle
// duration; anything shorter is noise.
const minCandleGap = 15 * time.Minute

// candleDuration returns the standard candle duration from candle open times
// in newest-first order: the smallest gap between consecutive opens that is at
// least minCandleGap. Lunch-break and overnight gaps are always longer than a
// candle, so they never win. Returns 0 when no gap qualifies.
func candleDuration(times []time.Time) time.Duration {
	dur := time.Duration(0)
	for i := 0; i < len(times)-1; i++ {
		gap := times[i].Sub(times[i+1]) // positive because newest-first
		if gap >= minCandleGap && (dur == 0 || gap < dur) {
			dur = gap
		}
	}
	return dur
}

// defaultCandleDuration is the candle length implied by the exchange's hourly
// alignment, for when the candles themselves don't show it.
func defaultCandleDuration(exchange string) time.Duration {
	switch calendar.GetHourlyAlignment(exchange) {
	case "quarter":
		return 15 * time.Minute
	case "half":
		return 30 * time.Minute
	default:
		return time.Hour
	}
}

// ClosedHourlyRows drops the candles that are still forming at now.
//
// FMP's /historical-chart/1hour includes the candle in progress. Storing it
// would make an hourly alert evaluate [-1] on the first few minutes of trading
// in that hour, not on the hour that just closed. A candle closes one candle
// duration after it opens, or at the session close if that comes first, so
// the session's last candle (NYSE 15:30–16:00) counts as closed from 16:00.
// Rows whose date doesn't parse are kept, as before. Order is preserved.
func ClosedHourlyRows(rows []HourlyRow, exchange string, loc *time.Location, now time.Time) []HourlyRow {
	if len(rows) == 0 {
		return rows
	}
	opens := make([]time.Time, len(rows))
	parsed := make([]bool, len(rows))
	var sorted []time.Time
	for i, r := range rows {
		t, err := parseHourlyCandleDate(r.Date, loc)
		if err != nil {
			continue
		}
		opens[i], parsed[i] = t, true
		sorted = append(sorted, t)
	}
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].After(sorted[j]) })
	if len(sorted) > candleLookback+1 {
		sorted = sorted[:candleLookback+1]
	}
	dur := candleDuration(sorted)
	if dur == 0 {
		dur = defaultCandleDuration(exchange)
	}

	out := rows[:0:0]
	for i, r := range rows {
		if parsed[i] {
			end := calendar.CapAtSessionClose(exchange, opens[i], opens[i].Add(dur))
			if end.After(now) {
				continue
			}
		}
		out = append(out, r)
	}
	return out
}

func fmpTimezoneFor(exchange string) *time.Location {
	tzName, ok := fmpCandleTimezone[exchange]
	if !ok {
		tzName = "America/New_York"
	}
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		return time.UTC
	}
	return loc
}

func parseHourlyCandleDate(s string, loc *time.Location) (time.Time, error) {
	for _, format := range []string{
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		time.RFC3339,
	} {
		if t, err := time.ParseInLocation(format, s, loc); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("cannot parse %q as candle date", s)
}
