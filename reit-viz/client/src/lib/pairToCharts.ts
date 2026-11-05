/** Builds the A/B RELVAL pane on Charts (same dual write as MTF Setups / MA Slope)
 *  instead of opening leg A alone with a "Pair A/B" label. */
export function pairToCharts(tickerA: string, tickerB: string, label: string, signals: unknown[]): void {
  const payload = { ticker: tickerA.toUpperCase(), label, signals };
  try {
    sessionStorage.setItem("reit-viz:pair-to-charts", JSON.stringify({ tickerA, tickerB, metric: "close" }));
    sessionStorage.setItem(`reit-viz:chart-signals:${tickerA.toUpperCase()}`, JSON.stringify(payload));
  } catch { /* storage blocked: Charts opens without the pair */ }
  window.location.hash = "#/";
}
