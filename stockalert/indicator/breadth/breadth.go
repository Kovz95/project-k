// Package breadth counts, per session, the share of a group's members whose
// close is above their moving averages (reit-viz/docs/breadth-plan.md): "60%
// of Apartment Equity REITs are above their 60-day", "55% of Equity REITs are
// above both their 50-day and 200-day".
//
// The moving averages are the alerts' own (indicator.SMA, EMA, WMAIndicator,
// HMA), so a 200-day here is the 200-day an alert reads. A close equal to its
// average counts as above.
//
// Groups span exchanges with different calendars. A member's bar stands for
// the days after it until its next bar, for at most StaleDays calendar days,
// and the group gets a point on every day any member has a bar.
package breadth

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"stockalert/indicator"
)

// MaxPeriod is the longest moving average accepted.
const MaxPeriod = 250

// StaleDays is how many calendar days a member's bar stands for when no newer
// bar follows (a halted or delisted name drops out after a week).
const StaleDays = 7

// MATypes are the accepted moving-average kinds.
var MATypes = []string{"sma", "ema", "wma", "hma"}

// Series is one ticker's daily closes, oldest first. Days are civil dates as
// days since 1970-01-01.
type Series struct {
	Days  []int32
	Close []float64
}

// Spec says which moving averages a member is tested against.
type Spec struct {
	MAType  string // sma | ema | wma | hma
	Periods []int  // one or two, each 2..MaxPeriod
	// Any: with two periods, above either counts as above. Default: above every one.
	Any bool
}

// Validate normalises MAType and checks the periods.
func (s *Spec) Validate() error {
	s.MAType = strings.ToLower(strings.TrimSpace(s.MAType))
	if s.MAType == "" {
		s.MAType = "sma"
	}
	known := false
	for _, t := range MATypes {
		known = known || t == s.MAType
	}
	if !known {
		return fmt.Errorf("moving average %q: use one of %s", s.MAType, strings.Join(MATypes, ", "))
	}
	if len(s.Periods) < 1 || len(s.Periods) > 2 {
		return fmt.Errorf("give one or two periods, not %d", len(s.Periods))
	}
	for _, p := range s.Periods {
		if p < 2 || p > MaxPeriod {
			return fmt.Errorf("period %d: use 2 to %d bars", p, MaxPeriod)
		}
	}
	if len(s.Periods) == 2 && s.Periods[0] == s.Periods[1] {
		return fmt.Errorf("the two periods are both %d", s.Periods[0])
	}
	return nil
}

// MAs returns one moving average per period, aligned with s.Close; NaN until a
// period has enough bars.
func MAs(s Series, spec Spec) ([][]float64, error) {
	out := make([][]float64, len(spec.Periods))
	for k, p := range spec.Periods {
		if len(s.Close) < p {
			out[k] = nanSlice(len(s.Close))
			continue
		}
		data := &indicator.OHLCV{Close: s.Close}
		params := map[string]interface{}{"timeperiod": p}
		var v []float64
		var err error
		switch spec.MAType {
		case "ema":
			v, err = indicator.EMA(data, params)
		case "wma":
			v, err = indicator.WMAIndicator(data, params)
		case "hma":
			v, err = indicator.HMA(data, params)
		default:
			v, err = indicator.SMA(data, params)
		}
		if err != nil {
			return nil, err
		}
		// talib leaves the first p-1 values at zero; the warmup fill only
		// catches the leading run, so blank the whole warmup explicitly.
		for i := 0; i < p-1 && i < len(v); i++ {
			v[i] = math.NaN()
		}
		out[k] = v
	}
	return out, nil
}

// State is a member on one bar: Valid once every moving average exists, and
// bit k of Mask set when the close is at or above average k.
type State struct {
	Valid bool
	Mask  uint8
}

// States tests every bar of s against its moving averages.
func States(s Series, mas [][]float64) []State {
	out := make([]State, len(s.Close))
	for i, c := range s.Close {
		st := State{Valid: true}
		for k := range mas {
			m := mas[k][i]
			if math.IsNaN(m) || math.IsNaN(c) {
				st.Valid = false
				break
			}
			if c >= m {
				st.Mask |= 1 << k
			}
		}
		out[i] = st
	}
	return out
}

// Point is the group on one day.
type Point struct {
	Day      int32
	WithData int
	// Above by the spec's rule (every average, or any with Spec.Any).
	Above int
	// Below every average.
	Below     int
	AboveEach []int
}

// Member is a group member ready to count: its days and its state on each.
type Member struct {
	Days   []int32
	States []State
}

// History returns the group's point on every day up to endDay (0: no limit)
// on which any member has a bar.
func History(members []Member, nPeriods int, anyAbove bool, endDay int32) []Point {
	lo, hi := int32(math.MaxInt32), int32(math.MinInt32)
	for _, m := range members {
		if len(m.Days) == 0 {
			continue
		}
		lo = min(lo, m.Days[0])
		hi = max(hi, m.Days[len(m.Days)-1])
	}
	if lo > hi {
		return nil
	}
	if endDay > 0 {
		hi = min(hi, endDay)
		if hi < lo {
			return nil
		}
	}
	n := int(hi-lo) + 1
	full := uint8(1<<nPeriods) - 1
	// Difference arrays over the days lo..hi: a member adds 1 from its bar's
	// day until the day before its next bar (at most StaleDays days).
	withData := make([]int32, n+1)
	above := make([]int32, n+1)
	below := make([]int32, n+1)
	each := make([][]int32, nPeriods)
	for k := range each {
		each[k] = make([]int32, n+1)
	}
	hasBar := make([]bool, n)
	add := func(arr []int32, from, to int) {
		arr[from]++
		arr[to+1]--
	}
	for _, m := range members {
		for i, d := range m.Days {
			if d > hi {
				break
			}
			if d < lo {
				continue
			}
			from := int(d - lo)
			hasBar[from] = true
			st := m.States[i]
			if !st.Valid {
				continue
			}
			end := d + StaleDays - 1
			if i+1 < len(m.Days) && m.Days[i+1]-1 < end {
				end = m.Days[i+1] - 1
			}
			to := int(min(end, hi) - lo)
			add(withData, from, to)
			isAbove := st.Mask == full
			if anyAbove {
				isAbove = st.Mask != 0
			}
			if isAbove {
				add(above, from, to)
			}
			if st.Mask == 0 {
				add(below, from, to)
			}
			for k := 0; k < nPeriods; k++ {
				if st.Mask&(1<<k) != 0 {
					add(each[k], from, to)
				}
			}
		}
	}
	var points []Point
	var w, a, b int32
	e := make([]int32, nPeriods)
	for i := 0; i < n; i++ {
		w += withData[i]
		a += above[i]
		b += below[i]
		for k := range e {
			e[k] += each[k][i]
		}
		if !hasBar[i] {
			continue
		}
		p := Point{Day: lo + int32(i), WithData: int(w), Above: int(a), Below: int(b), AboveEach: make([]int, nPeriods)}
		for k := range e {
			p.AboveEach[k] = int(e[k])
		}
		points = append(points, p)
	}
	return points
}

// Pct is part of whole in percent, NaN when whole is 0.
func Pct(part, whole int) float64 {
	if whole <= 0 {
		return math.NaN()
	}
	return 100 * float64(part) / float64(whole)
}

// Summary is a group's latest reading and how it got there.
type Summary struct {
	Point      Point
	PctAbove   float64
	PctBelow   float64
	PctEach    []float64
	Change1W   float64 // points vs 5 of the group's sessions earlier
	Change1M   float64 // vs 21 sessions earlier
	Percentile float64 // the latest PctAbove among every point's (0-100)
	Sparkline  []float64
}

// SparklineLen is how many sessions the summary's sparkline covers (~6 months).
const SparklineLen = 126

// Summarize reads a group's history; NaN where a value is unknown.
func Summarize(points []Point, nPeriods int) Summary {
	s := Summary{PctAbove: math.NaN(), PctBelow: math.NaN(), Change1W: math.NaN(), Change1M: math.NaN(), Percentile: math.NaN()}
	s.PctEach = nanSlice(nPeriods)
	if len(points) == 0 {
		return s
	}
	last := points[len(points)-1]
	s.Point = last
	s.PctAbove = Pct(last.Above, last.WithData)
	s.PctBelow = Pct(last.Below, last.WithData)
	for k := 0; k < nPeriods && k < len(last.AboveEach); k++ {
		s.PctEach[k] = Pct(last.AboveEach[k], last.WithData)
	}
	ago := func(n int) float64 {
		if len(points) <= n {
			return math.NaN()
		}
		p := points[len(points)-1-n]
		return s.PctAbove - Pct(p.Above, p.WithData)
	}
	s.Change1W = ago(5)
	s.Change1M = ago(21)
	series := make([]float64, len(points))
	for i, p := range points {
		series[i] = Pct(p.Above, p.WithData)
	}
	s.Percentile = Percentile(series, s.PctAbove)
	from := max(0, len(series)-SparklineLen)
	s.Sparkline = append([]float64(nil), series[from:]...)
	return s
}

// Percentile is the share of the finite values at or below x, in percent; NaN
// when x is NaN or there are no finite values.
func Percentile(values []float64, x float64) float64 {
	if math.IsNaN(x) {
		return math.NaN()
	}
	n, le := 0, 0
	for _, v := range values {
		if math.IsNaN(v) {
			continue
		}
		n++
		if v <= x {
			le++
		}
	}
	return Pct(le, n)
}

// SortSeries puts a series' bars in date order (a load without ORDER BY) and
// drops repeated days, keeping the last.
func SortSeries(s *Series) {
	if sort.SliceIsSorted(s.Days, func(i, j int) bool { return s.Days[i] < s.Days[j] }) {
		return
	}
	idx := make([]int, len(s.Days))
	for i := range idx {
		idx[i] = i
	}
	sort.SliceStable(idx, func(a, b int) bool { return s.Days[idx[a]] < s.Days[idx[b]] })
	days := make([]int32, 0, len(idx))
	closes := make([]float64, 0, len(idx))
	for _, i := range idx {
		if n := len(days); n > 0 && days[n-1] == s.Days[i] {
			closes[n-1] = s.Close[i]
			continue
		}
		days = append(days, s.Days[i])
		closes = append(closes, s.Close[i])
	}
	s.Days, s.Close = days, closes
}

func nanSlice(n int) []float64 {
	v := make([]float64, n)
	for i := range v {
		v[i] = math.NaN()
	}
	return v
}
