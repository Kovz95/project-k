// The Short Interest verdict backtest's history (components/SIBacktestModal.tsx): a name's short-interest level series
// (the workbook's "Short Interest%", or FINRA's) and its closes, as the modal loads them. Moved here from the modal on
// 2026-12-26 as it stood, so the MCP connector's page run (si_verdict) loads what the modal loads.
import { getMetricSeries } from "@/lib/dataService";
import type { TV } from "@/lib/siVerdict";

export async function loadSiVerdictData(ticker: string, metric: string): Promise<{ si: TV[]; close: TV[] }> {
  const [si, close] = await Promise.all([
    getMetricSeries(ticker, metric, { slim: true }),
    getMetricSeries(ticker, "close", { slim: true }),
  ]);
  return { si, close };
}
