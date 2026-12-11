// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsTable.tsx (the Next UI, deleted in P8 Step 5).
import type { AlertData } from "@/stock-alerts/actions/alert-actions";
import type { AlertSort, AlertSortKey } from "@/stock-alerts/lib/alert-sort";
import { SortableTh } from "@/stock-alerts/components/sortable-th";
import { zoneCity } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { AlertsTableRow } from "@/stock-alerts/app/alerts/_components/AlertsTableRow";

/**
 * The alert list table. Pass `onSort` to make the column headers sort
 * (`sort` is the sort to show); without it the headers are plain, as on the
 * dashboard's top-triggered list.
 */
export function AlertsTable({
  alerts,
  triggerCountByAlertId,
  sidesByAlertId,
  sort = null,
  onSort,
}: {
  alerts: AlertData[];
  triggerCountByAlertId?: Record<string, number>;
  /** With the counts: which signals each alert has been firing on. */
  sidesByAlertId?: Record<string, { label: string; n: number }[]>;
  sort?: AlertSort | null;
  onSort?: (key: AlertSortKey) => void;
}) {
  const showTriggerCount = triggerCountByAlertId != null;
  const city = zoneCity(useTimeZone());
  const header = (label: string, key: AlertSortKey) =>
    onSort ? (
      <SortableTh label={label} sortKey={key} shown={sort} onSort={onSort} />
    ) : (
      <th className="text-left p-3 font-medium">{label}</th>
    );
  return (
    <div className="border rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th className="w-9 p-3" aria-label="Expand row" />
            {header("Name", "name")}
            {header("Ticker", "ticker")}
            {header("Timeframe", "timeframe")}
            {header("Exchange", "exchange")}
            {showTriggerCount && (
              <th className="text-left p-3 font-medium">Triggered</th>
            )}
            {header(`Last Triggered (${city})`, "last_triggered")}
            {header(`Updated (${city})`, "updated_at")}
          </tr>
        </thead>
        <tbody>
          {alerts.map((alert) => (
            <AlertsTableRow
              key={alert.alertId}
              alert={alert}
              triggerCount={
                showTriggerCount
                  ? triggerCountByAlertId[alert.alertId]
                  : undefined
              }
              sides={sidesByAlertId?.[alert.alertId]}
              columnCount={showTriggerCount ? 8 : 7}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
