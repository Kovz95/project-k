// Wilder RSI — the one implementation (docs/screeners-optimizers-merge-plan.md
// Phase 3 "RSI kernel"). Same values as the chart's RSI pane (lib/indicators
// computeRSI): seed = simple average of the first `period` changes, then
// Wilder smoothing; out[i] is RSI after bar i, null for i < period; 100 when
// the average loss is 0. Pure TS — safe in Web Workers and the alert worker.
export function wilderRSI(values: number[], period = 14): (number | null)[] {
  const n = values.length;
  const out = new Array<number | null>(n).fill(null);
  if (period < 1 || n < period + 1) return out;
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) avgGain += d; else avgLoss -= d;
  }
  avgGain /= period; avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}
