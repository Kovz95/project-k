package discord

import (
	"fmt"
	"strings"
	"time"
)

// Embed represents a Discord embed object.
type Embed struct {
	Title       string       `json:"title,omitempty"`
	Description string       `json:"description,omitempty"`
	Color       int          `json:"color,omitempty"`
	Fields      []EmbedField `json:"fields,omitempty"`
	Footer      *EmbedFooter `json:"footer,omitempty"`
	Timestamp   string       `json:"timestamp,omitempty"`
}

// EmbedField is a single field within a Discord embed.
type EmbedField struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Inline bool   `json:"inline,omitempty"`
}

// EmbedFooter is the footer section of a Discord embed.
type EmbedFooter struct {
	Text string `json:"text,omitempty"`
}

const (
	ColorGreen = 0x00FF00 // Buy action
	ColorRed   = 0xFF0000 // Sell action
)

// AlertInfo holds the data needed to format an alert as a Discord embed.
type AlertInfo struct {
	Name       string // the alert's own name; shown when it says more than the title
	Ticker     string
	StockName  string
	Action     string // "Buy", "Sell", "on"; usually empty on current alerts
	Timeframe  string // "daily", "weekly", "hourly" (or "1d", "1wk", "1h")
	Exchange   string
	Economy    string
	ISIN       string
	Conditions []string // condition strings; mixed-group ones tagged by TagTimeframe
	// Values[i] is what Conditions[i] evaluated to on the triggering bar, shown
	// after it. It may be shorter than Conditions, or nil to show none.
	Values []ConditionValues
	// Note is a line under the conditions, when there is something the reader
	// should know about the prices (a future's contract roll).
	Note string
}

// FormatAlertEmbed creates a Discord embed for a triggered alert.
func FormatAlertEmbed(info AlertInfo) Embed {
	// Determine color
	color := ColorGreen
	if strings.EqualFold(info.Action, "Sell") {
		color = ColorRed
	}

	// Description: the alert's name (when meaningful), then the conditions with
	// their live values, grouped by timeframe when they span more than one.
	condText := formatConditions(info.Conditions, info.Values, info.Timeframe, info.Name)
	if n := displayAlertName(info.Name, info.Ticker, info.StockName); n != "" {
		condText = "**" + n + "**\n\n" + condText
	}
	if info.Note != "" {
		// Kept whole when long conditions are cut at the limit below.
		condText = truncateRunes(condText, 4096-len([]rune(info.Note))-6) + "\n\n*" + info.Note + "*"
	}
	// Discord embed description limit is 4096 chars
	condText = truncateRunes(condText, 4096)

	now := time.Now().UTC()

	envTag := EnvironmentTag()
	// Company name first, then ticker (e.g. "Berkshire Hathaway Inc. — BRK-B").
	// Fall back to just the ticker when no distinct company name is available,
	// so we never render "TICKER — TICKER".
	name := strings.TrimSpace(info.StockName)
	title := info.Ticker
	if name != "" && !strings.EqualFold(name, info.Ticker) {
		title = fmt.Sprintf("%s — %s", name, info.Ticker)
	}
	if envTag != "" {
		title = strings.TrimSpace(envTag) + " " + title
	}
	// Discord embed title limit is 256 chars
	title = truncateRunes(title, 256)

	embed := Embed{
		Title:       title,
		Description: condText,
		Color:       color,
		// Discord prints Timestamp after the footer, in each reader's own time:
		// "Triggered • Today at 21:41". Footer text can't hold a ReaderTime.
		Footer:    &EmbedFooter{Text: "Triggered"},
		Timestamp: now.Format(time.RFC3339),
	}

	// Every alert's action has been '' since migration 006 dropped Buy/Sell, so a
	// blank "Action" field would add nothing; only add fields that have a value.
	// (Discord does accept an empty field value: alerts kept arriving after 006.)
	if info.Action != "" {
		embed.Fields = append(embed.Fields, EmbedField{
			Name: "Action", Value: info.Action, Inline: true,
		})
	}
	if info.Timeframe != "" {
		embed.Fields = append(embed.Fields, EmbedField{
			Name: "Timeframe", Value: info.Timeframe, Inline: true,
		})
	}
	if info.Exchange != "" {
		embed.Fields = append(embed.Fields, EmbedField{
			Name: "Exchange", Value: info.Exchange, Inline: true,
		})
	}
	if info.Economy != "" {
		embed.Fields = append(embed.Fields, EmbedField{
			Name: "Economy", Value: info.Economy, Inline: true,
		})
	}
	if info.ISIN != "" {
		embed.Fields = append(embed.Fields, EmbedField{
			Name: "ISIN", Value: info.ISIN, Inline: true,
		})
	}

	return embed
}

// truncateRunes caps s at max characters (Discord counts characters, not bytes),
// ending with "..." when it cuts. It never splits a multi-byte character.
func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	if max <= 3 {
		return string(r[:max])
	}
	return string(r[:max-3]) + "..."
}

// FormatDuration converts seconds to a human-readable duration string.
// Examples: "1h 23m 45s", "5m 30s", "45s".
func FormatDuration(seconds float64) string {
	if seconds <= 0 {
		return "0s"
	}
	d := time.Duration(seconds * float64(time.Second))
	h := int(d.Hours())
	m := int(d.Minutes()) % 60
	s := int(d.Seconds()) % 60

	if h > 0 {
		return fmt.Sprintf("%dh %dm %ds", h, m, s)
	}
	if m > 0 {
		return fmt.Sprintf("%dm %ds", m, s)
	}
	return fmt.Sprintf("%ds", s)
}

// ReaderTime is t as a Discord timestamp: each reader sees the date and time in
// their own zone and language ("10 December 2026 21:40"). It works in a message's
// content and in an embed's description and fields, not in titles or footers.
func ReaderTime(t time.Time) string {
	return fmt.Sprintf("<t:%d:f>", t.Unix())
}
