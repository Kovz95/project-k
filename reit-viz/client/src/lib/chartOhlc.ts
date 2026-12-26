// Charts' candles for a name, moved from pages/Dashboard.tsx as it stood, so Charts and the connector's runs
// (server/alerts/pageRuns.ts, `chart_patterns`) read a name's bars one way.
import { getOhlcData } from "@/lib/dataService";
import { fetchChartBars } from "@/lib/chartBars";

/** A name's candles on Charts: its own bars over its whole history from the store (lib/chartBars.ts), else the
 *  workbook axis's (a held workbook name, or no answer). */
export const chartOhlc = async (tk: string, slim?: boolean) => (await fetchChartBars(tk)) ?? getOhlcData(tk, slim ? { slim: true } : undefined);
