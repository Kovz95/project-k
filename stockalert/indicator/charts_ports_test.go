package indicator

import (
	"math"
	"testing"
)

// Hand-worked numbers for the Charts ports; indicator_parity.json (expr) holds Charts' own line for each.

func expectSeries(t *testing.T, name string, got, want []float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d values, want %d", name, len(got), len(want))
	}
	for i := range want {
		if math.IsNaN(want[i]) {
			if !math.IsNaN(got[i]) {
				t.Errorf("%s[%d] = %v, want no reading", name, i, got[i])
			}
			continue
		}
		if math.Abs(got[i]-want[i]) > 1e-12 {
			t.Errorf("%s[%d] = %v, want %v", name, i, got[i], want[i])
		}
	}
}

func TestBollingerPercentBAndWidth(t *testing.T) {
	nan := math.NaN()
	data := ohlcvFromClose([]float64{1, 2, 3, 3, 3, 3})
	// Window [1 2 3]: mean 2, sample σ 1, bands 0 and 4 at 2σ. Window [2 3 3]: mean 8/3, σ √(1/3).
	sd := math.Sqrt(1.0 / 3)
	p := map[string]interface{}{"timeperiod": 3, "std_dev": 2.0}
	b, err := BBPercentB(data, p)
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "bb_percent_b", b, []float64{nan, nan, 0.75, (3 - (8.0/3 - 2*sd)) / (4 * sd), nan, nan}) // flat [3 3 3]: no reading
	w, err := BBWidth(data, p)
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "bb_width", w, []float64{nan, nan, 200, 4 * sd / (8.0 / 3) * 100, 0, 0})

	if _, err := BBPercentB(data, map[string]interface{}{"timeperiod": 2}); err == nil {
		t.Error("bb_percent_b(2): want an error, as Charts draws nothing under 3 bars")
	}
}

func TestDrawdown(t *testing.T) {
	data := ohlcvFromClose([]float64{10, 12, 9, 12, 6})
	got, err := Drawdown(data, map[string]interface{}{"timeperiod": 3})
	if err != nil {
		t.Fatal(err)
	}
	// From the first bar, over the bars there are until the window fills (Charts' line).
	expectSeries(t, "drawdown", got, []float64{0, 0, -25, 0, -50})
}

func TestEfficiencyRatioAndVHF(t *testing.T) {
	nan := math.NaN()
	data := ohlcvFromClose([]float64{1, 2, 1, 2, 3, 3, 3})
	er, err := EfficiencyRatio(data, map[string]interface{}{"timeperiod": 2})
	if err != nil {
		t.Fatal(err)
	}
	// 1→2→1 goes nowhere (0); 1→2→3 is a straight line (1); 3→3→3 has no path (no reading).
	expectSeries(t, "efficiency_ratio", er, []float64{nan, nan, 0, 0, 1, 1.0 / 1, nan})
	vhf, err := VHF(data, map[string]interface{}{"timeperiod": 2})
	if err != nil {
		t.Fatal(err)
	}
	// The range of the window's two bars ÷ the two moves into them: [2 1] after 1→2→1 is 1 ÷ 2.
	expectSeries(t, "vhf", vhf, []float64{nan, nan, 0.5, 0.5, 0.5, 0.0 / 1, nan})
}

func TestChartsPortsReadTheirInput(t *testing.T) {
	data := ohlcvFromClose([]float64{10, 12, 9, 12, 6})
	data.High = []float64{20, 24, 18, 24, 12}
	got, err := Drawdown(data, map[string]interface{}{"timeperiod": 3, "input": "High"})
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "drawdown(input=High)", got, []float64{0, 0, -25, 0, -50})
}

func TestMinMaxNormAndIQRPosition(t *testing.T) {
	nan := math.NaN()
	mm, err := MinMaxNorm(ohlcvFromClose([]float64{1, 3, 2, 5, 4, 4, 4}), map[string]interface{}{"timeperiod": 3})
	if err != nil {
		t.Fatal(err)
	}
	// [1 3 2]: 2 is halfway; [3 2 5]: 5 is the high; [2 5 4]: 2/3 of the way; [5 4 4]: the low; [4 4 4]: no range.
	expectSeries(t, "minmax_norm", mm, []float64{nan, nan, 50, 100, 200.0 / 3, 0, nan})

	// Quartiles of 1..5 by linear interpolation: Q1 2, Q3 4.
	iqr, err := IQRPosition(ohlcvFromClose([]float64{5, 1, 4, 2, 3, 6}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	// [5 1 4 2 3]: 3 is halfway from Q1 to Q3 (50); [1 4 2 3 6]: Q1 2, Q3 4, so 6 reads 200.
	expectSeries(t, "iqr_position", iqr, []float64{nan, nan, nan, nan, 50, 200})
}

func TestRankROCAndPersistence(t *testing.T) {
	nan := math.NaN()
	roc, err := RankROC(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 1}), map[string]interface{}{"timeperiod": 5, "lookback": 1})
	if err != nil {
		t.Fatal(err)
	}
	// Ranks: 5 tops [1..5] (100), then 1 is the bottom of [2 3 4 5 1] (0).
	expectSeries(t, "rank_roc", roc, []float64{nan, nan, nan, nan, nan, -100})

	p, err := BandPersistence(ohlcvFromClose([]float64{1, 2, 3, 4, 5, 6, 7, 3, 5}), map[string]interface{}{"timeperiod": 5, "pct": 20.0})
	if err != nil {
		t.Fatal(err)
	}
	// Three new highs in the top band, a drop to the bottom of its window, then the middle (rank 50).
	expectSeries(t, "band_persistence", p, []float64{nan, nan, nan, nan, 1, 2, 3, -1, 0})
}

func TestPctlDispersion(t *testing.T) {
	nan := math.NaN()
	got, err := PctlDispersion(ohlcvFromClose([]float64{1, 2, 3, 4, 5}), map[string]interface{}{"timeperiod": 5})
	if err != nil {
		t.Fatal(err)
	}
	// P90 4.6, P10 1.4, median 3: a width of 3.2 is 106.67% of it.
	expectSeries(t, "pctl_dispersion", got, []float64{nan, nan, nan, nan, 3.2 / 3 * 100})
	if _, err := PctlDispersion(ohlcvFromClose([]float64{1, 2, 3}), map[string]interface{}{"timeperiod": 4}); err == nil {
		t.Error("pctl_dispersion(4): want an error, as Charts draws nothing under 5 bars")
	}
}

// expectNear: as expectSeries, within tol (readings that go through logs and exponents).
func expectNear(t *testing.T, name string, got, want []float64, tol float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d values, want %d", name, len(got), len(want))
	}
	for i := range want {
		if math.IsNaN(want[i]) != math.IsNaN(got[i]) || (!math.IsNaN(want[i]) && math.Abs(got[i]-want[i]) > tol) {
			t.Errorf("%s[%d] = %v, want %v", name, i, got[i], want[i])
		}
	}
}

func geometric(n int, start, growth float64) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = start * math.Pow(growth, float64(i))
	}
	return out
}

func TestRegressionLines(t *testing.T) {
	nan := math.NaN()
	p := map[string]interface{}{"timeperiod": 10}
	// A steady 0.1% a bar: the log is a straight line, so the slope is 0.1% a bar a year at 252 bars, R² 1, on the line.
	up := ohlcvFromClose(geometric(12, 100, 1.001))
	yearly := (math.Pow(1.001, 252) - 1) * 100
	want := func(v float64) []float64 { return []float64{nan, nan, nan, nan, nan, nan, nan, nan, nan, v, v, v} }
	slope, _ := RegSlope(up, p)
	expectNear(t, "reg_slope", slope, want(yearly), 1e-9)
	r2, _ := RegR2(up, p)
	expectNear(t, "reg_r2", r2, want(1), 1e-9)
	resid, _ := RegResidual(up, p)
	expectNear(t, "reg_residual", resid, want(0), 1e-9)

	// A series that goes to 0 or below is read in its own units: 2 a bar is 504 a year.
	lin := ohlcvFromClose([]float64{-5, -3, -1, 1, 3, 5, 7, 9, 9, 13})
	slope, _ = RegSlope(lin, p)
	// The fit's slope isn't quite 2 a bar (bar 8 is off the line): about 504 a year, with the last bar above the line.
	resid, _ = RegResidual(lin, p)
	if !(resid[9] > 0) || math.IsNaN(slope[9]) || slope[9] < 400 || slope[9] > 600 {
		t.Errorf("signed series: slope %v (want about 504), residual %v (want above 0)", slope[9], resid[9])
	}
	if _, err := RegSlope(up, map[string]interface{}{"timeperiod": 9}); err == nil {
		t.Error("reg_slope(9): want an error, as Charts draws nothing under 10 bars")
	}
}

func TestHurstAndHalfLife(t *testing.T) {
	// A steady trend: every change over τ bars is τ times one bar's, so the spread grows as τ¹ and H = 1.
	h, err := Hurst(ohlcvFromClose(geometric(60, 50, 1.002)), map[string]interface{}{"timeperiod": 48})
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(h[59]-1) > 1e-6 || !math.IsNaN(h[46]) || math.IsNaN(h[47]) {
		t.Errorf("hurst on a steady trend: [46] %v, [47] %v, [59] %v; want none, then 1", h[46], h[47], h[59])
	}

	// log price = 0.9^t: each change is −0.1 × the gap to 0, so β = −0.1 and the half-life is ln 2 ÷ −ln 0.9.
	closes := make([]float64, 24)
	for i := range closes {
		closes[i] = math.Exp(math.Pow(0.9, float64(i)))
	}
	hl, err := HalfLife(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 20})
	if err != nil {
		t.Fatal(err)
	}
	if want := math.Ln2 / -math.Log(0.9); math.Abs(hl[23]-want) > 1e-6 || !math.IsNaN(hl[19]) || math.IsNaN(hl[20]) {
		t.Errorf("half_life: [19] %v, [20] %v, [23] %v; want none, then %v", hl[19], hl[20], hl[23], want)
	}
	// A trend that speeds up moves away from its mean (β > 0): no reading.
	for i := range closes {
		closes[i] = math.Exp(0.001 * float64(i*i))
	}
	hl, _ = HalfLife(ohlcvFromClose(closes), map[string]interface{}{"timeperiod": 20})
	if !math.IsNaN(hl[23]) {
		t.Errorf("half_life on a trend = %v, want no reading", hl[23])
	}
}

func TestAutocorr(t *testing.T) {
	nan := math.NaN()
	zigzag := ohlcvFromClose([]float64{100, 110, 100, 110, 100, 110, 100, 110})
	// Returns alternate ±ln 1.1: each is minus the one before (−1) and equal to the one two before (+1).
	got, err := Autocorr(zigzag, map[string]interface{}{"lag": 1, "timeperiod": 6})
	if err != nil {
		t.Fatal(err)
	}
	expectSeries(t, "autocorr lag 1", got, []float64{nan, nan, nan, nan, nan, nan, -1, -1})
	got, _ = Autocorr(zigzag, map[string]interface{}{"lag": 2, "timeperiod": 7})
	expectSeries(t, "autocorr lag 2", got, []float64{nan, nan, nan, nan, nan, nan, nan, 1})
	flat, _ := Autocorr(ohlcvFromClose([]float64{5, 5, 5, 5, 5, 5, 5}), map[string]interface{}{"lag": 1, "timeperiod": 6})
	expectSeries(t, "autocorr flat", flat, []float64{nan, nan, nan, nan, nan, nan, 0})
	if _, err := Autocorr(zigzag, map[string]interface{}{"lag": 2, "timeperiod": 6}); err == nil {
		t.Error("autocorr(2, 6): want an error, as Charts draws nothing with fewer than 5 pairs")
	}
	if _, err := Autocorr(zigzag, map[string]interface{}{"source": "volume"}); err == nil {
		t.Error("autocorr(source='volume'): want an error")
	}
	if a, b := jsRound4(0.123456), jsRound4(-0.123456); a != 0.1235 || b != -0.1235 {
		t.Errorf("jsRound4: %v, %v", a, b)
	}

	// Charts' RSI is the engine's RSI (Wilder's), written Charts' way.
	d := randomOHLCV(300, 11)
	engine, _ := RSI(d, map[string]interface{}{"timeperiod": 14})
	charts := chartsRSI(d.Close, 14)
	for i := range engine {
		if math.IsNaN(engine[i]) != math.IsNaN(charts[i]) || (!math.IsNaN(engine[i]) && math.Abs(engine[i]-charts[i]) > 1e-9) {
			t.Fatalf("chartsRSI[%d] = %v, the engine's RSI %v", i, charts[i], engine[i])
		}
	}
	for _, src := range []string{"rsi", "rsi_change"} {
		out, err := Autocorr(d, map[string]interface{}{"source": src})
		if err != nil || math.IsNaN(out[299]) || math.Abs(out[299]) > 1 {
			t.Errorf("autocorr(source=%s): %v, last %v", src, err, out[299])
		}
	}
}

func TestTrendTemplate(t *testing.T) {
	// A steady rise: every criterion holds once a year of bars is in; a steady fall: none.
	up := &OHLCV{Close: geometric(400, 50, 1.002)}
	got, err := TrendTemplate(up, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i, v := range got {
		if i < 251 && !math.IsNaN(v) {
			t.Fatalf("trend_template on bar %d = %v, before its year", i, v)
		}
		if i >= 251 && v != 7 {
			t.Fatalf("trend_template on a steady rise, bar %d = %v, want 7", i, v)
		}
	}
	down, _ := TrendTemplate(&OHLCV{Close: geometric(400, 50, 0.998)}, nil)
	if down[399] != 0 {
		t.Errorf("trend_template on a steady fall = %v, want 0", down[399])
	}
	// A rise of 0.1% a bar: 28.5% over the year, short of 30% above the low (C6); 25% lets it through.
	slow := &OHLCV{Close: geometric(400, 50, 1.001)}
	if v, _ := TrendTemplate(slow, nil); v[399] != 6 {
		t.Errorf("trend_template on a slow rise = %v, want 6 (not 30%% above the low)", v[399])
	}
	if v, _ := TrendTemplate(slow, map[string]interface{}{"above_low": 25}); v[399] != 7 {
		t.Errorf("trend_template(above_low=25) on a slow rise = %v, want 7", v[399])
	}
	// The 52-week high and low come from the highs and lows: a high 40% above the close fails C7 (within 25%).
	spiky := &OHLCV{Close: geometric(400, 50, 1.002), High: geometric(400, 50, 1.002), Low: geometric(400, 50, 1.002)}
	spiky.High = append([]float64(nil), spiky.High...)
	spiky.High[300] = spiky.Close[399] * 1.4
	if v, _ := TrendTemplate(spiky, nil); v[399] != 6 {
		t.Errorf("trend_template with a spike high = %v, want 6", v[399])
	}
	// The weekly frame reads 10/30/40 and 52 bars; three months of slope push the daily start to bar 262.
	wk, _ := TrendTemplate(&OHLCV{Close: geometric(100, 50, 1.01)}, map[string]interface{}{"frame": "weekly"})
	if !math.IsNaN(wk[50]) || wk[51] != 7 {
		t.Errorf("weekly trend_template bars 50, 51 = %v, %v, want NaN, 7", wk[50], wk[51])
	}
	m3, _ := TrendTemplate(up, map[string]interface{}{"slope_months": 3})
	if !math.IsNaN(m3[261]) || m3[262] != 7 {
		t.Errorf("trend_template(slope_months=3) bars 261, 262 = %v, %v, want NaN, 7", m3[261], m3[262])
	}
	if n := TrendTemplateBars(map[string]interface{}{"slope_months": 3}); n != 263 {
		t.Errorf("TrendTemplateBars(slope_months=3) = %d, want 263", n)
	}
	for _, bad := range []map[string]interface{}{{"frame": "hourly"}, {"within_high": 0}, {"above_low": -1}} {
		if _, err := TrendTemplate(up, bad); err == nil {
			t.Errorf("trend_template(%v): no error", bad)
		}
	}
}

func TestFracDiff(t *testing.T) {
	// d = 1 is the log return.
	c := geometric(60, 10, 1.01)
	got, err := FracDiff(&OHLCV{Close: c}, map[string]interface{}{"d": 1.0})
	if err != nil {
		t.Fatal(err)
	}
	want := make([]float64, 60)
	for i := range want {
		want[i] = math.NaN()
		if i > 0 {
			want[i] = math.Log(1.01)
		}
	}
	expectNear(t, "frac_diff(1)", got, want, 1e-12)
	// The weights' width: 282 at 0.4, 503 at 0.1.
	if n := FracDiffBars(nil); n != 282 {
		t.Errorf("FracDiffBars(0.4) = %d, want 282", n)
	}
	if n := FracDiffBars(map[string]interface{}{"d": 0.1}); n != 503 {
		t.Errorf("FracDiffBars(0.1) = %d, want 503", n)
	}
	long, _ := FracDiff(&OHLCV{Close: geometric(300, 10, 1.001)}, nil)
	if !math.IsNaN(long[280]) || math.IsNaN(long[281]) {
		t.Errorf("frac_diff(0.4) on 300 bars: bars 280, 281 = %v, %v, want NaN then a reading", long[280], long[281])
	}
	// On fewer bars than the width, as Charts: the last bar only, from the weights there are bars for.
	x := geometric(100, 10, 1.003)
	short, _ := FracDiff(&OHLCV{Close: x}, nil)
	w := fracDiffWeights(0.4, 100)
	dot := 0.0
	for j, wj := range w {
		dot += wj * math.Log(x[99-j])
	}
	for i, v := range short {
		if i < 99 && !math.IsNaN(v) {
			t.Fatalf("frac_diff on 100 bars has a reading on bar %d", i)
		}
	}
	if math.Abs(short[99]-dot) > 1e-12 {
		t.Errorf("frac_diff on 100 bars, last bar = %v, want %v", short[99], dot)
	}
	if few, _ := FracDiff(&OHLCV{Close: geometric(19, 10, 1.01)}, map[string]interface{}{"d": 1.0}); !math.IsNaN(few[18]) {
		t.Errorf("frac_diff on 19 bars = %v, want no reading", few[18])
	}
	for _, d := range []float64{0, -0.2, 1.5} {
		if _, err := FracDiff(&OHLCV{Close: c}, map[string]interface{}{"d": d}); err == nil {
			t.Errorf("frac_diff(d=%v): no error", d)
		}
	}
}
