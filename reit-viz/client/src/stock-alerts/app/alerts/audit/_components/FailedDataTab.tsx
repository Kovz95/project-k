// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/FailedDataTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useAtomValue } from "jotai";
import { useFailedPriceData } from "@/stock-alerts/lib/hooks/useAudit";
import { auditDaysAtom } from "@/stock-alerts/lib/store/audit";
import { FailedDataKpiCards } from "@/stock-alerts/app/alerts/audit/_components/FailedDataKpiCards";
import { FailedDataAssetChart } from "@/stock-alerts/app/alerts/audit/_components/FailedDataAssetChart";
import { FailedDataExchangeTable } from "@/stock-alerts/app/alerts/audit/_components/FailedDataExchangeTable";
import { FailedDataAlertsTable } from "@/stock-alerts/app/alerts/audit/_components/FailedDataAlertsTable";

export function FailedDataTab() {
  const days = useAtomValue(auditDaysAtom);
  const { data: failedData, isLoading } = useFailedPriceData(days);

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading failed data...</p>;
  }

  if (!failedData) {
    return <p className="text-sm text-muted-foreground">Unable to load failed price data.</p>;
  }

  if (failedData.rows.length === 0) {
    return <p className="text-sm text-green-600">No failed price data retrievals in this period.</p>;
  }

  return (
    <div className="space-y-6">
      <FailedDataKpiCards data={failedData} />
      <FailedDataAssetChart breakdown={failedData.assetTypeBreakdown ?? []} />
      <FailedDataExchangeTable rows={failedData.exchangeBreakdown ?? []} />
      <FailedDataAlertsTable rows={failedData.rows ?? []} />
    </div>
  );
}
