// Price / EV multiples rebuilt from the series the app shows, so they always
// reconcile with them (as the Bloomberg query already builds P/FFO / P/AFFO as
// px_last / FFO per share).
//
// Bloomberg's pe_ratio() uses Bloomberg-adjusted EPS (not the is_eps() series
// stored as "EPS …") and its forward / FY0 ev_to_ebitda() / ev_to_sales() use
// Bloomberg's own EV — so the stored multiple did not equal price ÷ the EPS on
// screen (PLD P/E FY1 implied EPS 4.40 vs EPS FY1 3.49; ARE P/E LTM 745 with
// EPS LTM −6.06). Each is now numerator ÷ denominator on the same day, only
// where the denominator is positive (as Bloomberg leaves negative-earnings
// multiples blank). The LTM EV multiples already matched and are left alone.
//
// Kept in sync with REBUILT_MULTIPLES in scripts/parse_bloomberg.py (applied
// on upload); server/dataMigrations.ts applies it once to stored data.
export const REBUILT_MULTIPLES: Record<string, [num: string, den: string]> = {
  "P/E (FY0)": ["close", "EPS FY0"],
  "P/E (FY1)": ["close", "EPS FY1"],
  "P/E FY2": ["close", "EPS FY2"],
  "P/E LTM": ["close", "EPS LTM"],
  "EV/EBITDA (FY0)": ["Enterprise Value", "EBITDA (FY0)"],
  "EV/EBITDA (FY1)": ["Enterprise Value", "EBITDA FY1"],
  "EV/EBITDA FY2": ["Enterprise Value", "EBITDA FY2"],
  "EV/S (FY0)": ["Enterprise Value", "Sales (FY0)"],
  "EV/S (FY1)": ["Enterprise Value", "Sales FY1"],
  "EV/S (FY2)": ["Enterprise Value", "Sales FY2"],
};

/** Stored precision (scripts/parse-workbook.py _round_store): 4 decimals, or
 *  6 significant figures for small magnitudes. */
export function roundStore(v: number): number {
  if (v === 0 || !Number.isFinite(v)) return v;
  const digits = Math.max(4, 5 - Math.floor(Math.log10(Math.abs(v))));
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** num ÷ den on each index where both exist and den > 0 (dense arrays). */
export function rebuildMultiple(num: (number | null)[], den: (number | null)[]): (number | null)[] {
  const n = Math.max(num.length, den.length);
  const out: (number | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const a = num[i], b = den[i];
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b) && b > 0) out[i] = roundStore(a / b);
  }
  return out;
}
