package calendar

import (
	"testing"
	"time"
)

func TestHourlyBarDay(t *testing.T) {
	at := func(tz, s string) time.Time {
		loc, err := time.LoadLocation(tz)
		if err != nil {
			t.Fatal(err)
		}
		v, err := time.ParseInLocation("2006-01-02 15:04", s, loc)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	cases := []struct {
		name, exchange string
		open           time.Time
		want           string
	}{
		{"NYSE's first candle", ExchangeNYSE, at("America/New_York", "2026-12-18 09:30"), "2026-12-18"},
		{"NYSE's last candle", ExchangeNYSE, at("America/New_York", "2026-12-18 15:30"), "2026-12-18"},
		{"London", ExchangeLondon, at("Europe/London", "2026-12-17 08:00"), "2026-12-17"},
		// Sydney's 10:00 is 23:00 UTC the day before: still the Sydney day.
		{"ASX's first candle", ExchangeASX, at("Australia/Sydney", "2026-12-17 10:00"), "2026-12-17"},
		{"Tokyo", ExchangeTokyo, at("Asia/Tokyo", "2026-12-17 09:00"), "2026-12-17"},
		// FX's day ends 17:00 New York.
		{"FX before the roll", ExchangeFX, at("America/New_York", "2026-12-18 16:00"), "2026-12-18"},
		{"FX at the roll", ExchangeFX, at("America/New_York", "2026-12-18 17:00"), "2026-12-19"},
		{"FX on Sunday evening is Monday", ExchangeFX, at("America/New_York", "2026-12-20 18:00"), "2026-12-21"},
		// Crypto's day is the UTC day; FMP's crypto candles are New York times.
		{"crypto, New York evening", ExchangeCrypto, at("America/New_York", "2026-12-19 20:00"), "2026-12-20"},
		{"crypto, UTC afternoon", ExchangeCrypto, at("UTC", "2026-12-19 15:00"), "2026-12-19"},
	}
	for _, c := range cases {
		if got := HourlyBarDay(c.exchange, c.open); got != c.want {
			t.Errorf("%s: HourlyBarDay(%s, %s) = %s, want %s", c.name, c.exchange, c.open.UTC().Format(time.RFC3339), got, c.want)
		}
	}
}

// FMP's hourly times are read in LocationFor's zone: crypto's and FX's are New York's (checked 2026-12-19: at 22:29
// UTC on a Saturday, BTCUSD's newest candle opened "17:00").
func TestFMPHourlyZones(t *testing.T) {
	for ex, want := range map[string]string{
		ExchangeNYSE: "America/New_York", ExchangeASX: "Australia/Sydney", ExchangeLondon: "Europe/London",
		ExchangeTokyo: "Asia/Tokyo", ExchangeCrypto: "America/New_York", ExchangeFX: "America/New_York",
	} {
		if got := LocationFor(ex).String(); got != want {
			t.Errorf("LocationFor(%s) = %s, want %s", ex, got, want)
		}
	}
}

func TestSeriesExchange(t *testing.T) {
	for sym, want := range map[string]string{
		"^GSPC": ExchangeNYSE, "VXX": ExchangeNYSE, "BTCUSD": ExchangeCrypto, "ETHUSD": ExchangeCrypto,
		"GBPUSD": ExchangeFX, "USDJPY": ExchangeFX, "AAPL": "", "USDUSD": "", "BHP.AX": "", "GBP.US": "",
	} {
		got, ok := SeriesExchange(sym)
		if got != want || ok != (want != "") {
			t.Errorf("SeriesExchange(%s) = %q, %v; want %q", sym, got, ok, want)
		}
	}
}
