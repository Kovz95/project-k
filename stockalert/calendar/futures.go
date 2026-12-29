package calendar

import (
	"sort"
	"time"
)

// Futures (reit-viz/docs/futures-plan.md).
//
// FMP publishes 40 futures as commodity symbols (ESUSD, CLUSD, ZCUSX). Each is
// one continuous front-month price series: no contract months, no roll dates.
// They are listings on an exchange of their own, FUTURES, so the jobs, the
// alerts and the scanner treat them like any other listing's. viz's copy of
// this table and of the rolls is reit-viz/shared/futures.ts;
// testdata/futures.json holds the two together.
//
// The session. Trading runs from 18:00 New York the evening before to 17:00,
// Monday to Friday: Sunday evening is Monday's session. It is the one exchange
// here whose open is on the day before its close, so what asks about an open
// or a candle's day has a case for it (futuresSessionDay). The table takes the
// longest hours, the index, Treasury, energy and metal contracts'. Grains,
// livestock and softs trade fewer hours inside them; an hourly alert is checked
// only on a candle its own contract traded (the worker's hourly precheck).
//
// The holidays are the NYSE's, worked out by rule (futuresHoliday), since the
// stored history starts in 2003 and the generated list in 2026. Most contracts
// do trade a morning on a holiday, but that trade belongs to the next session:
// FMP gives crude and grains no bar for the day, and index futures a copy of
// the next session's (2026-05-25, 06-19, 07-03 and 11-26 each equal the day
// after). ClosedDayBar drops those. Good Friday is the exception: index futures
// have a real short session's bar (2026-04-03), so it is kept, though no job
// runs for that day.

// ExchangeFutures is the exchange every future is listed on.
const ExchangeFutures = "FUTURES"

const (
	futuresTZ        = "America/New_York"
	futuresOpenHour  = 18 // the evening before the session's day
	futuresCloseHour = 17
)

// rollKind is how a contract's estimated roll day is worked out from its
// delivery month. A business day is a weekday that isn't an NYSE holiday.
type rollKind string

const (
	rollNone           rollKind = "none"            // FMP's bars show no roll day: none is estimated
	rollBeforeMonth    rollKind = "before-month"    // N business days before the 1st of the month Back months earlier (-1: later)
	rollCrude          rollKind = "crude"           // N business days before the 25th of the month before (its last business day if the 25th isn't one)
	rollNthDay         rollKind = "nth-day"         // the delivery month's Nth business day
	rollMonthEnd       rollKind = "month-end"       // the delivery month's last business day
	rollLastThursday   rollKind = "last-thursday"   // the delivery month's last Thursday
	rollThirdFriday    rollKind = "third-friday"    // N business days before the third Friday's expiry
	rollThirdWednesday rollKind = "third-wednesday" // N business days before the third Wednesday
	rollBeforeDay      rollKind = "before-day"      // N business days before the delivery month's day Day
	rollBrent          rollKind = "brent"           // the second-last business day two months before delivery; in December, the third-last
)

// RollRule estimates when FMP's prices move from one contract to the next. Every
// rule was read off FMP's own bars (futures-plan.md §3): on a roll day the
// overnight gap is several times its usual size.
type RollRule struct {
	Kind rollKind `json:"kind"`
	N    int      `json:"n,omitempty"`
	Back int      `json:"back,omitempty"`
	Day  int      `json:"day,omitempty"`
}

// Future is one of FMP's continuous futures series.
type Future struct {
	Symbol   string `json:"symbol"`
	Name     string `json:"name"`
	Sector   string `json:"sector"`
	Currency string `json:"currency"` // USX = US cents
	// Months are the delivery months FMP's series is taken to hold, by their
	// letters (F January … Z December).
	Months string   `json:"months"`
	Roll   RollRule `json:"roll"`
}

const everyMonth = "FGHJKMNQUVXZ"

// beforeMonth rolls on the nth business day before the delivery month.
func beforeMonth(n int) RollRule { return RollRule{Kind: rollBeforeMonth, N: n} }

// Futures are the futures FMP publishes, by sector.
var Futures = []Future{
	{"ESUSD", "E-Mini S&P 500", "Equity Index", "USD", "HMUZ", RollRule{Kind: rollThirdFriday, N: 3}},
	{"NQUSD", "E-Mini Nasdaq 100", "Equity Index", "USD", "HMUZ", RollRule{Kind: rollThirdFriday, N: 3}},
	{"YMUSD", "E-Mini Dow Jones", "Equity Index", "USD", "HMUZ", RollRule{Kind: rollThirdFriday, N: 3}},
	{"RTYUSD", "E-Mini Russell 2000", "Equity Index", "USD", "HMUZ", RollRule{Kind: rollThirdFriday, N: 2}},

	{"ZTUSD", "2-Year Treasury Note", "Rates", "USD", "HMUZ", beforeMonth(2)},
	{"ZFUSD", "5-Year Treasury Note", "Rates", "USD", "HMUZ", beforeMonth(2)},
	{"ZNUSD", "10-Year Treasury Note", "Rates", "USD", "HMUZ", beforeMonth(2)},
	{"ZBUSD", "30-Year Treasury Bond", "Rates", "USD", "HMUZ", beforeMonth(2)},
	{"ZQUSD", "30-Day Fed Funds", "Rates", "USD", everyMonth, RollRule{Kind: rollNthDay, N: 1}},

	{"DXUSD", "US Dollar Index", "Currency", "USD", "HMUZ", RollRule{Kind: rollThirdWednesday, N: 3}},

	{"CLUSD", "Crude Oil WTI", "Energy", "USD", everyMonth, RollRule{Kind: rollCrude, N: 2}},
	{"BZUSD", "Brent Crude Oil", "Energy", "USD", everyMonth, RollRule{Kind: rollBrent}},
	{"NGUSD", "Natural Gas", "Energy", "USD", everyMonth, beforeMonth(3)},
	{"RBUSD", "RBOB Gasoline", "Energy", "USD", everyMonth, beforeMonth(2)},
	{"HOUSD", "Heating Oil", "Energy", "USD", everyMonth, beforeMonth(2)},

	{"GCUSD", "Gold", "Metals", "USD", "GJMQZ", beforeMonth(2)},
	{"MGCUSD", "Micro Gold", "Metals", "USD", "GJMQZ", beforeMonth(2)},
	{"SIUSD", "Silver", "Metals", "USD", "HKNUZ", beforeMonth(2)},
	{"SILUSD", "Micro Silver", "Metals", "USD", "HKNUZ", beforeMonth(2)},
	{"HGUSD", "Copper", "Metals", "USD", "HKNUZ", beforeMonth(2)},
	{"PLUSD", "Platinum", "Metals", "USD", "FJNV", beforeMonth(3)},
	{"PAUSD", "Palladium", "Metals", "USD", "HMUZ", RollRule{Kind: rollNthDay, N: 1}},
	{"ALIUSD", "Aluminum", "Metals", "USD", everyMonth, RollRule{Kind: rollNone}},

	{"ZCUSX", "Corn", "Grains", "USX", "HKNUZ", beforeMonth(1)},
	{"KEUSX", "KC Wheat", "Grains", "USX", "HKNUZ", beforeMonth(10)},
	{"ZSUSX", "Soybeans", "Grains", "USX", "FHKNQUX", beforeMonth(10)},
	{"ZMUSD", "Soybean Meal", "Grains", "USD", "FHKNQUVZ", beforeMonth(10)},
	{"ZLUSX", "Soybean Oil", "Grains", "USX", "FHKNQUVZ", RollRule{Kind: rollBeforeDay, N: 1, Day: 15}},
	{"ZOUSX", "Oats", "Grains", "USX", "HKNUZ", beforeMonth(5)},
	{"ZRUSD", "Rough Rice", "Grains", "USD", "FHKNUX", beforeMonth(10)},

	{"LEUSX", "Live Cattle", "Livestock", "USX", "GJMQVZ", RollRule{Kind: rollBeforeMonth, N: 30, Back: -1}},
	{"GFUSX", "Feeder Cattle", "Livestock", "USX", "FHJKQUVX", RollRule{Kind: rollNone}},
	{"HEUSX", "Lean Hogs", "Livestock", "USX", "GJMQVZ", beforeMonth(8)},
	{"DCUSD", "Class III Milk", "Livestock", "USD", everyMonth, beforeMonth(1)},

	{"KCUSX", "Coffee", "Softs", "USX", "HKNUZ", RollRule{Kind: rollNone}},
	{"CCUSD", "Cocoa", "Softs", "USD", "HKNUZ", RollRule{Kind: rollNone}},
	{"SBUSX", "Sugar", "Softs", "USX", "HKNV", beforeMonth(1)},
	{"CTUSX", "Cotton", "Softs", "USX", "HKNZ", beforeMonth(11)},
	{"OJUSX", "Orange Juice", "Softs", "USX", "FHKNUX", RollRule{Kind: rollNone}},
	{"LBUSD", "Lumber", "Softs", "USD", "FHKNUX", RollRule{Kind: rollBeforeDay, N: 3, Day: 16}},
}

var futureBySymbol = func() map[string]Future {
	m := make(map[string]Future, len(Futures))
	for _, f := range Futures {
		m[f.Symbol] = f
	}
	return m
}()

// futuresRollsFrom is the first day a roll is estimated for: before 2023 FMP
// moved most series on other days, near the contract's expiry.
const futuresRollsFrom = "2023-01-01"

// FutureOf is the future FMP publishes under symbol, if it is one.
func FutureOf(symbol string) (Future, bool) {
	f, ok := futureBySymbol[symbol]
	return f, ok
}

// The FUTURES exchange joins the calendar's tables here rather than in the
// generated files: exchange_calendars has no session that spans two days in the
// form these tables take.
func init() {
	ExchangeSchedules[ExchangeFutures] = ExchangeSchedule{
		ESTCloseHour: 17, ESTCloseMinute: 40,
		EDTCloseHour: 17, EDTCloseMinute: 40,
		Name:     "Futures (CME, CBOT, NYMEX, COMEX, ICE)",
		Notes:    "6:30 PM ET (5:00 PM close + 90 min delay)",
		Timezone: futuresTZ,
	}
	RegularSessionClose[ExchangeFutures] = localClose{futuresTZ, futuresCloseHour, 0}
	RegularSessionOpen[ExchangeFutures] = clockHM{futuresOpenHour, 0}
	HourlyAlignment[ExchangeFutures] = "hour"
	// Provisional: how soon FMP's bar settles isn't measured. Later is safe, as
	// long as the run stays on the session's day.
	lateDailyRunOffsets[ExchangeFutures] = 90 * time.Minute
}

// futuresSessionDay is the session a New York moment belongs to, as that local
// day at the same clock: from 18:00 it is the next trading day's.
func futuresSessionDay(local time.Time) time.Time {
	day := local
	if local.Hour() >= futuresOpenHour {
		day = day.AddDate(0, 0, 1)
	}
	return nextTradingDayOnOrAfter(ExchangeFutures, day)
}

// futuresBarDay is the day of the daily bar a candle opening at a New York
// moment is in: the session's, except that Good Friday's candles are Good
// Friday's (index futures have a bar for it).
func futuresBarDay(local time.Time) time.Time {
	day := local
	if local.Hour() >= futuresOpenHour {
		day = day.AddDate(0, 0, 1)
	}
	if isGoodFriday(day) {
		return day
	}
	return nextTradingDayOnOrAfter(ExchangeFutures, day)
}

// futuresOpenAt reports whether futures trade at a New York moment: from 18:00
// the evening before a trading day until 17:00 on it. A holiday's morning
// counts as closed.
func futuresOpenAt(local time.Time) bool {
	day := local
	if h := local.Hour(); h >= futuresOpenHour {
		day = local.AddDate(0, 0, 1)
	} else if h >= futuresCloseHour {
		return false
	}
	return isTradingDay(ExchangeFutures, day)
}

// nextFuturesOpen is the first session open after ref, UTC.
func nextFuturesOpen(ref time.Time) time.Time {
	loc := LocationFor(ExchangeFutures)
	day := ref.In(loc)
	for i := 0; i < 30; i++ {
		eve := day.AddDate(0, 0, i)
		open := time.Date(eve.Year(), eve.Month(), eve.Day(), futuresOpenHour, 0, 0, 0, loc)
		if open.After(ref) && isTradingDay(ExchangeFutures, open.AddDate(0, 0, 1)) {
			return open.UTC()
		}
	}
	return time.Time{}
}

// futuresHoliday reports whether day (its calendar date) is an NYSE holiday, by
// the exchange's standing rules: reit-viz/shared/usMarketCalendar.ts has the
// same ones. One-off closures aren't here: futures traded through them.
func futuresHoliday(day time.Time) bool {
	y, m, d := day.Date()
	on := func(mm time.Month, dd int, satToFri bool) bool {
		h := time.Date(y, mm, dd, 0, 0, 0, 0, time.UTC)
		switch h.Weekday() {
		case time.Sunday:
			h = h.AddDate(0, 0, 1)
		case time.Saturday:
			if !satToFri {
				return false
			}
			h = h.AddDate(0, 0, -1)
		}
		return h.Month() == m && h.Day() == d
	}
	wd := civilDate(day).Weekday()
	nth := (d-1)/7 + 1
	switch {
	case on(time.January, 1, false),
		m == time.January && wd == time.Monday && nth == 3,
		m == time.February && wd == time.Monday && nth == 3,
		m == time.May && wd == time.Monday && d > 24,
		y >= 2022 && on(time.June, 19, true),
		on(time.July, 4, true),
		m == time.September && wd == time.Monday && nth == 1,
		m == time.November && wd == time.Thursday && nth == 4,
		on(time.December, 25, true):
		return true
	}
	return isGoodFriday(day)
}

func isGoodFriday(day time.Time) bool {
	if civilDate(day).Weekday() != time.Friday {
		return false
	}
	// The anonymous Gregorian algorithm for Easter Sunday.
	y := day.Year()
	a, b, c := y%19, y/100, y%100
	h := (19*a + b - b/4 - (b-(b+8)/25+1)/3 + 15) % 30
	l := (32 + 2*(b%4) + 2*(c/4) - h - c%4) % 7
	n := h + l - 7*((a+11*h+22*l)/451) + 114
	easter := time.Date(y, time.Month(n/31), n%31+1, 0, 0, 0, 0, time.UTC)
	return civilDate(day).Equal(easter.AddDate(0, 0, -2))
}

// FuturesRollDays are the days from `from` to `to` (calendar dates, both
// included) on which FMP's series is estimated to have moved to its next
// contract, oldest first: that day's bar is the first of the new one. Empty for
// a symbol that isn't a future or whose roll day
// isn't known, and before futuresRollsFrom.
func FuturesRollDays(symbol string, from, to time.Time) []time.Time {
	f, ok := FutureOf(symbol)
	if !ok || f.Roll.Kind == rollNone {
		return nil
	}
	from, to = civilDate(from), civilDate(to)
	if first, _ := time.Parse(dateLayout, futuresRollsFrom); from.Before(first) {
		from = first
	}
	var out []time.Time
	// A roll falls in its delivery month or the two before it.
	for m := time.Date(from.Year(), from.Month(), 1, 0, 0, 0, 0, time.UTC); !m.After(to.AddDate(0, 3, 0)); m = m.AddDate(0, 1, 0) {
		if !containsByte(f.Months, everyMonth[m.Month()-1]) {
			continue
		}
		d := f.Roll.day(m)
		if !d.Before(from) && !d.After(to) {
			out = append(out, d)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Before(out[j]) })
	return out
}

func containsByte(s string, b byte) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == b {
			return true
		}
	}
	return false
}

// day is the rule's roll day for the contract delivered in the month starting at first.
func (r RollRule) day(first time.Time) time.Time {
	last := MonthEnd(first)
	switch r.Kind {
	case rollCrude:
		day := first.AddDate(0, -1, 24)
		if !businessDay(day) {
			day = businessDaysBefore(day, 1)
		}
		return businessDaysBefore(day, r.N)
	case rollNthDay:
		day := first.AddDate(0, 0, -1)
		for n := 0; n < r.N; {
			if day = day.AddDate(0, 0, 1); businessDay(day) {
				n++
			}
		}
		return day
	case rollMonthEnd:
		return businessDaysBefore(last.AddDate(0, 0, 1), 1)
	case rollLastThursday:
		return onOrBefore(last.AddDate(0, 0, -int((last.Weekday()-time.Thursday+7)%7)))
	case rollThirdFriday:
		return businessDaysBefore(onOrBefore(thirdWeekday(first, time.Friday)), r.N)
	case rollThirdWednesday:
		return businessDaysBefore(thirdWeekday(first, time.Wednesday), r.N)
	case rollBrent:
		end := first.AddDate(0, -1, 0) // the 1st after the month it expires in
		if end.Month() == time.January {
			return businessDaysBefore(end, 3)
		}
		return businessDaysBefore(end, 2)
	case rollBeforeDay:
		return businessDaysBefore(first.AddDate(0, 0, r.Day-1), r.N)
	default: // rollBeforeMonth
		return businessDaysBefore(first.AddDate(0, -r.Back, 0), r.N)
	}
}

func thirdWeekday(first time.Time, wd time.Weekday) time.Time {
	return first.AddDate(0, 0, int((wd-first.Weekday()+7)%7)+14)
}

func businessDay(d time.Time) bool { return isTradingDay(ExchangeFutures, d) }

// businessDaysBefore is the nth business day strictly before d.
func businessDaysBefore(d time.Time, n int) time.Time {
	for n > 0 {
		if d = d.AddDate(0, 0, -1); businessDay(d) {
			n--
		}
	}
	return d
}

func onOrBefore(d time.Time) time.Time {
	if businessDay(d) {
		return d
	}
	return businessDaysBefore(d, 1)
}

// futuresRollRecent is how many sessions, the roll's own included, an alert's
// message mentions it for: a jump is in a short indicator that long.
const futuresRollRecent = 3

// RecentRoll is the symbol's estimated roll day when it is one of the newest
// three sessions as of now, the one trading now included.
func RecentRoll(symbol string, now time.Time) (time.Time, bool) {
	if _, ok := FutureOf(symbol); !ok {
		return time.Time{}, false
	}
	session := civilDate(futuresSessionDay(now.In(LocationFor(ExchangeFutures))))
	from := session
	for i := 1; i < futuresRollRecent; i++ {
		from = PreviousSession(ExchangeFutures, from)
	}
	days := FuturesRollDays(symbol, from, session)
	if len(days) == 0 {
		return time.Time{}, false
	}
	return days[len(days)-1], true
}

// RollNote is the line an alert's message carries when one of its tickers (both
// legs of a ratio) has just rolled, or "".
func RollNote(tickers []string, now time.Time) string {
	for _, t := range tickers {
		if d, ok := RecentRoll(t, now); ok {
			f, _ := FutureOf(t)
			return "Contract roll: " + f.Name + " moved to its next contract around " + d.Format("Mon 2 Jan") +
				" (estimated), so part of a recent move may be the change of contract."
		}
	}
	return ""
}

// EmptyFuturesCandle reports a futures candle in which nothing traded: one price
// and no volume. FMP writes a few for grains on days they are closed (three on
// 2026-12-25). Every hourly writer drops them. A candle whose price moved is
// kept whatever its volume: FMP has no volume for some contracts.
func EmptyFuturesCandle(exchange string, open, high, low, close, volume float64) bool {
	return exchange == ExchangeFutures && volume == 0 && open == close && high == close && low == close
}

// futuresDaySettles is how long after its date FMP may still be filling a
// futures bar in: past it, a one-price bar is taken as FMP's final word (a thin
// contract such as milk does trade at one price for a day).
const futuresDaySettles = 5 * 24 * time.Hour

// UnfinishedFuturesDay reports a futures daily bar FMP hasn't filled in yet: one
// price for the whole session, dated in the last few days. Its volume says
// nothing: some stubs carry the day's. On 2026-12-28, 90 minutes after the
// close, seven of the eleven contracts looked at were such a stub (the S&P 500
// at 7480.25, a price of the next session). No writer stores one; the worker
// builds the day from its hourly candles instead (price/futures_day.go).
func UnfinishedFuturesDay(exchange string, date time.Time, open, high, low, close float64, now time.Time) bool {
	return exchange == ExchangeFutures && open == close && high == close && low == close &&
		now.Before(civilDate(date).Add(futuresDaySettles))
}
