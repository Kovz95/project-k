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

// ExchangeHours describes an exchange's regular session for the local trading day
// containing a reference instant, expressed both in the exchange's own timezone and
// in US Eastern (ET). Supported is false for exchanges without generated session data.
type ExchangeHours struct {
	Exchange   string
	Timezone   string // IANA timezone of the exchange
	OpenLocal  string // "HH:MM" in the exchange's local time
	CloseLocal string // "HH:MM" in the exchange's local time
	OpenET     string // "HH:MM" in US Eastern on the reference date
	CloseET    string // "HH:MM" in US Eastern on the reference date
	IsOpen     bool   // whether the market is open at the reference instant
	Supported  bool   // false when no generated session data exists for the exchange
}

// GetExchangeHours returns the regular-session open/close for the exchange on the
// local trading day containing ref, in both local time and US Eastern. The ET
// fields are computed for ref's date, so they reflect the correct EST/EDT offset.
// For exchanges in a timezone far from ET, the ET open/close may fall on the prior
// or next ET calendar day (e.g. Tokyo's open is the previous evening in ET).
func GetExchangeHours(exchange string, ref time.Time) ExchangeHours {
	closeSpec, ok := RegularSessionClose[exchange]
	if !ok {
		return ExchangeHours{Exchange: exchange, Supported: false}
	}
	openSpec, okOpen := RegularSessionOpen[exchange]
	if !okOpen {
		return ExchangeHours{Exchange: exchange, Timezone: closeSpec.TZ, Supported: false}
	}
	loc, err := time.LoadLocation(closeSpec.TZ)
	if err != nil {
		return ExchangeHours{Exchange: exchange, Timezone: closeSpec.TZ, Supported: false}
	}
	local := ref.In(loc)
	openLocal := time.Date(local.Year(), local.Month(), local.Day(), openSpec.H, openSpec.M, 0, 0, loc)
	closeLocal := time.Date(local.Year(), local.Month(), local.Day(), closeSpec.H, closeSpec.M, 0, 0, loc)
	return ExchangeHours{
		Exchange:   exchange,
		Timezone:   closeSpec.TZ,
		OpenLocal:  fmtHHMM(openSpec.H, openSpec.M),
		CloseLocal: fmtHHMM(closeSpec.H, closeSpec.M),
		OpenET:     openLocal.In(eastern).Format("15:04"),
		CloseET:    closeLocal.In(eastern).Format("15:04"),
		IsOpen:     IsExchangeOpen(exchange, ref),
		Supported:  true,
	}
}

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
//
// Session bounds come from the generated RegularSessionOpen / RegularSessionClose
// maps (exchange_calendars), interpreted in the exchange's own timezone. Lunch
// breaks are treated as open (we report open for the whole open→close span).
// Holidays and half-day early closes are honored via the generated holiday data.
func isExchangeOpenDetail(exchange string, t time.Time) (localStr, sessionStr string, open bool) {
	closeSpec, ok := RegularSessionClose[exchange]
	if !ok {
		// Unknown / unsupported exchange: no session data to evaluate.
		return "no_session_data=" + exchange, "", false
	}
	openSpec, ok := RegularSessionOpen[exchange]
	if !ok {
		return "no_open_time=" + exchange, "", false
	}
	loc, err := time.LoadLocation(closeSpec.TZ)
	if err != nil {
		return "tz_error=" + closeSpec.TZ, "", false
	}
	// Normalize to UTC instant so wall clock is unambiguous, then convert to exchange local.
	utc := t.UTC()
	local := utc.In(loc)
	if exchange == ExchangeFutures {
		// Its session opens the evening before (futures.go).
		return "utc=" + utc.Format(time.RFC3339) + " " + exchange + "_local=" + local.Format(time.RFC3339),
			"session=" + fmtHHMM(openSpec.H, openSpec.M) + "(-1d)-" + fmtHHMM(closeSpec.H, closeSpec.M), futuresOpenAt(local)
	}
	wd := local.Weekday()
	if wd == time.Saturday || wd == time.Sunday {
		localStr := "utc=" + utc.Format(time.RFC3339) + " local=" + local.Format(time.RFC3339) + " weekday=" + wd.String()
		return localStr, "", false
	}
	// Market holiday: fully closed even though it is a weekday.
	localDate := local.Format(dateLayout)
	if isHoliday(exchange, localDate) {
		localStr := "utc=" + utc.Format(time.RFC3339) + " " + exchange + "_local=" + local.Format(time.RFC3339) + " holiday"
		return localStr, "holiday", false
	}
	openH, openM := openSpec.H, openSpec.M
	closeH, closeM := closeSpec.H, closeSpec.M
	// Half-day: the session ends at the early close instead of the regular close.
	if ec, ok := earlyCloseFor(exchange, localDate); ok {
		closeH, closeM = ec.H, ec.M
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

// dailyRunOffset is the delay after an exchange's regular session close at which
// the daily, weekly and monthly jobs run (gives FMP time to publish the
// just-closed candle), unless lateDailyRunOffsets has the exchange. Half-days
// use the regular close too: see daily_final.go.
const dailyRunOffset = 40 * time.Minute

// lateDailyRunOffsets are exchanges whose FMP daily bar keeps changing well
// past close + 40. Measured on 2026-12-03's bar, polling FMP every 5 minutes
// from each close (minutes until the whole OHLCV bar stopped changing):
// Buenos Aires median 115, max 135 (closes off by up to 0.6% at +40);
// Budapest median 58, max 75 (closing-auction volume missing at +40); Mexico
// median 55, max 75 (closes off by up to 0.4%). NYSE and São Paulo were final
// by +35. Each gets its max plus a margin. The run must stay on the session's
// local day: IsLastTradingDayOfWeek/Month read the run instant's local date
// (TestLateDailyRunOffsetsStayOnTheLocalDay).
//
// Indonesia is provisional (2026-12-05), not yet measured: at its +40 run
// (16:30 WIB) on 2026-12-04, 37 of 70 stored closes differed from FMP's
// final ones, by up to 2.8% (the 15:50-16:00 closing auction missing), and
// FMP had them final by 06:25 WIB the next day. +360 (21:50 WIB) stays well
// inside the local day until a poll of FMP's settle time narrows it.
var lateDailyRunOffsets = map[string]time.Duration{
	ExchangeBuenosAires: 150 * time.Minute,
	ExchangeBudapest:    90 * time.Minute,
	ExchangeIndonesia:   360 * time.Minute,
	ExchangeMexico:      90 * time.Minute,
}

// DailyRunOffset is how long after the exchange's regular session close its
// daily, weekly and monthly jobs run, and its daily bar counts as final.
func DailyRunOffset(exchange string) time.Duration {
	if d, ok := lateDailyRunOffsets[exchange]; ok {
		return d
	}
	return dailyRunOffset
}

// localClose is an exchange's real regular-session close in its own local time.
type localClose struct {
	TZ string // IANA timezone
	H  int
	M  int
}

// RegularSessionClose (each exchange's real local close, source of truth for daily/
// weekly run scheduling at close + dailyRunOffset) is GENERATED from the
// exchange_calendars library into sessions_generated.go. Do not hand-edit the map
// there; change scripts/codegen/gen_calendar.py and regenerate. The three
// NYSE-tracking LatAm venues and the two exchanges not in exchange_calendars
// (Bucharest, Colombia) are supplied via overrides in that generator.

// closeLocation returns the IANA location and local close (hour, minute) for the
// exchange, plus ok=false if the exchange is unknown or its timezone won't load.
func closeLocation(exchange string) (loc *time.Location, h, m int, ok bool) {
	spec, found := regularClose(exchange)
	if !found {
		return nil, 0, 0, false
	}
	l, err := time.LoadLocation(spec.TZ)
	if err != nil {
		return nil, 0, 0, false
	}
	return l, spec.H, spec.M, true
}

// dailyRunForLocalDay returns the run instant (UTC) = local close +
// DailyRunOffset(exchange) for the trading day on which `dayLocal` falls
// (caller ensures it is a weekday).
func dailyRunForLocalDay(exchange string, loc *time.Location, dayLocal time.Time, h, m int) time.Time {
	closeLocal := time.Date(dayLocal.Year(), dayLocal.Month(), dayLocal.Day(), h, m, 0, 0, loc)
	return closeLocal.Add(DailyRunOffset(exchange)).UTC()
}

// GetNextDailyRunTime returns the next daily run time (regular session close + 40
// min, half-days included) for the exchange, computed in the exchange's own
// timezone (DST-correct). ref is the reference instant; the returned time is in
// UTC.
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

	// Work in the exchange's local time. Start on the next trading day (skipping
	// weekends AND holidays). A half-day runs at the regular close + 40 too, not
	// the early close: FMP's bar isn't final by then (daily_final.go).
	candidate := nextTradingDayOnOrAfter(exchange, ref.In(loc))
	run := dailyRunForLocalDay(exchange, loc, candidate, h, m)

	// Advance to the next trading day only after this run time has passed.
	if !ref.Before(run) {
		candidate = nextTradingDayOnOrAfter(exchange, candidate.AddDate(0, 0, 1))
		run = dailyRunForLocalDay(exchange, loc, candidate, h, m)
	}

	return run
}

// GetNextWeeklyRunTime returns the next weekly run time for the exchange: the
// regular session close + 40 min on the week's last trading day (Friday normally, or
// the preceding trading day when Friday is a holiday), in the exchange's timezone.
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
	lastDay := lastTradingDayOfWeekFor(exchange, friday)
	run := dailyRunForLocalDay(exchange, loc, lastDay, h, m)
	if !ref.Before(run) {
		lastDay = lastTradingDayOfWeekFor(exchange, friday.AddDate(0, 0, 7))
		run = dailyRunForLocalDay(exchange, loc, lastDay, h, m)
	}
	return run
}

// GetNextMonthlyRunTime returns the next monthly run time for the exchange: the
// regular session close + 40 min on the month's last trading day, in the exchange's
// timezone.
func GetNextMonthlyRunTime(exchange string, ref time.Time) time.Time {
	loc, h, m, ok := closeLocation(exchange)
	if !ok {
		if _, exists := ExchangeSchedules[exchange]; !exists {
			return ref.AddDate(0, 1, 0)
		}
		loc = eastern
		h, m = GetExchangeCloseTime(exchange, ref)
	}
	local := ref.In(loc)
	lastDay := lastTradingDayOfMonthFor(exchange, local)
	run := dailyRunForLocalDay(exchange, loc, lastDay, h, m)
	if !ref.Before(run) {
		firstNext := time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, loc).AddDate(0, 1, 0)
		lastDay = lastTradingDayOfMonthFor(exchange, firstNext)
		run = dailyRunForLocalDay(exchange, loc, lastDay, h, m)
	}
	return run
}

// GetNextOpen returns the next regular-session open instant (UTC) strictly after
// ref for the exchange, computed in the exchange's own timezone (DST-correct) and
// skipping weekends and holidays. The session open is constant per exchange
// (unlike closes, there is no "early open" on half-day sessions). Returns the zero
// time.Time when the exchange has no generated session data.
//
// Note: if the exchange is currently open, this returns the open of the *next*
// session, not the current one. Callers that want a "time until open" figure
// should treat an already-open exchange as "open now" rather than counting down.
func GetNextOpen(exchange string, ref time.Time) time.Time {
	if exchange == ExchangeFutures {
		return nextFuturesOpen(ref)
	}
	openSpec, ok := RegularSessionOpen[exchange]
	if !ok {
		return time.Time{}
	}
	// The IANA timezone is carried on the close spec (open uses the same zone).
	closeSpec, ok := RegularSessionClose[exchange]
	if !ok {
		return time.Time{}
	}
	loc, err := time.LoadLocation(closeSpec.TZ)
	if err != nil {
		return time.Time{}
	}

	// Work in the exchange's local time. Start on the next trading day (skipping
	// weekends AND holidays), then advance until the open instant is after ref.
	candidate := nextTradingDayOnOrAfter(exchange, ref.In(loc))
	open := time.Date(candidate.Year(), candidate.Month(), candidate.Day(), openSpec.H, openSpec.M, 0, 0, loc)
	if !open.After(ref) {
		candidate = nextTradingDayOnOrAfter(exchange, candidate.AddDate(0, 0, 1))
		open = time.Date(candidate.Year(), candidate.Month(), candidate.Day(), openSpec.H, openSpec.M, 0, 0, loc)
	}
	return open.UTC()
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
	runET := closeET.Add(DailyRunOffset(exchange))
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
	runET := closeET.Add(DailyRunOffset(exchange))
	if refET.Before(runET) {
		friday = friday.AddDate(0, 0, -7)
	}
	return time.Date(friday.Year(), friday.Month(), friday.Day(), 0, 0, 0, 0, time.UTC)
}

// ExpectedLastMonthEnding returns the calendar date (UTC midnight) of the most
// recent completed month-ending (the month's last trading day) for the exchange.
// After that day's close+40min we consider the month complete.
func ExpectedLastMonthEnding(exchange string, now time.Time) time.Time {
	if _, ok := ExchangeSchedules[exchange]; !ok {
		return now.UTC().Truncate(24 * time.Hour)
	}
	refET := now.In(eastern)
	lastDay := lastTradingDayOfMonthFor(exchange, refET)
	hour, minute := GetExchangeCloseTime(exchange, lastDay)
	closeET := time.Date(lastDay.Year(), lastDay.Month(), lastDay.Day(), hour, minute, 0, 0, eastern)
	runET := closeET.Add(DailyRunOffset(exchange))
	if refET.Before(runET) {
		firstThis := time.Date(refET.Year(), refET.Month(), 1, 0, 0, 0, 0, eastern)
		lastDay = lastTradingDayOfMonthFor(exchange, firstThis.AddDate(0, 0, -1))
	}
	return time.Date(lastDay.Year(), lastDay.Month(), lastDay.Day(), 0, 0, 0, 0, time.UTC)
}
