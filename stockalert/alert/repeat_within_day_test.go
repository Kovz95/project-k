package alert

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/indicator"
)

// NYSE's hourly candles as the cache dates them: opens in UTC (winter time),
// the session's last one 30 minutes long.
var (
	nyseDay1 = []string{
		"2026-12-21 14:30:00", "2026-12-21 15:30:00", "2026-12-21 16:30:00", "2026-12-21 17:30:00",
		"2026-12-21 18:30:00", "2026-12-21 19:30:00", "2026-12-21 20:30:00",
	}
	nyseDay2 = []string{"2026-12-22 14:30:00", "2026-12-22 15:30:00"}
)

func barsAt(dates ...[]string) *indicator.OHLCV {
	var all []string
	for _, d := range dates {
		all = append(all, d...)
	}
	closes := make([]float64, len(all))
	for i := range closes {
		closes[i] = 100 + float64(i)
	}
	return ohlcvWithDates(all, closes)
}

func stamp(t *testing.T, s string) pgtype.Timestamptz {
	t.Helper()
	at, err := time.Parse(barDateLayout, s)
	if err != nil {
		t.Fatal(err)
	}
	return pgtype.Timestamptz{Time: at, Valid: true}
}

// The once-a-bar rule of an alert that may fire again within the day: it has
// fired on the newest bar only when it last fired at or after that bar's close.
func TestFiredOnNewestBar(t *testing.T) {
	halfHours := []string{"2026-12-22 14:00:00", "2026-12-22 14:30:00", "2026-12-22 15:00:00"}
	for _, c := range []struct {
		name  string
		clock *indicator.OHLCV
		last  pgtype.Timestamptz
		want  bool
	}{
		{"never fired", barsAt(nyseDay1, nyseDay2), pgtype.Timestamptz{}, false},
		{"fired on the bar before, ten minutes into the newest", barsAt(nyseDay1, nyseDay2), stamp(t, "2026-12-22 15:40:20"), false},
		{"fired on the bar before, in a late run", barsAt(nyseDay1, nyseDay2), stamp(t, "2026-12-22 16:25:00"), false},
		{"fired after the newest bar closed: a second run on it", barsAt(nyseDay1, nyseDay2), stamp(t, "2026-12-22 16:40:20"), true},
		{"fired at the newest bar's close", barsAt(nyseDay1, nyseDay2), stamp(t, "2026-12-22 16:30:00"), true},
		{"fired the day before", barsAt(nyseDay1, nyseDay2), stamp(t, "2026-12-21 21:10:15"), false},
		{"the day's first bar, fired on yesterday's last", barsAt(nyseDay1, nyseDay2[:1]), stamp(t, "2026-12-21 21:10:15"), false},
		{"the session's last bar, fired on the one before", barsAt(nyseDay1), stamp(t, "2026-12-21 20:40:20"), false},
		// The 20:30 candle is 30 minutes and closes at 21:00, but reads as an hour: a second run on it isn't
		// caught. Erring that way never skips a real fire.
		{"the session's short last bar is read as a whole hour", barsAt(nyseDay1), stamp(t, "2026-12-21 21:10:15"), false},
		{"half-hour bars: fired on the bar before", barsAt(halfHours), stamp(t, "2026-12-22 15:10:00"), false},
		{"half-hour bars: fired after the newest closed", barsAt(halfHours), stamp(t, "2026-12-22 15:40:00"), true},
		{"one bar: an hour", barsAt(nyseDay2[:1]), stamp(t, "2026-12-22 15:29:59"), false},
		{"one bar: fired after it", barsAt(nyseDay2[:1]), stamp(t, "2026-12-22 15:40:00"), true},
		{"no bars", barsAt(), stamp(t, "2026-12-22 15:40:00"), false},
		{"no clock", nil, stamp(t, "2026-12-22 15:40:00"), false},
		{"undated bars are never skipped", &indicator.OHLCV{Close: []float64{1, 2}}, stamp(t, "2026-12-22 15:40:00"), false},
		{"an unreadable date is never skipped", ohlcvWithDates([]string{"2026-12-22 14:30:00", "yesterday"}, []float64{1, 2}), stamp(t, "2030-01-01 00:00:00"), false},
	} {
		if got := firedOnNewestBar(c.last, c.clock); got != c.want {
			t.Errorf("%s: firedOnNewestBar = %v, want %v", c.name, got, c.want)
		}
	}
	if got := barLength(append(append([]string{}, nyseDay1...), nyseDay2...)); got != time.Hour {
		t.Errorf("NYSE's bar length = %v, want 1h (the overnight gap and the short last candle's are longer)", got)
	}
	if got := barLength([]string{"2026-12-22 14:00:00", "2026-12-22 14:30:00", "2026-12-22 16:00:00", "2026-12-22 16:30:00"}); got != 30*time.Minute {
		t.Errorf("half-hour bars across a lunch break = %v, want 30m", got)
	}
}

// An alert fires at most once a day. An hourly alert that asked to fire again
// within the day (repeat_within_day) fires on a later bar the same day, is held
// to once a bar, and is read on hourly runs only.
func TestRepeatWithinDay(t *testing.T) {
	// "Now" is noon on the exchange's clock, so the fires below are today's.
	now := time.Now().UTC()
	noon := time.FixedZone("noon", 12*3600-(now.Hour()*3600+now.Minute()*60+now.Second()))
	// Hourly bars: the newest opened 90 minutes ago and closed 30 minutes ago.
	newest := now.Add(-90 * time.Minute).Truncate(time.Second)
	var dates []string
	for i := 5; i >= 0; i-- {
		dates = append(dates, newest.Add(-time.Duration(i)*time.Hour).Format(barDateLayout))
	}
	closes := []float64{90, 95, 101, 102, 103, 104}

	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	ch.SetExchangeLocationFunc(func(string) *time.Location { return noon })
	ch.cache.Set("TST", "hourly", ohlcvWithDates(dates, closes))
	alertWith := func(repeat bool, last time.Time) *db.Alert {
		al := singleAlert("1h", `["Close[-1] > 100"]`, false)
		al.Ticker = pgtype.Text{String: "TST", Valid: true}
		al.RepeatWithinDay = repeat
		al.LastTriggered = pgtype.Timestamptz{Time: last, Valid: !last.IsZero()}
		return &al
	}
	lastAudit := func() DeferredAudit { return ch.deferredAudits[len(ch.deferredAudits)-1] }

	// It fired on the bar before: that run was ten minutes into the newest bar.
	firedBefore := newest.Add(10 * time.Minute)

	res := ch.checkSingleAlert(context.Background(), alertWith(false, firedBefore), "hourly")
	if !res.Skipped || res.SkipReason != SkipAlreadyTriggered {
		t.Errorf("capped, fired earlier today: skipped=%v reason=%q, want skipped for the day", res.Skipped, res.SkipReason)
	}

	res = ch.checkSingleAlert(context.Background(), alertWith(true, firedBefore), "hourly")
	if res.Skipped || !res.Triggered {
		t.Errorf("repeat within the day, fired on the bar before: skipped=%v triggered=%v, want it to fire again", res.Skipped, res.Triggered)
	}

	// A second run on the same bar (it fired after the newest bar closed) sends nothing twice.
	res = ch.checkSingleAlert(context.Background(), alertWith(true, now.Add(-20*time.Minute)), "hourly")
	if !res.Skipped || res.Triggered || res.SkipReason != SkipAlreadyTriggeredBar {
		t.Errorf("repeat within the day, already fired on this bar: skipped=%v triggered=%v reason=%q", res.Skipped, res.Triggered, res.SkipReason)
	}
	if a := lastAudit(); a.TriggerReason != SkipAlreadyTriggeredBar || a.PriceDataPulled || a.ConditionsEvaluated || a.ErrorMessage != "" {
		t.Errorf("its audit row = %+v, want a skipped check with the reason %q", a, SkipAlreadyTriggeredBar)
	}

	// Never fired: it fires.
	if res = ch.checkSingleAlert(context.Background(), alertWith(true, time.Time{}), "hourly"); !res.Triggered {
		t.Errorf("repeat within the day, never fired: triggered=%v", res.Triggered)
	}

	// The setting is an hourly run's: on a daily run the alert keeps the once-a-day cap.
	res = ch.checkSingleAlert(context.Background(), alertWith(true, firedBefore), "daily")
	if !res.Skipped || res.SkipReason != SkipAlreadyTriggered {
		t.Errorf("repeat within the day on a daily run: skipped=%v reason=%q, want the once-a-day cap", res.Skipped, res.SkipReason)
	}

	// Without hourly bars there is no bar to hold it to: it goes on to the evaluation, which reports no data.
	missing := alertWith(true, firedBefore)
	missing.Ticker = pgtype.Text{String: "NONE", Valid: true}
	if res = ch.checkSingleAlert(context.Background(), missing, "hourly"); res.Skipped || res.Error == nil {
		t.Errorf("repeat within the day without bars: skipped=%v err=%v, want the no-data error", res.Skipped, res.Error)
	}
}
