package price

import (
	"context"
	"strings"
	"testing"
	"time"

	"stockalert/calendar"
)

var newYork = func() *time.Location {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		panic(err)
	}
	return loc
}()

func atET(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.ParseInLocation("2006-01-02 15:04", s, newYork)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// nyseDay returns FMP-style 1-hour rows, newest first, for one NYSE session up
// to and including the candle that opened at lastOpen ("15:30" = the whole day).
// FMP labels a candle by its open: 09:30, 10:30, …, 15:30.
func nyseDay(date, lastOpen string) []HourlyRow {
	opens := []string{"09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:30"}
	var rows []HourlyRow
	for _, o := range opens {
		rows = append([]HourlyRow{{Date: date + " " + o + ":00", Close: 1}}, rows...)
		if o == lastOpen {
			break
		}
	}
	return rows
}

func dates(rows []HourlyRow) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = strings.TrimSuffix(r.Date[11:], ":00")
	}
	return out
}

func TestClosedHourlyRows(t *testing.T) {
	prevDay := nyseDay("2026-12-02", "15:30")
	cases := []struct {
		name     string
		lastOpen string // newest candle FMP returns today
		now      string
		newest   string // newest candle kept
	}{
		// The 10:40 run: FMP already has the 10:30 candle, 10 minutes old.
		{"drops the forming candle", "10:30", "2026-12-03 10:40", "09:30"},
		{"15:40 run keeps 14:30, drops forming 15:30", "15:30", "2026-12-03 15:40", "14:30"},
		// The 15:30 candle closes at the 16:00 session close, not 16:30.
		{"16:10 run keeps the last candle", "15:30", "2026-12-03 16:10", "15:30"},
		{"one minute before close it is still forming", "15:30", "2026-12-03 15:59", "14:30"},
	}
	for _, c := range cases {
		rows := append(nyseDay("2026-12-03", c.lastOpen), prevDay...)
		got := ClosedHourlyRows(rows, calendar.ExchangeNYSE, newYork, atET(t, c.now))
		if len(got) == 0 || got[0].Date != "2026-12-03 "+c.newest+":00" {
			t.Errorf("%s: newest kept = %v, want %s", c.name, dates(got[:min(3, len(got))]), c.newest)
		}
		if len(got) > 0 && got[len(got)-1].Date != "2026-12-02 09:30:00" {
			t.Errorf("%s: older candles must be kept, oldest = %s", c.name, got[len(got)-1].Date)
		}
	}

	// Half-day: the 12:30 candle closes at the 13:00 early close.
	half := nyseDay("2026-11-27", "12:30")
	if got := ClosedHourlyRows(half, calendar.ExchangeNYSE, newYork, atET(t, "2026-11-27 13:10")); got[0].Date != "2026-11-27 12:30:00" {
		t.Errorf("half-day: newest kept = %s, want 12:30", got[0].Date)
	}

	// A date that doesn't parse is kept, as the updater did before.
	odd := []HourlyRow{{Date: "not a date"}, {Date: "2026-12-02 15:30:00"}}
	if got := ClosedHourlyRows(odd, calendar.ExchangeNYSE, newYork, atET(t, "2026-12-03 10:40")); len(got) != 2 {
		t.Errorf("unparseable row: kept %d rows, want 2", len(got))
	}

	// Too few rows to measure a duration: fall back to the alignment (1 hour).
	one := []HourlyRow{{Date: "2026-12-03 10:30:00"}}
	if got := ClosedHourlyRows(one, calendar.ExchangeNYSE, newYork, atET(t, "2026-12-03 11:00")); len(got) != 0 {
		t.Errorf("single forming candle: kept %v, want none", dates(got))
	}
}

type fixedHourly []HourlyRow

func (f fixedHourly) FetchDaily(context.Context, string, int) ([]DailyRow, error)   { return nil, nil }
func (f fixedHourly) FetchDividends(context.Context, string) ([]DividendRow, error) { return nil, nil }
func (f fixedHourly) FetchDividendCalendar(context.Context, string, string) ([]DividendRow, error) {
	return nil, nil
}
func (f fixedHourly) FetchDailyRange(context.Context, string, string, string) ([]DailyRow, error) {
	return nil, nil
}
func (f fixedHourly) FetchHourly(context.Context, string) ([]HourlyRow, error) {
	return []HourlyRow(f), nil
}

func TestNextHourlyCandleEnd(t *testing.T) {
	prevDay := nyseDay("2026-12-02", "15:30")
	cases := []struct {
		name     string
		lastOpen string // newest candle FMP returns today ("" = none yet)
		now      string
		want     string // "" = error, the caller falls back to the calendar
	}{
		{"mid-session, forming candle present", "14:30", "2026-12-03 14:45", "2026-12-03 15:30"},
		{"forming candle not yet published", "13:30", "2026-12-03 14:31", "2026-12-03 15:30"},
		// The day's last candle closes at the 16:00 session close.
		{"last candle capped at the close", "15:30", "2026-12-03 15:47", "2026-12-03 16:00"},
		// Just after the open FMP may still end at yesterday's 15:30 candle.
		{"stale previous-session candle", "", "2026-12-03 09:32", ""},
	}
	for _, c := range cases {
		rows := prevDay
		if c.lastOpen != "" {
			rows = append(nyseDay("2026-12-03", c.lastOpen), prevDay...)
		}
		got, err := NextHourlyCandleEnd(context.Background(), calendar.ExchangeNYSE, atET(t, c.now), fixedHourly(rows))
		if c.want == "" {
			if err == nil {
				t.Errorf("%s: got %v, want an error", c.name, got.In(newYork))
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if !got.Equal(atET(t, c.want)) {
			t.Errorf("%s: got %s, want %s ET", c.name, got.In(newYork).Format("2006-01-02 15:04"), c.want)
		}
	}

	if _, err := NextHourlyCandleEnd(context.Background(), calendar.ExchangeNYSE, atET(t, "2026-12-03 11:00"), fixedHourly(nil)); err == nil {
		t.Error("no candles: want an error")
	}
}

// Corn on Christmas Day, as FMP sent it: one price, no volume. Nothing traded, so nothing is stored.
func TestClosedHourlyRowsDropsEmptyFuturesCandles(t *testing.T) {
	rows := []HourlyRow{
		{Date: "2026-12-25 12:00:00", Open: 446, High: 446, Low: 446, Close: 446},
		{Date: "2026-12-24 13:00:00", Open: 446, High: 446.5, Low: 445.75, Close: 445.75, Volume: 7886},
	}
	got := ClosedHourlyRows(rows, calendar.ExchangeFutures, calendar.LocationFor(calendar.ExchangeFutures), time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC))
	if len(got) != 1 || got[0].Volume != 7886 {
		t.Errorf("kept %+v, want only the 13:00 candle", got)
	}
}
