package indicator

import (
	"math"
	"testing"
)

// The record functions Charts draws Fractal Trendlines and Trendlines v2 from (one-indicator-library step 8 part 2,
// batch C) are the walks the alert functions read: these tests hold each to them.

// auto_trendline_events is the walk auto_trendline_* read: a pivot row for each bar resistance_changed or
// support_changed marks (the pivot n bars back, at its high or low), a cross row for each bar a cross marks, in the
// walk's order. An infinite value is no pivot.
func TestAutoTrendlineEventsAreTheWalk(t *testing.T) {
	gaps := walkOHLCV(900, 5)
	gaps.Close[60], gaps.High[200], gaps.Low[201], gaps.Close[400] = math.NaN(), math.NaN(), math.NaN(), math.NaN()
	gaps.High[300], gaps.Low[600] = math.Inf(1), math.Inf(-1)
	pivots, crosses := 0, 0
	for name, d := range map[string]*OHLCV{"walk": walkOHLCV(1500, 3), "zigzag": zigzagOHLCV(400), "gaps": gaps} {
		for _, n := range []int{1, 2, 3, 8, 10, 20} {
			rows, w, err := AutoTrendlineEvents(d, map[string]interface{}{"length": float64(n)}, nil)
			if err != nil || w != autoTrendlineEventsWidth || len(rows)%w != 0 {
				t.Fatalf("%s n=%d: width %d, %d values, %v", name, n, w, len(rows), err)
			}
			L := d.Len()
			newUp, newDn := make([]float64, L), make([]float64, L)
			var kinds [4][]float64
			for k := range kinds {
				kinds[k] = make([]float64, L)
			}
			last := -1
			for k := 0; k < len(rows); k += w {
				row := rows[k : k+w]
				var bar int
				switch row[0] {
				case 0:
					p, at := int(row[1]), int(row[2])
					vals, marks := d.Low, newDn
					if row[4] > 0 {
						vals, marks = d.High, newUp
					}
					if at != p+n || row[3] != vals[p] || math.IsInf(row[3], 0) {
						t.Fatalf("%s n=%d: pivot row %v", name, n, row)
					}
					marks[at] = 1
					bar = at
					pivots++
				case 1:
					bar = int(row[1])
					if row[3] != d.Close[bar] || row[2] < 0 || row[2] > 3 {
						t.Fatalf("%s n=%d: cross row %v", name, n, row)
					}
					kinds[int(row[2])][bar] = 1
					crosses++
				default:
					t.Fatalf("%s n=%d: row %v", name, n, row)
				}
				if bar < last {
					t.Fatalf("%s n=%d: row %v after bar %d", name, n, row, last)
				}
				last = bar
			}
			r := computeAutoTrendline(d, n)
			sameSeries(t, name+" newUp", newUp, r.newUp)
			sameSeries(t, name+" newDn", newDn, r.newDn)
			sameSeries(t, name+" upAbove", kinds[0], r.upAbove)
			sameSeries(t, name+" upBelow", kinds[1], r.upBelow)
			sameSeries(t, name+" dnAbove", kinds[2], r.dnAbove)
			sameSeries(t, name+" dnBelow", kinds[3], r.dnBelow)
		}
	}
	if pivots < 500 || crosses < 200 {
		t.Errorf("only %d pivots and %d crosses: the test reads too few", pivots, crosses)
	}
}

// trendlines_v2_lines is the walk trendlines_v2_* read: on the bars up to any bar, its breaks on that bar are the ones
// break_up and break_down mark there, and the lines it draws on that bar give that bar's support and resistance; a
// line was not drawn on the bar before the one it says it was first drawn on. With max_lines and tol too.
func TestTrendlinesV2LinesAreTheReadings(t *testing.T) {
	gaps := randomOHLCV(600, 22)
	for _, i := range []int{50, 51, 300} {
		gaps.Close[i] = math.NaN()
	}
	gaps.High[200] = math.NaN()
	breaks, lines := 0, 0
	for name, d := range map[string]*OHLCV{"walk": randomOHLCV(600, 21), "with gaps": gaps} {
		for _, params := range []map[string]interface{}{
			{}, {"period": 5.0, "pivots": 6.0}, {"period": 3.0, "pivots": 2.0}, {"period": 4.0, "pivots": 5.0, "max_lines": 1.0},
			{"period": 6.0, "tol": 0.01}, {"period": 3.0, "pivots": 4.0, "max_lines": 5.0, "tol": 0.003},
		} {
			up, _ := TrendlinesV2BreakUp(d, params)
			down, _ := TrendlinesV2BreakDown(d, params)
			sup, _ := TrendlinesV2Support(d, params)
			res, _ := TrendlinesV2Resistance(d, params)
			drawnOn := func(n int, l [3]float64) bool { // whether the bars up to n-1 draw the line (support, i1, i2)
				rows, w, _ := TrendlinesV2Lines(headOf(d, n), params, nil)
				for k := 0; k < len(rows); k += w {
					if r := rows[k : k+w]; r[0] == 0 && r[1] == l[0] && r[2] == l[1] && r[3] == l[2] {
						return true
					}
				}
				return false
			}
			var ends []int // every third bar, and the last
			for n := 1; n < d.Len(); n += 3 {
				ends = append(ends, n)
			}
			for _, n := range append(ends, d.Len()) {
				rows, w, err := TrendlinesV2Lines(headOf(d, n), params, nil)
				if err != nil || w != trendlinesV2LinesWidth || len(rows)%w != 0 {
					t.Fatalf("%s %v: width %d, %d values, %v", name, params, w, len(rows), err)
				}
				t0 := n - 1
				var bu, bd float64
				s, r := math.NaN(), math.NaN()
				for k := 0; k < len(rows); k += w {
					row := rows[k : k+w]
					switch {
					case row[0] == 1 && int(row[1]) == t0:
						if row[2] > 0 {
							bd = 1
						} else {
							bu = 1
						}
					case row[0] == 0:
						l := tl2Line{i1: int(row[2]), i2: int(row[3]), p1: row[4], m: (row[5] - row[4]) / (row[3] - row[2])}
						v := l.at(t0)
						if row[1] > 0 {
							if !(v <= s) {
								s = v
							}
						} else if !(v >= r) {
							r = v
						}
						if n == d.Len() {
							lines++
							if at := int(row[6]); at > t0 || at > 0 && drawnOn(at, [3]float64{row[1], row[2], row[3]}) || !drawnOn(at+1, [3]float64{row[1], row[2], row[3]}) {
								t.Fatalf("%s %v: line %v: not first drawn on bar %d", name, params, row, at)
							}
						}
					}
				}
				if bu != up[t0] || bd != down[t0] || !sameReading(s, sup[t0]) || !sameReading(r, res[t0]) {
					t.Fatalf("%s %v bar %d: breaks %v %v, lines %v %v; the readings %v %v, %v %v", name, params, t0, bu, bd, s, r, up[t0], down[t0], sup[t0], res[t0])
				}
				breaks += int(bu + bd)
			}
		}
	}
	if breaks < 30 || lines < 5 {
		t.Errorf("only %d breaks and %d lines: the test reads too few", breaks, lines)
	}
}
