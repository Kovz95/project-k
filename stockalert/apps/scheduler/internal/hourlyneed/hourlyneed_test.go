package hourlyneed

import (
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestNeedsHourly(t *testing.T) {
	cases := []struct {
		name       string
		tf         string
		conditions string
		mixed      string
		multi      string
		want       bool
	}{
		{"hourly alert", "1h", `["Close[-1] > sma(20)[-1]"]`, "", "", true},
		{"hourly alias", "hourly", "", "", "", true},
		{"weekly alert", "1wk", `["Close[-1] > sma(20)[-1]"]`, "", "", false},
		{"daily alert", "1d", `["rsi(14)[-1] < 30"]`, "", "", false},
		{"daily with _hourly operand", "1d", `["Close[-1] > sma(20)_hourly[-1]"]`, "", "", true},
		{"weekly with _daily operand", "1wk", `["Close[-1] > sma(20)_daily[-1]"]`, "", "", false},
		{"mixed with hourly group", "1d", "", `{"timeframe_groups":[{"timeframe":"1h","conditions":["rsi(14)[-1] < 30"]}]}`, "", true},
		{"mixed daily+weekly", "1d", "", `{"timeframe_groups":[{"timeframe":"1d","conditions":["a"]},{"timeframe":"1wk","conditions":["b"]}]}`, "", false},
		{"mixed group refs _hourly", "1d", "", `{"timeframe_groups":[{"timeframe":"1wk","conditions":["Close[-1] > ema(9)_hourly[-1]"]}]}`, "", true},
		{"empty mixed", "1wk", "", `{}`, "", false},
		{"legacy multi naming 1h", "1d", "", "", `{"timeframes":["1d","1h"]}`, true},
	}
	for _, c := range cases {
		got := NeedsHourly(c.tf, []byte(c.conditions), []byte(c.mixed), []byte(c.multi))
		if got != c.want {
			t.Errorf("%s: NeedsHourly = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestAlertTickers(t *testing.T) {
	txt := func(s string) pgtype.Text { return pgtype.Text{String: s, Valid: s != ""} }
	got := alertTickers(pgtype.Bool{Bool: true, Valid: true}, txt(""), txt("AAPL"), txt("MSFT"))
	if len(got) != 2 || got[0] != "AAPL" || got[1] != "MSFT" {
		t.Errorf("ratio legs = %v", got)
	}
	got = alertTickers(pgtype.Bool{}, txt("SPG"), txt(""), txt(""))
	if len(got) != 1 || got[0] != "SPG" {
		t.Errorf("plain ticker = %v", got)
	}
}
