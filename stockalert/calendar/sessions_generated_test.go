package calendar

import (
	"testing"
	"time"
)

// TestRegularSessionCloseComplete guards the generated RegularSessionClose map:
// every scheduled exchange must have a close entry, and every timezone must load.
// If this fails after a regen, scripts/codegen/gen_calendar.py dropped or broke an
// exchange.
func TestRegularSessionCloseComplete(t *testing.T) {
	for ex := range ExchangeSchedules {
		spec, ok := RegularSessionClose[ex]
		if !ok {
			t.Errorf("%s: missing from RegularSessionClose (regenerate sessions_generated.go)", ex)
			continue
		}
		if _, err := time.LoadLocation(spec.TZ); err != nil {
			t.Errorf("%s: invalid timezone %q: %v", ex, spec.TZ, err)
		}
		if spec.H < 0 || spec.H > 23 || spec.M < 0 || spec.M > 59 {
			t.Errorf("%s: invalid close time %02d:%02d", ex, spec.H, spec.M)
		}
	}
}
