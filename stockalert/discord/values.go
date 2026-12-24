package discord

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Live values for the embed: what each condition evaluated to on the bar that
// fired the alert, shown after the condition.

// Reading is what one comparison in a condition evaluated to. It mirrors
// expr.ComparisonValues (the discord module doesn't depend on expr). A side that
// is a literal number in the condition is flagged so the embed doesn't repeat it.
type Reading struct {
	Op                        string
	Left, Right               float64
	LeftLiteral, RightLiteral bool
	// Note is said after the values: "estimates as of 2026-09-30" for a workbook valuation
	// (expr.ComparisonValues.Note). "" for anything else.
	Note string
}

// ConditionValues is what one condition evaluated to: whether it held, and a
// Reading per comparison in it (a catalog expansion such as price_cross_above_ma
// holds two). The zero value shows nothing.
type ConditionValues struct {
	Met      bool
	Readings []Reading
}

// Text is the values as the embed shows them after the condition (see text).
// The in-app inbox stores it so both destinations show the same values.
func (v ConditionValues) Text() string { return v.text() }

// text renders the values: "**38.21**" against a literal, "**182.40** vs
// **178.65** (+2.1%)" between two computed sides, several readings joined by
// "; ", and "(not met)" appended for a condition that didn't hold (an alert with
// OR logic fires with some unmet). "" when there is nothing worth showing.
func (v ConditionValues) text() string {
	var parts []string
	for _, r := range v.Readings {
		if s := r.text(); s != "" {
			if r.Note != "" {
				s += " (" + r.Note + ")"
			}
			parts = append(parts, s)
		}
	}
	s := strings.Join(parts, "; ")
	if len(v.Readings) > 0 && !v.Met {
		if s != "" {
			s += " "
		}
		s += "(not met)"
	}
	return s
}

func (r Reading) text() string {
	switch {
	case r.LeftLiteral && r.RightLiteral:
		return ""
	case r.LeftLiteral || r.RightLiteral:
		val, lit := r.Left, r.Right
		if r.LeftLiteral {
			val, lit = r.Right, r.Left
		}
		// A flag condition that held ("supertrend(...)[-1] == 1"): the value
		// is the literal, so showing it adds nothing.
		if val == lit {
			return ""
		}
		return "**" + formatValue(val) + "**"
	default:
		s := "**" + formatValue(r.Left) + "** vs **" + formatValue(r.Right) + "**"
		// The gap as a percentage of the right side reads naturally for prices
		// and averages ("2.1% above the 20-week EMA"). It means little once a
		// side can be zero or negative (MACD, momentum), so it's left out there.
		if r.Left > 0 && r.Right > 0 {
			pct := math.Round((r.Left-r.Right)/r.Right*1000) / 10
			if pct == 0 {
				pct = 0 // no "-0.0%"
			}
			s += fmt.Sprintf(" (%+.1f%%)", pct)
		}
		return s
	}
}

// formatValue prints a value compactly: whole numbers without decimals
// ("1,250,000", "25"), 2 decimals from 1 up ("182.40", "4,512.33"), 4
// significant digits below 1 ("0.01234"), and "n/a" for a value that couldn't
// be computed.
func formatValue(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return "n/a"
	}
	if v == 0 {
		return "0"
	}
	a := math.Abs(v)
	switch {
	case a >= 100000 || v == math.Trunc(v):
		return groupThousands(strconv.FormatFloat(v, 'f', 0, 64))
	case a >= 1:
		return groupThousands(strconv.FormatFloat(v, 'f', 2, 64))
	default:
		return strconv.FormatFloat(v, 'g', 4, 64)
	}
}

// groupThousands puts commas into the integer part of a plain decimal string.
func groupThousands(s string) string {
	sign := ""
	if strings.HasPrefix(s, "-") {
		sign, s = "-", s[1:]
	}
	intPart, frac := s, ""
	if i := strings.IndexByte(s, '.'); i >= 0 {
		intPart, frac = s[:i], s[i:]
	}
	if len(intPart) <= 3 {
		return sign + intPart + frac
	}
	var b strings.Builder
	head := len(intPart) % 3
	if head > 0 {
		b.WriteString(intPart[:head])
	}
	for i := head; i < len(intPart); i += 3 {
		if b.Len() > 0 {
			b.WriteByte(',')
		}
		b.WriteString(intPart[i : i+3])
	}
	return sign + b.String() + frac
}
