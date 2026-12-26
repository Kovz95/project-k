package inbox

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	db "stockalert/database/generated"
)

// Nightly screens: viz saves a screen ("Alert me" on MA Slope, the Stock
// Screener, …), runs it every night on its own data, and posts what it newly
// found here (InboxService.PostScreenResult), one notification per screen and
// run. They're in "All alerts" and in the channels with a "screen" rule; no
// other rule kind applies, and Discord never gets them.
// (reit-viz/docs/alerts-research-setups-overlap-plan.md, Step 2)

// RuleScreen routes nightly screens to a channel; the rule's value is one
// saved screen's id, or "" for every screen.
const RuleScreen = "screen"

// ScreenHit is one name a screen found.
type ScreenHit struct {
	Subject   string `json:"subject"` // viz's ticker, or "A/B"
	Label     string `json:"label"`
	Direction int32  `json:"direction,omitempty"` // 1 bullish, -1 bearish, 0 neutral
	Date      string `json:"date,omitempty"`      // yyyy-mm-dd
	Detail    string `json:"detail,omitempty"`
}

// ScreenResult is the payload of a SourceScreen notification (the screen JSON
// column).
type ScreenResult struct {
	ScreenID int64       `json:"screen_id"`
	RunID    int64       `json:"run_id"`
	Name     string      `json:"name"`
	Kind     string      `json:"kind"`
	Route    string      `json:"route"`
	NewCount int32       `json:"new_count"`
	Hits     []ScreenHit `json:"hits"`
	// Subjects is every new name, also those past Hits. The feed's ticker
	// search reads it from the JSON (inbox_queries.sql).
	Subjects []string  `json:"subjects"`
	RanAt    time.Time `json:"ran_at"`
	DataDate string    `json:"data_date,omitempty"`
}

// ScreenRule is one channel's screen rule.
type ScreenRule struct {
	ChannelID string
	ScreenID  string // "" = every screen
}

// ScreenChannels returns the channels a screen's results go to, each once, in
// rule order.
func ScreenChannels(rules []ScreenRule, screenID int64) []string {
	id := strconv.FormatInt(screenID, 10)
	var out []string
	for _, r := range rules {
		if v := strings.TrimSpace(r.ScreenID); v != "" && v != id {
			continue
		}
		if !slices.Contains(out, r.ChannelID) {
			out = append(out, r.ChannelID)
		}
	}
	return out
}

// WriteScreen stores a screen's result under key, for "All alerts" and the
// channels whose screen rule takes it. Posting the same key again adds
// nothing: it returns the stored notification's id and added = false.
func (s *Store) WriteScreen(ctx context.Context, key string, r ScreenResult) (id int64, added bool, err error) {
	if strings.TrimSpace(key) == "" {
		return 0, false, fmt.Errorf("a screen result needs a key")
	}
	rows, err := db.New(s.pool).ListInboxScreenRules(ctx)
	if err != nil {
		return 0, false, fmt.Errorf("list screen rules: %w", err)
	}
	rules := make([]ScreenRule, len(rows))
	for i, row := range rows {
		rules[i] = ScreenRule{ChannelID: row.ChannelID, ScreenID: row.Value}
	}
	channels := ScreenChannels(rules, r.ScreenID)
	n := Notification{Source: SourceScreen, AlertName: r.Name, Screen: &r, DedupKey: key}
	ids, count, err := s.write(ctx, []Notification{n}, func(Notification) []string { return channels })
	if err != nil {
		return 0, false, err
	}
	return ids[0], count > 0, nil
}
