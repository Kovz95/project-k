package indicator

import (
	"math"
	"sort"
	"strings"
	"testing"
)

// Every registered function says how its start counts (start.go), and there is no rule for a function that isn't one.
func TestEveryFunctionHasAStart(t *testing.T) {
	registered := map[string]bool{}
	var missing []string
	for _, name := range NewDefaultRegistry().Names() {
		registered[name] = true
		if !HasStartRule(name) {
			missing = append(missing, name)
		}
	}
	sort.Strings(missing)
	if len(missing) > 0 {
		t.Errorf("no rule in start.go for: %s\nSay whether each reads a window, converges or needs every bar, and how far it reaches "+
			"(and add its class to reit-viz/shared/indicatorCatalog.json).", strings.Join(missing, ", "))
	}
	for name, r := range startRules {
		if !registered[name] {
			t.Errorf("start.go has a rule for %s, which isn't registered", name)
		}
		if (r.reach == nil) != (r.why != "") {
			t.Errorf("%s: a whole function says why, and only a whole one", name)
		}
	}
}

// A converging recursion's start counts for under startWeight after the bars decayBars gives, and not before.
func TestDecayBars(t *testing.T) {
	for _, c := range []struct {
		beta   float64
		stages int
	}{{0.9, 1}, {1 - 2.0/21, 1}, {1 - 1.0/14, 1}, {1 - 2.0/21, 3}, {0.5, 2}} {
		k := decayBars(c.beta, c.stages, startWeight)
		weight := func(k int) float64 {
			a, s, term := (1-c.beta)/c.beta, 0.0, 1.0
			for j := 0; j < c.stages; j++ {
				if j > 0 {
					term *= a * float64(k) / float64(j)
				}
				s += term
			}
			return math.Pow(c.beta, float64(k)) * s
		}
		if weight(k) >= startWeight || weight(k-1) < startWeight {
			t.Errorf("decayBars(%v, %d) = %d: weight %g there, %g a bar before", c.beta, c.stages, k, weight(k), weight(k-1))
		}
	}
	if decayBars(1, 1, startWeight) != AllBars {
		t.Error("a recursion that doesn't shrink should need every bar")
	}
	// An EMA(20) needs about 13.8 × 21 bars past its seed; Wilder's 14 about 27.6 × 14.
	if b := emaReach(20); b < 280 || b > 330 {
		t.Errorf("emaReach(20) = %d", b)
	}
	if b := wilderReach(14); b < 380 || b > 420 {
		t.Errorf("wilderReach(14) = %d", b)
	}
}
