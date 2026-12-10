// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/ErrorsTab.tsx (the Next UI, deleted in P8 Step 5).
import { useMemo, useState } from "react";
import { AlertTriangleIcon, CheckCircle2Icon } from "lucide-react";

import { useAuditLog } from "@/stock-alerts/lib/hooks/useAudit";
import type { AuditHistoryRow } from "@/stock-alerts/actions/audit-actions";
import { formatDateTime, zoneCity } from "@/stock-alerts/lib/time-format";
import { useTimeZone } from "@/lib/timeZone";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";

// The audit log caps a single page at 200 rows; the errors view fetches the most
// recent errored evaluations within the window and groups them by alert.
const PAGE_SIZE = 200;

type HealthCategory = "No price data" | "Condition error";

type AlertHealthGroup = {
  alertId: string;
  ticker: string;
  alertName: string;
  exchange: string;
  timeframe: string;
  category: HealthCategory;
  message: string;
  occurrences: number;
  lastSeen?: Date;
};

// An errored evaluation is either missing price data (ticker returned nothing —
// halted/delisted/late data) or a genuine condition-evaluation problem (typo'd
// indicator, parse error, recovered panic). The server flags both via the
// "error" status filter; we split them here so a data gap reads differently from
// a broken condition.
function categorize(row: AuditHistoryRow): HealthCategory {
  const msg = (row.errorMessage || "").toLowerCase();
  if (!row.priceDataPulled || msg.includes("no price data")) {
    return "No price data";
  }
  return "Condition error";
}

function displayMessage(row: AuditHistoryRow, category: HealthCategory): string {
  if (row.errorMessage && row.errorMessage.trim() !== "") {
    return row.errorMessage;
  }
  return category === "No price data" ? "No price data available" : "Evaluation error";
}

export function ErrorsTab({ onOpenTicker }: { onOpenTicker: (ticker: string) => void }) {
  const [days, setDays] = useState(7);
  const tz = useTimeZone();

  const { data, isLoading, error } = useAuditLog({
    days,
    page: 1,
    pageSize: PAGE_SIZE,
    sortField: "timestamp",
    sortDirection: "desc",
    statusFilter: "error",
  });

  const groups = useMemo<AlertHealthGroup[]>(() => {
    const rows = data?.rows ?? [];
    const byAlert = new Map<string, AlertHealthGroup>();
    for (const row of rows) {
      const category = categorize(row);
      const existing = byAlert.get(row.alertId);
      if (existing) {
        existing.occurrences += 1;
        // Rows arrive newest-first, so the first row we saw for an alert is the
        // most recent — keep its details/message and only bump the count.
        continue;
      }
      byAlert.set(row.alertId, {
        alertId: row.alertId,
        ticker: row.ticker,
        alertName: row.alertName || row.stockName || row.ticker,
        exchange: row.exchange,
        timeframe: row.timeframe || row.evaluationType,
        category,
        message: displayMessage(row, category),
        occurrences: 1,
        lastSeen: row.timestamp,
      });
    }
    return Array.from(byAlert.values()).sort((a, b) => b.occurrences - a.occurrences);
  }, [data?.rows]);

  const totalErrored = data?.totalCount ?? 0;
  const affectedAlerts = groups.length;
  const conditionErrors = groups.filter((g) => g.category === "Condition error").length;
  const truncated = totalErrored > PAGE_SIZE;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Alerts whose evaluations errored — a broken condition (typo&apos;d indicator,
          parse error) or missing price data. A broken condition silently never
          fires, so it won&apos;t show up as a trigger anywhere else.
        </p>
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <p className="font-medium">Failed to load alert errors.</p>
          <p className="mt-1 opacity-90">{error.message}</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Errored evaluations</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              {isLoading ? <Skeleton className="h-8 w-16" /> : totalErrored.toLocaleString()}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            in the last {days} days{truncated ? ` (showing most recent ${PAGE_SIZE})` : ""}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Alerts affected</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              {isLoading ? <Skeleton className="h-8 w-12" /> : affectedAlerts}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">distinct alerts with an error</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Broken conditions</CardDescription>
            <CardTitle className="text-3xl tabular-nums">
              {isLoading ? <Skeleton className="h-8 w-12" /> : conditionErrors}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            alerts with a condition that never evaluates
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Affected alerts</CardTitle>
          <CardDescription>
            Grouped by alert, most-frequent first. Click a ticker to view its history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <CheckCircle2Icon className="size-10 text-emerald-500" />
              <p className="font-medium">All alerts healthy</p>
              <p className="text-sm text-muted-foreground">
                No evaluation errors in the last {days} days.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ticker</TableHead>
                    <TableHead>Exchange</TableHead>
                    <TableHead>Timeframe</TableHead>
                    <TableHead>Issue</TableHead>
                    <TableHead>Detail</TableHead>
                    <TableHead className="text-right">Occurrences</TableHead>
                    <TableHead>Last seen ({zoneCity(tz)})</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.map((g) => (
                    <TableRow key={g.alertId}>
                      <TableCell className="font-medium">
                        <button
                          type="button"
                          onClick={() => onOpenTicker(g.ticker)}
                          className="text-left hover:underline"
                        >
                          {g.ticker}
                        </button>
                        {g.alertName && g.alertName !== g.ticker && (
                          <span className="block text-xs text-muted-foreground">{g.alertName}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{g.exchange || "—"}</TableCell>
                      <TableCell className="text-muted-foreground">{g.timeframe || "—"}</TableCell>
                      <TableCell>
                        <Badge
                          variant={g.category === "Condition error" ? "destructive" : "secondary"}
                          className="gap-1"
                        >
                          <AlertTriangleIcon className="size-3" />
                          {g.category}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[28rem]">
                        <span
                          className="block truncate font-mono text-xs text-muted-foreground"
                          title={g.message}
                        >
                          {g.message}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{g.occurrences}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDateTime(g.lastSeen, tz)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
