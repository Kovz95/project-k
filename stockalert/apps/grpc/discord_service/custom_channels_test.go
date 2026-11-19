package main

import "testing"

func TestValidateConditionKeywords(t *testing.T) {
	cases := map[string]string{
		"price_level":      "price_level",
		"PRICE_LEVEL":      "price_level",
		"multi_timeframe":  "multi_timeframe",
		"Multi_Timeframe":  "multi_timeframe",
		"rsi(14)[-1] < 30": "rsi(14)[-1] < 30",
	}
	for in, want := range cases {
		got, err := validateCondition(in)
		if err != nil || got != want {
			t.Errorf("validateCondition(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := validateCondition("multi timeframe please"); err == nil {
		t.Error("an unparseable condition must be rejected")
	}
}
