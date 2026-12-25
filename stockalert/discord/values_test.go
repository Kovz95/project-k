package discord

import (
	"math"
	"testing"
)

func TestFormatValue(t *testing.T) {
	cases := []struct {
		in   float64
		want string
	}{
		{0, "0"},
		{25, "25"},
		{182.4, "182.40"},
		{38.214, "38.21"},
		{4512.333, "4,512.33"},
		{-1234.5, "-1,234.50"},
		{123456.78, "123,457"},
		{1250000, "1,250,000"},
		{-3.14159, "-3.14"},
		{0.5432, "0.5432"},
		{-0.25, "-0.25"},
		{math.NaN(), "n/a"},
		{math.Inf(1), "n/a"},
	}
	for _, tc := range cases {
		if got := formatValue(tc.in); got != tc.want {
			t.Errorf("formatValue(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestConditionValuesText(t *testing.T) {
	cases := []struct {
		name string
		v    ConditionValues
		want string
	}{
		{"zero value", ConditionValues{}, ""},
		{
			"computed side against a literal",
			ConditionValues{Met: true, Readings: []Reading{{Op: "<", Left: 38.214, Right: 40, RightLiteral: true}}},
			"**38.21**",
		},
		{
			"literal on the left",
			ConditionValues{Met: true, Readings: []Reading{{Op: ">", Left: 200, Right: 185.5, LeftLiteral: true}}},
			"**185.50**",
		},
		{
			"two computed sides get the gap",
			ConditionValues{Met: true, Readings: []Reading{{Op: ">", Left: 182.4, Right: 178.65}}},
			"**182.40** vs **178.65** (+2.1%)",
		},
		{
			"below is negative",
			ConditionValues{Met: true, Readings: []Reading{{Op: "<", Left: 95, Right: 100}}},
			"**95** vs **100** (-5.0%)",
		},
		{
			"no gap once a side is negative",
			ConditionValues{Met: true, Readings: []Reading{{Op: ">", Left: 0.42, Right: -0.1}}},
			"**0.42** vs **-0.1**",
		},
		{
			"a tiny gap is not -0.0%",
			ConditionValues{Met: true, Readings: []Reading{{Op: "<", Left: 99.999, Right: 100}}},
			"**100.00** vs **100** (+0.0%)",
		},
		{
			"a flag that held shows nothing",
			ConditionValues{Met: true, Readings: []Reading{{Op: "==", Left: 1, Right: 1, RightLiteral: true}}},
			"",
		},
		{
			"a flag that didn't hold shows its value",
			ConditionValues{Met: false, Readings: []Reading{{Op: "==", Left: -1, Right: 1, RightLiteral: true}}},
			"**-1** (not met)",
		},
		{
			"two comparisons are joined",
			ConditionValues{Met: true, Readings: []Reading{
				{Op: ">", Left: 101, Right: 100.5},
				{Op: "<=", Left: 99, Right: 100.2},
			}},
			"**101** vs **100.50** (+0.5%); **99** vs **100.20** (-1.2%)",
		},
		{
			"both literal",
			ConditionValues{Met: true, Readings: []Reading{{Op: ">", Left: 2, Right: 1, LeftLiteral: true, RightLiteral: true}}},
			"",
		},
		{
			"a side that couldn't be computed",
			ConditionValues{Met: false, Readings: []Reading{{Op: ">", Left: math.NaN(), Right: 178.65}}},
			"**n/a** vs **178.65** (not met)",
		},
		{
			"a workbook valuation says its estimates' day",
			ConditionValues{Met: true, Readings: []Reading{{Op: "<", Left: 12.345, Right: 14, RightLiteral: true, Note: "estimates as of 2026-09-30"}}},
			"**12.35** (estimates as of 2026-09-30)",
		},
	}
	for _, tc := range cases {
		if got := tc.v.text(); got != tc.want {
			t.Errorf("%s: text() = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestFormatConditions_WithValues(t *testing.T) {
	values := []ConditionValues{
		{Met: true, Readings: []Reading{{Op: ">", Left: 182.4, Right: 178.65}}},
		{Met: true, Readings: []Reading{{Op: ">", Left: 180.12, Right: 178.65}}},
		{Met: true, Readings: []Reading{{Op: "<", Left: 38.214, Right: 40, RightLiteral: true}}},
	}
	got := formatConditions(weeklyDailyLong, values, "daily", "Pullback in uptrend · Weekly→Daily")
	want := "**Trend (Weekly)**\n" +
		"• Close[-1] > ema(20)_weekly[-1] → **182.40** vs **178.65** (+2.1%)\n" +
		"• ema(10)_weekly[-1] > ema(20)_weekly[-1] → **180.12** vs **178.65** (+0.8%)\n\n" +
		"**Pullback (Daily)**\n" +
		"• rsi(14)[-1] < 40 → **38.21**"
	if got != want {
		t.Errorf("\n got: %q\nwant: %q", got, want)
	}

	// Values shorter than the conditions, and a blank condition skipped without
	// shifting the values of the ones after it.
	got = formatConditions(
		[]string{"rsi(14)[-1] < 30", "", "Close[-1] > 5"},
		[]ConditionValues{{Met: true, Readings: []Reading{{Op: "<", Left: 28.5, Right: 30, RightLiteral: true}}}, {}},
		"daily", "")
	if want := "• rsi(14)[-1] < 30 → **28.50**\n• Close[-1] > 5"; got != want {
		t.Errorf("\n got: %q\nwant: %q", got, want)
	}
}
