package main

// Alert list sorting (docs/ALERTS_TABLE_SORT_PLAN.md). The ORDER BY lives in
// database/sql/queries/alert_queries.sql (SearchAlertsPaginated): one ASC and
// one DESC entry per key below. TestAlertSortKeysMatchSQL keeps the two lists
// in step.

// alertSortKeys are the ListAlertsRequest.sort_by values the query knows.
var alertSortKeys = []string{"name", "ticker", "timeframe", "exchange", "last_triggered", "updated_at"}

// alertSort is a validated sort: by is "" (the default order) or one of
// alertSortKeys.
type alertSort struct {
	by   string
	desc bool
}

// sortFromListRequest validates the request's sort. An empty or unknown
// sort_by gives the default order (updated_at newest first), and desc is
// dropped with it so the zero value means "default".
func sortFromListRequest(sortBy string, desc bool) alertSort {
	for _, k := range alertSortKeys {
		if sortBy == k {
			return alertSort{by: k, desc: desc}
		}
	}
	return alertSort{}
}

// isDefault reports whether the sort leaves the default order, which the
// unfiltered ListAlertsPaginated query already returns.
func (s alertSort) isDefault() bool {
	return s.by == ""
}
