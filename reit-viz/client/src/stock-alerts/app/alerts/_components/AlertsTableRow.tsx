// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsTableRow.tsx (the Next UI, deleted in P8 Step 5).
import { useState } from "react";
import Link from "@/stock-alerts/lib/nav";
import { ChevronDownIcon, PauseIcon, PlayIcon } from "lucide-react";
import { toast } from "sonner";
import type { AlertData } from "@/stock-alerts/actions/alert-actions";
import { getConditionStrings } from "@/stock-alerts/lib/alert-filters";
import { alertTickerLabel } from "@/stock-alerts/lib/alert-sort";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { formatDateTime } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useSetAlertsPaused } from "@/stock-alerts/lib/hooks/useAlerts";

/** What a paused alert is, for the tag's tip and the button's. */
export const PAUSED_TIP = "Paused: kept, but not checked. Nothing is sent until it is resumed.";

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
  const tv = useTimeView();
  const conditionStrings = getConditionStrings(alert.conditions);
  const hasConditions = conditionStrings.length > 0;
  const setPaused = useSetAlertsPaused();
  const togglePaused = () =>
    setPaused.mutate(
      { alertIds: [alert.alertId], paused: !alert.paused },
      {
        onSuccess: (r) => {
          if (r.notFound.length) toast.error("This alert no longer exists.");
          else toast.success(alert.paused ? `Resumed "${alert.name}": it is checked again from its next run.` : `Paused "${alert.name}": it won't be checked until you resume it.`);
        },
        onError: (e) => toast.error(`Couldn't ${alert.paused ? "resume" : "pause"} the alert: ${e instanceof Error ? e.message : String(e)}`),
      },
    );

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
        <td className="p-3 font-medium">
          <span className={alert.paused ? "text-muted-foreground" : undefined}>{alert.name}</span>
          {alert.paused && (
            <span
              className="ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 align-middle text-[11px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300"
              title={PAUSED_TIP}
              data-testid="alert-paused-tag"
              data-viz-only
            >
              <PauseIcon className="size-3" aria-hidden /> Paused
            </span>
          )}
        </td>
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
        <td className="p-3 text-xs">{formatDateTime(alert.lastTriggered, tv)}</td>
        <td className="p-3 text-xs">{formatDateTime(alert.updatedAt, tv)}</td>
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
              <div className="mt-2 flex items-center justify-end gap-4">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
                  onClick={togglePaused}
                  disabled={setPaused.isPending}
                  title={alert.paused ? "Check this alert again from its next run." : PAUSED_TIP}
                  data-testid="alert-pause-toggle"
                  data-viz-only
                >
                  {alert.paused ? <PlayIcon className="size-3.5" aria-hidden /> : <PauseIcon className="size-3.5" aria-hidden />}
                  {setPaused.isPending ? "Saving…" : alert.paused ? "Resume alert" : "Pause alert"}
                </button>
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
