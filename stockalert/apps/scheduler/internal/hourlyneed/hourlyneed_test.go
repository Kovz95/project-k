package hourlyneed

import "testing"

// The per-alert rule (NeedsHourly / ReadTickers) is tested in the alert
// package; this covers the exchange-name expansion the worker adds on top.
func TestExchangeNames(t *testing.T) {
	if got := ExchangeNames("NOT_AN_EXCHANGE"); len(got) != 1 || got[0] != "NOT_AN_EXCHANGE" {
		t.Errorf("unknown exchange = %v", got)
	}
	got := ExchangeNames("NYSE")
	if len(got) == 0 || got[0] != "NYSE" {
		t.Errorf("NYSE names = %v", got)
	}
	for i := 1; i < len(got); i++ {
		if got[i] == got[0] {
			t.Errorf("NYSE names repeat the symbol: %v", got)
		}
	}
}
