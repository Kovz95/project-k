// Total-return ("adjusted") closes from a price history and its dividends: one rule for every reader
// (docs/one-price-source-plan.md, choice D1: the store keeps dividends, and closes are adjusted on read).
//
// It is Yahoo's rule, and FMP's: a dividend with ex-date e multiplies every close before e by
// 1 − dividend ÷ (the last close before e). Several dividends multiply. Closes are already split-adjusted
// (the store's bars, Yahoo's closes), and so are the dividends (the store's `amount`), so splits need nothing here.
//
// A dividend with no close before it, or whose factor isn't in (0, 1) (a dividend at or above the price, or a
// close that isn't a positive number), changes nothing: neither vendor's history should hold one, and a factor
// out of range would turn every earlier close negative or blow it up. Nor does one whose ex-date is after the last
// bar: it hasn't gone ex in this history (a declared dividend), and Yahoo applies one only once it has.

/** One factor per dividend: what it multiplies the closes before its ex-date by (1 where it changes nothing). */
export function dividendFactors(
  days: ArrayLike<number>,
  closes: ArrayLike<number>,
  exDays: ArrayLike<number>,
  amounts: ArrayLike<number>,
): Float64Array {
  const out = new Float64Array(exDays.length).fill(1);
  // Both lists are oldest first; walk them together.
  let i = -1;
  for (let k = 0; k < exDays.length; k++) {
    while (i + 1 < days.length && days[i + 1] < exDays[k]) i++;
    if (i < 0 || (days.length && exDays[k] > days[days.length - 1])) continue;
    const c = closes[i], d = amounts[k];
    if (!(c > 0) || !(d > 0)) continue;
    const f = 1 - d / c;
    if (f > 0 && f < 1) out[k] = f;
  }
  return out;
}

/**
 * The adjusted closes of `closes` (oldest first, on `days`) given dividends on `exDays` (oldest first) with
 * split-adjusted `amounts`. Days are any increasing numbers (days since 1970, or epoch ms): only their order is read.
 * A close that isn't a number stays one that isn't.
 */
export function adjustedCloses(
  days: ArrayLike<number>,
  closes: ArrayLike<number>,
  exDays: ArrayLike<number>,
  amounts: ArrayLike<number>,
): Float64Array {
  const n = closes.length;
  const out = new Float64Array(n);
  const f = dividendFactors(days, closes, exDays, amounts);
  let k = exDays.length - 1;
  let mult = 1;
  for (let i = n - 1; i >= 0; i--) {
    while (k >= 0 && exDays[k] > days[i]) mult *= f[k--];
    out[i] = closes[i] * mult;
  }
  return out;
}
