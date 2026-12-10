// Ported from stockalert/apps/ui/web/app/alerts/delete/_components/DeleteAlertsTable.tsx (the Next UI, deleted in P8 Step 5).
import { useAtomValue, useSetAtom } from "jotai";
import type { AlertData } from "@/stock-alerts/actions/alert-actions";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { formatDateTime, zoneCity } from "@/stock-alerts/lib/time-format";
import { useTimeZone } from "@/lib/timeZone";
import { deleteAlertsSelectedAtom } from "@/stock-alerts/lib/store/delete-alerts";
import {
  alertTickerLabel,
  type AlertSort,
  type AlertSortKey,
} from "@/stock-alerts/lib/alert-sort";
import { SortableTh } from "@/stock-alerts/components/sortable-th";

function extractConditionText(conditions: unknown): string {
  if (!Array.isArray(conditions)) return "";
  const parts: string[] = [];
  for (const c of conditions) {
    if (c && typeof c === "object" && "conditions" in c) {
      parts.push(String((c as { conditions: string }).conditions));
    }
  }
  return parts.join(" | ");
}

type DeleteAlertsTableProps = {
  alerts: AlertData[];
  /** The sort to show; null = the default order, which no column stands for here. */
  sort: AlertSort | null;
  onSort: (key: AlertSortKey) => void;
};

export function DeleteAlertsTable({ alerts, sort, onSort }: DeleteAlertsTableProps) {
  const tz = useTimeZone();
  const selected = useAtomValue(deleteAlertsSelectedAtom);
  const setSelected = useSetAtom(deleteAlertsSelectedAtom);

  const allSelected = alerts.length > 0 && alerts.every((a) => selected.has(a.alertId));
  const someSelected = alerts.some((a) => selected.has(a.alertId)) && !allSelected;

  const toggleOne = (alertId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(alertId)) next.delete(alertId);
      else next.add(alertId);
      return next;
    });
  };

  const toggleAll = (checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const a of alerts) {
        if (checked) next.add(a.alertId);
        else next.delete(a.alertId);
      }
      return next;
    });
  };

  return (
    <div className="border rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th className="p-3 w-10">
              <Checkbox
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={(checked) => toggleAll(!!checked)}
                aria-label="Select all on page"
              />
            </th>
            <SortableTh label="Name" sortKey="name" shown={sort} onSort={onSort} />
            <SortableTh label="Ticker" sortKey="ticker" shown={sort} onSort={onSort} />
            <SortableTh label="Timeframe" sortKey="timeframe" shown={sort} onSort={onSort} />
            <SortableTh label="Exchange" sortKey="exchange" shown={sort} onSort={onSort} />
            <th className="text-left p-3 font-medium">Conditions</th>
            <SortableTh
              label={`Last Triggered (${zoneCity(tz)})`}
              sortKey="last_triggered"
              shown={sort}
              onSort={onSort}
            />
          </tr>
        </thead>
        <tbody>
          {alerts.length === 0 ? (
            <tr>
              <td colSpan={7} className="p-6 text-center text-muted-foreground">
                No alerts match the current filters.
              </td>
            </tr>
          ) : (
            alerts.map((alert) => (
              <tr
                key={alert.alertId}
                className="border-b hover:bg-muted/25 cursor-pointer"
                onClick={() => toggleOne(alert.alertId)}
              >
                <td className="p-3">
                  <Checkbox
                    checked={selected.has(alert.alertId)}
                    onCheckedChange={() => toggleOne(alert.alertId)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Select ${alert.name}`}
                  />
                </td>
                <td className="p-3 font-medium">{alert.name}</td>
                <td className="p-3 font-mono text-xs">
                  {alertTickerLabel(alert)}
                </td>
                <td className="p-3">{alert.timeframe || "\u2014"}</td>
                <td className="p-3">{alert.exchange || "\u2014"}</td>
                <td className="p-3 text-xs max-w-xs truncate">
                  {extractConditionText(alert.conditions) || "\u2014"}
                </td>
                <td className="p-3 text-xs">{formatDateTime(alert.lastTriggered, tz)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
