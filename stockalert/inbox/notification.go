// Package inbox stores triggered alerts for the app's in-app channels
// (docs/IN_APP_ALERT_CHANNELS_PLAN.md). It runs next to Discord delivery: the
// dispatch paths that build a Discord embed also hand the same alert to an
// inbox Sink, which routes it to channels and writes it to Postgres at the
// end of the job.
package inbox

import (
	"math"
	"os"
	"strings"

	"stockalert/discord"
)

// Where a notification came from.
const (
	SourceScheduler  = "scheduler"   // the Asynq worker's scheduled runs
	SourceManualEval = "manual_eval" // AlertService.EvaluateExchange
	SourceTest       = "test"        // a test message sent from the UI
	SourceSystem     = "system"      // a worker status event (system.go); not in "All alerts"
	SourceScreen     = "screen"      // what one of viz's nightly screens found (screen.go)
)

// Reading is one comparison's values on the triggering bar. A value that
// couldn't be computed (NaN or ±Inf) is nil, since JSON can't hold it.
type Reading struct {
	Op           string   `json:"op"`
	Left         *float64 `json:"left"`
	Right        *float64 `json:"right"`
	LeftLiteral  bool     `json:"left_literal,omitempty"`
	RightLiteral bool     `json:"right_literal,omitempty"`
}

// Condition is one condition of a triggered alert, as stored in
// inbox_notifications.conditions.
type Condition struct {
	Text string `json:"text"`
	// Timeframe is set for a condition from a mixed-timeframe group (its
	// group's timeframe, e.g. "1wk"); empty means the alert's own timeframe.
	Timeframe string `json:"timeframe,omitempty"`
	Met       bool   `json:"met"`
	// ValuesText is the live values exactly as the Discord embed shows them
	// (discord.ConditionValues.Text), e.g. "**75.10** vs **73.19** (+2.6%)".
	ValuesText string    `json:"values_text,omitempty"`
	Readings   []Reading `json:"readings,omitempty"`
}

// Notification is one triggered alert on its way to the inbox.
type Notification struct {
	Source     string
	AlertID    string
	AlertName  string
	Ticker     string // the primary ticker (ticker1 for a ratio alert)
	Pair       string // "T1/T2" for a ratio alert, "" otherwise
	StockName  string
	Timeframe  string // hourly | daily | weekly | monthly
	Exchange   string
	Economy    string
	ISIN       string
	Conditions []Condition
	// System is the payload of a SourceSystem row; nil for an alert.
	System *SystemEvent
	// Screen is the payload of a SourceScreen row; nil for anything else.
	Screen *ScreenResult
	// DedupKey, when set, names the notification: one already stored under it
	// is kept and this one isn't added.
	DedupKey string

	// Routing inputs; not stored.
	IsRatio bool
	IsETF   bool
	// RawConditions are the condition strings the Discord custom-channel
	// matcher sees (mixed-group ones tagged with discord.TagTimeframe); the
	// inbox's condition rules match against them.
	RawConditions []string
}

// Meta is what a notification needs beyond the embed's discord.AlertInfo.
type Meta struct {
	Source  string
	AlertID string
	IsRatio bool
	Pair    string // "T1/T2" for a ratio alert with both legs, "" otherwise
	IsETF   bool
}

// FromAlertInfo builds a notification from the AlertInfo the dispatch path
// already assembled for the Discord embed, so both destinations show the same
// alert: same title fields, same conditions, same live values.
func FromAlertInfo(info discord.AlertInfo, m Meta) Notification {
	n := Notification{
		Source:        m.Source,
		AlertID:       m.AlertID,
		AlertName:     strings.TrimSpace(info.Name),
		Ticker:        info.Ticker,
		Pair:          m.Pair,
		StockName:     strings.TrimSpace(info.StockName),
		Timeframe:     discord.NormalizeTimeframe(info.Timeframe),
		Exchange:      info.Exchange,
		Economy:       info.Economy,
		ISIN:          info.ISIN,
		IsRatio:       m.IsRatio,
		IsETF:         m.IsETF,
		RawConditions: append([]string(nil), info.Conditions...),
	}
	n.Conditions = make([]Condition, len(info.Conditions))
	for i, raw := range info.Conditions {
		c := Condition{Text: raw}
		if tf, rest, ok := discord.SplitTimeframeTag(strings.TrimSpace(raw)); ok {
			c.Timeframe, c.Text = tf, rest
		}
		if i < len(info.Values) {
			v := info.Values[i]
			c.Met = v.Met
			c.ValuesText = v.Text()
			for _, r := range v.Readings {
				c.Readings = append(c.Readings, Reading{
					Op:           r.Op,
					Left:         finite(r.Left),
					Right:        finite(r.Right),
					LeftLiteral:  r.LeftLiteral,
					RightLiteral: r.RightLiteral,
				})
			}
		}
		n.Conditions[i] = c
	}
	return n
}

func finite(v float64) *float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return &v
}

// Enabled reports whether in-app delivery is on: INBOX_ENABLED, default true.
// It is independent of DISCORD_SEND_ENABLED.
func Enabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("INBOX_ENABLED"))) {
	case "false", "0", "no", "off":
		return false
	}
	return true
}
