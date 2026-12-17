package alert

import (
	"math/rand"
	"testing"
	"time"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"
)

// A load from SinceForBars holds the bars asked for, on calendars with fewer bars than usual: 12 holidays a year,
// and a thin name missing one day in 20 (weeks and months likewise), and Shanghai's four hourly candles a day.
func TestSinceForBarsHoldsTheBars(t *testing.T) {
	now := time.Date(2026, 12, 17, 22, 0, 0, 0, time.UTC)
	rng := rand.New(rand.NewSource(7))
	var daily, hourly []time.Time
	for d := time.Date(2003, 1, 1, 0, 0, 0, 0, time.UTC); !d.After(now); d = d.AddDate(0, 0, 1) {
		if d.Weekday() == time.Saturday || d.Weekday() == time.Sunday || rng.Float64() < 12.0/252 || rng.Float64() < 0.05 {
			continue
		}
		daily = append(daily, d)
		for h := 0; h < 4; h++ {
			hourly = append(hourly, d.Add(time.Duration(1+h)*time.Hour))
		}
	}
	var weekly, monthly []time.Time
	for d := time.Date(1990, 1, 5, 0, 0, 0, 0, time.UTC); !d.After(now); d = d.AddDate(0, 0, 7) {
		if rng.Float64() >= 0.03 {
			weekly = append(weekly, d)
		}
	}
	for d := time.Date(1990, 1, 31, 0, 0, 0, 0, time.UTC); !d.After(now); d = d.AddDate(0, 1, 0) {
		if rng.Float64() >= 0.03 {
			monthly = append(monthly, d)
		}
	}
	for tf, bars := range map[string][]time.Time{"daily": daily, "hourly": hourly, "weekly": weekly, "monthly": monthly} {
		for _, need := range []int{1, 20, 51, 300, 390, 1000, 3000, 5000} {
			since := SinceForBars(now, tf, need)
			held := 0
			for _, b := range bars {
				if !b.Before(since) {
					held++
				}
			}
			if held < need+1 && held < len(bars) {
				t.Errorf("%s: %d bars before the last asked for, a load from %s holds %d", tf, need, since.Format("2006-01-02"), held)
			}
		}
		if got := SinceForBars(now, tf, expr.AllBars); !got.Equal(HistoryFloor) {
			t.Errorf("%s: every bar loads from %v, want %v", tf, got, HistoryFloor)
		}
	}
}

func TestAlertNeed(t *testing.T) {
	_, rsi, _ := indicator.Start("rsi", map[string]interface{}{"timeperiod": 14})
	_, ema, _ := indicator.Start("ema", map[string]interface{}{"timeperiod": 20})
	cases := []struct {
		name       string
		conditions string
		mixed      string
		primary    string
		want       map[string]int
	}{
		// The bar it fires on and the one before (alert-once).
		{"plain", `["rsi(14)[-1] < 30"]`, "", "1d", map[string]int{"daily": rsi + 1}},
		{"whole", `["Close[-1] > supertrend(10, 3)[-1]"]`, "", "1d", map[string]int{"daily": expr.AllBars}},
		{"another timeframe", `["Close[-1] > ema(20)_weekly[-1]"]`, "", "daily", map[string]int{"daily": 1, "weekly": ema + 1 + 2}},
		{"mixed groups", `[]`, `{"timeframe_groups":[{"timeframe":"1d","conditions":["rsi(14)[-1] < 30"]},{"timeframe":"1wk","conditions":["Close[-1] > ema(20)[-1]"]}]}`,
			"1d", map[string]int{"daily": rsi + 1, "weekly": ema + 1 + 2}},
		{"hourly anchor, daily group", `[]`, `{"timeframe_groups":[{"timeframe":"1h","conditions":["rsi(14)[-1] < 30"]},{"timeframe":"1d","conditions":["Close[-1] > ema(20)[-1]"]}]}`,
			"hourly", map[string]int{"hourly": rsi + 1, "daily": ema + 1 + 2}},
		{"unreadable", `{not json`, "", "1d", map[string]int{"daily": 1}},
	}
	for _, c := range cases {
		a := db.Alert{Conditions: []byte(c.conditions)}
		if c.mixed != "" {
			a.MixedTimeframeParams = []byte(c.mixed)
		}
		got := AlertNeed(a, NormalizeTimeframe(c.primary))
		if len(got) != len(c.want) {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
			continue
		}
		for tf, b := range c.want {
			if got[tf] != b {
				t.Errorf("%s: %v, want %v", c.name, got, c.want)
				break
			}
		}
	}
}

func TestGroupBySince(t *testing.T) {
	a := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	b := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	got := groupBySince([]string{"X", "Y", "Z"}, map[string]time.Time{"X": b, "Y": a, "Z": b})
	if len(got) != 2 || !got[0].since.Equal(a) || len(got[0].tickers) != 1 || got[0].tickers[0] != "Y" ||
		!got[1].since.Equal(b) || len(got[1].tickers) != 2 {
		t.Errorf("groups: %+v", got)
	}
}
