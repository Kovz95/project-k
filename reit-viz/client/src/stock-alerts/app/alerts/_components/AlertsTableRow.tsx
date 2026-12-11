// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsTableRow.tsx (the Next UI, deleted in P8 Step 5).
import { useState } from "react";
import Link from "@/stock-alerts/lib/nav";
import { ChevronDownIcon } from "lucide-react";
import type { AlertData } from "@/stock-alerts/actions/alert-actions";
import { getConditionStrings } from "@/stock-alerts/lib/alert-filters";
import { alertTickerLabel } from "@/stock-alerts/lib/alert-sort";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { formatDateTime } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";

function formatConditions(conditions: unknown): string {
  const parts = getConditionStrings(conditions);
  if (parts.length === 0) {
    if (conditions != null && typeof conditions === "object") return JSON.stringify(conditions, null, 2);
    return "—";
  }
  return parts.join(" | ");
}

export function AlertsTableRow({
  alert,
  triggerCount,
  sides,
  columnCount,
}: {
  alert: AlertData;
  triggerCount?: number;
  sides?: { label: string; n: number }[];
  columnCount: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const tz = useTimeZone();
  const conditionStrings = getConditionStrings(alert.conditions);
  const hasConditions = conditionStrings.length > 0;

  return (
    <>
      <tr
        role="button"
        tabIndex={0}
        className="border-b hover:bg-muted/25 cursor-pointer select-none"
        onClick={() => setExpanded((e) => !e)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((e) => !e);
          }
        }}
        aria-expanded={expanded}
      >
        <td className="p-3 w-9 align-middle">
          <ChevronDownIcon
            className={`size-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
            aria-hidden
          />
        </td>
        <td className="p-3 font-medium">{alert.name}</td>
        <td className="p-3 font-mono text-xs">
          <span className="inline-flex items-center gap-1">
            {alertTickerLabel(alert)}
            <ChartLink
              ticker={alert.isRatio ? alert.ticker1 : alert.ticker}
              ticker2={alert.isRatio ? alert.ticker2 : undefined}
              exchange={alert.exchange}
              timeframe={alert.timeframe}
              conditions={getConditionStrings(alert.conditions)}
              triggeredAt={alert.lastTriggered}
              source="Alerts"
              className="h-5 w-5"
            />
          </span>
        </td>
        <td className="p-3">{alert.timeframe || "—"}</td>
        <td className="p-3">{alert.exchange || "—"}</td>
        {triggerCount !== undefined && (
          <td className="p-3 text-right tabular-nums">
            {(triggerCount ?? 0).toLocaleString()}
            {sides?.map((s) => (
              <div key={s.label} className="whitespace-nowrap text-[11px] text-muted-foreground" data-testid="alert-side">
                {s.label} × {s.n}
              </div>
            ))}
          </td>
        )}
        <td className="p-3 text-xs">{formatDateTime(alert.lastTriggered, tz)}</td>
        <td className="p-3 text-xs">{formatDateTime(alert.updatedAt, tz)}</td>
      </tr>
      {expanded && (
        <tr className="border-b bg-muted/20">
          <td colSpan={columnCount} className="p-0">
            <div className="px-3 py-3 pl-12">
              <div className="rounded-md border bg-background p-3 text-sm">
                <div className="font-medium text-muted-foreground mb-1.5">
                  Conditions
                  {alert.combinationLogic && (
                    <span className="ml-2 font-normal">
                      (combine with {alert.combinationLogic})
                    </span>
                  )}
                </div>
                {hasConditions ? (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs overflow-x-auto">
                    {formatConditions(alert.conditions)}
                  </pre>
                ) : alert.conditions === undefined ? (
                  <p className="text-muted-foreground text-xs">
                    Conditions not returned by server (list endpoint may omit them).
                  </p>
                ) : (
                  <p className="text-muted-foreground text-xs">No conditions</p>
                )}
              </div>
              <div className="mt-2 flex justify-end">
                <Link
                  href={`/alerts/${alert.alertId}/edit`}
                  className="text-primary text-xs font-medium hover:underline"
                >
                  Edit alert →
                </Link>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
