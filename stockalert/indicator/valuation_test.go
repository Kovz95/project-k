package indicator

import (
	"math"
	"strings"
	"testing"
)

// vday is the days-since-1970 of a YYYY-MM-DD date.
func vday(t *testing.T, s string) int32 {
	t.Helper()
	d, ok := parseDay(s)
	if !ok {
		t.Fatalf("bad date %q", s)
	}
	return int32(d)
}

// vbars are bars dated as given (YYYY-MM-DD, or the checker's "YYYY-MM-DD 00:00:00"), closes as given.
func vbars(dates []string, closes []float64) *OHLCV {
	return &OHLCV{Open: closes, High: closes, Low: closes, Close: closes, Volume: make([]float64, len(closes)), Dates: dates}
}

// vsent is a name viz sent: days and one series per key.
func vsent(t *testing.T, through string, days []string, series map[string]ValuationSeries) *ValuationSent {
	t.Helper()
	s := &ValuationSent{EstimatesAsOf: "2026-09-30", SentThrough: through, Series: series}
	for _, d := range days {
		s.Days = append(s.Days, vday(t, d))
	}
	return s
}

func sameFloats(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if math.IsNaN(a[i]) != math.IsNaN(b[i]) || (!math.IsNaN(a[i]) && math.Abs(a[i]-b[i]) > 1e-12*math.Max(1, math.Abs(b[i]))) {
			return false
		}
	}
	return true
}

var nan = math.NaN()

func readValuation(t *testing.T, data *OHLCV, key string) ([]float64, error) {
	t.Helper()
	return NewDefaultRegistry().MustGet("valuation")(data, map[string]interface{}{"key": key})
}

// Daily bars take their own day's k: close ÷ k for a multiple, k ÷ close for a yield. A day inside the sent range
// without k (NaN, or not sent) has no reading, and nothing before the first day sent has one.
func TestValuationOnDailyBars(t *testing.T) {
	days := []string{"2026-12-01", "2026-12-02", "2026-12-03", "2026-12-07", "2026-12-08"}
	sent := vsent(t, "2026-12-08", days, map[string]ValuationSeries{
		"p_ffo_fy1":    {Kind: ValuationPerClose, K: []float64{2, 4, nan, 5, 8}},
		"div_yield":    {Kind: ValuationOverClose, K: []float64{0.5, 1, 1, 2, 2}},
		"p_ffo_broken": {Kind: ValuationPerClose, K: []float64{1}}, // not aligned to the days: left out
	})
	// 11-30 is before the first day sent; 12-03's k is NaN; 12-04 isn't sent (a hole); the checker's stamps.
	dates := []string{"2026-11-30", "2026-12-01 00:00:00", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"}
	closes := []float64{10, 20, 30, 40, 50, 60, 64}
	data := vbars(dates, closes)
	data.Valuations = AlignValuations(sent, data, "daily", nil)

	got, err := readValuation(t, data, "p_ffo_fy1")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{nan, 10, 7.5, nan, nan, 12, 8}; !sameFloats(got, want) {
		t.Errorf("p_ffo_fy1: %v, want %v", got, want)
	}
	got, err = readValuation(t, data, "div_yield")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{nan, 0.5 / 20, 1.0 / 30, 1.0 / 40, nan, 2.0 / 60, 2.0 / 64}; !sameFloats(got, want) {
		t.Errorf("div_yield: %v, want %v", got, want)
	}
	if _, err := readValuation(t, data, "p_ffo_broken"); err == nil || !strings.Contains(err.Error(), "no p_ffo_broken for this name") {
		t.Errorf("a series not aligned to the days: %v", err)
	}
	// The key is read in lower case, as the parser writes it.
	if got, err := readValuation(t, data, " P_FFO_FY1 "); err != nil || !sameFloats(got[1:3], []float64{10, 7.5}) {
		t.Errorf("key in capitals: %v %v", got, err)
	}
	// A close not above 0 has no reading on either kind, and nor has an infinite k.
	data.Close[5] = 0
	data.Valuations.Inputs["p_ffo_fy1"].K[6] = math.Inf(-1)
	data.Valuations.Inputs["div_yield"].K[6] = math.Inf(1)
	got, _ = readValuation(t, data, "p_ffo_fy1")
	if !math.IsNaN(got[5]) || !math.IsNaN(got[6]) {
		t.Errorf("p_ffo_fy1, a close at 0 and an infinite k: %v", got[5:])
	}
	got, _ = readValuation(t, data, "div_yield")
	if !math.IsNaN(got[5]) || !math.IsNaN(got[6]) {
		t.Errorf("div_yield, a close at 0 and an infinite k: %v", got[5:])
	}
}

// A negative k is a reading on both kinds, as viz shows it: a loss-making name's P/E (close ÷ a negative k), a
// negative yield (a negative k ÷ the close). A k of 0 is no reading for a multiple (close ÷ 0) and a reading of 0 for
// a yield (a name that pays nothing yields 0).
func TestValuationNegativeAndZero(t *testing.T) {
	days := []string{"2026-12-01", "2026-12-02", "2026-12-03"}
	closes := []float64{20, 25, 30}
	sent := vsent(t, "2026-12-03", days, map[string]ValuationSeries{
		// P/E -8, then k 0, then 15: k = close ÷ multiple.
		"p_e_ltm": {Kind: ValuationPerClose, K: []float64{20 / -8.0, 0, 30 / 15.0}},
		// A yield of -0.4, then 0, then 1.2: k = yield × close.
		"dividend_yield": {Kind: ValuationOverClose, K: []float64{-0.4 * 20, 0 * 25, 1.2 * 30}},
	})
	data := vbars(days, closes)
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	got, err := readValuation(t, data, "p_e_ltm")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{-8, nan, 15}; !sameFloats(got, want) {
		t.Errorf("p_e_ltm: %v, want %v", got, want)
	}
	got, err = readValuation(t, data, "dividend_yield")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{-0.4, 0, 1.2}; !sameFloats(got, want) {
		t.Errorf("dividend_yield: %v, want %v", got, want)
	}
	// Held past the last day sent, a negative k still reads on the new close.
	more := vbars(append(append([]string(nil), days...), "2026-12-04"), append(append([]float64(nil), closes...), 40))
	more.Valuations = AlignValuations(vsent(t, "2026-12-03", days, map[string]ValuationSeries{
		"p_e_ltm": {Kind: ValuationPerClose, K: []float64{20 / -8.0, 25 / -12.5, 30 / -10.0}},
	}), more, "daily", nil)
	if got, err := readValuation(t, more, "p_e_ltm"); err != nil || !sameFloats(got[2:], []float64{-10, -40.0 / 3}) {
		t.Errorf("held negative: %v %v", got, err)
	}
}

// Weekly bars (Monday to Sunday, stamped Friday) take the latest day sent in their week; monthly bars (stamped with
// their last daily bar) the latest in their month. A week whose latest day sent has no k has no reading.
func TestValuationOnWeeklyAndMonthlyBars(t *testing.T) {
	days := []string{
		"2026-10-28", "2026-10-30", // the last week of October: Wed, Fri
		"2026-11-02", "2026-11-05", // Mon, Thu: Friday 11-06 not sent (a holiday)
		"2026-11-09", "2026-11-13", // Mon, Fri (NaN)
		"2026-11-16", // Mon only
		"2026-11-27", // the last trading day of November
	}
	sent := vsent(t, "2026-11-27", days, map[string]ValuationSeries{
		"p_e_ltm": {Kind: ValuationPerClose, K: []float64{1, 2, 3, 4, 5, nan, 6, 7}},
	})
	weeks := vbars([]string{"2026-10-30", "2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"}, []float64{20, 40, 50, 60, 70})
	weeks.Valuations = AlignValuations(sent, weeks, "weekly", nil)
	got, err := readValuation(t, weeks, "p_e_ltm")
	if err != nil {
		t.Fatal(err)
	}
	// 10-30: Friday's k 2; 11-06: Thursday's 4; 11-13: Friday is sent with no k; 11-20: Monday's 6; 11-27: 7.
	if want := []float64{10, 10, nan, 10, 10}; !sameFloats(got, want) {
		t.Errorf("weekly: %v, want %v", got, want)
	}

	months := vbars([]string{"2026-10-30", "2026-11-27"}, []float64{20, 70})
	months.Valuations = AlignValuations(sent, months, "1mo", nil)
	got, err = readValuation(t, months, "p_e_ltm")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{10, 10}; !sameFloats(got, want) {
		t.Errorf("monthly: %v, want %v", got, want)
	}
	// A month with no day sent in it, inside the sent range: no reading.
	gap := vsent(t, "2026-11-27", []string{"2026-09-30", "2026-11-27"}, map[string]ValuationSeries{
		"p_e_ltm": {Kind: ValuationPerClose, K: []float64{1, 7}},
	})
	months = vbars([]string{"2026-09-30", "2026-10-30", "2026-11-27"}, []float64{20, 30, 70})
	months.Valuations = AlignValuations(gap, months, "monthly", nil)
	if got, _ := readValuation(t, months, "p_e_ltm"); !sameFloats(got, []float64{20, nan, 10}) {
		t.Errorf("a month without a day sent: %v", got)
	}
}

// A bar after the last day sent keeps the last k for 7 calendar days; past that it has no reading, and reading the
// function there is an error naming the day.
func TestValuationHoldsTheLastSentForSevenDays(t *testing.T) {
	sent := vsent(t, "2026-12-11", []string{"2026-12-10", "2026-12-11"}, map[string]ValuationSeries{
		"p_ffo_fy1": {Kind: ValuationPerClose, K: []float64{2, 4}},
	})
	dates := []string{"2026-12-10", "2026-12-11", "2026-12-14", "2026-12-18", "2026-12-21"}
	data := vbars(dates, []float64{20, 40, 44, 48, 52})
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	if data.Valuations.StaleFrom != 4 {
		t.Fatalf("StaleFrom %d, want 4 (12-21 is 10 days after 12-11)", data.Valuations.StaleFrom)
	}
	_, err := readValuation(t, data, "p_ffo_fy1")
	if err == nil || err.Error() != "valuations not sent since 2026-12-11" {
		t.Fatalf("past the hold: %v", err)
	}
	// As of 12-18 (7 days on), the last k is still held: today's close over the last estimate.
	held := data.Slice(4)
	got, err := readValuation(t, held, "p_ffo_fy1")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{10, 10, 11, 12}; !sameFloats(got, want) {
		t.Errorf("held: %v, want %v", got, want)
	}
	// Weekly: this week's bar holds last week's k (the week has no day sent), within the hold.
	weeks := vbars([]string{"2026-12-11", "2026-12-18", "2026-12-25"}, []float64{40, 48, 52})
	weeks.Valuations = AlignValuations(sent, weeks, "weekly", nil)
	if weeks.Valuations.StaleFrom != 2 {
		t.Errorf("weekly StaleFrom %d, want 2", weeks.Valuations.StaleFrom)
	}
	if got, err := readValuation(t, weeks.Slice(2), "p_ffo_fy1"); err != nil || !sameFloats(got, []float64{10, 12}) {
		t.Errorf("weekly hold: %v %v", got, err)
	}
	// SentThrough empty: the last day sent.
	sent.SentThrough = ""
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	if data.Valuations.SentThrough != "2026-12-11" || data.Valuations.StaleFrom != 4 {
		t.Errorf("without sent_through: %q, stale from %d", data.Valuations.SentThrough, data.Valuations.StaleFrom)
	}
}

// A day sent ahead of the bars (viz sends a fiscal-year roll's day before its close: reit-viz
// server/valuationInputs.ts withRollAhead) is read by its date: its own bar takes it once it exists, a later bar holds
// it, a bar between viz's last day and it (a session viz's axis lacks) has no reading, and earlier bars are as they
// were.
func TestValuationDaySentAhead(t *testing.T) {
	sent := vsent(t, "2026-12-14", []string{"2026-12-09", "2026-12-10", "2026-12-14"}, map[string]ValuationSeries{
		"p_ffo_fy1": {Kind: ValuationPerClose, K: []float64{2, 4, 5}},
	})
	before := vbars([]string{"2026-12-09", "2026-12-10"}, []float64{20, 40})
	before.Valuations = AlignValuations(sent, before, "daily", nil)
	if got, err := readValuation(t, before, "p_ffo_fy1"); err != nil || !sameFloats(got, []float64{10, 10}) {
		t.Fatalf("before its bar: %v %v", got, err)
	}
	data := vbars([]string{"2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15"}, []float64{20, 40, 44, 50, 55})
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	got, err := readValuation(t, data, "p_ffo_fy1")
	if err != nil {
		t.Fatal(err)
	}
	if want := []float64{10, 10, nan, 10, 11}; !sameFloats(got, want) {
		t.Errorf("daily: %v, want %v", got, want)
	}
	// Weekly: the week the day sent ahead ends (stamped Friday, after it) holds it; the week before takes its last day.
	weeks := vbars([]string{"2026-12-11", "2026-12-18"}, []float64{44, 60})
	weeks.Valuations = AlignValuations(sent, weeks, "weekly", nil)
	if got, err := readValuation(t, weeks, "p_ffo_fy1"); err != nil || !sameFloats(got, []float64{11, 12}) {
		t.Errorf("weekly: %v %v", got, err)
	}
}

// What the function says when it can't read a valuation.
func TestValuationSaysWhyItCantRead(t *testing.T) {
	data := vbars([]string{"2026-12-10", "2026-12-11"}, []float64{20, 40})
	sent := vsent(t, "2026-12-11", []string{"2026-12-10", "2026-12-11"}, map[string]ValuationSeries{
		"p_ffo_fy1": {Kind: ValuationPerClose, K: []float64{2, 4}},
	})
	cases := []struct {
		name string
		v    *Valuations
		key  string
		want string
	}{
		{"nothing loaded", nil, "p_ffo_fy1", "no valuations: not a workbook name"},
		{"not sent", AlignValuations(nil, data, "daily", nil), "p_ffo_fy1", "no valuations: not a workbook name"},
		{"another key", AlignValuations(sent, data, "daily", nil), "p_affo_fy1", "no p_affo_fy1 for this name"},
		{"only the keys asked for", AlignValuations(sent, data, "daily", []string{"p_affo_fy1"}), "p_ffo_fy1", "no p_ffo_fy1 for this name"},
		{"hourly", AlignValuations(sent, data, "hourly", nil), "p_ffo_fy1", ErrValuationHourly.Error()},
		{"no key", AlignValuations(sent, data, "daily", nil), "", "valuation needs a series key"},
	}
	for _, c := range cases {
		data.Valuations = c.v
		_, err := readValuation(t, data, c.key)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v, want %q", c.name, err, c.want)
		}
	}
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	if _, err := readValuation(t, data, "p_ffo_fy1"); err != nil {
		t.Errorf("sent: %v", err)
	}
	// A ratio whose legs carry no valuations (nothing loaded them): refused, sliced or not.
	plain := vbars([]string{"2026-12-10", "2026-12-11"}, []float64{20, 40})
	ratio := RatioOHLCV(plain, plain)
	if _, err := readValuation(t, ratio, "p_ffo_fy1"); err == nil || err.Error() != ErrValuationRatio.Error() {
		t.Errorf("ratio: %v", err)
	}
	if _, err := readValuation(t, ratio.Slice(1), "p_ffo_fy1"); err == nil || err.Error() != ErrValuationRatio.Error() {
		t.Errorf("ratio, sliced: %v", err)
	}
}

// legBars are a leg's bars with what viz sent for it aligned to them (sent nil: not a workbook name).
func legBars(t *testing.T, dates []string, closes []float64, tf string, sent *ValuationSent) *OHLCV {
	t.Helper()
	d := vbars(dates, closes)
	d.Valuations = AlignValuations(sent, d, tf, nil)
	return d
}

// A ratio's valuation (plan step V4) is leg A's ÷ leg B's, each on its own close and its own k, on the days both legs
// have: viz's pair ratio. No reading where A's is missing, or B's is missing or 0; a negative is a reading.
func TestValuationOnARatio(t *testing.T) {
	// A: P/FFO 10, 12, -8 (a loss), NaN (a hole), 15 on its days; 12-03 is A's only.
	aDays := []string{"2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"}
	aCloses := []float64{20, 24, 30, 32, 36, 30}
	aMult := []float64{10, 12, 99, -8, nan, 15}
	// B: P/FFO 5, 4, 0 (no k: no reading), 6, 3 on its days; 12-09 is B's only.
	bDays := []string{"2026-12-01", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"}
	bCloses := []float64{50, 40, 30, 60, 30, 33}
	bMult := []float64{5, 4, 0, 6, 3, 3}
	kOf := func(closes, mult []float64) []float64 {
		k := make([]float64, len(closes))
		for i := range k {
			k[i] = closes[i] / mult[i]
			if mult[i] == 0 || math.IsNaN(mult[i]) {
				k[i] = nan
			}
		}
		return k
	}
	sentA := vsent(t, "2026-12-08", aDays, map[string]ValuationSeries{"p_ffo_fy1": {Kind: ValuationPerClose, K: kOf(aCloses, aMult)}})
	sentA.EstimatesAsOf = "2026-09-30"
	sentB := vsent(t, "2026-12-09", bDays, map[string]ValuationSeries{"p_ffo_fy1": {Kind: ValuationPerClose, K: kOf(bCloses, bMult)}})
	sentB.EstimatesAsOf = "2026-06-30"
	a := legBars(t, aDays, aCloses, "daily", sentA)
	b := legBars(t, bDays, bCloses, "daily", sentB)
	ratio := RatioOHLCV(a, b)
	if got := strings.Join(ratio.Dates, ","); got != "2026-12-01,2026-12-02,2026-12-04,2026-12-07,2026-12-08" {
		t.Fatalf("the ratio's days: %s", got)
	}
	got, err := readValuation(t, ratio, "p_ffo_fy1")
	if err != nil {
		t.Fatal(err)
	}
	// 10/5, 12/4, -8 ÷ (B 0: none), NaN ÷ 6, 15/3.
	if want := []float64{2, 3, nan, nan, 5}; !sameFloats(got, want) {
		t.Errorf("ratio: %v, want %v", got, want)
	}
	// A negative ÷ a positive is a reading.
	sentB.Series["p_ffo_fy1"].K[2] = 30 / 2.0 // B's P/FFO 2 on 12-04
	b = legBars(t, bDays, bCloses, "daily", sentB)
	if got, _ := readValuation(t, RatioOHLCV(a, b), "p_ffo_fy1"); !sameFloats(got, []float64{2, 3, -4, nan, 5}) {
		t.Errorf("a negative A: %v", got)
	}
	// Both legs' estimates days, which differ, and the earlier leg's last day sent.
	if v := RatioOHLCV(a, b).Valuations; v.EstimatesAsOf != "2026-09-30 (first leg), 2026-06-30 (second leg)" || v.SentThrough != "2026-12-08" {
		t.Errorf("estimates %q, sent through %q", v.EstimatesAsOf, v.SentThrough)
	}
	sentB.EstimatesAsOf = "2026-09-30"
	if v := RatioOHLCV(a, legBars(t, bDays, bCloses, "daily", sentB)).Valuations; v.EstimatesAsOf != "2026-09-30" {
		t.Errorf("the same day: %q", v.EstimatesAsOf)
	}
	// Turned round: B ÷ A.
	if got, _ := readValuation(t, RatioOHLCV(b, a), "p_ffo_fy1"); !sameFloats(got, []float64{0.5, 1.0 / 3, -0.25, nan, 0.2}) {
		t.Errorf("B ÷ A: %v", got)
	}
	// A yield on each leg: each leg's yield on its own close, A's ÷ B's (and a yield of 0 on B has no reading).
	ya := vsent(t, "2026-12-02", aDays[:2], map[string]ValuationSeries{"div_yield": {Kind: ValuationOverClose, K: []float64{4 * 20, 5 * 24}}})
	yb := vsent(t, "2026-12-02", bDays[:2], map[string]ValuationSeries{"div_yield": {Kind: ValuationOverClose, K: []float64{2 * 50, 0}}})
	yr := RatioOHLCV(legBars(t, aDays[:2], aCloses[:2], "daily", ya), legBars(t, bDays[:2], bCloses[:2], "daily", yb))
	if got, err := readValuation(t, yr, "div_yield"); err != nil || !sameFloats(got, []float64{2, nan}) {
		t.Errorf("yields: %v %v", got, err)
	}
}

// Weekly and monthly: each leg's k is aligned on its own bars first (the period rule), then the bars are joined.
func TestValuationOnARatioWeeklyAndMonthly(t *testing.T) {
	// A sends every weekday, B only Mondays and Wednesdays: each week takes each leg's latest day in it.
	var aDays, bDays []string
	var aK, bK []float64
	for d := int64(vday(t, "2026-11-02")); d <= int64(vday(t, "2026-11-27")); d++ {
		s, _ := dayString(d)
		wd := (d + 3) % 7 // 0 = Monday (1970-01-01 was a Thursday)
		if wd >= 5 {
			continue
		}
		aDays, aK = append(aDays, s), append(aK, float64(1+len(aDays)))
		if wd == 0 || wd == 2 {
			bDays, bK = append(bDays, s), append(bK, float64(10+len(bDays)))
		}
	}
	sentA := vsent(t, "2026-11-27", aDays, map[string]ValuationSeries{"p_b": {Kind: ValuationPerClose, K: aK}})
	sentB := vsent(t, "2026-11-25", bDays, map[string]ValuationSeries{"p_b": {Kind: ValuationPerClose, K: bK}})
	weeks := []string{"2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"}
	a := legBars(t, weeks, []float64{100, 100, 100, 100}, "weekly", sentA)
	b := legBars(t, weeks, []float64{60, 60, 60, 60}, "weekly", sentB)
	got, err := readValuation(t, RatioOHLCV(a, b), "p_b")
	if err != nil {
		t.Fatal(err)
	}
	// Week i: A's k is its Friday's (5, 10, 15, 20), B's its Wednesday's (11, 13, 15, 17).
	var want []float64
	for i := range weeks {
		want = append(want, (100/float64(5*(i+1)))/(60/float64(11+2*i)))
	}
	if !sameFloats(got, want) {
		t.Errorf("weekly: %v, want %v", got, want)
	}
	// Monthly: November's last day sent on each leg.
	ma := legBars(t, []string{"2026-11-27"}, []float64{100}, "monthly", sentA)
	mb := legBars(t, []string{"2026-11-27"}, []float64{60}, "monthly", sentB)
	if got, err := readValuation(t, RatioOHLCV(ma, mb), "p_b"); err != nil || !sameFloats(got, []float64{(100 / 20.0) / (60 / 17.0)}) {
		t.Errorf("monthly: %v %v", got, err)
	}
}

// Each leg keeps its own hold, and a leg that can't be read refuses the ratio with its reason, naming the leg.
func TestValuationOnARatioSaysWhichLeg(t *testing.T) {
	days := []string{"2026-12-01", "2026-12-02", "2026-12-14", "2026-12-15"}
	closes := []float64{20, 20, 20, 20}
	ks := map[string]ValuationSeries{"p_ffo_fy1": {Kind: ValuationPerClose, K: []float64{2, 2, 2, 2}}}
	fresh := vsent(t, "2026-12-15", days, ks)
	stale := vsent(t, "2026-12-02", days[:2], map[string]ValuationSeries{"p_ffo_fy1": {Kind: ValuationPerClose, K: []float64{4, 4}}})
	a := legBars(t, days, closes, "daily", fresh)
	for _, c := range []struct {
		name string
		r    *OHLCV
		key  string
		want string
	}{
		{"second leg not a workbook name", RatioOHLCV(a, legBars(t, days, closes, "daily", nil)), "p_ffo_fy1", "second leg: no valuations: not a workbook name"},
		{"second leg never loaded", RatioOHLCV(a, vbars(days, closes)), "p_ffo_fy1", "second leg: no valuations: not a workbook name"},
		{"first leg not a workbook name", RatioOHLCV(legBars(t, days, closes, "daily", nil), a), "p_ffo_fy1", "first leg: no valuations: not a workbook name"},
		{"a key one leg lacks", RatioOHLCV(a, legBars(t, days, closes, "daily", vsent(t, "2026-12-15", days, map[string]ValuationSeries{"p_nav": {Kind: ValuationPerClose, K: []float64{1, 1, 1, 1}}}))), "p_ffo_fy1", "second leg: no p_ffo_fy1 for this name"},
		{"second leg past its hold", RatioOHLCV(a, legBars(t, days, closes, "daily", stale)), "p_ffo_fy1", "second leg: valuations not sent since 2026-12-02"},
		{"hourly legs", RatioOHLCV(legBars(t, days, closes, "hourly", fresh), legBars(t, days, closes, "hourly", fresh)), "p_ffo_fy1", ErrValuationHourly.Error()},
	} {
		_, err := readValuation(t, c.r, c.key)
		if err == nil || err.Error() != c.want {
			t.Errorf("%s: %v, want %q", c.name, err, c.want)
		}
	}
	// Up to the stale leg's hold the ratio reads: 20/2 ÷ 20/4 = 2 on the first two days.
	r := RatioOHLCV(a, legBars(t, days, closes, "daily", stale))
	if r.Valuations.StaleFrom != 2 {
		t.Fatalf("StaleFrom %d, want 2 (12-14 is 12 days after the second leg's last day)", r.Valuations.StaleFrom)
	}
	if got, err := readValuation(t, r.Slice(2), "p_ffo_fy1"); err != nil || !sameFloats(got, []float64{2, 2}) {
		t.Errorf("before the hold: %v %v", got, err)
	}
}

// Slice, From and Between cut a ratio's legs with its bars.
func TestValuationOnARatioCutWithTheBars(t *testing.T) {
	var dates []string
	var ca, cb, ka, kb []float64
	for i, d := 0, int64(vday(t, "2026-01-01")); i < 40; i, d = i+1, d+1 {
		s, _ := dayString(d)
		dates = append(dates, s)
		ca, cb = append(ca, 10+float64(i)), append(cb, 50-float64(i)/2)
		ka, kb = append(ka, 1+float64(i%7)/10), append(kb, 2+float64(i%5)/10)
	}
	a := legBars(t, dates, ca, "daily", vsent(t, dates[39], dates, map[string]ValuationSeries{"p_b": {Kind: ValuationPerClose, K: ka}}))
	b := legBars(t, dates, cb, "daily", vsent(t, dates[39], dates, map[string]ValuationSeries{"p_b": {Kind: ValuationPerClose, K: kb}}))
	r := RatioOHLCV(a, b)
	whole, err := readValuation(t, r, "p_b")
	if err != nil {
		t.Fatal(err)
	}
	for i := range whole {
		if want := (ca[i] / ka[i]) / (cb[i] / kb[i]); math.Abs(whole[i]-want) > 1e-12 {
			t.Fatalf("bar %d: %v, want %v", i, whole[i], want)
		}
	}
	if got, err := readValuation(t, r.Slice(25), "p_b"); err != nil || !sameFloats(got, whole[:25]) {
		t.Errorf("Slice: %v", err)
	}
	if got, err := readValuation(t, r.From(10), "p_b"); err != nil || !sameFloats(got, whole[10:]) {
		t.Errorf("From: %v", err)
	}
	if got, err := readValuation(t, r.From(10).Slice(5), "p_b"); err != nil || !sameFloats(got, whole[10:15]) {
		t.Errorf("From then Slice: %v", err)
	}
	w := &OHLCV{Close: r.Close[5:9], Valuations: r.Valuations.Between(5, 9)}
	if got, err := readValuation(t, w, "p_b"); err != nil || !sameFloats(got, whole[5:9]) {
		t.Errorf("Between: %v", err)
	}
}

// Slice and From cut the inputs with the bars: a window of the bars reads what the whole does on those bars.
func TestValuationCutWithTheBars(t *testing.T) {
	var dates, days []string
	var closes, k []float64
	for i, d := 0, int64(vday(t, "2026-01-01")); i < 40; i, d = i+1, d+1 {
		s, _ := dayString(d)
		dates, days = append(dates, s), append(days, s)
		closes, k = append(closes, 10+float64(i)), append(k, 1+float64(i%7)/10)
	}
	sent := vsent(t, days[len(days)-1], days, map[string]ValuationSeries{"p_b": {Kind: ValuationPerClose, K: k}})
	data := vbars(dates, closes)
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	whole, err := readValuation(t, data, "p_b")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := readValuation(t, data.Slice(25), "p_b"); err != nil || !sameFloats(got, whole[:25]) {
		t.Errorf("Slice: %v", err)
	}
	if got, err := readValuation(t, data.From(10), "p_b"); err != nil || !sameFloats(got, whole[10:]) {
		t.Errorf("From: %v", err)
	}
	if got, err := readValuation(t, data.From(10).Slice(5), "p_b"); err != nil || !sameFloats(got, whole[10:15]) {
		t.Errorf("From then Slice: %v", err)
	}
	// A window built by hand cuts them with Between.
	w := &OHLCV{Open: closes[5:9], High: closes[5:9], Low: closes[5:9], Close: closes[5:9], Valuations: data.Valuations.Between(5, 9)}
	if got, err := readValuation(t, w, "p_b"); err != nil || !sameFloats(got, whole[5:9]) {
		t.Errorf("Between: %v", err)
	}
	// Past the hold: only the windows that reach it are refused.
	sent.SentThrough = days[20]
	data.Valuations = AlignValuations(sent, data, "daily", nil)
	if data.Valuations.StaleFrom != 28 {
		t.Fatalf("StaleFrom %d, want 28", data.Valuations.StaleFrom)
	}
	if _, err := readValuation(t, data.Slice(28), "p_b"); err != nil {
		t.Errorf("up to the hold: %v", err)
	}
	if _, err := readValuation(t, data.From(20), "p_b"); err == nil {
		t.Error("From a bar before the hold to the end: no error")
	}
}

// A frozen price is a level, not 0 ÷ 0 (frozen.go): the valuation reads close ÷ k on it, the number viz shows. A
// statistic over a frozen valuation has no reading, as over any frozen input.
func TestValuationOnAFrozenPrice(t *testing.T) {
	d := frozenBars(100, 200, 1000)
	var days []string
	k := make([]float64, d.Len())
	for i := range d.Days {
		s, _ := dayString(int64(d.Days[i]))
		days = append(days, s)
		k[i] = 2.5
	}
	d.Dates = days
	d.Valuations = AlignValuations(vsent(t, days[len(days)-1], days, map[string]ValuationSeries{"p_nav": {Kind: ValuationPerClose, K: k}}), d, "daily", nil)
	v, err := readValuation(t, d, "p_nav")
	if err != nil {
		t.Fatal(err)
	}
	for i := 150; i < d.Len(); i++ {
		if want := d.Close[i] / 2.5; math.Abs(v[i]-want) > 1e-12 {
			t.Fatalf("bar %d (frozen): %v, want %v", i, v[i], want)
		}
	}
	z, err := NewDefaultRegistry().MustGet("zscore")(d, map[string]interface{}{"_computed_input": v, "lookback": 20})
	if err != nil {
		t.Fatal(err)
	}
	for i := 150; i < d.Len(); i++ {
		if !math.IsNaN(z[i]) {
			t.Fatalf("zscore of a frozen valuation, bar %d: %v", i, z[i])
		}
	}
	if math.IsNaN(z[90]) {
		t.Error("zscore of the valuation before the freeze has no reading")
	}
}
