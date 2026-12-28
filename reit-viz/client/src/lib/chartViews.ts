// Charts' views (the view menu, pages/Dashboard.tsx): the built-in ones by group, and what the menu's "Save view"
// saves of the chart as it stands. Moved out of the page as they stood, so that the connector's save_chart_view saves
// a view as the page does and knows the built-in views' names. No React.

// Preset view definitions
export const PRESET_VIEWS: Record<string, string[]> = {
  "Price vs P/FFO FY2": ["close", "P/FFO FY2"],
  "Price | P/FFO FY2 | FFO FY2": ["close", "P/FFO FY2", "FFO FY2"],
  "Price | P/E FY2 | EPS FY2": ["close", "P/E FY2", "EPS FY2"],
  "Price | EV/EBITDA FY2 | EBITDA FY2": ["close", "EV/EBITDA FY2", "EBITDA FY2"],
  "Price vs P/E LTM": ["close", "P/E LTM"],
  "Price vs Dividend Yield": ["close", "Dividend Yield"],
  "Price vs EV/EBITDA LTM": ["close", "EV/EBITDA LTM"],
  "Price vs P/FFO LTM": ["close", "P/FFO LTM"],
  "Price vs P/AFFO FY2": ["close", "P/AFFO FY2"],
  "Estimate Revisions (FFO)": ["FFO FY1", "FFO FY2"],
  "Estimate Revisions (EPS)": ["EPS FY1", "EPS FY2"],
  "Estimate Revisions (AFFO)": ["AFFO FY1", "AFFO FY2"],
  "Estimates vs Price": ["close", "FFO FY2", "FFO FY1"],
  "P/FFO FY2 Only": ["P/FFO FY2"],
  "Price Only": ["close"],
};

export const FUNDAMENTAL_VIEWS: Record<string, string[]> = {
  "FFO & AFFO Estimates": ["FFO FY1", "FFO FY2", "AFFO FY1", "AFFO FY2"],
  "EPS Estimates (FY0/FY1/FY2)": ["EPS FY0", "EPS FY1", "EPS FY2"],
  "Revenue Estimates": ["Sales LTM", "Sales FY1", "Sales FY2"],
  "EBITDA Estimates": ["EBITDA LTM", "EBITDA FY1", "EBITDA FY2"],
  "Growth Rates (FFO)": ["FY1 FFO Growth", "FY2 FFO Growth"],
  "Growth Rates (EPS)": ["FY1 EPS Growth", "FY2 EPS Growth"],
  "Yield Stack": ["Dividend Yield", "FFO Yield LTM", "FFO Yield FY2", "AFFO Yield FY2"],
  "Valuation Multiples (FY2)": ["P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2"],
  "Valuation Multiples (LTM)": ["P/FFO LTM", "P/E LTM", "EV/EBITDA LTM", "P/S LTM"],
  "Enterprise Value vs EBITDA": ["Enterprise Value", "EBITDA LTM"],
  "Analyst Sentiment": ["Buy Ratings", "Hold Ratings", "Sell Ratings"],
  "Sentiment + Short Interest": ["Bull%", "Bear%", "Short Interest%"],
};

export const INTERVIEW_VIEWS: Record<string, string[]> = {
  "Earnings Power": ["close", "FFO FY2", "AFFO FY2"],
  "Multiple Expansion/Compression": ["P/FFO FY2", "FFO Yield FY2"],
  "Estimate Momentum": ["FFO FY1", "FFO FY2", "EPS FY1", "EPS FY2"],
  "Relative Value Quick Look": ["close", "P/FFO FY2", "Dividend Yield"],
  "Growth vs Valuation": ["FY1 FFO Growth", "FY2 FFO Growth", "P/FFO FY2"],
  "Positioning & Crowding": ["close", "Short Interest%", "Bull%", "Bear%"],
  "Dividend Safety": ["Dividend", "FFO FY2", "AFFO FY2"],
  "52-Week Range Context": ["close", "52wk High", "52wk Low"],
  "EV & EBITDA Trajectory": ["Enterprise Value", "EBITDA LTM", "EBITDA FY2"],
  "Full Valuation Stack": ["P/FFO FY2", "P/AFFO FY2", "EV/EBITDA FY2", "Dividend Yield"],
};

/** Every built-in view's name: a saved view of one of these names would stand in for it in the view menu's lookup. */
export const BUILT_IN_VIEW_LABELS: readonly string[] = Object.keys({ ...PRESET_VIEWS, ...FUNDAMENTAL_VIEWS, ...INTERVIEW_VIEWS });

/** What "Save view" saves (components/ChartArea handleSaveView): the typed name trimmed, and the visible series'
 *  metrics once each, in order; nothing without a name or a series. */
export function chartViewToSave(typed: string, currentMetrics: readonly string[]): { label: string; metrics: string[] } | null {
  const name = typed.trim();
  if (!name || currentMetrics.length === 0) return null;
  // Deduplicate metrics while preserving order
  const unique = [...new Set(currentMetrics)];
  return { label: name, metrics: unique };
}
