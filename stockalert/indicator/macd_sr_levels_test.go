package indicator

import (
	"math"
	"testing"
)

type macdSRRow struct {
	price                     float64
	support                   bool
	anchor, created, end, why int
}

func macdSRRows(t *testing.T, rows []float64, width int) []macdSRRow {
	t.Helper()
	if width != macdSRLevelWidth || len(rows)%width != 0 {
		t.Fatalf("rows of %d, %d numbers", width, len(rows))
	}
	var out []macdSRRow
	for k := 0; k < len(rows); k += width {
		r := rows[k : k+width]
		out = append(out, macdSRRow{r[0], r[1] == 1, int(r[2]), int(r[3]), int(r[4]), int(r[5])})
	}
	return out
}

// The rows are the book the alert series read: on every bar, the levels standing in the rows give the series' counts
// and nearest prices.
func TestMACDSRLevelsAreTheSeriesBook(t *testing.T) {
	for name, d := range fastWindowSeries() {
		for _, params := range []map[string]interface{}{
			{},
			{"fast": 5.0, "slow": 13.0, "signal": 4.0, "lookback": 3.0, "max_levels": 4.0},
			{"break_rule": "close", "max_levels": 6.0},
		} {
			if d.Len() == 0 {
				continue
			}
			rows, width, err := MACDSRLevels(d, params, nil)
			if err != nil {
				t.Fatal(err)
			}
			lv := macdSRRows(t, rows, width)
			r := computeMACDSR(d, mustMACDSRParams(params))
			for i := 0; i < d.Len(); i++ {
				sup, res, nSup, nRes := math.NaN(), math.NaN(), 0, 0
				for _, l := range lv {
					if l.created > i || (l.end >= 0 && l.end <= i) {
						continue
					}
					if l.support {
						nSup++
						if math.IsNaN(sup) || l.price > sup {
							sup = l.price
						}
					} else {
						nRes++
						if math.IsNaN(res) || l.price < res {
							res = l.price
						}
					}
				}
				if float64(nSup) != r.supportCount[i] || float64(nRes) != r.resistCount[i] ||
					!sameNum(sup, r.support[i]) || !sameNum(res, r.resistance[i]) {
					t.Fatalf("%s %v bar %d: rows give %d/%d at %v/%v, the series %v/%v at %v/%v", name, params, i,
						nSup, nRes, sup, res, r.supportCount[i], r.resistCount[i], r.support[i], r.resistance[i])
				}
			}
		}
	}
}

func sameNum(a, b float64) bool { return a == b || (math.IsNaN(a) && math.IsNaN(b)) }

// A broken level ended on the first bar after its anchor that traded through it, by the rule it was given; a dropped
// one on a bar more than max_levels stood.
func TestMACDSRLevelsEndByTheirRule(t *testing.T) {
	d := fastWindowSeries()["walk700"]
	for _, rule := range []string{"wick", "close"} {
		rows, width, err := MACDSRLevels(d, map[string]interface{}{"break_rule": rule, "max_levels": 5.0}, nil)
		if err != nil {
			t.Fatal(err)
		}
		through := func(l macdSRRow, i int) bool {
			switch {
			case rule == "close" && l.support:
				return d.Close[i] < l.price
			case rule == "close":
				return d.Close[i] > l.price
			case l.support:
				return d.Low[i] < l.price
			default:
				return d.High[i] > l.price
			}
		}
		broken, dropped := 0, 0
		for _, l := range macdSRRows(t, rows, width) {
			last := d.Len() - 1
			if l.end >= 0 {
				last = l.end - 1
			}
			for i := max(l.created, l.anchor+1); i <= last; i++ {
				if through(l, i) {
					t.Fatalf("%s: the level at %v stood through bar %d", rule, l.price, i)
				}
			}
			switch l.why {
			case 1:
				broken++
				if !through(l, l.end) {
					t.Fatalf("%s: the level at %v broke on bar %d without trading through", rule, l.price, l.end)
				}
			case 2:
				dropped++
			}
		}
		if broken == 0 || dropped == 0 {
			t.Fatalf("%s: %d broken, %d dropped: the test needs both", rule, broken, dropped)
		}
	}
	if _, _, err := MACDSRLevels(d, map[string]interface{}{"break_rule": "body"}, nil); err == nil {
		t.Fatal("break_rule='body' read without a word")
	}
}

// A higher timeframe's levels: the MACD of the periods' bars (highest high, lowest low, last close), each level set on
// the first bar after the period that crossed, anchored at the first bar of the period it was taken from; the period
// still open sets none.
func TestMACDSRLevelsOfAHigherTimeframe(t *testing.T) {
	d := fastWindowSeries()["walk700"]
	const w = 5
	period := make([]float64, d.Len())
	var hh, hl, hc []float64
	for i := range period {
		period[i] = float64(i / w)
		if i%w == 0 {
			hh, hl, hc = append(hh, d.High[i]), append(hl, d.Low[i]), append(hc, d.Close[i])
			continue
		}
		j := len(hh) - 1
		hh[j], hl[j], hc[j] = math.Max(hh[j], d.High[i]), math.Min(hl[j], d.Low[i]), d.Close[i]
	}
	params := map[string]interface{}{"fast": 6.0, "slow": 13.0, "signal": 5.0, "max_levels": 50.0}
	rows, width, err := MACDSRLevels(d, params, period)
	if err != nil {
		t.Fatal(err)
	}
	got := macdSRRows(t, rows, width)
	want := macdSRCrossSeeds(hh, hl, hc, mustMACDSRParams(params))
	k := 0
	for _, s := range want {
		created := (s.created + 1) * w
		if created > d.Len()-1 {
			continue
		}
		if k >= len(got) {
			t.Fatalf("%d levels, want more", len(got))
		}
		g := got[k]
		k++
		if g.price != s.price || g.support != s.support || g.created != created || g.anchor != s.anchor*w {
			t.Fatalf("level %d: %+v, want price %v support %v created %d anchor %d", k, g, s.price, s.support, created, s.anchor*w)
		}
	}
	if k != len(got) || k < 10 {
		t.Fatalf("%d levels, %d expected", len(got), k)
	}
	if _, _, err := MACDSRLevels(d, params, period[1:]); err == nil {
		t.Fatal("periods of the wrong length read without a word")
	}
}

func TestRecordsNamesItsFunctions(t *testing.T) {
	if _, _, err := Records("rsi", fastWindowSeries()["walk260"], nil, nil); err == nil {
		t.Fatal("rsi drew records")
	}
	if len(RecordNames()) == 0 {
		t.Fatal("no record functions")
	}
}
