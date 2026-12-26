package expr

// Tests for cross-timeframe operands (Feature A): a `_<tf>` suffix computes an
// operand on another timeframe's data and date-aligns it onto the primary bars.

import (
	"math"
	"testing"

	"stockalert/indicator"
)

// ohlcvFromClose builds an OHLCV whose O/H/L/C are all `closes` (Volume 1),
// with the given dates. Enough for close/SMA-style cross-timeframe tests.
func ohlcvFromClose(dates []string, closes []float64) *indicator.OHLCV {
	n := len(closes)
	vol := make([]float64, n)
	for i := range vol {
		vol[i] = 1
	}
	cp := append([]float64(nil), closes...)
	return &indicator.OHLCV{
		Open:   append([]float64(nil), closes...),
		High:   append([]float64(nil), closes...),
		Low:    append([]float64(nil), closes...),
		Close:  cp,
		Volume: vol,
		Dates:  append([]string(nil), dates...),
	}
}

// ─── Parser ────────────────────────────────────────────────────────────────

func TestParseTimeframeSuffix(t *testing.T) {
	cases := []struct {
		expr      string
		indicator string
		timeframe string
	}{
		{"Close_weekly[-1]", "close", "weekly"},
		{"close_monthly[-2]", "close", "monthly"},
		{"Volume_hourly", "volume", "hourly"},
		{"sma(50)_weekly[-1]", "sma", "weekly"},
		{"rsi(14)_monthly[-1]", "rsi", "monthly"},
		{"Close[-1]", "close", ""},               // no suffix
		{"rsi(14)[-1]", "rsi", ""},               // no suffix
		{"ma_slope_curve_slope(ma_type=EMA, period=50)[-1]", "ma_slope_curve_slope", ""}, // not a tf suffix
		{"slow_stoch_k(14, 3, 3)[-1]", "slow_stoch_k", ""},                               // not a tf suffix
	}
	for _, c := range cases {
		op, err := ParseOperand(c.expr)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", c.expr, err)
			continue
		}
		if op.Indicator != c.indicator {
			t.Errorf("%q: indicator=%q want %q", c.expr, op.Indicator, c.indicator)
		}
		if op.Timeframe != c.timeframe {
			t.Errorf("%q: timeframe=%q want %q", c.expr, op.Timeframe, c.timeframe)
		}
	}
}

func TestParseSuffixKeepsParamsAndSpecifier(t *testing.T) {
	op, err := ParseOperand("sma(50)_weekly[-2]")
	if err != nil {
		t.Fatal(err)
	}
	if op.Timeframe != "weekly" {
		t.Fatalf("timeframe=%q want weekly", op.Timeframe)
	}
	if op.Specifier != -2 {
		t.Errorf("specifier=%d want -2", op.Specifier)
	}
	if op.Params["period"] != 50 && op.Params["timeperiod"] != 50 {
		t.Errorf("expected period/timeperiod 50, got params=%v", op.Params)
	}
}

// ─── Alignment ─────────────────────────────────────────────────────────────

func TestAlignSeriesCarryForward(t *testing.T) {
	otherDates := []string{"2024-01-01", "2024-01-08", "2024-01-15"}
	otherSeries := []float64{100, 200, 300}
	primaryDates := []string{
		"2023-12-31", // before first → NaN
		"2024-01-01", // == first → 100
		"2024-01-05", // between 1st and 2nd → 100
		"2024-01-08", // == second → 200
		"2024-01-10", // between 2nd and 3rd → 200
		"2024-01-20", // after last → 300 (carried forward)
	}
	got := alignSeries(otherDates, otherSeries, primaryDates)
	want := []float64{math.NaN(), 100, 100, 200, 200, 300}
	if len(got) != len(want) {
		t.Fatalf("len=%d want %d", len(got), len(want))
	}
	for i := range want {
		if math.IsNaN(want[i]) {
			if !math.IsNaN(got[i]) {
				t.Errorf("aligned[%d]=%v want NaN", i, got[i])
			}
		} else if got[i] != want[i] {
			t.Errorf("aligned[%d]=%v want %v", i, got[i], want[i])
		}
	}
}

// assertAligned compares an aligned series against want (NaN = no bar yet).
func assertAligned(t *testing.T, label string, got, want []float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: len=%d want %d", label, len(got), len(want))
	}
	for i := range want {
		switch {
		case math.IsNaN(want[i]):
			if !math.IsNaN(got[i]) {
				t.Errorf("%s: aligned[%d]=%v want NaN", label, i, got[i])
			}
		case got[i] != want[i]:
			t.Errorf("%s: aligned[%d]=%v want %v", label, i, got[i], want[i])
		}
	}
}

// Hourly primary, daily other (checker stamps). A daily bar is complete only at
// 22:00 UTC on its date, so the hourly bars of its own session never see it.
func TestAlignSeriesIntradayPrimaryNoLookAhead(t *testing.T) {
	daily := []string{"2024-01-09 00:00:00", "2024-01-10 00:00:00"}
	vals := []float64{9, 10}

	t.Run("US session", func(t *testing.T) {
		hours := []string{
			"2024-01-10 14:30:00", // first bar of Jan 10 → Jan 9's close
			"2024-01-10 20:30:00", // last bar of Jan 10 → still Jan 9
			"2024-01-10 22:00:00", // after the close (extended hours) → Jan 10
			"2024-01-11 14:30:00", // next session → Jan 10
		}
		assertAligned(t, "US", alignSeries(daily, vals, hours), []float64{9, 9, 10, 10})
	})

	t.Run("futures, 18:00 to 17:00 New York in winter", func(t *testing.T) {
		hours := []string{
			"2024-01-10 21:00:00", // 16:00, the last hour of Jan 10's session → Jan 9
			"2024-01-10 23:00:00", // 18:00, Jan 11's session opens → Jan 10
		}
		assertAligned(t, "futures", alignSeries(daily, vals, hours), []float64{9, 10})
	})

	t.Run("Tokyo opens at 00:00 UTC", func(t *testing.T) {
		// The 00:00 bar looks date-only on its own; the series is still intraday.
		hours := []string{"2024-01-10 00:00:00", "2024-01-10 01:00:00", "2024-01-10 05:00:00"}
		assertAligned(t, "Tokyo", alignSeries(daily, vals, hours), []float64{9, 9, 9})
	})

	t.Run("sessions that open the evening before in UTC", func(t *testing.T) {
		// ASX local Jan 11 opens 10:00 AEDT = Jan 10 23:00 UTC, and sees Jan 10
		// (complete); local Jan 10's own bars (Jan 10 00:00–05:00 UTC) see Jan 9.
		hours := []string{
			"2024-01-10 02:00:00", // local Jan 10 session → Jan 9
			"2024-01-10 22:00:00", // rollover boundary → Jan 10
			"2024-01-10 23:00:00", // ASX local Jan 11 → Jan 10
			"2024-01-11 03:00:00", // still local Jan 11 → Jan 10
		}
		assertAligned(t, "AU", alignSeries(daily, vals, hours), []float64{9, 10, 10, 10})
	})

	t.Run("scanner stamps", func(t *testing.T) {
		// Scanner: daily "YYYY-MM-DD", hourly RFC3339.
		hours := []string{"2024-01-10T14:30:00Z", "2024-01-10T22:00:00Z"}
		got := alignSeries([]string{"2024-01-09", "2024-01-10"}, vals, hours)
		assertAligned(t, "scanner", got, []float64{9, 10})
	})
}

// Daily primary, hourly other: the daily bar dated D includes its whole
// session, i.e. every hourly bar that opened before D 22:00 UTC.
func TestAlignSeriesDatePrimarySeesWholeSession(t *testing.T) {
	hours := []string{
		"2024-01-09 23:00:00", // ASX local Jan 10, first bar
		"2024-01-10 05:00:00", // ASX local Jan 10, last bar
		"2024-01-10 20:30:00", // US Jan 10, last bar
		"2024-01-10 23:00:00", // ASX local Jan 11
	}
	vals := []float64{1, 2, 3, 4}
	days := []string{"2024-01-09 00:00:00", "2024-01-10 00:00:00", "2024-01-11 00:00:00"}
	assertAligned(t, "daily←hourly", alignSeries(hours, vals, days), []float64{math.NaN(), 3, 4})
}

// Date-only on both sides keeps the plain date rule: a Friday daily bar sees
// the week ending that Friday, since both complete at the same close.
func TestAlignSeriesDailyWeeklyUnchanged(t *testing.T) {
	weekly := []string{"2024-01-05 00:00:00", "2024-01-12 00:00:00"}
	days := []string{"2024-01-11 00:00:00", "2024-01-12 00:00:00"}
	assertAligned(t, "daily←weekly", alignSeries(weekly, []float64{5, 12}, days), []float64{5, 12})
}

func TestVisibleCounts(t *testing.T) {
	daily := []string{"2024-01-09 00:00:00", "2024-01-10 00:00:00"}
	hours := []string{"2024-01-08 15:00:00", "2024-01-10 15:00:00", "2024-01-10 22:00:00"}
	got := VisibleCounts(daily, hours)
	want := []int{0, 1, 2}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("VisibleCounts[%d]=%d want %d", i, got[i], want[i])
		}
	}
	if len(VisibleCounts(nil, hours)) != 3 {
		t.Error("no other bars: want a zero count per primary bar")
	}
}

// End to end: an hourly alert reading the daily close while today's daily row
// is already stored (history, or a mid-session manual daily run) must read
// yesterday's close, not today's.
func TestEvalCrossTimeframeHourlyIgnoresTodaysDaily(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	hourly := ohlcvFromClose(
		[]string{"2024-01-10 14:30:00", "2024-01-10 15:30:00"},
		[]float64{105, 106},
	)
	daily := ohlcvFromClose(
		[]string{"2024-01-09 00:00:00", "2024-01-10 00:00:00"},
		[]float64{100, 110},
	)
	ctx := crossTFCtx(map[string]*indicator.OHLCV{"hourly": hourly, "daily": daily})
	ok, err := eval.EvalCondition(hourly, "Close[-1] > Close_daily[-1]", ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Error("want 106 > yesterday's 100; today's 110 isn't complete at 15:30 UTC")
	}
}

func TestAlignSeriesEmpty(t *testing.T) {
	got := alignSeries(nil, nil, []string{"2024-01-01", "2024-01-02"})
	if len(got) != 2 || !math.IsNaN(got[0]) || !math.IsNaN(got[1]) {
		t.Errorf("empty other-series should align to NaN, got %v", got)
	}
}

// ─── End-to-end evaluation ──────────────────────────────────────────────────

func crossTFCtx(m map[string]*indicator.OHLCV) map[string]interface{} {
	return map[string]interface{}{CrossTimeframeDataKey: m}
}

func TestEvalCrossTimeframeColumn(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	primary := ohlcvFromClose(
		[]string{"2024-01-05", "2024-01-06", "2024-01-08", "2024-01-10"},
		[]float64{10, 11, 12, 13},
	)
	weekly := ohlcvFromClose(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	ctx := crossTFCtx(map[string]*indicator.OHLCV{"weekly": weekly})

	// Latest primary date 2024-01-10 → latest weekly bar <= it is 2024-01-08 (200).
	op, _ := ParseOperand("Close_weekly[-1]")
	series, err := eval.computeSeries(primary, op, ctx)
	if err != nil {
		t.Fatal(err)
	}
	if last := series[len(series)-1]; last != 200 {
		t.Errorf("Close_weekly[-1] = %v, want 200 (aligned latest weekly)", last)
	}

	// Full condition: primary daily close (13) vs weekly close (200).
	ok, err := eval.EvalCondition(primary, "Close[-1] < Close_weekly[-1]", ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Error("expected daily Close(13) < weekly Close(200)")
	}
}

func TestEvalCrossTimeframeIndicator(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	primary := ohlcvFromClose(
		[]string{"2024-01-08", "2024-01-09", "2024-01-10"},
		[]float64{5, 6, 7},
	)
	weekly := ohlcvFromClose(
		[]string{"2024-01-01", "2024-01-08"},
		[]float64{100, 200},
	)
	ctx := crossTFCtx(map[string]*indicator.OHLCV{"weekly": weekly})

	// sma(2) of weekly close [100,200] = 150 at the last weekly bar; aligned to
	// the last primary date (2024-01-10 → weekly bar 2024-01-08) → 150.
	op, _ := ParseOperand("sma(2)_weekly[-1]")
	series, err := eval.computeSeries(primary, op, ctx)
	if err != nil {
		t.Fatal(err)
	}
	if last := series[len(series)-1]; math.Abs(last-150) > 1e-9 {
		t.Errorf("sma(2)_weekly[-1] = %v, want 150", last)
	}
}

func TestEvalCrossTimeframeFailSafe(t *testing.T) {
	// No timeframe data in ctx → the cross-tf operand is all-NaN, so the
	// comparison is false (never a false trigger).
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)
	primary := ohlcvFromClose(
		[]string{"2024-01-09", "2024-01-10"},
		[]float64{10, 11},
	)
	ok, err := eval.EvalCondition(primary, "Close[-1] > sma(3)_weekly[-1]", nil)
	if err != nil {
		t.Fatalf("EvalCondition: %v", err)
	}
	if ok {
		t.Error("cross-tf with no data should not fire")
	}
}

func TestEvalCrossTimeframePrimaryIdentity(t *testing.T) {
	// A suffix that matches the primary timeframe (present in the map) aligns
	// 1:1, so `Close_daily[-1]` == `Close[-1]`.
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)
	daily := ohlcvFromClose(
		[]string{"2024-01-08", "2024-01-09", "2024-01-10"},
		[]float64{10, 20, 30},
	)
	ctx := crossTFCtx(map[string]*indicator.OHLCV{"daily": daily})
	op, _ := ParseOperand("Close_daily[-1]")
	series, err := eval.computeSeries(daily, op, ctx)
	if err != nil {
		t.Fatal(err)
	}
	if last := series[len(series)-1]; last != 30 {
		t.Errorf("Close_daily[-1] = %v, want 30 (identity)", last)
	}
}
