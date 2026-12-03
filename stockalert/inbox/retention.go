package inbox

import (
	"context"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	db "stockalert/database/generated"
)

// DefaultRetentionDays is how long notifications are kept when
// INBOX_RETENTION_DAYS is unset.
const DefaultRetentionDays = 90

// RetentionFromEnv returns how long to keep notifications: INBOX_RETENTION_DAYS
// days (default 90). 0 or a negative value turns pruning off and returns 0;
// an unparseable value falls back to the default.
func RetentionFromEnv(logger *slog.Logger) time.Duration {
	days := DefaultRetentionDays
	if v := strings.TrimSpace(os.Getenv("INBOX_RETENTION_DAYS")); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			if logger != nil {
				logger.Warn("inbox: INBOX_RETENTION_DAYS is not a number; using the default",
					"value", v, "default_days", DefaultRetentionDays)
			}
		} else {
			days = n
		}
	}
	if days <= 0 {
		return 0
	}
	return time.Duration(days) * 24 * time.Hour
}

// RunRetention deletes notifications older than keep (with their
// deliveries) after firstDelay, then every interval, until ctx is done.
// Failures are logged and retried at the next tick. keep <= 0 returns at once.
func RunRetention(ctx context.Context, q *db.Queries, keep, firstDelay, interval time.Duration, logger *slog.Logger) {
	if keep <= 0 {
		logger.Info("inbox: retention disabled (INBOX_RETENTION_DAYS <= 0)")
		return
	}
	timer := time.NewTimer(firstDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		cutoff := time.Now().Add(-keep)
		runCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
		n, err := Prune(runCtx, q, cutoff)
		cancel()
		switch {
		case err != nil:
			logger.Warn("inbox: retention prune failed", "error", err, "deleted", n)
		case n > 0:
			logger.Info("inbox: pruned old notifications", "deleted", n, "cutoff", cutoff.Format(time.RFC3339))
		}
		timer.Reset(interval)
	}
}
