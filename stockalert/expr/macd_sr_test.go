package expr

import (
	"testing"

	"stockalert/indicator"
)

// Every condition shape the Add-Alert / Scanner builder emits for the MACD S/R
// category must parse and evaluate without error.
func TestEvalMACDSRConditions(t *testing.T) {
	data := zigzagOHLCV(120)
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	fn := "(fast=3, slow=6, signal=3, lookback=3)"
	conditions := []string{
		"macd_sr_break_down" + fn + "[-1] == 1",
		"macd_sr_break_up" + fn + "[-1] == 1",
		"macd_sr_new_support" + fn + "[-1] == 1",
		"macd_sr_new_resistance" + fn + "[-1] == 1",
		"macd_sr_new_level" + fn + "[-1] == 1",
		"macd_sr_support_dist" + fn + "[-1] <= 1.5",
		"macd_sr_resistance_dist" + fn + "[-1] <= 1.5",
		"macd_sr_support_count" + fn + "[-1] >= 1",
		"macd_sr_resistance_count" + fn + "[-1] >= 1",
		"Close[-1] > macd_sr_support" + fn + "[-1]",
		"Close[-1] < macd_sr_resistance" + fn + "[-1]",
		"macd_sr_support(fast=12, slow=26, signal=9, lookback=6, ma_type='SMA', signal_ma_type='SMA')[-1] > 0",
		"bars_since(macd_sr_new_support" + fn + ")[-1] < 5",
	}
	for _, c := range conditions {
		if _, err := eval.EvalCondition(data, c, nil); err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", c, err)
		}
	}
}

func TestMACDSRPositionalRemap(t *testing.T) {
	op, err := ParseOperand("macd_sr_support(12, 26, 9, 6)[-1]")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]float64{"fast": 12, "slow": 26, "signal": 9, "lookback": 6}
	for k, v := range want {
		got, ok := op.Params[k]
		if !ok {
			t.Fatalf("param %q missing from %v", k, op.Params)
		}
		if f, isF := got.(float64); !isF || f != v {
			if i, isI := got.(int); !isI || float64(i) != v {
				t.Fatalf("param %q = %v (%T), want %v", k, got, got, v)
			}
		}
	}
	for k := range op.Params {
		if len(k) > 5 && k[:5] == "_pos_" {
			t.Fatalf("leftover positional key %q", k)
		}
	}
}

func TestMACDSRPaneClassification(t *testing.T) {
	for _, name := range []string{"macd_sr_support", "macd_sr_resistance"} {
		if pane, overlay := PaneFor(name); !overlay || pane != "price" {
			t.Fatalf("%s: pane=%s overlay=%v, want price overlay", name, pane, overlay)
		}
	}
	for _, name := range []string{"macd_sr_support_dist", "macd_sr_break_down", "macd_sr_support_count"} {
		if pane, overlay := PaneFor(name); overlay || pane != "macd_sr" {
			t.Fatalf("%s: pane=%s overlay=%v, want macd_sr pane", name, pane, overlay)
		}
	}
	if pane, _ := PaneFor("macd_line"); pane != "macd" {
		t.Fatalf("macd_line pane = %s, want macd", pane)
	}
}
