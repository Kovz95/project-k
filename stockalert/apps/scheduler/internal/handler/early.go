package handler

import (
	"time"

	"stockalert/apps/scheduler/internal/tasks"
	"stockalert/calendar"
)

// A scheduled daily, weekly or monthly task runs at the moment its exchange's
// session bar becomes final (calendar.DailyBarFinalAt: the regular close +
// calendar.DailyRunOffset). One that fires after the session's close but
// before that moment was queued for an earlier time, before the exchange's
// run offset grew (2026-12-04: Buenos Aires, Budapest and Mexico moved from
// close + 40 to + 150 / + 90 while their runs sat in the queue). Run then, the
// job would read the previous session's bar (calendar.LastFinalSession),
// re-fire yesterday's triggers, and set last_triggered to today, so the real
// run later in the day would skip those alerts.
//
// Such a task finishes as a no-op instead. It must finish successfully: that
// releases its asynq uniqueness lock, and the schedule loop's next cycle
// (within 15 minutes) queues the run at its current time. A failed or
// archived task would hold the lock until 12 hours past its run time.
//
// Manual runs ("Run now", tasks.Payload.Manual) are left alone.

// firedBeforeBarFinal reports whether now falls after the exchange's session
// close today (local) and before that session's bar is final, and when it
// will be. False on a non-trading day and for an exchange without session data.
func firedBeforeBarFinal(exchange string, now time.Time) (final time.Time, early bool) {
	sessionClose, ok := calendar.SessionClose(exchange, now)
	if !ok {
		return time.Time{}, false
	}
	day := time.Date(sessionClose.Year(), sessionClose.Month(), sessionClose.Day(), 0, 0, 0, 0, time.UTC)
	final, ok = calendar.DailyBarFinalAt(exchange, day)
	if !ok {
		return time.Time{}, false
	}
	return final, !now.Before(sessionClose) && now.Before(final)
}

// skipEarlyScheduledRun logs and reports true when a scheduled task fired
// before its session's bar is final (see above); the handler then returns nil.
func (c *Common) skipEarlyScheduledRun(p tasks.Payload, job string, now time.Time) bool {
	if p.Manual {
		return false
	}
	final, early := firedBeforeBarFinal(p.Exchange, now)
	if !early {
		return false
	}
	c.Logger.Warn("scheduled run fired before the session's bar is final (queued before its run time moved); skipping, the schedule queues it again",
		"exchange", p.Exchange, "job", job, "bar_final_at", final.UTC().Format(time.RFC3339))
	return true
}
