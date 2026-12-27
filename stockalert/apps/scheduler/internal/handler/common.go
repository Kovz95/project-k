package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
	"stockalert/inbox"

	"stockalert/apps/scheduler/internal/hourlyneed"
	"stockalert/apps/scheduler/internal/price"
	"stockalert/apps/scheduler/internal/status"
)

// hourlyCloseGrace is how long after an exchange's close an hourly task still
// runs. The day's last candle closes at the close and its run fires 10 minutes
// later (NYSE 16:10), so this needs to cover that plus some queue delay.
const hourlyCloseGrace = 30 * time.Minute

// ShadowRecord is one triggered alert written for shadow comparison.
type ShadowRecord struct {
	AlertID string `json:"alert_id"`
	Ticker  string `json:"ticker"`
}

// ShadowOutput is the JSON written when SCHEDULER_SHADOW_MODE is set.
type ShadowOutput struct {
	Exchange   string         `json:"exchange"`
	Timeframe  string         `json:"timeframe"`
	UTC        string         `json:"utc_timestamp"`
	Triggered  []ShadowRecord `json:"triggered"`
	Total      int            `json:"total"`
	TriggeredN int            `json:"triggered_count"`
	Errors     int            `json:"errors"`
	Skipped    int            `json:"skipped"`
	NoData     int            `json:"no_data"`
}

// Common holds shared dependencies for all job handlers.
type Common struct {
	Queries        *db.Queries
	Checker        *alert.Checker
	Router         discord.WebhookRouter
	Accum          discord.AccumFlusher
	Notifier       *discord.Notifier
	Updater        *price.Updater
	Status         *status.Manager
	Logger         *slog.Logger
	JobTimeout     time.Duration
	Portfolios     *discord.PortfolioResolver
	CustomChannels *discord.CustomChannelResolver
	TickerChannels *discord.TickerChannelResolver

	// Inbox stores triggered alerts for the app's in-app channels, alongside
	// Discord (docs/IN_APP_ALERT_CHANNELS_PLAN.md). Nil when INBOX_ENABLED=false.
	// It is flushed before the Discord accumulator, and its errors are only
	// logged: in-app delivery never blocks or fails Discord, or the job.
	Inbox inbox.Sink

	// System records the same status events as the Discord status webhooks
	// (job start, complete, skipped, error) for in-app "System" channels; the
	// worker's main records worker online/stopped once per change. Nil when
	// INBOX_ENABLED=false; never fails a job.
	System *inbox.SystemRecorder

	// Discord webhooks for status (start/complete/error). Empty = no status notifications.
	WebhookDaily   string
	WebhookWeekly  string
	WebhookMonthly string
	WebhookHourly  string

	// HourlyAllTickers restores the old behaviour of fetching hourly bars for
	// every ticker on the exchange (SCHEDULER_HOURLY_ALL_TICKERS=true). Off by
	// default: only tickers that some alert needs hourly are fetched.
	HourlyAllTickers bool

	// ShadowDir: when non-empty, write trigger results to this dir for Go vs Python comparison.
	ShadowDir string
}

// NotifyWorkerLifecycle sends a start or stop Discord message to the channel for the given task type.
// taskType must be "daily", "weekly", or "hourly"; "enqueue" is intentionally ignored.
// event must be "start" or "stop".
func (c *Common) NotifyWorkerLifecycle(taskType, event string) {
	type mapping struct{ label, tf string }
	labels := map[string]mapping{
		"daily":   {"daily", "1d"},
		"weekly":  {"weekly", "1wk"},
		"monthly": {"monthly", "1mo"},
		"hourly":  {"hourly", "1h"},
	}
	info, ok := labels[taskType]
	if !ok {
		return
	}
	sn := c.statusNotifierFor(info.label, info.tf)
	if sn == nil {
		c.Logger.Warn("no Discord webhook configured for worker lifecycle events", "task_type", taskType)
		return
	}
	switch event {
	case "start":
		sn.NotifySchedulerStart("Worker online")
	case "stop":
		sn.NotifySchedulerStop()
	}
}

// statusNotifierFor returns a StatusNotifier for the given job type, or nil if webhook is not set.
func (c *Common) statusNotifierFor(jobLabel, timeframe string) *discord.StatusNotifier {
	var url string
	switch jobLabel {
	case "daily":
		url = c.WebhookDaily
	case "weekly":
		url = c.WebhookWeekly
	case "monthly":
		url = c.WebhookMonthly
	case "hourly":
		url = c.WebhookHourly
	default:
		return nil
	}
	if url == "" {
		return nil
	}
	return discord.NewStatusNotifier(c.Notifier, url, jobLabel, timeframe)
}

// Execute runs the full job lifecycle for a single exchange/timeframe:
// check should-run (hourly -> calendar.IsExchangeOpen), notify start, update prices,
// check alerts and accumulate Discord embeds, flush embeds, notify complete/error.
func (c *Common) Execute(ctx context.Context, exchange, timeframe string, statusNotifier *discord.StatusNotifier) (priceStats *discord.PriceStats, alertStats *discord.AlertStats, err error) {
	runTime := time.Now().UTC()
	start := runTime
	logger := c.Logger.With("exchange", exchange, "timeframe", timeframe)

	// Apply the configured per-job timeout (SCHEDULER_JOB_TIMEOUT) when the task
	// carries no deadline of its own. Daily/weekly/monthly enqueues set
	// asynq.Timeout, but hourly enqueues do not — so without this the config was
	// dead for hourly. Only add a bound where none exists; never shorten an
	// existing (asynq) deadline.
	if c.JobTimeout > 0 {
		if _, ok := ctx.Deadline(); !ok {
			var cancel context.CancelFunc
			ctx, cancel = context.WithTimeout(ctx, c.JobTimeout)
			defer cancel()
		}
	}

	// Hourly: skip if exchange is closed, except just after today's close.
	// The session's last candle (NYSE 15:30–16:00) closes at the close, so its
	// run (close + 10 min) always lands after it; hourlyCloseGrace lets that run
	// through. A skip is otherwise a routine outcome (the exchange can close
	// between enqueue and run), logged for diagnostics but intentionally NOT
	// posted to Discord as "skipped", which the operator treated as noise (e.g.
	// recurring "ATHENS is closed").
	if timeframe == "hourly" {
		if !calendar.IsExchangeOpen(exchange, runTime) && !calendar.ClosedWithin(exchange, runTime, hourlyCloseGrace) {
			logger.Info("exchange closed, skipping hourly job (no Discord notification)")
			return nil, nil, fmt.Errorf("%s is closed: %w", exchange, asynq.SkipRetry)
		}
	}

	logger.Info("job starting")

	if statusNotifier != nil {
		statusNotifier.NotifyStart(runTime, exchange)
	}
	c.System.Record(ctx, inbox.JobStarted(timeframe, exchange, runTime))

	if err := c.Status.UpdateRunning(ctx, exchange, timeframe); err != nil {
		logger.Warn("failed to update status to running", "error", err)
	}

	// 1. Update prices.
	// Reserve a window for alert evaluation so a slow/large price update (e.g. big
	// exchanges with many symbols backfilling) can't consume the entire job deadline
	// and starve the alert step below. The alert load + evaluation run on the parent
	// ctx, which retains at least alertReserve once priceCtx expires.
	priceStart := time.Now()
	priceCtx := ctx
	const alertReserve = 5 * time.Minute
	if dl, ok := ctx.Deadline(); ok {
		if budget := time.Until(dl) - alertReserve; budget > time.Minute {
			var cancel context.CancelFunc
			priceCtx, cancel = context.WithTimeout(ctx, budget)
			defer cancel()
		}
	}
	if timeframe == "hourly" && !c.HourlyAllTickers {
		// Hourly bars are one FMP request per ticker per run: fetch only the
		// tickers an alert reads at hourly resolution, not the whole exchange.
		var need []string
		need, err = hourlyneed.Tickers(ctx, c.Queries, exchange)
		if err == nil {
			logger.Info("hourly tickers needed by alerts", "count", len(need))
			priceStats, err = c.Updater.UpdateTickers(priceCtx, exchange, timeframe, need)
		}
	} else {
		priceStats, err = c.Updater.UpdateForExchange(priceCtx, exchange, timeframe)
	}
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			// Price update was truncated by its reserved budget; proceed to alert
			// evaluation with whatever prices were written rather than aborting.
			logger.Warn("price update truncated by deadline; proceeding to alert evaluation with partial prices",
				"error", err,
				"duration_ms", time.Since(priceStart).Milliseconds(),
			)
			err = nil
		} else {
			logger.Error("price update failed", "error", err)
			c.reportError(ctx, runTime, exchange, timeframe, err, statusNotifier)
			return nil, nil, err
		}
	}
	if priceStats == nil {
		priceStats = &discord.PriceStats{}
	}
	logger.Info("prices updated",
		"updated", priceStats.Updated,
		"failed", priceStats.Failed,
		"skipped", priceStats.Skipped,
		"total", priceStats.Total,
		"duration_ms", time.Since(priceStart).Milliseconds(),
	)

	// 2. Load alerts for this exchange + timeframe.
	// Exchange: alerts may be stored with calendar symbol or display name.
	// Timeframe: alerts may be stored as "1d"/"1wk"/"1h" (Streamlit) or "daily"/"weekly"/"hourly".
	exchangesToQuery := []string{exchange}
	if sched, ok := calendar.ExchangeSchedules[exchange]; ok && sched.Name != "" && sched.Name != exchange {
		exchangesToQuery = append(exchangesToQuery, sched.Name)
	}
	timeframesToQuery := alert.TimeframeQueryVariants(timeframe)
	alertQueryStart := time.Now()
	alerts, err := c.Queries.ListAlertsByExchangeAndTimeframes(ctx, db.ListAlertsByExchangeAndTimeframesParams{
		Exchanges:  exchangesToQuery,
		Timeframes: timeframesToQuery,
	})
	if err != nil {
		logger.Error("failed to list alerts", "error", err)
		c.reportError(ctx, runTime, exchange, timeframe, err, statusNotifier)
		return nil, nil, err
	}
	logger.Info("alerts loaded",
		"count", len(alerts),
		"query_duration_ms", time.Since(alertQueryStart).Milliseconds(),
	)

	alertStats = &discord.AlertStats{Total: len(alerts)}
	if len(alerts) == 0 {
		logger.Info("job complete, no alerts to evaluate",
			"duration_s", fmt.Sprintf("%.1f", time.Since(start).Seconds()),
		)
		c.reportSuccess(ctx, runTime, start, exchange, timeframe, priceStats, alertStats, statusNotifier)
		return priceStats, alertStats, nil
	}

	// Daily, weekly and monthly read the session's daily bar: wait for FMP when
	// it's late for the exchange, and never evaluate a ticker whose newest bar
	// is an older session's (freshness.go). Hourly has its own closed-candle rule.
	var checkOpts []alert.CheckOption
	if timeframe != "hourly" {
		if session, ok := calendar.LastFinalSession(exchange, runTime); ok {
			fr, ferr := c.loadBarFreshness(ctx, exchange, alerts, session)
			if ferr != nil {
				logger.Warn("session bar check failed; evaluating without it", "error", ferr)
			} else {
				logger.Info("session bar check",
					"session", session.Format("2006-01-02"),
					"tickers", fr.tickers, "fresh", fr.fresh, "one_session_behind", fr.late)
				if attempt, can := nextRecheck(ctx); can && fr.mostlyLate() {
					msg := fmt.Sprintf("FMP hasn't published the %s daily bar for %d of %d alert tickers yet; re-checking in %s (attempt %d of %d)",
						session.Format("2006-01-02"), fr.late, fr.tickers, SessionBarRecheckDelay, attempt, sessionBarRechecks)
					logger.Warn(msg)
					if statusNotifier != nil {
						statusNotifier.NotifySkipped(runTime, msg)
					}
					c.System.Record(ctx, inbox.JobSkipped(timeframe, exchange, runTime, msg))
					_ = c.Status.UpdatePriceRun(ctx, exchange, timeframe, priceStats)
					return priceStats, nil, fmt.Errorf("%s %s: %w", exchange, timeframe, ErrSessionBarMissing)
				}
				checkOpts = append(checkOpts, alert.WithPrecheck(fr.precheck))
			}
		}
	}

	// Grains, livestock and softs trade part of the futures session: an alert is
	// checked only on an hour its own contract traded (futures_hourly.go).
	if timeframe == "hourly" && exchange == calendar.ExchangeFutures {
		traded, terr := c.loadHourTraded(ctx, alerts, runTime)
		if terr != nil {
			logger.Warn("futures hourly candle check failed; evaluating without it", "error", terr)
		} else {
			checkOpts = append(checkOpts, alert.WithSkip(traded.skip))
		}
	}

	// Pre-warm cache and evaluate
	since := sinceDateForTimeframe(timeframe)
	logger.Debug("pre-warming price cache", "since", since.Format("2006-01-02"))
	if err := c.Checker.PreWarmCache(ctx, alerts, timeframe, since); err != nil {
		logger.Warn("pre-warm cache error", "error", err)
	}
	logger.Debug("price cache pre-warm complete")

	var shadowTriggered []ShadowRecord
	onTriggered := func(a db.Alert, result alert.CheckResult) {
		alertStats.Triggered++
		ticker := alertPrimaryTicker(&a)
		if c.ShadowDir != "" {
			shadowTriggered = append(shadowTriggered, ShadowRecord{AlertID: result.AlertID, Ticker: ticker})
		}
		c.dispatchTriggered(ctx, a, result, exchange, timeframe)
	}
	stats, err := c.Checker.CheckAlerts(ctx, alerts, timeframe, onTriggered, checkOpts...)
	if err != nil {
		logger.Error("check alerts failed", "error", err)
		// Flush any embeds already accumulated for alerts that triggered before
		// the failure, so they are actually sent by THIS job rather than left in
		// the shared accumulator to be flushed (misattributed) by a later job.
		// The inbox goes first, the same as on success.
		c.flushInbox(ctx, logger)
		c.Accum.FlushAll()
		c.reportError(ctx, runTime, exchange, timeframe, err, statusNotifier)
		return nil, nil, err
	}
	alertStats.Triggered = stats.Triggered
	alertStats.NotTriggered = stats.Success - stats.Triggered
	alertStats.Skipped = stats.Skipped
	alertStats.NoData = stats.NoData
	alertStats.Errors = stats.Errors

	logger.Info("job complete",
		"duration_s", fmt.Sprintf("%.1f", time.Since(start).Seconds()),
		"prices_updated", priceStats.Updated,
		"alerts_total", alertStats.Total,
		"alerts_triggered", alertStats.Triggered,
		"alerts_not_triggered", alertStats.NotTriggered,
		"alerts_errors", alertStats.Errors,
		"alerts_skipped", alertStats.Skipped,
		"alerts_no_data", alertStats.NoData,
	)

	if c.ShadowDir != "" {
		writeShadowOutput(c.Logger, c.ShadowDir, exchange, timeframe, runTime, shadowTriggered, stats)
	}

	// In-app first: it's a quick DB write, while Discord sends are throttled to
	// one per webhook every couple of seconds.
	c.flushInbox(ctx, logger)
	logger.Debug("flushing accumulated Discord embeds")
	c.Accum.FlushAll()
	c.reportSuccess(ctx, runTime, start, exchange, timeframe, priceStats, alertStats, statusNotifier)
	return priceStats, alertStats, nil
}

// embedConditions turns the checker's readings into the embed's conditions and
// live values. A mixed-timeframe group's conditions are tagged with the group's
// timeframe (discord.TagTimeframe), as the embed grouping and the
// multi_timeframe custom channel expect. (alert_service's EvaluateExchange has
// the same helper.)
func embedConditions(readings []alert.ConditionReading) ([]string, []discord.ConditionValues) {
	conds := make([]string, len(readings))
	values := make([]discord.ConditionValues, len(readings))
	for i, r := range readings {
		conds[i] = r.Condition
		if r.Timeframe != "" {
			conds[i] = discord.TagTimeframe(r.Timeframe, r.Condition)
		}
		values[i].Met = r.Met
		for _, v := range r.Values {
			values[i].Readings = append(values[i].Readings, discord.Reading{
				Op: v.Op, Left: v.Left, Right: v.Right,
				LeftLiteral: v.LeftLiteral, RightLiteral: v.RightLiteral,
				Note: v.Note,
			})
		}
	}
	return conds, values
}

// dispatchTriggered builds a Discord embed for a triggered alert and fans it out to
// every unique destination: the economy-routed webhook, portfolio webhooks, and custom
// channel webhooks. Dedup is local to this call via a seen map.
func (c *Common) dispatchTriggered(ctx context.Context, a db.Alert, result alert.CheckResult, exchange, timeframe string) {
	logger := c.Logger.With("exchange", exchange, "timeframe", timeframe)
	ticker := alertPrimaryTicker(&a)

	webhookURL := c.Router.ResolveWebhookURL(
		ticker,
		timeframe,
		exchange,
		a.IsRatio.Bool && a.IsRatio.Valid,
	)
	conditions := []string{}
	var values []discord.ConditionValues
	if result.Triggered {
		if len(result.Readings) > 0 {
			// What the checker evaluated, with the values on the triggering bar.
			conditions, values = embedConditions(result.Readings)
		} else if parsed, err := alert.ExtractConditions(a.Conditions); err == nil && len(parsed) > 0 {
			conditions = parsed
		} else if alert.HasMixedTimeframeGroups(a.MixedTimeframeParams) {
			if params, perr := alert.ParseMixedTimeframeParams(a.MixedTimeframeParams); perr == nil && params != nil {
				for _, g := range params.TimeframeGroups {
					for _, c := range g.Conditions {
						conditions = append(conditions, discord.TagTimeframe(g.Timeframe, c))
					}
				}
			}
		}
		if len(conditions) == 0 {
			conditions = []string{"Conditions met"}
		}
	}
	// Prefer the real company name from stock metadata; the alert's own
	// stock_name often just repeats the ticker (which produced "TICKER — TICKER").
	stockName := c.Router.GetName(ticker)
	if stockName == "" {
		stockName = textStr(a.StockName)
	}
	info := discord.AlertInfo{
		Name:       a.Name,
		Ticker:     ticker,
		StockName:  stockName,
		Action:     textStr(a.Action),
		Timeframe:  timeframe,
		Exchange:   textStr(a.Exchange),
		Economy:    c.Router.GetEconomy(ticker),
		ISIN:       c.Router.GetISIN(ticker),
		Conditions: conditions,
		Values:     values,
		Note:       calendar.RollNote(alertTickers(&a), time.Now()),
	}
	embed := discord.FormatAlertEmbed(info)

	isRatio := a.IsRatio.Bool && a.IsRatio.Valid
	pair := ""
	if isRatio && a.Ticker1.Valid && a.Ticker2.Valid {
		pair = a.Ticker1.String + "/" + a.Ticker2.String
	}

	// The in-app inbox gets the same alert (routed to its own channels when
	// the job flushes).
	if c.Inbox != nil {
		c.Inbox.Add(inbox.FromAlertInfo(info, inbox.Meta{
			Source:  inbox.SourceScheduler,
			AlertID: result.AlertID,
			IsRatio: isRatio,
			Pair:    pair,
			IsETF:   c.Router.IsETF(ticker),
		}))
	}

	// Fan-out with per-call URL dedup.
	seen := make(map[string]bool)
	addURL := func(url string) {
		if url == "" || seen[url] {
			return
		}
		seen[url] = true
		c.Accum.Add(url, embed)
	}

	// 1. Economy-routed webhook (existing behavior).
	addURL(webhookURL)

	// 2. Portfolio webhooks.
	if c.Portfolios != nil {
		portfolioURLs, err := c.Portfolios.ResolveWebhooks(ctx, ticker)
		if err != nil {
			logger.Warn("portfolio resolver error", "error", err, "ticker", ticker)
		}
		for _, u := range portfolioURLs {
			addURL(u)
		}
	}

	// 3. Custom channel webhooks.
	if c.CustomChannels != nil {
		customURLs, err := c.CustomChannels.ResolveWebhooks(ctx, conditions)
		if err != nil {
			logger.Warn("custom channel resolver error", "error", err)
		}
		for _, u := range customURLs {
			addURL(u)
		}
	}

	// 4. Ticker channel webhooks (filtered by the alert's timeframe). For a ratio
	// alert, also pass the pair so pair-keyed channels can match.
	if c.TickerChannels != nil {
		tickerURLs, err := c.TickerChannels.ResolveWebhooks(ctx, ticker, pair, timeframe)
		if err != nil {
			logger.Warn("ticker channel resolver error", "error", err, "ticker", ticker)
		}
		for _, u := range tickerURLs {
			addURL(u)
		}
	}

	logger.Debug("alert triggered",
		"alert_id", result.AlertID,
		"ticker", ticker,
		"destinations", len(seen),
	)
}

// inboxFlushTimeout bounds the in-app write at the end of a job.
const inboxFlushTimeout = 30 * time.Second

// flushInbox stores the queued in-app notifications. It gets its own timeout,
// detached from the job's deadline (which may be nearly spent after a long
// price update), and only logs failures: Discord and the job go on regardless.
func (c *Common) flushInbox(ctx context.Context, logger *slog.Logger) {
	if c.Inbox == nil {
		return
	}
	fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), inboxFlushTimeout)
	defer cancel()
	n, err := c.Inbox.Flush(fctx)
	if err != nil {
		logger.Warn("in-app inbox flush failed; Discord unaffected", "error", err)
		return
	}
	if n > 0 {
		logger.Info("in-app inbox stored triggered alerts", "count", n)
	}
}

func (c *Common) reportSuccess(ctx context.Context, runTime, start time.Time, exchange, timeframe string, priceStats *discord.PriceStats, alertStats *discord.AlertStats, statusNotifier *discord.StatusNotifier) {
	durationSec := time.Since(start).Seconds()
	c.Status.UpdateSuccess(ctx, exchange, timeframe, priceStats, alertStats)
	// Best-effort per-exchange price-run record for the scheduler UI's "Priced" column.
	// A failure here must not affect the job outcome (UpdatePriceRun logs its own errors).
	_ = c.Status.UpdatePriceRun(ctx, exchange, timeframe, priceStats)
	if statusNotifier != nil {
		statusNotifier.NotifyComplete(runTime, durationSec, exchange, priceStats, alertStats)
	}
	c.System.Record(ctx, inbox.JobComplete(timeframe, exchange, runTime, time.Since(start), priceStats, alertStats))
}

func (c *Common) reportError(ctx context.Context, runTime time.Time, exchange, timeframe string, err error, statusNotifier *discord.StatusNotifier) {
	c.Status.UpdateError(ctx, exchange, timeframe, err.Error())
	if statusNotifier != nil {
		statusNotifier.NotifyError(runTime, err.Error())
	}
	c.System.Record(ctx, inbox.JobFailed(timeframe, exchange, runTime, err.Error()))
}

func sinceDateForTimeframe(timeframe string) time.Time {
	now := time.Now().UTC()
	switch timeframe {
	case "hourly":
		// keep aligned with scanLookbackDaysHourly in apps/grpc/price_service/scan.go
		// (~390 bars: room for sma(200) on hourly; 7 days was ~35 bars)
		return now.AddDate(0, 0, -90)
	case "weekly":
		// keep aligned with scanLookbackDaysWeekly in apps/grpc/price_service/scan.go
		return now.AddDate(0, 0, -2000)
	case "monthly":
		// keep aligned with scanLookbackDaysMonthly in apps/grpc/price_service/scan.go
		return now.AddDate(0, 0, -11000)
	default:
		return now.AddDate(0, 0, -365)
	}
}

func alertPrimaryTicker(a *db.Alert) string {
	if a.IsRatio.Bool && a.IsRatio.Valid {
		if a.Ticker1.Valid {
			return a.Ticker1.String
		}
		return ""
	}
	if a.Ticker.Valid {
		return a.Ticker.String
	}
	return ""
}

func textStr(t pgtype.Text) string {
	if t.Valid {
		return t.String
	}
	return ""
}

func writeShadowOutput(logger *slog.Logger, dir, exchange, timeframe string, runTime time.Time, triggered []ShadowRecord, stats alert.CheckStats) {
	_ = os.MkdirAll(dir, 0755)
	ts := runTime.UTC().Format("20060102_150405")
	name := fmt.Sprintf("go_%s_%s_%s.json", exchange, timeframe, ts)
	path := filepath.Join(dir, name)
	out := ShadowOutput{
		Exchange:   exchange,
		Timeframe:  timeframe,
		UTC:        runTime.UTC().Format(time.RFC3339),
		Triggered:  triggered,
		Total:      stats.Total,
		TriggeredN: stats.Triggered,
		Errors:     stats.Errors,
		Skipped:    stats.Skipped,
		NoData:     stats.NoData,
	}
	b, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		logger.Error("shadow write marshal error", "error", err)
		return
	}
	if err := os.WriteFile(path, b, 0644); err != nil {
		logger.Error("shadow write file error", "path", path, "error", err)
		return
	}
	logger.Info("shadow output written", "path", path, "triggered_count", len(triggered))
}
