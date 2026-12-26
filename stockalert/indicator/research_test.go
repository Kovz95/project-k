package indicator

import (
	"fmt"
	"math"
	"testing"
)

// researchBars: n wavy daily bars, five to a week, with volume.
func researchBars(n int) *OHLCV {
	d := &OHLCV{}
	p := 40.0
	for i := 0; i < n; i++ {
		o := p
		p *= 1 + 0.018*math.Sin(float64(i)/5) + 0.011*math.Cos(float64(i)/13) + 0.004*math.Sin(float64(i)*1.7)
		d.Open = append(d.Open, o)
		d.High = append(d.High, math.Max(o, p)*(1+0.006*(1+math.Sin(float64(i)*0.9))))
		d.Low = append(d.Low, math.Min(o, p)*(1-0.006*(1+math.Cos(float64(i)*1.3))))
		d.Close = append(d.Close, p)
		d.Volume = append(d.Volume, 4000+1500*math.Sin(float64(i)/3))
	}
	return d
}

// column k of rows of width w.
func column(rows []float64, w, k int) []float64 {
	out := make([]float64, len(rows)/w)
	for i := range out {
		out[i] = rows[i*w+k]
	}
	return out
}

func sameBits(t *testing.T, what string, got, want []float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d values, want %d", what, len(got), len(want))
	}
	for i := range got {
		if math.Float64bits(got[i]) != math.Float64bits(want[i]) && !(math.IsNaN(got[i]) && math.IsNaN(want[i])) {
			t.Fatalf("%s: bar %d is %v, want %v", what, i, got[i], want[i])
		}
	}
}

func TestResearchRecordsAreListed(t *testing.T) {
	data := researchBars(300)
	week := make([]float64, 300)
	for i := range week {
		week[i] = float64(i / 5)
	}
	for _, name := range []string{"harsi_charts_candles", "harsi_charts_rsi_live", "line_ha_colors", "tva", "ma_slope_series", "trend_template_parts"} {
		params := map[string]interface{}{}
		if name == "trend_template_parts" {
			params["frame"] = "weekly"
		}
		rows, width, err := Records(name, data, params, week)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if width == 0 || len(rows) != width*300 {
			t.Fatalf("%s: %d values of width %d for 300 bars", name, len(rows), width)
		}
	}
}

// The candles are the ones HARSI's %K reads: the same high, low and close, each smoothed alike.
func TestHARSIChartsCandles(t *testing.T) {
	data := researchBars(400)
	for _, cs := range []int{1, 3} {
		rows, w, err := HARSIChartsCandles(data, map[string]interface{}{"candle_smoothing": cs}, nil)
		if err != nil || w != 4 {
			t.Fatalf("candle_smoothing %d: width %d, %v", cs, w, err)
		}
		// By hand: the bar's own open is the previous close.
		o, c := column(rows, 4, 0), column(rows, 4, 3)
		if cs == 1 {
			i := 10
			want := (data.Close[i-1] + data.High[i] + data.Low[i] + data.Close[i]) / 4
			if c[i] != want {
				t.Fatalf("close at %d: %v, want %v", i, c[i], want)
			}
			if o[0] != data.Close[0] || o[i] != (o[i-1]+c[i-1])/2 {
				t.Fatalf("open: %v, %v", o[0], o[i])
			}
		}
		// The open is smoothed too, from the first bar.
		if cs > 1 && (math.IsNaN(o[0]) || o[1] == (o[0]+c[0])/2) {
			t.Fatalf("candle_smoothing %d: the open isn't smoothed (%v, %v)", cs, o[0], o[1])
		}
		for i := range c {
			if column(rows, 4, 1)[i] < math.Max(o[i], c[i])-1e-9 && cs == 1 {
				t.Fatalf("high under the body at %d", i)
			}
		}
	}
}

func TestLineHAColorsIsHARSIColors(t *testing.T) {
	data := researchBars(300)
	line := chartsHARSI(data, 14, 1, 80, false)
	rows, _, _ := LineHAColors(&OHLCV{Open: line, High: line, Low: line, Close: line, Volume: make([]float64, len(line))}, nil, nil)
	colors, _ := HARSIChartsColor(data, map[string]interface{}{"timeperiod": 14})
	sameBits(t, "colours", rows, colors)
}

// weekly: the bars' periods, five bars a period, and the periods' own bars (last close, highest high, lowest low).
func weekly(data *OHLCV, per int) (extra []float64, w *OHLCV) {
	n := data.Len()
	extra = make([]float64, n)
	w = &OHLCV{}
	for i := 0; i < n; i++ {
		extra[i] = float64(i / per)
		if i%per == 0 {
			w.Close, w.High, w.Low = append(w.Close, data.Close[i]), append(w.High, data.High[i]), append(w.Low, data.Low[i])
			continue
		}
		k := len(w.Close) - 1
		w.Close[k] = data.Close[i]
		w.High[k] = math.Max(w.High[k], data.High[i])
		w.Low[k] = math.Min(w.Low[k], data.Low[i])
	}
	w.Open = append([]float64(nil), w.Close...)
	w.Volume = make([]float64, len(w.Close))
	return extra, w
}

// On a period's last bar the live RSI is the period's own: Charts' HARSI RSI on the periods' bars.
func TestHARSIChartsRsiLiveEndsOnThePeriodsRSI(t *testing.T) {
	data := researchBars(700)
	extra, w := weekly(data, 5)
	for _, p := range []int{7, 14} {
		rows, _, err := HARSIChartsRsiLive(data, map[string]interface{}{"timeperiod": p}, extra)
		if err != nil {
			t.Fatal(err)
		}
		// Unscaled (scale 50 is the RSI less 50) and unsmoothed, as the live reading.
		want := chartsHARSI(w, p, 1, 50, false)
		seen := 0
		for i := 4; i < len(rows); i += 5 {
			k := i / 5
			if math.IsNaN(want[k]) {
				if !math.IsNaN(rows[i]) && k > p {
					t.Fatalf("p %d: a reading at bar %d (period %d) where the periods' RSI has none", p, i, k)
				}
				continue
			}
			if k == p {
				if !math.IsNaN(rows[i]) {
					t.Fatalf("p %d: a reading on the seed period", p)
				}
				continue
			}
			if math.Abs(rows[i]-(want[k]+50)) > 1e-9 {
				t.Fatalf("p %d: bar %d (period %d) is %v, want %v", p, i, k, rows[i], want[k]+50)
			}
			seen++
		}
		if seen < 100 {
			t.Fatalf("p %d: only %d periods compared", p, seen)
		}
		// Inside a period it moves with the bar.
		if rows[702-5*3] == rows[702-5*3+1] {
			t.Fatalf("p %d: the live reading didn't move inside a period", p)
		}
	}
}

// E1: the period so far and the timeperiod before it alike, no reading; one bar later it moves, a reading.
func TestHARSIChartsRsiLiveFrozen(t *testing.T) {
	data := frozenBars(300, 200, 1000)
	extra, w := weekly(data, 5)
	rows, _, err := HARSIChartsRsiLive(data, map[string]interface{}{"timeperiod": 14}, extra)
	if err != nil {
		t.Fatal(err)
	}
	reg := NewDefaultRegistry()
	fn, _ := reg.Get("harsi_charts_rsi")
	want, _ := fn(w, map[string]interface{}{"timeperiod": 14, "scale": 50})
	// From the period after the seed: the live reading steps on from the period before's state, which the seed
	// period's own RSI has none of (as the TypeScript).
	for k := 15; k < len(w.Close); k++ {
		i := 5*k + 4
		if i >= len(rows) {
			break
		}
		if math.IsNaN(want[k]) != math.IsNaN(rows[i]) {
			t.Fatalf("period %d: live %v, the periods' RSI %v", k, rows[i], want[k])
		}
	}
	if !math.IsNaN(rows[499]) || math.IsNaN(rows[300+5*3]) {
		t.Fatalf("frozen: %v at the end, %v three periods in", rows[499], rows[315])
	}
}

func TestHARSIChartsRsiLiveNeedsPeriods(t *testing.T) {
	if _, _, err := HARSIChartsRsiLive(researchBars(20), nil, nil); err == nil {
		t.Fatal("no periods: want an error")
	}
}

func TestTVA(t *testing.T) {
	data := researchBars(300)
	rows, w, err := TVA(data, map[string]interface{}{"length": 15, "smo": 3, "mult": 5}, nil)
	if err != nil || w != 6 {
		t.Fatalf("width %d, %v", w, err)
	}
	raw, os, up, lo := column(rows, 6, 0), column(rows, 6, 1), column(rows, 6, 2), column(rows, 6, 3)
	// By hand at one bar.
	i := 40
	var vs, vps, s float64
	for k := i - 14; k <= i; k++ {
		vps += data.Close[k] * data.Volume[k]
		vs += data.Volume[k]
		s += data.Close[k]
	}
	if want := vps/vs - s/15; raw[i] != want {
		t.Fatalf("raw at %d: %v, want %v", i, raw[i], want)
	}
	if !math.IsNaN(raw[13]) || math.IsNaN(raw[14]) || !math.IsNaN(up[27]) || math.IsNaN(up[28]) {
		t.Fatal("warm-up: the line from bar 14, the envelopes from 28")
	}
	if os[14] != raw[14] || math.Abs(os[15]-(raw[15]*0.5+raw[14]*0.5)) > 1e-15 {
		t.Fatalf("EMA: %v %v", os[14], os[15])
	}
	if math.Abs((up[100]+lo[100])/2-raw[100]) > 1e-12 {
		t.Fatal("envelopes not either side of the line")
	}
	// No volume: the two averages are one, the line 0.
	flat := researchBars(60)
	flat.Volume = make([]float64, 60)
	rows, _, _ = TVA(flat, nil, nil)
	if column(rows, 6, 0)[30] != 0 {
		t.Fatalf("no volume: %v", column(rows, 6, 0)[30])
	}
	// A negative volume blanks its windows; the EMA starts again after them.
	data.Volume[100] = -1
	rows, _, _ = TVA(data, nil, nil)
	raw, os = column(rows, 6, 0), column(rows, 6, 1)
	if !math.IsNaN(raw[100]) || !math.IsNaN(raw[114]) || math.IsNaN(raw[115]) || os[115] != raw[115] {
		t.Fatalf("gap: %v %v %v %v", raw[100], raw[114], raw[115], os[115])
	}
	if _, _, err := TVA(data, map[string]interface{}{"length": 0}, nil); err == nil {
		t.Fatal("length 0: want an error")
	}
}

// One call gives what the nine ma_slope_curve_* functions give.
func TestMASlopeSeriesIsMaSlopeCurve(t *testing.T) {
	data := researchBars(600)
	for _, params := range []map[string]interface{}{
		{},
		{"ma_type": "SMA", "period": 20, "slope_lookback": 5, "trend_filter": "counter"},
		{"ma_type": "HMA", "period": 30, "measure": "regress", "threshold_mode": "tstat", "normalization": "atr"},
		{"ma_type": "EMA", "period": 10, "measure": "kalman", "confirm_bars": 2, "min_bars_between": 0, "trend_filter": "with"},
		{"period": 50, "detect_curvature": false, "threshold_k": 0},
	} {
		rows, w, err := MASlopeSeries(data, params, nil)
		if err != nil || w != 4 {
			t.Fatalf("%v: width %d, %v", params, w, err)
		}
		for k, fn := range []IndicatorFunc{MaSlopeCurveMA, MaSlopeCurveSlope, MaSlopeCurveCurve} {
			want, _ := fn(data, params)
			sameBits(t, "column", column(rows, 4, k), want)
		}
		flags := column(rows, 4, 3)
		for bit, fn := range map[int]IndicatorFunc{maSlopeTurnUp: MaSlopeCurveTurnUp, maSlopeTurnDown: MaSlopeCurveTurnDn, maSlopeBendUp: MaSlopeCurveBendUp, maSlopeBendDown: MaSlopeCurveBendDn} {
			want, _ := fn(data, params)
			for i, f := range flags {
				if (int(f)&bit != 0) != (want[i] == 1) {
					t.Fatalf("%v: flag %d at bar %d is %v, the pulse %v", params, bit, i, f, want[i])
				}
			}
		}
	}
	if _, _, err := MASlopeSeries(data, map[string]interface{}{"ma_type": "NOPE"}, nil); err == nil {
		t.Fatal("an unknown MA: want an error")
	}
}

// trend_template counts its criteria from these numbers.
func TestTrendTemplatePartsCountTheTemplate(t *testing.T) {
	data := researchBars(900)
	for _, frame := range []string{"daily", "weekly", "monthly"} {
		params := map[string]interface{}{"frame": frame}
		rows, w, err := TrendTemplateParts(data, params, nil)
		if err != nil || w != 5 {
			t.Fatalf("%s: width %d, %v", frame, w, err)
		}
		count, _ := TrendTemplate(data, params)
		_, f, _ := TrendTemplateFrame(params)
		fast, mid, slow, low52, high52 := column(rows, 5, 0), column(rows, 5, 1), column(rows, 5, 2), column(rows, 5, 3), column(rows, 5, 4)
		seen := 0
		for i := range count {
			if i+1 < f.year && (!math.IsNaN(low52[i]) || !math.IsNaN(high52[i])) {
				t.Fatalf("%s: a 52-week range at bar %d", frame, i)
			}
			if math.IsNaN(count[i]) {
				continue
			}
			c, step := data.Close[i], f.month
			pass := 0
			for _, ok := range []bool{c > mid[i] && c > slow[i], mid[i] > slow[i], slow[i] > slow[i-step], fast[i] > mid[i] && fast[i] > slow[i], c > fast[i], c >= low52[i]*1.3, c >= high52[i]*0.75} {
				if ok {
					pass++
				}
			}
			if float64(pass) != count[i] {
				t.Fatalf("%s: bar %d counts %d from the parts, trend_template %v", frame, i, pass, count[i])
			}
			seen++
		}
		if seen == 0 {
			t.Fatalf("%s: nothing compared", frame)
		}
	}
	// Without a high on every bar, the closes.
	data.High[5] = math.NaN()
	rows, _, _ := TrendTemplateParts(data, map[string]interface{}{"frame": "weekly"}, nil)
	sameBits(t, "the year's high from the closes", column(rows, 5, 4)[51:], slidingMax(data.Close, 52)[51:])
}

// MA Slope's HMA, LSMA and SLSMA are the price wherever their window holds one price, so a frozen price has a slope of
// exactly 0 and no turn; every other bar keeps the running sums' own value.
func TestMASlopeFrozenAverageIsThePrice(t *testing.T) {
	data := frozenBars(300, 120, 1000) // moving to bar 300, then one price to the end
	for _, ty := range []string{"HMA", "LSMA", "SLSMA"} {
		p := 20
		raw := fMa(data.Close, ty, p)
		ma := maByTypeEngine(data.Close, data.High, data.Low, p, ty)
		window := map[string]int{"HMA": hmaLookback(p) + 1, "LSMA": p, "SLSMA": 2*p - 1}[ty]
		snapped := 0
		for i := range ma {
			frozen := i >= 299+window-1 // bar 299's close is already the frozen price
			switch {
			case frozen && math.IsNaN(ma[i]) == false:
				if ma[i] != data.Close[i] {
					t.Fatalf("%s bar %d: %v on a frozen price %v", ty, i, ma[i], data.Close[i])
				}
				snapped++
			case !frozen && !math.IsNaN(ma[i]) && ma[i] != raw[i]:
				t.Fatalf("%s bar %d: %v, the running sums give %v", ty, i, ma[i], raw[i])
			}
		}
		if snapped < 50 {
			t.Fatalf("%s: only %d frozen bars", ty, snapped)
		}
		rows, width, err := MASlopeSeries(data, map[string]interface{}{"period": p, "ma_type": ty, "threshold_mode": "tstat", "slope_lookback": 5}, nil)
		if err != nil {
			t.Fatal(err)
		}
		for i := 300 + window + 10; i < len(data.Close); i++ {
			if s := rows[i*width+1]; s != 0 {
				t.Fatalf("%s bar %d: slope %v on a frozen price", ty, i, s)
			}
			if f := rows[i*width+3]; f != 0 {
				t.Fatalf("%s bar %d: a turn (%v) on a frozen price", ty, i, f)
			}
		}
	}
}

// harsi_charts is the registry's three HARSI lines and the candles, bit for bit, E1 included.
func TestHARSIChartsIsTheRegistrys(t *testing.T) {
	r := NewDefaultRegistry()
	for _, data := range []*OHLCV{researchBars(700), frozenBars(300, 120, 1000)} {
		for _, p := range []map[string]interface{}{
			{},
			{"timeperiod": 7, "candle_smoothing": 3, "stoch_length": 10, "smooth_k": 2, "smooth_d": 4, "scale": 50.0},
			{"timeperiod": 21, "rsi_type": "simple", "stoch_length": 5},
		} {
			rows, width, err := HARSICharts(data, p, nil)
			if err != nil || width != 7 {
				t.Fatalf("%v: width %d, %v", p, width, err)
			}
			candles, _, _ := HARSIChartsCandles(data, p, nil)
			for c, name := range []string{"harsi_charts_rsi", "harsi_charts_k", "harsi_charts_d"} {
				f, _ := r.Get(name)
				want, err := f(data, p)
				if err != nil {
					t.Fatal(err)
				}
				sameBits(t, fmt.Sprintf("%s %v", name, p), column(rows, width, c), want)
			}
			for c := 0; c < 4; c++ {
				sameBits(t, fmt.Sprintf("candle %d %v", c, p), column(rows, width, 3+c), column(candles, 4, c))
			}
		}
	}
}
