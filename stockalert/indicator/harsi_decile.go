package indicator

import (
	"fmt"
	"math"
	"sort"
	"time"

	periodrule "stockalert/calendar/periods" // the one period rule (window_test.go has a periods of its own)
)

// HARSI MTF's own-history deciles: Charts' HARSI MTF Deciles (reit-viz client/src/lib/harsiDeciles.ts
// harsiCellSeries, its "Own history" mode), number for number (indicator-gaps-plan.md step 5).
//
// Each bar's HARSI RSI (Charts' HARSI at its MTF settings: harsi_charts_rsi, read as 0 to 100) is ranked against every
// value the series has had up to and including that bar, ties counted half: the decile drawn is 1 (the lowest tenth)
// to 10 (harsi_decile, Charts' daily line). No reading until min_history values have been seen. harsi_week_decile
// (its weekly line) ranks the last completed week's RSI instead (the weeks of the bars, by the one period rule:
// calendar/periods WeeklyBars), each bar reading the week before its own, so a week's value counts once on each of the
// next week's bars, as Charts ranks it; on bars that are already weekly or longer it is harsi_decile. It needs the
// bars' dates.
//
// The rank carries every value since the first bar, so an alert loads every stored bar (start.go), and Charts draws
// each name from its first stored bar.
//
// Params: timeperiod (7: the HARSI RSI's length), min_history (252).

// harsiMTFRsi is Charts' HARSI RSI at HARSI MTF's settings, 0 to 100 (rawRsi of harsiCompute's rsi), on the bars
// Charts' door builds from closes, highs and lows (engine/charts.ts everyBar: the open is the close, a missing high or
// low is the close), with E1 as the harsi_charts record has it: no reading once those bars haven't moved for
// timeperiod + 1 bars, so a frozen price never enters the rank. Nothing at all on fewer bars than its longest length
// (14, the candle and stochastic lengths it leaves at their defaults) and two.
func harsiMTFRsi(data *OHLCV, period int) []float64 {
	n := data.Len()
	if n < max(14, period)+2 {
		return NaN(n)
	}
	c := data.Close
	h, l := make([]float64, n), make([]float64, n)
	for i := range c {
		h[i], l[i] = data.High[i], data.Low[i]
		if math.IsNaN(h[i]) || math.IsInf(h[i], 0) {
			h[i] = c[i]
		}
		if math.IsNaN(l[i]) || math.IsInf(l[i], 0) {
			l[i] = c[i]
		}
	}
	bars := &OHLCV{Open: c, High: h, Low: l, Close: c, Volume: make([]float64, n)}
	out := chartsHARSI(bars, period, 1, 80, false)
	run, window := frozenRun(frozenOHLC, bars, nil), max(period+1, 2)
	for i, x := range out {
		if run[i] >= window {
			out[i] = math.NaN()
			continue
		}
		out[i] = x*(50/80.0) + 50
	}
	return out
}

// ownHistoryDeciles is the own-history rank, plus one (Charts draws the decile as 1 to 10; own_deciles below gives it
// as 0 to 9, the way the door's ownHistoryDeciles, once harsiDeciles.ts' own, always gave it): the decile
// of v[i] among the finite values of v[0..i], ties counted half, none until minHistory values have been seen.
func ownHistoryDeciles(v []float64, minHistory int) []float64 {
	var vals []float64
	for _, x := range v {
		if !math.IsNaN(x) && !math.IsInf(x, 0) {
			vals = append(vals, x)
		}
	}
	sort.Float64s(vals)
	sorted := vals[:0]
	for i, x := range vals {
		if i == 0 || x != vals[i-1] {
			sorted = append(sorted, x)
		}
	}
	m := len(sorted)
	tree := make([]int, m+1)
	add := func(r int) {
		for ; r <= m; r += r & -r {
			tree[r]++
		}
	}
	prefix := func(r int) int {
		s := 0
		for ; r > 0; r -= r & -r {
			s += tree[r]
		}
		return s
	}
	out := NaN(len(v))
	count := 0
	for i, x := range v {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			continue
		}
		r := sort.SearchFloat64s(sorted, x) + 1
		add(r)
		count++
		if count < minHistory {
			continue
		}
		below, atOrBelow := prefix(r-1), prefix(r)
		pct := (float64(below) + float64(atOrBelow-below)/2) / float64(count)
		out[i] = math.Max(0, math.Min(9, math.Floor(pct*10))) + 1
	}
	return out
}

// completedWeeksRsi is the weekly frame's series on the bars: each bar the HARSI RSI of the week before its own.
// OwnDeciles: each value's own-history decile (the door's ownHistoryDeciles), 0 (the lowest tenth) to 9: its
// rank among every value the line has had up to and including it, ties counted half, none until min_history values
// have been seen. The line is the bars' close; a missing value is skipped. Charts' HARSI MTF and the research pages'
// HARSI deciles rank with it, through the door (reit-viz lib/engine/charts.ts); harsi_decile is it on the HARSI RSI,
// plus one. A record function, one row a bar: the decile. Params: min_history (252).
func OwnDeciles(data *OHLCV, params map[string]interface{}, _ []float64) ([]float64, int, error) {
	d := ownHistoryDeciles(data.Close, paramInt(params, "min_history", 252))
	for i := range d {
		d[i]-- // NaN stays NaN
	}
	rows, width := barRows(d)
	return rows, width, nil
}

func completedWeeksRsi(data *OHLCV, period int) ([]float64, error) {
	n := data.Len()
	dates := data.DateStrings()
	if dates == nil {
		return nil, fmt.Errorf("harsi_week_decile needs the bars' dates")
	}
	days := make([]periodrule.DayBar, n)
	weekOf := make([]int, n)
	key, k := "", -1
	for i := 0; i < n; i++ {
		date := dates[i]
		if len(date) > 10 {
			date = date[:10]
		}
		d, err := time.Parse("2006-01-02", date)
		if err != nil {
			return nil, fmt.Errorf("harsi_week_decile: bar %d has no date (%q)", i, dates[i])
		}
		if i > 0 && date <= days[i-1].Date {
			// Charts draws HARSI MTF on daily bars: two bars on a day are intraday (their day isn't their UTC date).
			return nil, fmt.Errorf("harsi_week_decile reads daily, weekly or monthly bars: bar %d is dated %s after %s", i, date, days[i-1].Date)
		}
		if w := periodrule.WeekEndingFriday(d).Format("2006-01-02"); w != key {
			key, k = w, k+1
		}
		weekOf[i] = k
		days[i] = periodrule.DayBar{Date: date, Open: data.Open[i], High: data.High[i], Low: data.Low[i], Close: data.Close[i]}
	}
	weeks := periodrule.WeeklyBars(days)
	if len(weeks) != k+1 {
		return nil, fmt.Errorf("harsi_week_decile: %d weeks for %d week keys", len(weeks), k+1)
	}
	wk := &OHLCV{Open: make([]float64, len(weeks)), High: make([]float64, len(weeks)), Low: make([]float64, len(weeks)),
		Close: make([]float64, len(weeks)), Volume: make([]float64, len(weeks))}
	for j, w := range weeks {
		wk.Open[j], wk.High[j], wk.Low[j], wk.Close[j] = w.Open, w.High, w.Low, w.Close
	}
	rsi := harsiMTFRsi(wk, period)
	if len(weeks) == n {
		return rsi, nil // one bar a week already: each is complete when it prints
	}
	out := NaN(n)
	for i := range out {
		if j := weekOf[i] - 1; j >= 0 {
			out[i] = rsi[j]
		}
	}
	return out, nil
}

func harsiDecileSettings(name string, params map[string]interface{}) (period, minHistory int, err error) {
	period = paramInt(params, "timeperiod", 7)
	if period < 2 {
		return 0, 0, fmt.Errorf("%s timeperiod must be at least 2, got %d", name, period)
	}
	return period, max(1, int(jsRound(paramFloat(params, "min_history", 252)))), nil
}

// HARSIDecile is HARSI MTF's own-history daily decile, 1 to 10.
func HARSIDecile(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, minHistory, err := harsiDecileSettings("harsi_decile", params)
	if err != nil {
		return nil, err
	}
	return ownHistoryDeciles(harsiMTFRsi(data, period), minHistory), nil
}

// HARSIWeekDecile is HARSI MTF's own-history weekly decile, 1 to 10: the last completed week's.
func HARSIWeekDecile(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period, minHistory, err := harsiDecileSettings("harsi_week_decile", params)
	if err != nil {
		return nil, err
	}
	rsi, err := completedWeeksRsi(data, period)
	if err != nil {
		return nil, err
	}
	return ownHistoryDeciles(rsi, minHistory), nil
}
