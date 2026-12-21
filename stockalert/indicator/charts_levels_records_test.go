package indicator

import (
	"fmt"
	"math"
	"sort"
	"testing"
)

// The record functions Charts draws Fibonacci, Bases and Major Levels from (one-indicator-library step 8 part 2, batch
// B) read the same walks as the alert functions: these tests hold each to them.

func allMarks(n int) []float64 {
	m := make([]float64, n)
	for i := range m {
		m[i] = 1
	}
	return m
}

// fib_levels on every bar is that bar's swing, ladder and nearest level: fib_direction's direction and fib_nearest's
// ratio, a row for each bar with a swing and none for the rest.
func TestFibLevelsAtIsEachBarsSwing(t *testing.T) {
	d := withCandles(basesSeries(1500, 3), 0)
	d.High[40], d.Low[77], d.Close[90] = math.NaN(), math.NaN(), 0
	for _, look := range []int{252, 30, 1} {
		params := map[string]interface{}{"lookback": float64(look)}
		rows, w, err := FibLevelsAt(d, params, allMarks(d.Len()))
		if err != nil || w != fibLevelsWidth {
			t.Fatalf("lookback %d: width %d, %v", look, w, err)
		}
		dirs, _ := FibDirection(d, params)
		near, _ := FibNearest(d, params)
		k := 0
		for bar, s := range fibSwings(d, look) {
			if !s.ok {
				continue
			}
			if (k+1)*w > len(rows) {
				t.Fatalf("lookback %d: rows end before bar %d", look, bar)
			}
			row := rows[k*w : (k+1)*w]
			k++
			if row[0] != float64(bar) || row[1] != s.high || row[2] != s.low || row[3] != float64(s.hiIdx) || row[4] != float64(s.loIdx) || row[5] != dirs[bar] {
				t.Fatalf("lookback %d bar %d: row %v, swing %+v, direction %v", look, bar, row[:6], s, dirs[bar])
			}
			ladder := fibLadder(s)
			for j := range ladder {
				if !sameNum(row[7+j], ladder[j]) {
					t.Fatalf("lookback %d bar %d: level %d %v, ladder %v", look, bar, j, row[7+j], ladder[j])
				}
			}
			if math.IsNaN(row[6]) != math.IsNaN(near[bar]) || (!math.IsNaN(row[6]) && fibRatio(int(row[6])) != near[bar]) {
				t.Fatalf("lookback %d bar %d: nearest %v, fib_nearest %v", look, bar, row[6], near[bar])
			}
		}
		if k*w != len(rows) {
			t.Fatalf("lookback %d: %d rows for %d bars with a swing", look, len(rows)/w, k)
		}
	}
	rows, w, err := FibLevelsAt(d, map[string]interface{}{}, nil)
	if err != nil || len(rows) != w || rows[0] != float64(d.Len()-1) {
		t.Fatalf("without marks: %d values, first %v, %v; want the last bar's row", len(rows), rows[0], err)
	}
	if _, _, err := FibLevelsAt(d, map[string]interface{}{}, []float64{1}); err == nil {
		t.Fatal("one mark for 1500 bars was read")
	}
}

// The bases record's events are the walk's that base_* read, and each base opens at its confirming event and, when it
// broke, ends the bar before the break, which an event of its side marks.
func TestBasesRecordsAreTheWalks(t *testing.T) {
	d := basesSeries(2000, 9)
	rows, w, err := Bases(d, map[string]interface{}{"min_bars": 40.0}, nil)
	if err != nil || w != basesWidth {
		t.Fatalf("width %d, %v", w, err)
	}
	events, found := walkBases(d.Close, 40, 0.5, 40)
	var boxes, evs [][]float64
	for k := 0; k+w <= len(rows); k += w {
		if rows[k] == 0 {
			boxes = append(boxes, rows[k:k+w])
		} else {
			evs = append(evs, rows[k:k+w])
		}
	}
	if len(boxes) != len(found) || len(evs) != len(events) || len(found) < 3 {
		t.Fatalf("%d bases and %d events, the walk %d and %d", len(boxes), len(evs), len(found), len(events))
	}
	at := map[[2]int]baseEvent{}
	for i, e := range events {
		x := evs[i]
		if x[1] != float64(e.idx) || x[2] != float64(e.kind) || x[3] != float64(e.startIdx) || x[4] != e.top || x[5] != e.bottom {
			t.Fatalf("event %d: %v, the walk's %+v", i, x[:6], e)
		}
		at[[2]int{e.idx, e.kind}] = e
	}
	statuses := map[float64]int{}
	for i, b := range boxes {
		start, end, conf, status, brk := int(b[1]), int(b[2]), int(b[3]), b[9], b[10]
		statuses[status]++
		if e, ok := at[[2]int{conf, baseConfirmed}]; !ok || e.startIdx != start {
			t.Fatalf("base %d: no confirming event at bar %d from bar %d", i, conf, start)
		}
		if b[6] != float64(end-start+1) || !(b[4] > b[5]) || !(math.Abs(b[7]-(b[4]/b[5]-1)*100) < 1e-9) {
			t.Fatalf("base %d: bars %v for %d..%d, top %v bottom %v height %v", i, b[6], start, end, b[4], b[5], b[7])
		}
		if status == 0 {
			if end != d.Len()-1 || !math.IsNaN(brk) {
				t.Fatalf("base %d is open but ends at %d with a break at %v", i, end, brk)
			}
			continue
		}
		kind := baseUp
		if status < 0 {
			kind = baseDown
		}
		if int(brk) != end+1 {
			t.Fatalf("base %d ends at %d, broke at %v", i, end, brk)
		}
		if _, ok := at[[2]int{int(brk), kind}]; !ok {
			t.Fatalf("base %d: no break event at bar %v", i, brk)
		}
	}
	if statuses[1] == 0 || statuses[-1] == 0 {
		t.Fatalf("statuses %v: the series should break bases both ways", statuses)
	}
	// Charts' share of the normal range, given as it is, is tightness in % over 100.
	a, _, _ := Bases(d, map[string]interface{}{"min_bars": 40.0, "max_tightness": 0.37}, nil)
	b, _, _ := Bases(d, map[string]interface{}{"min_bars": 40.0, "tightness": 37.0}, nil)
	if len(a) != len(b) || len(a) == len(rows) {
		t.Fatalf("max_tightness 0.37 gives %d values, tightness 37 %d, the default %d", len(a), len(b), len(rows))
	}
	// A series around zero has none.
	z := basesSeries(600, 4)
	for i := 0; i < 20; i++ {
		z.Close[i*7] = 0
	}
	if r, _, _ := Bases(z, map[string]interface{}{"min_bars": 40.0}, nil); len(r) != 0 {
		t.Fatalf("a series around zero has %d values", len(r))
	}
}

// major_levels on every bar has the levels major_support_pct, major_resistance_pct and major_updown read, bit for bit:
// the walk with turns and sources finds the prices the one with prices alone does. Its levels come lowest first, their
// turns oldest first; a band's first source is its turns and it has at least min_turns of them.
func TestMajorLevelsAtIsTheReadings(t *testing.T) {
	named, edges := 0, 0
	for _, variant := range []string{"candles", "closes first", "closes only"} {
		data := weekdays(basesSeries(2000, 9))
		switch variant {
		case "candles":
			withCandles(data, 0)
		case "closes first":
			withCandles(data, 700)
		}
		for _, params := range []map[string]interface{}{{"years": 3.0}, {"min_turns": 1.0}, {"min_turns": 3.0, "swing_atr": 3.0}} {
			sup, res, ud, err := majorReadings(data, params)
			if err != nil {
				t.Fatal(err)
			}
			rows, w, err := MajorLevelsAt(data, params, allMarks(data.Len()))
			if err != nil || w != majorLevelsWidth {
				t.Fatalf("%s %v: width %d, %v", variant, params, w, err)
			}
			minTurns := max(1, int(paramFloat(params, "min_turns", 2)))
			read := make([]bool, data.Len())
			for k := 0; k+w <= len(rows); {
				m := int(rows[k])
				read[m] = true
				var prices []float64
				for ; k+w <= len(rows) && int(rows[k]) == m; k += w {
					r := rows[k : k+w]
					if math.IsNaN(r[1]) {
						continue
					}
					place := int(r[1])
					if place == len(prices) {
						prices = append(prices, r[2])
						first := int(math.Mod(r[3], 8))
						if r[3] >= 8 || first != int(majorSrcTurns) {
							named++
						}
						if code := r[3]; code > 0 {
							for c := code; c > 0; c = math.Floor(c / 8) {
								if s := int(math.Mod(c, 8)); s == int(majorSrcBaseTop) || s == int(majorSrcBaseBottom) {
									edges++
								}
							}
						}
						if first == int(majorSrcTurns) {
							turns := 0
							for j := k; j+w <= len(rows) && int(rows[j]) == m && int(rows[j+1]) == place; j += w {
								turns++
							}
							if turns < minTurns {
								t.Fatalf("%s %v bar %d: a band of %d turns", variant, params, m, turns)
							}
						}
					} else if place != len(prices)-1 || r[2] != prices[place] {
						t.Fatalf("%s %v bar %d: rows out of order at place %d", variant, params, m, place)
					} else if k >= w && int(rows[k-w]) == m && rows[k-w+1] == r[1] && !(rows[k-w+4] < r[4]) {
						t.Fatalf("%s %v bar %d: level %d's turns aren't oldest first", variant, params, m, place)
					}
				}
				if !sort.Float64sAreSorted(prices) {
					t.Fatalf("%s %v bar %d: levels %v aren't lowest first", variant, params, m, prices)
				}
				c := data.Close[m]
				s, r := math.NaN(), math.NaN()
				for _, p := range prices {
					if p <= c {
						s = p
					} else if math.IsNaN(r) {
						r = p
					}
				}
				ws, wr, wu := math.NaN(), math.NaN(), math.NaN()
				if !math.IsNaN(s) {
					ws = (math.Abs(s-c) / c) * 100
				}
				if !math.IsNaN(r) {
					wr = (math.Abs(r-c) / c) * 100
				}
				if ws > 0 && !math.IsNaN(wr) {
					wu = wr / ws
				}
				if !sameNum(ws, sup[m]) || !sameNum(wr, res[m]) || !sameNum(wu, ud[m]) {
					t.Fatalf("%s %v bar %d: %v %v %v from the rows, %v %v %v read", variant, params, m, ws, wr, wu, sup[m], res[m], ud[m])
				}
			}
			for m, ok := range read {
				if !ok && !(math.IsNaN(sup[m]) && math.IsNaN(res[m])) {
					t.Fatalf("%s %v bar %d: no rows, but read %v %v", variant, params, m, sup[m], res[m])
				}
			}
		}
	}
	if named == 0 || edges == 0 {
		t.Fatalf("%d named levels, %d base edges: the series should have both", named, edges)
	}
}

// walkBases is the first walk (walkBasesRef) bit for bit: the same events and bases on series with bases, breaks both
// ways, failed breaks, bad closes, a flat stretch and every setting Charts offers.
func TestWalkBasesIsTheFirstWalk(t *testing.T) {
	var series [][]float64
	for seed := uint32(1); seed <= 12; seed++ {
		series = append(series, basesSeries(1500+int(seed)*97, seed).Close)
	}
	bad := append([]float64(nil), series[0]...)
	for i := 100; i < len(bad); i += 61 {
		bad[i] = 0
	}
	flat := append([]float64(nil), series[1]...)
	for i := 300; i < 700; i++ {
		flat[i] = 40
	}
	// Random walks, quiet and wild, where the search jumps most, and a close of +Inf.
	for seed := uint32(1); seed <= 6; seed++ {
		rnd := func() float64 { seed = seed*1103515245 + 12345; return float64(seed>>8) / float64(1<<24) }
		w, px := make([]float64, 2500), 30.0
		for i := range w {
			px *= 1 + (rnd()-0.5)*0.004*float64(seed)
			w[i] = px
		}
		series = append(series, w)
	}
	inf := append([]float64(nil), series[3]...)
	inf[800] = math.Inf(1)
	series = append(series, bad, flat, inf, series[2][:30], nil)
	cfgs := [][3]float64{{126, 0.5, 40}, {52, 0.5, 40}, {24, 0.6, 25}, {10, 0.37, 40}, {60, 1, 100}, {5, 0.2, 10}}
	n := 0
	for i, c := range series {
		for _, cfg := range cfgs {
			e1, f1 := walkBases(c, cfg[0], cfg[1], cfg[2])
			e2, f2 := walkBasesRef(c, cfg[0], cfg[1], cfg[2])
			if len(e1) != len(e2) || len(f1) != len(f2) {
				t.Fatalf("series %d %v: %d events %d bases, the first walk %d and %d", i, cfg, len(e1), len(f1), len(e2), len(f2))
			}
			for k := range e1 {
				if fmt.Sprintf("%+v", e1[k]) != fmt.Sprintf("%+v", e2[k]) { // NaN is NaN
					t.Fatalf("series %d %v event %d: %+v, the first walk %+v", i, cfg, k, e1[k], e2[k])
				}
			}
			for k := range f1 {
				if fmt.Sprintf("%+v", f1[k]) != fmt.Sprintf("%+v", f2[k]) {
					t.Fatalf("series %d %v base %d: %+v, the first walk %+v", i, cfg, k, f1[k], f2[k])
				}
			}
			n += len(f1)
		}
	}
	if n < 100 {
		t.Fatalf("%d bases compared", n)
	}
}
