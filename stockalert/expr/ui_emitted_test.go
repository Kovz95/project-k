package expr

import (
	"testing"

	"stockalert/indicator"
)

// TestUIEmittedExpressions evaluates the exact expression strings the Add-Alert /
// Scanner condition builder emits for the new categories (Tier-3 indicators and
// generic transforms), guaranteeing the TS serializer → Go evaluator round trip.
// The strings here mirror conditionEntryToExpressionRaw in types.ts verbatim.
func TestUIEmittedExpressions(t *testing.T) {
	data := testOHLCV(300)
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	exprs := []string{
		// Coppock
		"coppock(10, 14, 11)[-1] > 0",
		"(coppock(10, 14, 11)[-1] > 0) and (coppock(10, 14, 11)[-2] <= 0)",
		"coppock(10, 14, 11)[-1] > coppock(10, 14, 11)[-2]",
		// Elder Ray
		"elder_bull(13)[-1] > 0",
		"(elder_bull(13)[-1] > 0) and (elder_bull(13)[-1] < elder_bull(13)[-2])",
		"(elder_bear(13)[-1] < 0) and (elder_bear(13)[-1] > elder_bear(13)[-2])",
		// Klinger
		"(klinger(34, 55)[-1] > 0) and (klinger(34, 55)[-2] <= 0)",
		"(klinger(34, 55)[-1] > klinger_signal(34, 55, 13)[-1]) and (klinger(34, 55)[-2] <= klinger_signal(34, 55, 13)[-2])",
		// Historical Volatility
		"hist_vol(20, 252)[-1] > 30",
		"hist_vol(20, 252)[-1] > hist_vol(20, 252)[-2]",
		// TTM Squeeze (keyword args, boolean == comparisons)
		"squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 1",
		"squeeze_off(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 1",
		"(squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-2] == 1) and (squeeze_on(bb_length=20, bb_mult=2, kc_length=20, kc_mult=1.5)[-1] == 0)",
		"squeeze_momentum(kc_length=20)[-1] > 0",
		// Indicator crossover (generic)
		"crossover(rsi(14), 30)[-1] == 1",
		"crossunder(rsi(14), 70)[-1] == 1",
		"cross(ema(10), sma(50))[-1] == 1",
		// Rolling high/low
		"Close[-1] >= highest(Close, 20)[-1]",
		"Close[-1] > highest(Close, 20)[-2]",
		"rsi(14)[-1] <= lowest(rsi(14), 20)[-1]",
		// Indicator trend
		"rising(rsi(14), 3)[-1] == 1",
		"falling(rsi(14), 3)[-1] == 1",
		"slope(rsi(14), 3)[-1] > 0",
		"change(rsi(14), 3)[-1] > 0",
		// Arithmetic (spread / ratio + between)
		"Close[-1] - sma(20)[-1] > 0",
		"(Close[-1] - sma(20)[-1] >= 0) and (Close[-1] - sma(20)[-1] <= 5)",
		"Close[-1] / sma(20)[-1] > 1",
		// Event timing (bars since / streak)
		"bars_since(crossover(rsi(14), 30))[-1] < 5",
		"bars_since(crossunder(rsi(14), 70))[-1] < 5",
		"streak(rising(rsi(14), 1))[-1] > 5",
		"streak(falling(Close, 1))[-1] > 5",
		// TD DeMarker
		"td_demarker(13)[-1] > 0.7",
		"td_demarker(13)[-1] < 0.3",
		"(td_demarker(13)[-1] > 0.3) and (td_demarker(13)[-2] <= 0.3)",
		"(td_demarker(13)[-1] < 0.7) and (td_demarker(13)[-2] >= 0.7)",
		// TD REI
		"td_rei(5)[-1] > 40",
		"td_rei(5)[-1] < -40",
		"(td_rei(5)[-1] > 0) and (td_rei(5)[-2] <= 0)",
		"(td_rei(5)[-1] < 0) and (td_rei(5)[-2] >= 0)",
		// TD Sequential (bare names + keyword flavor)
		"(td_setup[-1] == 9) and (td_setup[-2] != 9)",
		"(td_setup[-1] == -9) and (td_setup[-2] != -9)",
		"td_perfection[-1] == 1",
		"td_perfection[-1] == -1",
		"td_setup[-1] == 1",
		"td_setup[-1] == -1",
		"(td_countdown(flavor='standard')[-1] == 13) and (td_countdown(flavor='standard')[-2] != 13)",
		"(td_countdown(flavor='aggressive')[-1] == -13) and (td_countdown(flavor='aggressive')[-2] != -13)",
		"td_setup[-1] == 8",
		"(td_countdown(flavor='standard')[-1] == 12) and (td_countdown(flavor='standard')[-2] != 12)",
		// TDST
		"(Close[-1] > tdst_resistance[-1]) and (Close[-2] <= tdst_resistance[-2])",
		"(Close[-1] < tdst_support[-1]) and (Close[-2] >= tdst_support[-2])",
		"Close[-1] > tdst_resistance[-1]",
		"Close[-1] < tdst_support[-1]",
		// TD Combo
		"(td_combo[-1] == 13) and (td_combo[-2] != 13)",
		"(td_combo[-1] == -13) and (td_combo[-2] != -13)",
		"(td_combo[-1] == 12) and (td_combo[-2] != 12)",
		"(td_combo[-1] == -12) and (td_combo[-2] != -12)",
	}

	for _, e := range exprs {
		if _, err := eval.EvalCondition(data, e, nil); err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", e, err)
		}
	}
}
