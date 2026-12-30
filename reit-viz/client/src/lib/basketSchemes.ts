// The basket weighting schemes' names and formulas, as the basket editor (components/BasketManager.tsx) and the Book's
// basket picker (components/book/BookBaskets.tsx) show them. The index itself is server/basketIndex.ts.

export const WEIGHTING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "equal", label: "Equal" },
  { value: "market_cap", label: "Market Cap" },
  { value: "yahoo_cap", label: "Market Cap (today's snapshot)" },
  { value: "fmp_cap_daily", label: "Market Cap (daily rebalance)" },
  { value: "inverse_vol", label: "Inverse Vol" },
  { value: "price", label: "Price-Weighted" },
  { value: "custom", label: "Custom" },
];

export const REBALANCE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "none", label: "None (drift)" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
];

// Plain-language derivation of each weighting scheme's per-constituent weight.
export const WEIGHTING_FORMULA: Record<string, string> = {
  equal: "wᵢ = 1 / N  — every constituent carries an identical weight.",
  market_cap:
    "wᵢ = MktCapᵢ(t) / Σ MktCap(t)  — FMP daily market cap as of each rebalance date t (Enterprise-Value-implied where FMP has none).",
  yahoo_cap:
    "wᵢ = MktCapᵢ(today) / Σ MktCap(today)  — today's market caps applied from the start (legacy snapshot scheme; looks ahead).",
  fmp_cap_daily:
    "wᵢ = MktCapᵢ(t) / Σ MktCap(t), reset every session  — FMP daily market cap; ignores the rebalance setting.",
  inverse_vol:
    "wᵢ = (1/σᵢ) / Σ (1/σ)  — σᵢ = stdev of daily log-returns over the vol-lookback window ending at each rebalance date.",
  price: "wᵢ = Pᵢ / Σ P  — each constituent's close on each rebalance date.",
  custom: "wᵢ = cᵢ / Σ c  — your custom raw weights, normalized to sum to 1.",
};
