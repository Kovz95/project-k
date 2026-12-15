package expr

import "strings"

// expandBoolCompare rewrites a comparison of two comparisons into plain and/or:
//
//	(A) != (B)  →  (A and not B) or (not A and B)
//	(A) == (B)  →  (A and B) or (not A and not B)
//
// where "not A" flips A's operator (> ↔ <=, < ↔ >=, == ↔ !=). Add Alert's Trend
// Magic "any cross" writes `((Close[-1] > tm[-1]) != (Close[-2] > tm[-2]))`,
// which the parser can't read, so it never fired
// (indicator-set-parity-plan.md §2.5). Each side must be one comparison;
// anything else returns "" and is left to the parser.
//
// With an empty value (NaN) on one side, the rewrite is false where a strict
// "differ" would be true: no cross is counted from a bar the line didn't exist on.
func expandBoolCompare(cond string) string {
	s := stripAllOuterParens(strings.TrimSpace(cond))
	op, at := topLevelCompareOp(s)
	if op != "==" && op != "!=" {
		return ""
	}
	left := strings.TrimSpace(s[:at])
	right := strings.TrimSpace(s[at+len(op):])
	if !wrappedInParens(left) || !wrappedInParens(right) {
		return ""
	}
	a, b := stripAllOuterParens(left), stripAllOuterParens(right)
	notA, okA := negateComparison(a)
	notB, okB := negateComparison(b)
	if !okA || !okB {
		return ""
	}
	if op == "!=" {
		return "(" + a + " and " + notB + ") or (" + notA + " and " + b + ")"
	}
	return "(" + a + " and " + b + ") or (" + notA + " and " + notB + ")"
}

// wrappedInParens reports whether s is one parenthesised group: "(x > y)", not "(a) + (b)".
func wrappedInParens(s string) bool {
	if len(s) < 2 || s[0] != '(' || s[len(s)-1] != ')' {
		return false
	}
	depth := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 && i != len(s)-1 {
				return false
			}
		}
	}
	return depth == 0
}

// stripAllOuterParens removes every layer of brackets around the whole of s.
func stripAllOuterParens(s string) string {
	for wrappedInParens(s) {
		s = strings.TrimSpace(s[1 : len(s)-1])
	}
	return s
}

// topLevelCompareOp finds the one comparison operator outside any brackets and
// returns it with its position; "" when there is none, or more than one, or the
// condition joins comparisons with and/or (those are split elsewhere).
func topLevelCompareOp(s string) (string, int) {
	if op, _, _ := splitOnBoolKeyword(s); op != "" {
		return "", -1
	}
	found, at := "", -1
	depth := 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; c {
		case '(', '[':
			depth++
		case ')', ']':
			depth--
		case '>', '<', '=', '!':
			if depth != 0 {
				continue
			}
			op := string(c)
			if i+1 < len(s) && s[i+1] == '=' {
				op += "="
			}
			if op == "=" || op == "!" {
				continue // a keyword argument's "=", or a stray "!"
			}
			if found != "" {
				return "", -1
			}
			found, at = op, i
			i += len(op) - 1
		}
	}
	return found, at
}

var negatedOps = map[string]string{">": "<=", "<=": ">", "<": ">=", ">=": "<", "==": "!=", "!=": "=="}

// negateComparison flips the operator of a single comparison: "a > b" → "a <= b".
func negateComparison(s string) (string, bool) {
	op, at := topLevelCompareOp(s)
	neg, ok := negatedOps[op]
	if !ok {
		return "", false
	}
	return strings.TrimSpace(s[:at]) + " " + neg + " " + strings.TrimSpace(s[at+len(op):]), true
}
