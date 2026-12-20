package expr

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"
	"testing"

	"stockalert/indicator"
)

// The indicator list's `draw` (reit-viz/shared/indicatorCatalog.json; reit-viz/docs/indicator-set-parity-plan.md §5
// step 5) is how viz's hand-off reads an engine expression into a Charts indicator: each Charts setting comes from an
// engine keyword or position, and from the engine's default when the expression gives neither. These tests read every
// one the way the engine does, so Charts draws an alert at the settings it runs at.

// The settings part of a draw: where the engine reads each one.
type drawSettings struct {
	Params  map[string][]interface{} `json:"params"`
	Require map[string][]interface{} `json:"require"`
	// A Charts setting picked by a string (MA Slope's type, an index on Charts).
	Pick map[string]struct {
		Param []interface{}          `json:"param"`
		Map   map[string]interface{} `json:"map"`
	} `json:"pick"`
	// An engine setting that must equal a Charts one (TTM Squeeze's Keltner length, its Bollinger length).
	Equal map[string]struct {
		Param []interface{} `json:"param"`
		To    string        `json:"to"`
	} `json:"equal"`
}

type drawSpec struct {
	drawSettings
	Input  *int                   `json:"input"`
	Reader string                 `json:"reader"`
	Lines  map[string]interface{} `json:"lines"`
	// One function's own settings, in place of the entry's (slow_stoch_k on the Stochastic).
	ByFunction map[string]drawSettings `json:"byFunction"`
	// The series the function reads, as one of the Charts indicator's input choices (Indicator Response's Input): where
	// the engine reads it. Which choice each input is, the number fixtures prove (indicator_parity_test.go).
	Source *struct {
		At   []interface{} `json:"at"`
		From []struct {
			Value  float64 `json:"value"`
			Charts string  `json:"charts"`
		} `json:"from"`
	} `json:"source"`
	// A Charts setting fixed by which function it is (Indicator Response's Plot).
	FixedBy map[string]map[string]float64 `json:"fixedBy"`
	// Charts draws it as a switch, at fixed settings (VWAP over 20 bars): `require` holds them.
	Flag string `json:"flag"`
}

type drawCatalog struct {
	Entries []struct {
		ID     string    `json:"id"`
		Engine []string  `json:"engine"`
		Charts []string  `json:"charts"`
		Status string    `json:"status"`
		Draw   *drawSpec `json:"draw"`
	} `json:"entries"`
}

// One setting as the list gives it: where the engine reads it.
type drawSetting struct {
	name     string // the Charts setting, or what Charts requires
	pos      int    // position in the call, -1 for keyword only
	def      interface{}
	keywords []string
	read     bool // read by the engine: a Charts setting (params), or a value Charts can only draw at (require)
	only     string
	// A pick's other choices: the values that show it is read (a word another() makes up would read as the default).
	choices []string
}

func settingsOf(t *testing.T, id string, m map[string][]interface{}, read bool) []drawSetting {
	var out []drawSetting
	for name, s := range m {
		if len(s) < 3 {
			t.Errorf("%s: %s: want [position, default, keyword…], got %v", id, name, s)
			continue
		}
		pos, ok := s[0].(float64)
		if !ok {
			t.Errorf("%s: %s: position %v isn't a number", id, name, s[0])
			continue
		}
		ds := drawSetting{name: name, pos: int(pos), def: s[1], read: read}
		for _, k := range s[2:] {
			ks, ok := k.(string)
			if !ok {
				t.Errorf("%s: %s: keyword %v isn't a string", id, name, k)
			}
			ds.keywords = append(ds.keywords, ks)
		}
		out = append(out, ds)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].name < out[j].name })
	return out
}

// lineSetting is an engine function's line picked by a keyword (`bbands(type='lower')`, `macd(type=signal)`).
func lineSetting(t *testing.T, id, fn string, v interface{}) *drawSetting {
	m, ok := v.(map[string]interface{})
	if !ok {
		return nil
	}
	raw, _ := m["param"].([]interface{})
	got := settingsOf(t, id+" "+fn+" line", map[string][]interface{}{"line": raw}, false)
	if len(got) != 1 {
		return nil
	}
	got[0].only = fn
	return &got[0]
}

func literal(v interface{}) string {
	switch x := v.(type) {
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case string:
		return "'" + x + "'"
	case bool:
		// A bare True or False, which the parser reads as a bool (the engine's paramBool reads nothing else).
		if x {
			return "True"
		}
		return "False"
	}
	return fmt.Sprint(v)
}

// another is a value other than the default, of the same kind, that changes what the engine computes.
func another(v interface{}) interface{} {
	switch x := v.(type) {
	case bool:
		return !x
	case float64:
		if x == math.Trunc(x) {
			return x + 3
		}
		return x * 1.5
	case string:
		alt := map[string]string{"line": "signal", "upper": "lower", "EMA": "SMA", "SMA": "EMA", "Close": "HL2", "HL2": "Close", "HLCC4": "Close", "diff": "regress", "ma": "atr", "returns": "rsi", "linear": "nearest", "daily": "weekly",
			// The forms each side took from the other (reit-viz/docs/indicator-gaps-plan.md §3.1).
			"demark": "off", "bar8": "off", "bar": "true_range", "abs": "signed", "standard": "aggressive",
			// MACD S/R's break rule, Charts' "Removed by" (one-indicator-library-plan.md step 3 part 2, batch B).
			"wick": "close", "wilder": "simple",
			// Heikin-Ashi's smoothing, Charts' Smooth (indicator-gaps-plan.md step 4 part 2).
			"none": "ema"}[x]
		if alt == "" {
			return x + "x"
		}
		return alt
	}
	return v
}

// gappedOHLCV is a random walk whose bars open away from the last close, their high and low around that open. Unlike
// wavyOHLCV's cycles, its countdowns sometimes reach 12 above countdown bar 8's close.
func gappedOHLCV(n int) *indicator.OHLCV {
	d := &indicator.OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n), Close: make([]float64, n), Volume: make([]float64, n)}
	seed := uint64(20261216)
	next := func() float64 {
		seed = seed*6364136223846793005 + 1442695040888963407
		return float64(seed>>11)/float64(uint64(1)<<53) - 0.5
	}
	price := 100.0
	for i := 0; i < n; i++ {
		open := price * (1 + 0.02*next())
		price = open * (1 + 0.03*next())
		d.Open[i], d.Close[i] = open, price
		d.High[i] = math.Max(open, price) * (1 + 0.005*math.Abs(next()))
		d.Low[i] = math.Min(open, price) * (1 - 0.005*math.Abs(next()))
		d.Volume[i] = 1e6 * (1 + next())
	}
	return d
}

// onWeekdays gives d's bars weekdays from 2015-01-05 as Days (days since 1970, as viz's engine takes them), for the
// functions that read the bars' dates (harsi_week_decile's weeks).
func onWeekdays(d *indicator.OHLCV) *indicator.OHLCV {
	d.Days = make([]float64, d.Len())
	day := 16440.0 // 2015-01-05, a Monday
	for i := range d.Days {
		d.Days[i] = day
		if day++; int(day+4)%7 == 6 { // 1970-01-01 was a Thursday: day+4 ≡ 6 is a Saturday
			day += 2
		}
	}
	return d
}

func sameSeries(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if math.IsNaN(a[i]) != math.IsNaN(b[i]) || (!math.IsNaN(a[i]) && a[i] != b[i]) {
			return false
		}
	}
	return true
}

func TestCatalogDrawReadsAsTheEngine(t *testing.T) {
	raw, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat drawCatalog
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatal(err)
	}
	data := onWeekdays(wavyOHLCV(400))
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	seriesOn := func(d *indicator.OHLCV, expr string) ([]float64, error) {
		op, err := ParseOperand(expr)
		if err != nil {
			return nil, err
		}
		return ev.computeSeries(d, op, nil)
	}
	series := func(expr string) ([]float64, error) { return seriesOn(data, expr) }
	// Longer bars that open away from the last close, for a setting that shows only there: the TD countdown's bar-8
	// rule (a countdown has to reach 12), TDST's true high and low (a gap).
	rich := onWeekdays(gappedOHLCV(3000))
	readOnRich := func(fn, kw string, alt interface{}) bool {
		b, err1 := seriesOn(rich, fn+"()")
		w, err2 := seriesOn(rich, fmt.Sprintf("%s(%s=%s)", fn, kw, literal(alt)))
		return err1 == nil && err2 == nil && !sameSeries(b, w)
	}
	checked := 0
	for _, e := range cat.Entries {
		if e.Draw == nil {
			continue
		}
		// Every function says which of Charts' lines it is (or why none), and the list names no function the entry lacks.
		fns := map[string]bool{}
		for _, fn := range e.Engine {
			fns[fn] = true
			if _, ok := e.Draw.Lines[fn]; !ok {
				t.Errorf("%s: %s has no line in the list's draw", e.ID, fn)
			}
		}
		for fn := range e.Draw.Lines {
			if !fns[fn] {
				t.Errorf("%s: draw.lines names %s, which isn't one of the entry's functions", e.ID, fn)
			}
		}
		for fn := range e.Draw.ByFunction {
			if !fns[fn] {
				t.Errorf("%s: draw.byFunction names %s, which isn't one of the entry's functions", e.ID, fn)
			}
		}
		for fn := range e.Draw.FixedBy {
			if !fns[fn] {
				t.Errorf("%s: draw.fixedBy names %s, which isn't one of the entry's functions", e.ID, fn)
			}
		}
		// A switch's settings (Heikin-Ashi's Smooth and Period) go to it through params and pick; what one can draw at
		// only (VWAP over 20 bars) goes in require.
		if e.Draw.Flag != "" && len(e.Draw.Equal) > 0 {
			t.Errorf("%s: a switch (draw.flag) holds no setting equal to another: what it can draw at goes in require", e.ID)
		}
		// The input: given at its position or by its keyword, and the close when neither.
		var source *drawSetting
		if e.Draw.Source != nil {
			if len(e.Draw.Source.From) == 0 {
				t.Errorf("%s: draw.source takes no input", e.ID)
			}
			if got := settingsOf(t, e.ID, map[string][]interface{}{"input": e.Draw.Source.At}, false); len(got) == 1 {
				source = &got[0]
			}
			if source == nil || source.def != "Close" {
				t.Errorf("%s: draw.source.at %v: want [position, \"Close\", keyword…]", e.ID, e.Draw.Source.At)
				source = nil
			}
		}
		// A setting is the Charts setting and the keyword the engine reads it by: slow_stoch_k reads %K as smooth_k.
		readBy, mapped := map[string]bool{}, map[string]drawSetting{}
		for _, fn := range e.Engine {
			own := e.Draw.drawSettings
			if o, ok := e.Draw.ByFunction[fn]; ok {
				own = o
			}
			settings := append(settingsOf(t, e.ID, own.Params, true), settingsOf(t, e.ID, own.Require, true)...)
			for name, p := range own.Pick {
				if len(p.Map) == 0 {
					t.Errorf("%s: %s picks from nothing", e.ID, name)
				}
				for _, s := range settingsOf(t, e.ID, map[string][]interface{}{name: p.Param}, true) {
					if d, ok := s.def.(string); ok {
						for choice := range p.Map {
							if !strings.EqualFold(choice, d) {
								s.choices = append(s.choices, choice)
							}
						}
						sort.Strings(s.choices)
					}
					settings = append(settings, s)
				}
			}
			for name, q := range own.Equal {
				if _, ok := own.Params[q.To]; !ok {
					t.Errorf("%s: %s: %s must equal %q, which isn't one of %s's settings", e.ID, fn, name, q.To, fn)
				}
				settings = append(settings, settingsOf(t, e.ID, map[string][]interface{}{name: q.Param}, true)...)
			}
			if l := lineSetting(t, e.ID, fn, e.Draw.Lines[fn]); l != nil {
				settings = append(settings, *l)
			}
			// What sits at each position: the input first where it may be given there, then each setting.
			at := map[int]drawSetting{}
			if e.Draw.Input != nil && *e.Draw.Input == 0 {
				at[0] = drawSetting{name: "input", def: "Close"}
			}
			if source != nil && source.pos >= 0 {
				at[source.pos] = drawSetting{name: "input", def: "Close"}
			}
			for _, s := range settings {
				if s.pos >= 0 {
					at[s.pos] = s
				}
			}
			base, err := series(fn + "()")
			if err != nil {
				t.Errorf("%s: %s(): %v", e.ID, fn, err)
				continue
			}
			if e.Draw.Input == nil && source == nil {
				// An entry that says nothing of an input has functions that read none: the hand-off draws them on the
				// stock's own bars, whatever input= the alert gives. (The highs: a series with a reading on every bar, so the
				// evaluator doesn't start the function later, as it does on an input with a warm-up.)
				if got, err := series(fn + "(input=High)"); err != nil || !sameSeries(base, got) {
					t.Errorf("%s: %s reads input= (another series), but the list's draw has no input: the hand-off would draw it on the close (%v)", e.ID, fn, err)
				}
			}
			if source != nil {
				// No input is the close; another series, given by keyword or at its position, is read.
				for _, k := range source.keywords {
					if got, err := series(fmt.Sprintf("%s(%s=Close)", fn, k)); err != nil || !sameSeries(base, got) {
						t.Errorf("%s: %s() isn't %s(%s=Close): the engine's input isn't the close (%v)", e.ID, fn, fn, k, err)
					}
				}
				other, err := series(fmt.Sprintf("%s(%s=rsi(14))", fn, source.keywords[0]))
				if err != nil || sameSeries(base, other) {
					t.Errorf("%s: %s(%s=rsi(14)) is %s(): the engine doesn't read %s (%v)", e.ID, fn, source.keywords[0], fn, source.keywords[0], err)
				}
				if source.pos >= 0 {
					args := strings.TrimSuffix(strings.Repeat("Close, ", source.pos), ", ")
					if args != "" {
						args += ", "
					}
					if got, err := series(fmt.Sprintf("%s(%srsi(14))", fn, args)); err != nil || !sameSeries(other, got) {
						t.Errorf("%s: %s(%srsi(14)) isn't %s(%s=rsi(14)): the engine doesn't read position %d as the input (%v)", e.ID, fn, args, fn, source.keywords[0], source.pos, err)
					}
					checked++
				}
			}
			for _, s := range settings {
				if s.only != "" && s.only != fn {
					continue
				}
				key := s.name + "|" + s.keywords[0]
				if s.read {
					mapped[key] = s
				}
				kw := s.keywords[0]
				// The engine's default is the list's.
				got, err := series(fmt.Sprintf("%s(%s=%s)", fn, kw, literal(s.def)))
				if err != nil {
					t.Errorf("%s: %s(%s=%s): %v", e.ID, fn, kw, literal(s.def), err)
					continue
				}
				if !sameSeries(base, got) {
					t.Errorf("%s: %s() isn't %s(%s=%s): the engine's default for %s isn't the list's %v", e.ID, fn, fn, kw, literal(s.def), kw, s.def)
				}
				alt := another(s.def)
				want, err := series(fmt.Sprintf("%s(%s=%s)", fn, kw, literal(alt)))
				if err != nil {
					t.Errorf("%s: %s(%s=%s): %v", e.ID, fn, kw, literal(alt), err)
					continue
				}
				// A pick is read when one of its other choices changes the line.
				choiceRead := func() bool {
					for _, choice := range s.choices {
						if w, err := series(fmt.Sprintf("%s(%s=%s)", fn, kw, literal(choice))); err == nil && !sameSeries(base, w) {
							return true
						}
					}
					return false
				}
				if !sameSeries(base, want) || readOnRich(fn, kw, alt) || choiceRead() {
					readBy[key] = true
				} else if d, ok := s.def.(float64); ok && d == math.Trunc(d) && d > 1 {
					// A cap (max_levels) shows only when it binds: try the smallest, on the long walk too (Bases' max_height:
					// the wavy bars' bases are under 1% tall).
					if low, err := series(fmt.Sprintf("%s(%s=1)", fn, kw)); err == nil && !sameSeries(base, low) || readOnRich(fn, kw, 1.0) {
						readBy[key] = true
					}
				}
				// A setting read only under one of a pick's other values (autocorr's RSI length, on an RSI source).
				for _, p := range own.Pick {
					pk := settingsOf(t, e.ID, map[string][]interface{}{"pick": p.Param}, false)
					if readBy[key] || len(pk) != 1 || pk[0].keywords[0] == kw {
						continue
					}
					for choice := range p.Map {
						if choice == pk[0].def {
							continue
						}
						under := fmt.Sprintf("%s=%s", pk[0].keywords[0], literal(choice))
						b2, err1 := series(fmt.Sprintf("%s(%s)", fn, under))
						w2, err2 := series(fmt.Sprintf("%s(%s, %s=%s)", fn, under, kw, literal(alt)))
						if err1 == nil && err2 == nil && !sameSeries(b2, w2) {
							readBy[key] = true
						}
					}
				}
				// Every keyword the list names is the same setting.
				for _, k := range s.keywords[1:] {
					got, err := series(fmt.Sprintf("%s(%s=%s)", fn, k, literal(alt)))
					if err != nil || !sameSeries(want, got) {
						t.Errorf("%s: %s(%s=%s) isn't %s(%s=%s): the engine doesn't read %s as %s (%v)", e.ID, fn, k, literal(alt), fn, kw, literal(alt), k, kw, err)
					}
				}
				// And so is the position.
				if s.pos < 0 {
					continue
				}
				args := []string{}
				for p := 0; p <= s.pos; p++ {
					if p == s.pos {
						args = append(args, literal(alt))
						continue
					}
					o, ok := at[p]
					if !ok {
						t.Errorf("%s: %s: nothing in the list sits at position %d before %s", e.ID, fn, p, s.name)
						break
					}
					if o.name == "input" {
						args = append(args, "Close")
					} else {
						args = append(args, literal(o.def))
					}
				}
				if len(args) != s.pos+1 {
					continue
				}
				expr := fmt.Sprintf("%s(%s)", fn, strings.Join(args, ", "))
				got, err = series(expr)
				if err != nil || !sameSeries(want, got) {
					t.Errorf("%s: %s isn't %s(%s=%s): the engine doesn't read position %d as %s (%v)", e.ID, expr, fn, kw, literal(alt), s.pos, kw, err)
				}
				checked++
			}
		}
		// A setting none of the entry's functions reads is one the hand-off would draw, or refuse, for nothing (and a
		// keyword the list spells as the engine doesn't).
		for key, s := range mapped {
			if !readBy[key] {
				t.Errorf("%s: no engine function of the entry reads %s (%v): the list maps a setting the engine ignores", e.ID, s.keywords[0], s.name)
			}
		}
	}
	if checked < 40 {
		t.Errorf("only %d positional settings checked: is the list's draw missing?", checked)
	}
}
