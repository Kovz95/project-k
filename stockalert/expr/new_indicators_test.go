package expr

import (
	"testing"

	"stockalert/indicator"
)

// TestNewIndicatorsResolveAndEval parses and evaluates a condition for every
// newly-added indicator against the real default registry. It verifies the full
// path — parse → positional remap → registry lookup → evaluate — so a missing
// registration ("unknown indicator"), a dropped period, or a panic surfaces as
// an error here rather than silently in production.
func TestNewIndicatorsResolveAndEval(t *testing.T) {
	data := testOHLCV(250)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	exprs := []string{
		// Moving averages
		"kalman(25, 1)[-1] > 0",
		"vwma(20)[-1] > 0",
		"alma(9, 0.85, 6)[-1] > 0",
		"zlema(20)[-1] > 0",
		"vidya(14)[-1] > 0",
		"mcginley(14)[-1] > 0",
		"dema(20)[-1] > 0",
		"tema(20)[-1] > 0",
		"wma(20)[-1] > 0",
		"trima(20)[-1] > 0",
		"rma(14)[-1] > 0",
		// Oscillators / flow
		"trix(15)[-1] > -100",
		"ppo(12, 26)[-1] > -100",
		"ult_osc(7, 14, 28)[-1] > 0",
		"cmf(20)[-1] > -2",
		"chaikin_osc(3, 10)[-1] > -1e15",
		"vortex_plus(14)[-1] > 0",
		"vortex_minus(14)[-1] > 0",
		"choppiness(14)[-1] > 0",
		"fisher(9)[-1] > -100",
		"fisher(9, type='trigger')[-1] > -100",
		"connors_rsi(3, 2, 100)[-1] > 0",
		// Channels / VWAP
		"vwap(20)[-1] > 0",
		"keltner_upper(20, 2, 10)[-1] > 0",
		"keltner_middle(20, 2, 10)[-1] > 0",
		"keltner_lower(20, 2, 10)[-1] > 0",
		// Crossover form (two-bar), exercises the parser + eval on the [-2] index too
		"(vortex_plus(14)[-1] > vortex_minus(14)[-1]) and (vortex_plus(14)[-2] <= vortex_minus(14)[-2])",
		"(keltner_upper(20, 2, 10)[-1] < Close[-1]) and (keltner_upper(20, 2, 10)[-2] >= Close[-2])",
	}

	for _, e := range exprs {
		if _, err := eval.EvalCondition(data, e, nil); err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", e, err)
		}
	}
}

// TestNewCategoryEmittedExpressions evaluates the exact expression shapes the new
// UI condition categories emit (price-vs-indicator crosses, band-inside checks,
// zero/level crosses, signal-line crosses, between ranges), proving the
// frontend-serializer → backend-evaluator round trip for each new category.
func TestNewCategoryEmittedExpressions(t *testing.T) {
	data := testOHLCV(250)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	exprs := []string{
		"(kalman(25, 1)[-1] < Close[-1]) and (kalman(25, 1)[-2] >= Close[-2])",              // kalman price cross above
		"(vwap(20)[-1] < Close[-1]) and (vwap(20)[-2] >= Close[-2])",                          // vwap price cross above
		"(Close[-1] < keltner_upper(20, 2, 10)[-1]) and (Close[-1] > keltner_lower(20, 2, 10)[-1])", // keltner inside channel
		"(Close[-1] > keltner_upper(20, 2, 10)[-1]) and (Close[-2] <= keltner_upper(20, 2, 10)[-2])", // keltner breakout up
		"(trix(15)[-1] >= -1) and (trix(15)[-1] <= 1)",                                       // trix between
		"(ppo(12, 26)[-1] > 0) and (ppo(12, 26)[-2] <= 0)",                                   // ppo cross above zero
		"ult_osc(7, 14, 28)[-1] > 70",                                                        // ult_osc overbought
		"cmf(20)[-1] > 0.1",                                                                  // cmf level
		"(chaikin_osc(3, 10)[-1] > 0) and (chaikin_osc(3, 10)[-2] <= 0)",                     // chaikin cross zero
		"(vortex_plus(14)[-1] > vortex_minus(14)[-1]) and (vortex_plus(14)[-2] <= vortex_minus(14)[-2])", // vortex bullish cross
		"choppiness(14)[-1] < 38.2",                                                          // choppiness trending
		"(fisher(9)[-1] > fisher(9, type='trigger')[-1]) and (fisher(9)[-2] <= fisher(9, type='trigger')[-2])", // fisher trigger cross
		"connors_rsi(3, 2, 100)[-1] > 90",                                                    // connors overbought
	}

	for _, e := range exprs {
		if _, err := eval.EvalCondition(data, e, nil); err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", e, err)
		}
	}
}
