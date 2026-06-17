// Package calendar provides exchange market hours validation and DST handling.
// It determines whether a given exchange is open at a specific time,
// accounting for time zones and daylight saving transitions.
package calendar

import (
	"fmt"
	"log"
	"time"

	_ "time/tzdata" // embed IANA database so LoadLocation works in minimal containers
)

// Eastern timezone (America/New_York). Loaded at init.
var eastern *time.Location

func init() {
	var err error
	eastern, err = time.LoadLocation("America/New_York")
	if err != nil {
		// Never fall back to UTC: that would make "4:40 PM ET" be stored as 16:40 UTC,
		// which displays as 12:20 PM ET (EST) and mis-schedules daily runs by ~5 hours.
		log.Printf("calendar: LoadLocation America/New_York failed: %v; using EST fixed offset", err)
		eastern = time.FixedZone("EST", -5*3600) // EST fallback so ET times are not treated as UTC
	}
}

// isLocationInDST returns whether the location is in DST at ref. Returns nil if unknown.
func isLocationInDST(tzName string, ref time.Time) *bool {
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		return nil
	}
	// Compare offset at ref with offset in mid-winter (Jan) and mid-summer (Jul).
	jan := time.Date(ref.Year(), 1, 15, 12, 0, 0, 0, loc)
	jul := time.Date(ref.Year(), 7, 15, 12, 0, 0, 0, loc)
	_, offJan := jan.Zone()
	_, offJul := jul.Zone()
	_, offNow := ref.In(loc).Zone()
	// If winter and summer offsets differ, DST is used. Current is DST iff it matches summer.
	if offJan != offJul {
		b := offNow == offJul
		return &b
	}
	b := false
	return &b
}

// IsDSTActive reports whether US Eastern is currently in Daylight Saving Time.
func IsDSTActive() bool {
	return isDSTActiveAt(time.Now())
}

func isDSTActiveAt(t time.Time) bool {
	et := t.In(eastern)
	_, offset := et.Zone()
	// EST = -5*3600, EDT = -4*3600
	return offset == -4*3600
}

// IsInDSTTransitionPeriod reports whether US and European DST are misaligned:
// - 2nd Sunday in March to last Sunday in March (US in EDT, Europe still standard)
// - Last Sunday in October to 1st Sunday in November (Europe back to standard, US still EDT)
func IsInDSTTransitionPeriod() bool {
	return isInDSTTransitionPeriodAt(time.Now())
}

func isInDSTTransitionPeriodAt(t time.Time) bool {
	usDST := isDSTActiveAt(t)
	if !usDST {
		return false
	}
	// UK and Germany switch on same dates (last Sun Mar/Oct). Check Europe/London.
	london, err := time.LoadLocation("Europe/London")
	if err != nil {
		return false
	}
	uk := t.In(london)
	_, ukOffset := uk.Zone()
	// GMT = 0, BST = +1
	ukDST := ukOffset == 3600
	return usDST && !ukDST
}

// GetExchangeCloseTime returns the close time (hour, minute) in Eastern for the given exchange
// at ref, accounting for EST/EDT and DST transition overrides.
func GetExchangeCloseTime(exchange string, ref time.Time) (hour, minute int) {
	sched, ok := ExchangeSchedules[exchange]
	if !ok {
		return 16, 40
	}
	useEDT := isDSTActiveAt(ref)
	if !useEDT {
		return sched.ESTCloseHour, sched.ESTCloseMinute
	}
	hour = sched.EDTCloseHour
	minute = sched.EDTCloseMinute
	override := sched.DSTOverride
	if override == nil {
		return hour, minute
	}

	refET := ref.In(eastern)
	currentDate := refET
	inTransition := isInDSTTransitionPeriodAt(ref)

	tzName := sched.Timezone
	if tzName == "" {
		tzName = ExchangeTimezones[exchange]
	}
	var isLocalDST *bool
	if tzName != "" {
		if dst := isLocationInDST(tzName, ref); dst != nil {
			isLocalDST = dst
		}
	}

	apply := false
	switch override.Condition {
	case "both_dst":
		if isLocalDST == nil {
			apply = useEDT
		} else {
			apply = useEDT && *isLocalDST
		}
	case "misaligned_dst":
		if isLocalDST == nil {
			apply = inTransition
		} else {
			apply = useEDT != *isLocalDST
		}
	default:
		if len(override.Periods) > 0 {
			for _, p := range override.Periods {
				if IsDateInPeriod(currentDate, p.StartMonth, p.StartDay, p.EndMonth, p.EndDay) {
					apply = true
					break
				}
			}
		} else if isLocalDST != nil {
			apply = useEDT != *isLocalDST
		} else {
			apply = inTransition
		}
	}
	if apply {
		hour = override.EDTCloseHour
		minute = override.EDTCloseMin
	}
	return hour, minute
}

// GetHourlyAlignment returns the hourly alignment for the exchange: "hour", "quarter", or "half".
func GetHourlyAlignment(exchange string) string {
	if a, ok := HourlyAlignment[exchange]; ok {
		return a
	}
	return "hour"
}

// GetHourlyOpenMinute returns the minute-of-hour at which the exchange opens
// (and thus at which 1-hour candles close). Returns 0 for exchanges that open
// on the hour; returns 30 for exchanges like NYSE that open at :30.
func GetHourlyOpenMinute(exchange string) int {
	if m, ok := HourlyOpenMinute[exchange]; ok {
		return m
	}
	return 0
}

// GetCalendarTimezone returns the IANA timezone for the exchange, or empty string if unknown.
func GetCalendarTimezone(exchange string) string {
	if sched, ok := ExchangeSchedules[exchange]; ok && sched.Timezone != "" {
		return sched.Timezone
	}
	if tz, ok := ExchangeTimezones[exchange]; ok {
		return tz
	}
	// US exchanges
	switch exchange {
	case ExchangeNYSE, ExchangeNASDAQ, ExchangeNYSEAmerican, ExchangeNYSEArca, ExchangeCBOEBZX:
		return "America/New_York"
	case ExchangeToronto:
		return "America/Toronto"
	case ExchangeMexico:
		return "America/Mexico_City"
	case ExchangeSaoPaulo:
		return "America/Sao_Paulo"
	case ExchangeBuenosAires:
		return "America/Argentina/Buenos_Aires"
	case ExchangeSantiago:
		return "America/Santiago"
	case ExchangeTokyo:
		return "Asia/Tokyo"
	case ExchangeHongKong:
		return "Asia/Hong_Kong"
	case ExchangeSingapore:
		return "Asia/Singapore"
	case ExchangeTaiwan:
		return "Asia/Taipei"
	case ExchangeNSEIndia, ExchangeBSEIndia:
		return "Asia/Kolkata"
	case ExchangeIndonesia:
		return "Asia/Jakarta"
	case ExchangeThailand:
		return "Asia/Bangkok"
	case ExchangeMalaysia:
		return "Asia/Kuala_Lumpur"
	case ExchangeIstanbul:
		return "Europe/Istanbul"
	case ExchangeJSE:
		return "Africa/Johannesburg"
	}
	return ""
}

// LocationFor returns the IANA *time.Location used to interpret FMP intraday
// candle timestamps for the exchange (FMP reports candles in the exchange's
// local time, not UTC). Falls back to America/New_York for unknown exchanges
// and to UTC only if the zone fails to load.
func LocationFor(exchange string) *time.Location {
	tzName := GetCalendarTimezone(exchange)
	if tzName == "" {
		tzName = "America/New_York"
	}
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		return time.UTC
	}
	return loc
}

// Local session open/close for IsExchangeOpen fallback (hour, minute in exchange local time).
var localSessionOpen = map[string]struct{ H, M int }{
	ExchangeLondon: {8, 0},
	ExchangeXetra:  {8, 0},
	ExchangeTokyo:  {9, 0},
}
var localSessionClose = map[string]struct{ H, M int }{
	ExchangeLondon: {16, 30},
	ExchangeXetra:  {16, 30},
	ExchangeTokyo:  {15, 0},
}

const defaultOpenH, defaultOpenM = 9, 30
const defaultCloseH, defaultCloseM = 16, 0

// IsExchangeOpen reports whether the exchange is open at t (schedule-based fallback: weekday + local open/close).
// t should be the current time as a UTC instant (e.g. time.Now().UTC()); it is converted to the exchange's
// local timezone to check session hours.
func IsExchangeOpen(exchange string, t time.Time) bool {
	_, _, open := isExchangeOpenDetail(exchange, t)
	return open
}

// ExchangeOpenStatus returns a short diagnostic string for why an exchange is open or closed at t.
// Useful for debugging UTC vs local timing: e.g. "NYSE local=2025-03-04T15:00:00-04:00 session=09:30-16:00 => open".
func ExchangeOpenStatus(exchange string, t time.Time) string {
	localStr, sessionStr, open := isExchangeOpenDetail(exchange, t)
	if open {
		return localStr + " " + sessionStr + " => open"
	}
	return localStr + " " + sessionStr + " => closed"
}

// isExchangeOpenDetail returns local time string, session string, and open result.
func isExchangeOpenDetail(exchange string, t time.Time) (localStr, sessionStr string, open bool) {
	if _, ok := ExchangeSchedules[exchange]; !ok {
		return "", "", false
	}
	tzName := GetCalendarTimezone(exchange)
	if tzName == "" {
		tzName = "UTC"
	}
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		return "tz_error=" + tzName, "", false
	}
	// Normalize to UTC instant so wall clock is unambiguous, then convert to exchange local.
	utc := t.UTC()
	local := utc.In(loc)
	wd := local.Weekday()
	if wd == time.Saturday || wd == time.Sunday {
		localStr := "utc=" + utc.Format(time.RFC3339) + " local=" + local.Format(time.RFC3339) + " weekday=" + wd.String()
		return localStr, "", false
	}
	openH, openM := defaultOpenH, defaultOpenM
	if o, ok := localSessionOpen[exchange]; ok {
		openH, openM = o.H, o.M
	}
	closeH, closeM := defaultCloseH, defaultCloseM
	if c, ok := localSessionClose[exchange]; ok {
		closeH, closeM = c.H, c.M
	}
	openT := time.Date(local.Year(), local.Month(), local.Day(), openH, openM, 0, 0, loc)
	closeT := time.Date(local.Year(), local.Month(), local.Day(), closeH, closeM, 0, 0, loc)
	open = !local.Before(openT) && local.Before(closeT)
	localStr = "utc=" + utc.Format(time.RFC3339) + " " + exchange + "_local=" + local.Format(time.RFC3339)
	sessionStr = "session=" + fmtHHMM(openH, openM) + "-" + fmtHHMM(closeH, closeM)
	return localStr, sessionStr, open
}

func fmtHHMM(h, m int) string {
	return fmt.Sprintf("%02d:%02d", h, m)
}

// dailyRunOffset is the delay after an exchange's REAL session close at which the
// daily and weekly jobs run (gives FMP time to publish the just-closed candle).
const dailyRunOffset = 40 * time.Minute

// localClose is an exchange's real regular-session close in its own local time.
type localClose struct {
	TZ string // IANA timezone
	H  int
	M  int
}

// RegularSessionClose maps each exchange to its REAL regular-session close in
// LOCAL time. Daily/weekly runs fire dailyRunOffset (40 min) after this, computed
// in the exchange's own IANA zone so DST is handled automatically. This is the
// source of truth for run scheduling — distinct from the legacy ET close
// constants in ExchangeSchedules (which baked in an extra offset inconsistently).
//
// The three NYSE-tracking Latin American venues (Sao Paulo, Santiago, Colombia)
// shadow the NYSE close year-round, so they are anchored to America/New_York 16:00
// rather than a fixed local wall-clock that would drift half the year.
// Source: researched 2026-06 from official exchange trading-hours pages.
var RegularSessionClose = map[string]localClose{
	ExchangeNASDAQ:              {"America/New_York", 16, 0},
	ExchangeNYSE:                {"America/New_York", 16, 0},
	ExchangeNYSEAmerican:        {"America/New_York", 16, 0},
	ExchangeNYSEArca:            {"America/New_York", 16, 0},
	ExchangeCBOEBZX:             {"America/New_York", 16, 0},
	ExchangeToronto:             {"America/Toronto", 16, 0},
	ExchangeSaoPaulo:            {"America/New_York", 16, 0}, // tracks NYSE
	ExchangeMexico:              {"America/Mexico_City", 14, 0},
	ExchangeBuenosAires:         {"America/Argentina/Buenos_Aires", 17, 0},
	ExchangeSantiago:            {"America/New_York", 16, 0}, // tracks NYSE
	ExchangeLondon:              {"Europe/London", 16, 30},
	ExchangeEuronextDublin:      {"Europe/Dublin", 16, 30},
	ExchangeXetra:               {"Europe/Berlin", 17, 30},
	ExchangeEuronextParis:       {"Europe/Paris", 17, 30},
	ExchangeEuronextAmsterdam:   {"Europe/Amsterdam", 17, 30},
	ExchangeEuronextBrussels:    {"Europe/Brussels", 17, 30},
	ExchangeMilan:               {"Europe/Rome", 17, 30},
	ExchangeSpain:               {"Europe/Madrid", 17, 30},
	ExchangeSixSwiss:            {"Europe/Zurich", 17, 30},
	ExchangeVienna:              {"Europe/Vienna", 17, 30},
	ExchangeEuronextLisbon:      {"Europe/Lisbon", 17, 30},
	ExchangeOMXNordicStockholm:  {"Europe/Stockholm", 17, 30},
	ExchangeOMXNordicCopenhagen: {"Europe/Copenhagen", 17, 30},
	ExchangeOMXNordicHelsinki:   {"Europe/Helsinki", 17, 30},
	ExchangeOMXNordicIceland:    {"Atlantic/Reykjavik", 15, 30},
	ExchangeOslo:                {"Europe/Oslo", 16, 30},
	ExchangeWarsaw:              {"Europe/Warsaw", 17, 0},
	ExchangePrague:              {"Europe/Prague", 16, 15},
	ExchangeBudapest:            {"Europe/Budapest", 17, 0},
	ExchangeAthens:              {"Europe/Athens", 17, 20},
	ExchangeIstanbul:            {"Europe/Istanbul", 18, 0},
	ExchangeJSE:                 {"Africa/Johannesburg", 17, 0},
	ExchangeTokyo:               {"Asia/Tokyo", 15, 30},
	ExchangeHongKong:            {"Asia/Hong_Kong", 16, 0},
	ExchangeSingapore:           {"Asia/Singapore", 17, 0},
	ExchangeASX:                 {"Australia/Sydney", 16, 0},
	ExchangeTaiwan:              {"Asia/Taipei", 13, 30},
	ExchangeNSEIndia:            {"Asia/Kolkata", 15, 30},
	ExchangeIndonesia:           {"Asia/Jakarta", 16, 0},
	ExchangeThailand:            {"Asia/Bangkok", 16, 40},
	ExchangeMalaysia:            {"Asia/Kuala_Lumpur", 17, 0},
	ExchangeBSEIndia:            {"Asia/Kolkata", 15, 30},
	ExchangeBucharestSpot:       {"Europe/Bucharest", 17, 45},
	ExchangeColombia:            {"America/New_York", 16, 0}, // tracks NYSE
}

// closeLocation returns the IANA location and local close (hour, minute) for the
// exchange, plus ok=false if the exchange is unknown or its timezone won't load.
func closeLocation(exchange string) (loc *time.Location, h, m int, ok bool) {
	spec, found := RegularSessionClose[exchange]
	if !found {
		return nil, 0, 0, false
	}
	l, err := time.LoadLocation(spec.TZ)
	if err != nil {
		return nil, 0, 0, false
	}
	return l, spec.H, spec.M, true
}

// dailyRunForLocalDay returns the run instant (UTC) = local close + dailyRunOffset
// for the trading day on which `dayLocal` falls (caller ensures it is a weekday).
func dailyRunForLocalDay(loc *time.Location, dayLocal time.Time, h, m int) time.Time {
	closeLocal := time.Date(dayLocal.Year(), dayLocal.Month(), dayLocal.Day(), h, m, 0, 0, loc)
	return closeLocal.Add(dailyRunOffset).UTC()
}

// GetNextDailyRunTime returns the next daily run time (REAL session close + 40 min)
// for the exchange, computed in the exchange's own timezone (DST-correct). ref is
// the reference instant; the returned time is in UTC.
func GetNextDailyRunTime(exchange string, ref time.Time) time.Time {
	loc, h, m, ok := closeLocation(exchange)
	if !ok {
		if _, exists := ExchangeSchedules[exchange]; !exists {
			return ref.Add(24 * time.Hour)
		}
		// Exchange known but missing from RegularSessionClose: fall back to the
		// legacy ET close so we never fail to schedule.
		loc = eastern
		h, m = GetExchangeCloseTime(exchange, ref)
	}

	// Work in the exchange's local time. Start today, skipping weekends.
	candidate := ref.In(loc)
	for candidate.Weekday() == time.Saturday || candidate.Weekday() == time.Sunday {
		candidate = candidate.AddDate(0, 0, 1)
	}
	run := dailyRunForLocalDay(loc, candidate, h, m)

	// Advance to the next business day only after this run time has passed.
	if !ref.Before(run) {
		next := candidate.AddDate(0, 0, 1)
		for next.Weekday() == time.Saturday || next.Weekday() == time.Sunday {
			next = next.AddDate(0, 0, 1)
		}
		run = dailyRunForLocalDay(loc, next, h, m)
	}

	return run
}

// GetNextWeeklyRunTime returns the next weekly run time for the exchange: the
// REAL session close + 40 min on the upcoming Friday, in the exchange's timezone.
func GetNextWeeklyRunTime(exchange string, ref time.Time) time.Time {
	loc, h, m, ok := closeLocation(exchange)
	if !ok {
		if _, exists := ExchangeSchedules[exchange]; !exists {
			return ref.Add(7 * 24 * time.Hour)
		}
		loc = eastern
		h, m = GetExchangeCloseTime(exchange, ref)
	}
	local := ref.In(loc)
	daysUntilFriday := (int(time.Friday) - int(local.Weekday()) + 7) % 7
	friday := local.AddDate(0, 0, daysUntilFriday)
	run := dailyRunForLocalDay(loc, friday, h, m)
	if !ref.Before(run) {
		run = dailyRunForLocalDay(loc, friday.AddDate(0, 0, 7), h, m)
	}
	return run
}

// ExpectedLastTradingDate returns the calendar date (as UTC midnight) of the most recent trading day
// that has closed for the exchange (i.e. we expect daily data to be available for this date).
// Uses the same close+40min convention as GetNextDailyRunTime.
func ExpectedLastTradingDate(exchange string, now time.Time) time.Time {
	if _, ok := ExchangeSchedules[exchange]; !ok {
		return now.UTC().Truncate(24 * time.Hour)
	}
	refET := now.In(eastern)
	candidate := refET
	for candidate.Weekday() == time.Saturday || candidate.Weekday() == time.Sunday {
		candidate = candidate.AddDate(0, 0, 1)
	}
	hour, minute := GetExchangeCloseTime(exchange, candidate)
	closeET := time.Date(candidate.Year(), candidate.Month(), candidate.Day(), hour, minute, 0, 0, eastern)
	runET := closeET.Add(40 * time.Minute)
	var lastCompleted time.Time
	if refET.Before(runET) {
		// Today's run hasn't happened; last completed = previous trading day
		prev := candidate.AddDate(0, 0, -1)
		for prev.Weekday() == time.Saturday || prev.Weekday() == time.Sunday {
			prev = prev.AddDate(0, 0, -1)
		}
		lastCompleted = prev
	} else {
		lastCompleted = candidate
	}
	return time.Date(lastCompleted.Year(), lastCompleted.Month(), lastCompleted.Day(), 0, 0, 0, 0, time.UTC)
}

// ExpectedLastWeekEnding returns the calendar date (UTC midnight) of the most recent completed
// week-ending Friday for the exchange. After Friday's close+40min we consider that week complete.
func ExpectedLastWeekEnding(exchange string, now time.Time) time.Time {
	if _, ok := ExchangeSchedules[exchange]; !ok {
		return now.UTC().Truncate(24 * time.Hour)
	}
	refET := now.In(eastern)
	friday := refET
	for friday.Weekday() != time.Friday {
		friday = friday.AddDate(0, 0, -1)
	}
	hour, minute := GetExchangeCloseTime(exchange, friday)
	closeET := time.Date(friday.Year(), friday.Month(), friday.Day(), hour, minute, 0, 0, eastern)
	runET := closeET.Add(40 * time.Minute)
	if refET.Before(runET) {
		friday = friday.AddDate(0, 0, -7)
	}
	return time.Date(friday.Year(), friday.Month(), friday.Day(), 0, 0, 0, 0, time.UTC)
}
