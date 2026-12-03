package price

import (
	"sort"
	"testing"
)

func TestResampleDailyToMonthly(t *testing.T) {
	// Two months of daily bars (order intentionally shuffled: FMP returns newest-first).
	rows := []DailyRow{
		{Date: "2024-01-31", Open: 11, High: 15, Low: 9, Close: 14, Volume: 100},
		{Date: "2024-01-02", Open: 10, High: 12, Low: 8, Close: 11, Volume: 50},
		{Date: "2024-01-15", Open: 11, High: 16, Low: 7, Close: 13, Volume: 70}, // month high=16, low=7
		{Date: "2024-02-05", Open: 14, High: 18, Low: 13, Close: 17, Volume: 40},
		{Date: "2024-02-29", Open: 17, High: 20, Low: 16, Close: 19, Volume: 60},
	}

	got := resampleDailyToMonthly(rows)
	if len(got) != 2 {
		t.Fatalf("expected 2 monthly bars, got %d", len(got))
	}
	sort.Slice(got, func(i, j int) bool { return got[i].MonthEnding.Before(got[j].MonthEnding) })

	jan := got[0]
	if jan.MonthEnding.Format("2006-01-02") != "2024-01-31" {
		t.Errorf("Jan month_ending = %s, want 2024-01-31 (last trading day)", jan.MonthEnding.Format("2006-01-02"))
	}
	if jan.Open != 10 { // first day of month (Jan 2)
		t.Errorf("Jan open = %v, want 10 (first day)", jan.Open)
	}
	if jan.Close != 14 { // last day of month (Jan 31)
		t.Errorf("Jan close = %v, want 14 (last day)", jan.Close)
	}
	if jan.High != 16 || jan.Low != 7 {
		t.Errorf("Jan high/low = %v/%v, want 16/7", jan.High, jan.Low)
	}
	if jan.Volume != 220 { // 100+50+70
		t.Errorf("Jan volume = %v, want 220 (sum)", jan.Volume)
	}

	feb := got[1]
	if feb.MonthEnding.Format("2006-01-02") != "2024-02-29" {
		t.Errorf("Feb month_ending = %s, want 2024-02-29", feb.MonthEnding.Format("2006-01-02"))
	}
	if feb.Open != 14 || feb.Close != 19 || feb.High != 20 || feb.Low != 13 || feb.Volume != 100 {
		t.Errorf("Feb bar = %+v, want O=14 C=19 H=20 L=13 V=100", feb)
	}
}
