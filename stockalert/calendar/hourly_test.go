package calendar

import (
	"testing"
	"time"
)

func et(t *testing.T, s string) time.Time {
	t.Helper()
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	v, err := time.ParseInLocation("2006-01-02 15:04", s, loc)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestSessionClose(t *testing.T) {
	cases := []struct {
		name   string
		at     string
		want   string // "" = no session
		wantOK bool
	}{
		{"normal day, mid-session", "2026-12-03 11:00", "2026-12-03 16:00", true},
		{"normal day, after close", "2026-12-03 18:30", "2026-12-03 16:00", true},
		{"half-day after Thanksgiving", "2026-11-27 10:00", "2026-11-27 13:00", true},
		{"Christmas holiday", "2026-12-25 11:00", "", false},
		{"Saturday", "2026-12-05 11:00", "", false},
	}
	for _, c := range cases {
		got, ok := SessionClose(ExchangeNYSE, et(t, c.at))
		if ok != c.wantOK {
			t.Errorf("%s: ok = %v, want %v", c.name, ok, c.wantOK)
			continue
		}
		if ok && !got.Equal(et(t, c.want)) {
			t.Errorf("%s: close = %v, want %s ET", c.name, got, c.want)
		}
	}
	if _, ok := SessionClose("NOWHERE", time.Now()); ok {
		t.Error("unknown exchange should have no session")
	}
}

func TestClosedWithin(t *testing.T) {
	const grace = 30 * time.Minute
	cases := []struct {
		at   string
		want bool
	}{
		{"2026-12-03 15:59", false}, // still open
		{"2026-12-03 16:00", true},
		{"2026-12-03 16:10", true}, // the last candle's run
		{"2026-12-03 16:30", true},
		{"2026-12-03 16:31", false},
		{"2026-12-03 09:00", false}, // before the open, not after a close
		{"2026-11-27 13:10", true},  // half-day close at 13:00
		{"2026-11-27 16:10", false}, // regular close time, but the half-day closed at 13:00
		{"2026-12-25 16:10", false}, // holiday
	}
	for _, c := range cases {
		if got := ClosedWithin(ExchangeNYSE, et(t, c.at), grace); got != c.want {
			t.Errorf("ClosedWithin(NYSE, %s ET) = %v, want %v", c.at, got, c.want)
		}
	}
}

func TestNextHourlyCandleClose(t *testing.T) {
	cases := []struct {
		exchange string
		at       string
		want     string
	}{
		// NYSE candles close at :30, and the 15:30 candle at the 16:00 close.
		{ExchangeNYSE, "2026-12-03 09:35", "2026-12-03 10:30"},
		{ExchangeNYSE, "2026-12-03 10:30", "2026-12-03 11:30"},
		{ExchangeNYSE, "2026-12-03 14:45", "2026-12-03 15:30"},
		{ExchangeNYSE, "2026-12-03 15:45", "2026-12-03 16:00"},
		{ExchangeNASDAQ, "2026-12-03 15:31", "2026-12-03 16:00"},
		// Half-day: the 12:30 candle closes at the 13:00 early close.
		{ExchangeNYSE, "2026-11-27 12:40", "2026-11-27 13:00"},
	}
	for _, c := range cases {
		got := NextHourlyCandleClose(c.exchange, et(t, c.at))
		if !got.Equal(et(t, c.want)) {
			t.Errorf("NextHourlyCandleClose(%s, %s ET) = %s ET, want %s", c.exchange, c.at,
				got.In(et(t, c.at).Location()).Format("2006-01-02 15:04"), c.want)
		}
	}
}

func TestCandleDuration(t *testing.T) {
	opens := []time.Time{ // newest first, across the overnight gap
		et(t, "2026-12-03 10:30"), et(t, "2026-12-03 09:30"),
		et(t, "2026-12-02 15:30"), et(t, "2026-12-02 14:30"),
	}
	if got := CandleDuration(opens); got != time.Hour {
		t.Errorf("CandleDuration = %v, want 1h (the overnight gap never wins)", got)
	}
	if got := CandleDuration(opens[:1]); got != 0 {
		t.Errorf("one candle: %v, want 0", got)
	}
}

func TestHourlyCandleClosed(t *testing.T) {
	// FMP's NYSE candles for a full day, given out of order.
	var opens []time.Time
	for _, hm := range []string{"12:30", "09:30", "15:30", "10:30", "13:30", "11:30", "14:30"} {
		opens = append(opens, et(t, "2026-12-03 "+hm))
	}
	cases := []struct {
		open, now string
		want      bool
	}{
		{"2026-12-03 10:30", "2026-12-03 10:40", false}, // 10 minutes in: forming
		{"2026-12-03 09:30", "2026-12-03 10:40", true},
		{"2026-12-03 15:30", "2026-12-03 15:59", false},
		{"2026-12-03 15:30", "2026-12-03 16:00", true}, // closes at the session close
	}
	for _, c := range cases {
		closed := HourlyCandleClosed(ExchangeNYSE, opens, et(t, c.now))
		if got := closed(et(t, c.open)); got != c.want {
			t.Errorf("candle %s at %s: closed = %v, want %v", c.open, c.now, got, c.want)
		}
	}
	// No candles to measure from: the 1-hour alignment is used.
	closed := HourlyCandleClosed(ExchangeNYSE, nil, et(t, "2026-12-03 11:00"))
	if closed(et(t, "2026-12-03 10:30")) {
		t.Error("no-history fallback: the 10:30 candle should still be forming at 11:00")
	}
}

func TestCapAtSessionClose(t *testing.T) {
	ref := et(t, "2026-12-03 15:35")
	if got := CapAtSessionClose(ExchangeNYSE, ref, et(t, "2026-12-03 16:30")); !got.Equal(et(t, "2026-12-03 16:00")) {
		t.Errorf("open session: got %v, want the 16:00 close", got)
	}
	if got := CapAtSessionClose(ExchangeNYSE, ref, et(t, "2026-12-03 15:50")); !got.Equal(et(t, "2026-12-03 15:50")) {
		t.Errorf("candle inside the session: got %v, want it unchanged", got)
	}
	after := et(t, "2026-12-03 16:05")
	if got := CapAtSessionClose(ExchangeNYSE, after, et(t, "2026-12-03 17:00")); !got.Equal(et(t, "2026-12-03 17:00")) {
		t.Errorf("ref after the close: got %v, want it unchanged", got)
	}
}
