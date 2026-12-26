package inbox

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"time"

	db "stockalert/database/generated"
	"stockalert/discord"
)

// System events (P6): the worker's status messages (job started, complete,
// skipped, failed; worker online, stopped), the ones discord.StatusNotifier
// sends to the status webhooks. They're stored only for channels with a
// "system" rule, and "All alerts" leaves them out.

// RuleSystem routes system events to a channel; the rule's value is the
// lowest level it shows.
const RuleSystem = "system"

// System event levels, lowest first.
const (
	LevelInfo    = "info"    // started, complete, worker online/stopped
	LevelWarning = "warning" // skipped (e.g. FMP's bar not published yet)
	LevelError   = "error"   // the job failed
)

// LevelRank orders levels; an unknown level counts as info.
func LevelRank(level string) int {
	switch level {
	case LevelWarning:
		return 1
	case LevelError:
		return 2
	default:
		return 0
	}
}

// ValidLevel reports whether s names a level.
func ValidLevel(s string) bool { return s == LevelInfo || s == LevelWarning || s == LevelError }

// SystemEvent is the payload of a SourceSystem notification (the system JSON
// column). Timeframe and Exchange go in the row's own columns.
type SystemEvent struct {
	Kind  string   `json:"kind"` // job_started | job_complete | job_skipped | job_error | worker_online | worker_stopped
	Level string   `json:"level"`
	Title string   `json:"title"`
	Lines []string `json:"lines,omitempty"`

	Timeframe string `json:"-"` // hourly | daily | weekly | monthly; "" = every cadence
	Exchange  string `json:"-"`
}

// etTime writes a job's start into its stored text, always in New York time and
// in this one format: viz finds it there and shows it in the reader's zone
// (localizeJobLine in reit-viz/client/src/lib/timeFormat.ts).
func etTime(t time.Time) string {
	if loc, err := time.LoadLocation("America/New_York"); err == nil {
		t = t.In(loc)
	}
	return t.Format("2006-01-02 03:04:05 PM") + " ET"
}

func count(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

// JobStarted is the event for a job starting on exchange.
func JobStarted(timeframe, exchange string, runTime time.Time) SystemEvent {
	return SystemEvent{
		Kind: "job_started", Level: LevelInfo, Timeframe: timeframe, Exchange: exchange,
		Title: fmt.Sprintf("%s %s check started", exchange, timeframe),
		Lines: []string{"Started " + etTime(runTime)},
	}
}

// JobComplete is the event for a job finishing; either stats may be nil.
func JobComplete(timeframe, exchange string, runTime time.Time, duration time.Duration, p *discord.PriceStats, a *discord.AlertStats) SystemEvent {
	lines := []string{fmt.Sprintf("Started %s, took %s", etTime(runTime), discord.FormatDuration(duration.Seconds()))}
	if p != nil {
		lines = append(lines, fmt.Sprintf("Prices: %d of %d updated · %d failed · %d skipped", p.Updated, p.Total, p.Failed, p.Skipped))
	}
	if a != nil {
		lines = append(lines, fmt.Sprintf("Alerts: %d checked · %d triggered · %d not triggered · %d skipped · %d no data · %s",
			a.Total, a.Triggered, a.NotTriggered, a.Skipped, a.NoData, count(a.Errors, "error", "errors")))
	}
	return SystemEvent{
		Kind: "job_complete", Level: LevelInfo, Timeframe: timeframe, Exchange: exchange,
		Title: fmt.Sprintf("%s %s check complete", exchange, timeframe),
		Lines: lines,
	}
}

// JobSkipped is the event for a job that stopped early and will be re-run or
// was not needed.
func JobSkipped(timeframe, exchange string, runTime time.Time, reason string) SystemEvent {
	return SystemEvent{
		Kind: "job_skipped", Level: LevelWarning, Timeframe: timeframe, Exchange: exchange,
		Title: fmt.Sprintf("%s %s check skipped", exchange, timeframe),
		Lines: []string{reason, "Started " + etTime(runTime)},
	}
}

// JobFailed is the event for a job that failed.
func JobFailed(timeframe, exchange string, runTime time.Time, errMsg string) SystemEvent {
	return SystemEvent{
		Kind: "job_error", Level: LevelError, Timeframe: timeframe, Exchange: exchange,
		Title: fmt.Sprintf("%s %s check failed", exchange, timeframe),
		Lines: []string{errMsg, "Started " + etTime(runTime)},
	}
}

// WorkerLifecycle is the event for the worker coming online or stopping. One
// event covers every cadence (Discord gets one per status webhook), so it has
// no timeframe and reaches every system rule that takes info.
func WorkerLifecycle(online bool) SystemEvent {
	if online {
		return SystemEvent{Kind: "worker_online", Level: LevelInfo, Title: "Worker online",
			Lines: []string{"The scheduler worker started; hourly, daily, weekly and monthly jobs will run."}}
	}
	return SystemEvent{Kind: "worker_stopped", Level: LevelInfo, Title: "Worker stopped",
		Lines: []string{"The scheduler worker shut down (usually a deploy); jobs resume when it restarts."}}
}

// SystemRule is one channel's system rule.
type SystemRule struct {
	ChannelID  string
	MinLevel   string   // info | warning | error ("" = info)
	Timeframes []string // empty = every timeframe
}

// SystemChannels returns the channels ev goes to, each once, in rule order.
// An event without a timeframe matches every rule's timeframes.
func SystemChannels(rules []SystemRule, ev SystemEvent) []string {
	tf := ""
	if ev.Timeframe != "" {
		tf = discord.NormalizeTimeframe(ev.Timeframe)
	}
	var out []string
	for _, r := range rules {
		if LevelRank(ev.Level) < LevelRank(r.MinLevel) {
			continue
		}
		if tf != "" && len(r.Timeframes) > 0 && !slices.Contains(r.Timeframes, tf) {
			continue
		}
		if !slices.Contains(out, r.ChannelID) {
			out = append(out, r.ChannelID)
		}
	}
	return out
}

// WriteSystem stores ev for the channels whose system rule takes it and
// returns its id, or 0 without storing anything when no channel does.
func (s *Store) WriteSystem(ctx context.Context, ev SystemEvent) (int64, error) {
	rows, err := db.New(s.pool).ListInboxSystemRules(ctx)
	if err != nil {
		return 0, fmt.Errorf("list system rules: %w", err)
	}
	rules := make([]SystemRule, len(rows))
	for i, r := range rows {
		rules[i] = SystemRule{ChannelID: r.ChannelID, MinLevel: r.Value, Timeframes: r.Timeframes}
	}
	channels := SystemChannels(rules, ev)
	if len(channels) == 0 {
		return 0, nil
	}
	payload := ev
	n := Notification{
		Source:    SourceSystem,
		AlertName: ev.Title,
		Timeframe: timeframeColumn(ev.Timeframe),
		Exchange:  ev.Exchange,
		System:    &payload,
	}
	return s.WriteTo(ctx, n, channels)
}

func timeframeColumn(tf string) string {
	if tf == "" {
		return ""
	}
	return discord.NormalizeTimeframe(tf)
}

// SystemRecorder stores system events for the worker. Record never fails the
// caller: it has its own timeout, detached from the job's context (a failed
// job's context may already be done), and only logs errors. A nil
// *SystemRecorder records nothing.
type SystemRecorder struct {
	store   *Store
	logger  *slog.Logger
	timeout time.Duration
}

// NewSystemRecorder records through store.
func NewSystemRecorder(store *Store, logger *slog.Logger) *SystemRecorder {
	if logger == nil {
		logger = slog.Default()
	}
	return &SystemRecorder{store: store, logger: logger, timeout: 10 * time.Second}
}

// Record stores ev if any channel takes it.
func (r *SystemRecorder) Record(ctx context.Context, ev SystemEvent) {
	if r == nil || r.store == nil {
		return
	}
	rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), r.timeout)
	defer cancel()
	if _, err := r.store.WriteSystem(rctx, ev); err != nil {
		r.logger.Warn("inbox: storing a system event failed; Discord unaffected", "kind", ev.Kind, "exchange", ev.Exchange, "error", err)
	}
}
