package alert

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/indicator"
)

// A check skipped before any price is read (the alert is off, or it already
// fired today) writes an audit row without prices, as a check whose prices
// failed does. The row says why it was skipped, so the audit pages don't count
// it as a failed price read (alert_service's auditSkipped).
func TestSkippedCheckSaysWhy(t *testing.T) {
	lastAudit := func(ch *Checker) DeferredAudit {
		t.Helper()
		if len(ch.deferredAudits) == 0 {
			t.Fatal("no audit row was kept")
		}
		return ch.deferredAudits[len(ch.deferredAudits)-1]
	}

	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	ch.cache.Set("TST", "hourly", ohlcvWithDates([]string{thu2, fri2}, []float64{190, 185}))

	fired := singleAlert("1h", `["Close[-1] > 100"]`, false)
	fired.Ticker = pgtype.Text{String: "TST", Valid: true}
	fired.LastTriggered = pgtype.Timestamptz{Time: time.Now(), Valid: true}
	res := ch.checkSingleAlert(context.Background(), &fired, "hourly")
	if !res.Skipped || res.Triggered || res.SkipReason != SkipAlreadyTriggered {
		t.Fatalf("an alert that fired today: skipped=%v triggered=%v reason=%q", res.Skipped, res.Triggered, res.SkipReason)
	}
	if a := lastAudit(ch); a.TriggerReason != SkipAlreadyTriggered || a.PriceDataPulled || a.ConditionsEvaluated || a.ErrorMessage != "" {
		t.Errorf("its audit row = %+v, want the reason %q and no prices, evaluation or error", a, SkipAlreadyTriggered)
	}

	off := singleAlert("1h", `["Close[-1] > 100"]`, false)
	off.Ticker = pgtype.Text{String: "TST", Valid: true}
	off.Action = pgtype.Text{String: "off", Valid: true}
	res = ch.checkSingleAlert(context.Background(), &off, "hourly")
	if !res.Skipped || res.SkipReason != SkipDisabled {
		t.Fatalf("an alert that is off: skipped=%v reason=%q", res.Skipped, res.SkipReason)
	}
	if a := lastAudit(ch); a.TriggerReason != SkipDisabled || a.PriceDataPulled || a.ErrorMessage != "" {
		t.Errorf("its audit row = %+v, want the reason %q", a, SkipDisabled)
	}

	// A check that was made keeps its own reason, and one whose prices are
	// missing keeps its error: neither reads as skipped.
	made := singleAlert("1h", `["Close[-1] > 100"]`, false)
	made.Ticker = pgtype.Text{String: "TST", Valid: true}
	if res = ch.checkSingleAlert(context.Background(), &made, "hourly"); !res.Triggered {
		t.Fatal("the same alert, not yet fired today, should trigger")
	}
	if a := lastAudit(ch); a.TriggerReason != "conditions_met" || !a.PriceDataPulled {
		t.Errorf("a check that fired: audit row = %+v", a)
	}
	missing := singleAlert("1h", `["Close[-1] > 100"]`, false)
	missing.Ticker = pgtype.Text{String: "NONE", Valid: true}
	if res = ch.checkSingleAlert(context.Background(), &missing, "hourly"); res.Error == nil || res.Skipped {
		t.Fatalf("a name without bars: err=%v skipped=%v, want an error", res.Error, res.Skipped)
	}
	if a := lastAudit(ch); a.ErrorMessage == "" || a.TriggerReason != "" || a.PriceDataPulled {
		t.Errorf("a check whose prices are missing: audit row = %+v, want an error and no reason", a)
	}
}
