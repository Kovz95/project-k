package discord

import (
	"regexp"
	"sort"
	"strings"
)

// Timeframe-aware handling of an alert's condition strings, for the embed and for
// the "multi_timeframe" custom-channel keyword. Two markers carry a timeframe:
//
//   - a cross-timeframe operand suffix, `_<tf>` (`ema(20)_weekly[-1]`,
//     `Close_weekly[-1]`; the suffixes are expr/parser.go timeframeTokens), and
//   - a "[<tf>] " tag that TagTimeframe puts on conditions flattened out of
//     mixed-timeframe groups.

var (
	// crossTFOperandRE matches a `_<tf>` operand suffix. The \b keeps it to the end
	// of an identifier, so `_weekly[-1]` and `Close_weekly` match but a name that
	// merely contains "_weekly_" does not.
	crossTFOperandRE = regexp.MustCompile(`(?i)_(hourly|daily|weekly|monthly)\b`)
	timeframeTagRE   = regexp.MustCompile(`^\[([^\]\s]+)\]\s+`)
	// pullbackNameRE spots names the UI's "Pullback in trend" preset produces
	// (reit-viz/client/src/stock-alerts/app/alerts/add/_components/pullbackPreset.ts pullbackAlertName),
	// including the bulk form "<TICKER> - Pullback in uptrend · Weekly→Daily".
	pullbackNameRE = regexp.MustCompile(`(?i)\b(pullback in uptrend|bounce in downtrend)\b`)
)

// TagTimeframe prefixes a condition from a mixed-timeframe group with its group's
// timeframe ("[1wk] rsi(14)[-1] < 30"), so the embed can group it and the
// multi_timeframe channel keyword can see it.
func TagTimeframe(timeframe, condition string) string {
	tf := strings.TrimSpace(timeframe)
	if tf == "" {
		tf = "?"
	}
	return "[" + tf + "] " + condition
}

// SplitTimeframeTag undoes TagTimeframe: "[1wk] rsi(14)[-1] < 30" gives
// ("1wk", "rsi(14)[-1] < 30", true). An untagged condition comes back whole
// with ok false.
func SplitTimeframeTag(condition string) (tf, rest string, ok bool) {
	return splitTimeframeTag(condition)
}

// splitTimeframeTag undoes TagTimeframe.
func splitTimeframeTag(condition string) (tf, rest string, ok bool) {
	m := timeframeTagRE.FindStringSubmatchIndex(condition)
	if m == nil {
		return "", condition, false
	}
	return condition[m[2]:m[3]], condition[m[1]:], true
}

// IsMultiTimeframe reports whether any condition reads another timeframe: a
// `_<tf>` operand, or a condition that came from a mixed-timeframe group.
func IsMultiTimeframe(conditions []string) bool {
	for _, c := range conditions {
		if crossTFOperandRE.MatchString(c) {
			return true
		}
		if _, _, ok := splitTimeframeTag(strings.TrimSpace(c)); ok {
			return true
		}
	}
	return false
}

// timeframe is a canonical timeframe. rank orders them (hourly < daily < weekly <
// monthly); 0 means a value we don't recognise, kept under its own name.
type timeframe struct {
	key, label string
	rank       int
}

func parseTimeframe(s string) timeframe {
	switch v := strings.ToLower(strings.TrimSpace(s)); v {
	case "1h", "60m", "60min", "hour", "hourly":
		return timeframe{"hourly", "Hourly", 1}
	case "1d", "d", "day", "daily":
		return timeframe{"daily", "Daily", 2}
	case "1wk", "1w", "w", "week", "weekly":
		return timeframe{"weekly", "Weekly", 3}
	case "1mo", "mo", "month", "monthly":
		return timeframe{"monthly", "Monthly", 4}
	default:
		return timeframe{key: v, label: strings.TrimSpace(s)}
	}
}

// conditionLine is one bullet: the condition and its rendered live values.
type conditionLine struct {
	text, values string
}

type conditionGroup struct {
	tf    timeframe
	items []conditionLine
}

// groupByTimeframe buckets conditions by the highest timeframe each one reads.
// A condition's base timeframe is its mixed-group tag, else the alert's own
// timeframe; a `_<tf>` operand above that moves it up, so the D1 trend leg
// `Close[-1] > ema(20)_weekly[-1]` on a daily alert lands under Weekly. Groups come
// back highest timeframe first; tags are stripped from the items.
func groupByTimeframe(lines []conditionLine, primary timeframe) []conditionGroup {
	var groups []*conditionGroup
	byKey := map[string]*conditionGroup{}
	for _, ln := range lines {
		c := strings.TrimSpace(ln.text)
		if c == "" {
			continue
		}
		tf := primary
		if tag, rest, ok := splitTimeframeTag(c); ok {
			tf, c = parseTimeframe(tag), rest
		}
		for _, m := range crossTFOperandRE.FindAllStringSubmatch(c, -1) {
			if ref := parseTimeframe(m[1]); ref.rank > tf.rank {
				tf = ref
			}
		}
		g := byKey[tf.key]
		if g == nil {
			g = &conditionGroup{tf: tf}
			byKey[tf.key] = g
			groups = append(groups, g)
		}
		g.items = append(g.items, conditionLine{text: c, values: ln.values})
	}
	sort.SliceStable(groups, func(i, j int) bool { return groups[i].tf.rank > groups[j].tf.rank })
	out := make([]conditionGroup, len(groups))
	for i, g := range groups {
		out[i] = *g
	}
	return out
}

// formatConditions renders the embed's condition list. A single-timeframe alert
// keeps the flat bullet list. Once conditions span timeframes, each timeframe gets
// a bold header; for a "Pullback in trend" preset alert (recognised by its name)
// the headers name the roles: "Trend (Weekly)" and "Pullback (Daily)" (or
// "Bounce (Daily)" for the short mirror). values[i], when present, is what
// conditions[i] evaluated to and is shown after it ("• rsi(14)[-1] < 40 → **38.21**").
func formatConditions(conditions []string, values []ConditionValues, primaryTF, alertName string) string {
	primary := parseTimeframe(primaryTF)
	lines := make([]conditionLine, len(conditions))
	for i, c := range conditions {
		lines[i].text = c
		if i < len(values) {
			lines[i].values = values[i].text()
		}
	}
	groups := groupByTimeframe(lines, primary)
	if len(groups) == 0 {
		return "—"
	}
	bullets := func(items []conditionLine) string {
		out := make([]string, len(items))
		for i, it := range items {
			out[i] = "• " + it.text
			if it.values != "" {
				out[i] += " → " + it.values
			}
		}
		return strings.Join(out, "\n")
	}
	if len(groups) == 1 && groups[0].tf.key == primary.key {
		return bullets(groups[0].items)
	}

	role := ""
	if m := pullbackNameRE.FindStringSubmatch(alertName); m != nil {
		role = "Pullback"
		if strings.HasPrefix(strings.ToLower(m[1]), "bounce") {
			role = "Bounce"
		}
	}
	sections := make([]string, len(groups))
	for i, g := range groups {
		label := g.tf.label
		if label == "" {
			label = "Conditions"
		}
		switch {
		case role != "" && g.tf.rank > primary.rank:
			label = "Trend (" + label + ")"
		case role != "" && g.tf.key == primary.key:
			label = role + " (" + label + ")"
		}
		sections[i] = "**" + label + "**\n" + bullets(g.items)
	}
	return strings.Join(sections, "\n\n")
}

// displayAlertName returns the alert's name for the embed, or "" when it adds
// nothing to the title: blank, the bare ticker or company, or a generated default
// ("<Company> Alert", "New Alert"). A "<TICKER> - " prefix from bulk creation is
// dropped because the title already shows the ticker.
func displayAlertName(name, ticker, stockName string) string {
	n := strings.TrimSpace(name)
	if t := strings.TrimSpace(ticker); t != "" {
		for _, sep := range []string{" - ", " — ", " – ", ": "} {
			p := t + sep
			if len(n) > len(p) && strings.EqualFold(n[:len(p)], p) {
				n = strings.TrimSpace(n[len(p):])
				break
			}
		}
	}
	lower := strings.ToLower(n)
	if lower == "" || lower == "new alert" {
		return ""
	}
	for _, base := range []string{ticker, stockName} {
		b := strings.ToLower(strings.TrimSpace(base))
		if b != "" && (lower == b || lower == b+" alert") {
			return ""
		}
	}
	return n
}
