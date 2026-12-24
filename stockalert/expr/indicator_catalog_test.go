package expr

import (
	"encoding/json"
	"os"
	"sort"
	"strings"
	"testing"

	"stockalert/indicator"
)

// reit-viz/shared/indicatorCatalog.json lists every indicator on Charts and in
// this engine, with whether the two agree (reit-viz/docs/indicator-set-parity-plan.md
// §3.1). This test fails while a registered function is missing from it, so a new
// indicator can't arrive without saying what Charts has for it.
// Its Charts side is checked by reit-viz/scripts/indicator-catalog.test.ts.

type indicatorCatalog struct {
	// The engine functions in price units: viz draws them on the candles (Open in Charts' Alert indicators).
	PriceUnits []string `json:"priceUnits"`
	Entries    []struct {
		ID     string   `json:"id"`
		Engine []string `json:"engine"`
		Charts []string `json:"charts"`
		Status string   `json:"status"`
		Note   string   `json:"note"`
	} `json:"entries"`
}

func TestIndicatorCatalogListsEveryEngineFunction(t *testing.T) {
	raw, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat indicatorCatalog
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatal(err)
	}
	registered := map[string]bool{}
	for _, name := range indicator.NewDefaultRegistry().Names() {
		registered[name] = true
	}

	listed := map[string]string{}
	for _, e := range cat.Entries {
		for _, name := range e.Engine {
			if other, dup := listed[name]; dup {
				t.Errorf("%s is listed under both %s and %s", name, other, e.ID)
			}
			listed[name] = e.ID
			if !registered[name] {
				t.Errorf("%s (entry %s) isn't a registered function", name, e.ID)
			}
		}
		hasEngine, hasCharts := len(e.Engine) > 0, len(e.Charts) > 0
		switch e.Status {
		case "same", "unchecked":
			if !hasEngine || !hasCharts {
				t.Errorf("%s is %q but doesn't name both sides", e.ID, e.Status)
			}
		case "differs":
			if !hasEngine || !hasCharts || e.Note == "" {
				t.Errorf("%s differs: it needs both sides and a note saying how", e.ID)
			}
		case "engine-only", "building-block":
			if !hasEngine || hasCharts {
				t.Errorf("%s is %q but its sides say otherwise", e.ID, e.Status)
			}
		case "charts-only":
			if hasEngine || !hasCharts {
				t.Errorf("%s is %q but its sides say otherwise", e.ID, e.Status)
			}
		case "never":
			if hasEngine || !hasCharts || e.Note == "" {
				t.Errorf("%s is %q: Charts only, with a note saying why", e.ID, e.Status)
			}
		case "bridge":
			// A Charts indicator that draws the engine's own numbers for any expression (the Alert indicator).
			if hasEngine || !hasCharts || e.Note == "" {
				t.Errorf("%s is %q: a Charts key with no engine names, and a note saying how", e.ID, e.Status)
			}
		case "data":
			// A workbook series viz sends, which the engine computes on its own bars (valuation, indicator/valuation.go):
			// Charts draws the metric itself, so no Charts key.
			if !hasEngine || hasCharts || e.Note == "" {
				t.Errorf("%s is %q: engine names only, and a note saying where its numbers come from", e.ID, e.Status)
			}
		default:
			t.Errorf("%s: unknown status %q", e.ID, e.Status)
		}
	}

	var missing []string
	for name := range registered {
		if listed[name] == "" {
			missing = append(missing, name)
		}
	}
	for alias, target := range indicatorAliases {
		if listed[target] == "" {
			missing = append(missing, alias+" (an alias of "+target+")")
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		t.Errorf("registered but not in reit-viz/shared/indicatorCatalog.json: %s\n"+
			"Add each to an entry, with what Charts has for it (or why nothing).", strings.Join(missing, ", "))
	}
}

// The list's priceUnits is this engine's own price-unit table (PaneFor, from overlayIndicators): Open in Charts puts
// those functions on the candles and the rest in panes of their own (reit-viz condition-indicators.ts).
func TestIndicatorCatalogPriceUnitsArePaneFor(t *testing.T) {
	raw, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat indicatorCatalog
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatal(err)
	}
	inList := map[string]bool{}
	for _, name := range cat.PriceUnits {
		if inList[name] {
			t.Errorf("priceUnits lists %s twice", name)
		}
		inList[name] = true
	}
	listed := map[string]bool{}
	for _, e := range cat.Entries {
		for _, name := range e.Engine {
			listed[name] = true
			pane, _ := PaneFor(name)
			if (pane == "price") != inList[name] {
				t.Errorf("%s: PaneFor says %q, but priceUnits %s it", name, pane, map[bool]string{true: "lists", false: "doesn't list"}[inList[name]])
			}
		}
	}
	for _, name := range cat.PriceUnits {
		if !listed[name] {
			t.Errorf("priceUnits lists %s, which no entry names", name)
		}
	}
}
