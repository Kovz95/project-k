package calendar

import (
	"testing"
	"time"
)

func TestKeptSeriesExchange(t *testing.T) {
	cases := []struct{ sym, fmp, want string }{
		{"SPYG", "AMEX", ExchangeNYSE},
		{"BRK-B", "NYSE", ExchangeNYSE},
		{"VOD.L", "LSE", ExchangeLondon},
		{"7203.T", "JPX", ExchangeTokyo},
		{"035720.KQ", "KOE", ExchangeKorea},
		{"MC.PA", "EURONEXT", ExchangeEuronextParis},
		{"^FTSE", "INDEX", ExchangeLondon},
		{"^N225", "INDEX", ExchangeTokyo},
		{"^SOMEINDEX", "INDEX", ExchangeAnyDay},
		{"GBPUSD", "FOREX", ExchangeFX},
		{"EURGBP", "FOREX", ExchangeFX},
		{"SOLUSD", "CRYPTO", ExchangeCrypto},
		{"^GSPC", "INDEX", ExchangeNYSE},
		{"2222.SR", "SAU", ExchangeAnyDay},
		{"600519.SS", "SHH", ExchangeAnyDay},
		{"GCUSD", "COMMODITY", ExchangeFutures},
		{"SILUSD", "COMMODITY", ExchangeFutures}, // not a dollar rate,
		{"BRK.B", "NYSE", ExchangeNYSE},          // a US class with a dot
	}
	for _, c := range cases {
		if got := KeptSeriesExchange(c.sym, c.fmp); got != c.want {
			t.Errorf("KeptSeriesExchange(%q, %q) = %q, want %q", c.sym, c.fmp, got, c.want)
		}
	}
}

// An ANYDAY day is final once it has ended everywhere: midnight at UTC-12, plus the run offset.
func TestAnyDayFinal(t *testing.T) {
	day := time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC) // a Friday
	at, ok := DailyBarFinalAt(ExchangeAnyDay, day)
	if !ok {
		t.Fatal("ANYDAY has no final time")
	}
	want := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC).Add(DailyRunOffset(ExchangeAnyDay))
	if !at.Equal(want) {
		t.Fatalf("final at %v, want %v", at, want)
	}
	// Any day can be a session: a Sunday bar stays, and the last final session moves every day.
	sunday := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	if WeekendDuplicates(ExchangeAnyDay, []time.Time{sunday})[0] {
		t.Fatal("an ANYDAY Sunday bar was dropped")
	}
	last, ok := LastFinalSession(ExchangeAnyDay, time.Date(2026, 12, 21, 13, 0, 0, 0, time.UTC))
	if !ok || last.Format("2006-01-02") != "2026-12-20" {
		t.Fatalf("last final session %v %v, want 2026-12-20", last, ok)
	}
}
