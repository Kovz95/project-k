// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/ByTickerTab.tsx (the Next UI, deleted in P8 Step 5).
import { useState, useMemo, useEffect } from "react";
import {
  useStockSearch,
  useTriggerHistoryByTicker,
  useAlertsForHistory,
} from "@/stock-alerts/lib/hooks/useAlertHistory";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { getConditionStrings } from "@/stock-alerts/lib/alert-filters";
import { formatStamp, zoneLabel } from "@/stock-alerts/lib/time-format";
import { useTimeZone } from "@/lib/timeZone";
import { formatCondition } from "@/stock-alerts/app/alerts/audit/_components/formatCondition";
import type { AuditHistoryRow } from "../../../../../../../server/stockAlerts/gen/alert/v1/alert";
import { SearchIcon, ChevronDownIcon } from "lucide-react";

const POPULAR_TICKERS = ["AAPL", "MSFT", "GOOGL", "AMZN", "TSLA"];

function TriggerHistoryList({
  rows,
  showAll,
}: {
  rows: AuditHistoryRow[];
  showAll: boolean;
}) {
  const tz = useTimeZone();
  // Capture "now" once at mount so render stays pure; used only for the
  // "days since last trigger" tile.
  const [nowMs] = useState(() => Date.now());

  // The backend already filters by daysBack, so `rows` is the windowed set —
  // the stat tiles and the visible list both derive from it (no second,
  // divergent client-side day filter).
  const displayRows = useMemo(
    () =>
      showAll
        ? rows.slice(0, 50)
        : rows.filter((r) => r.alertTriggered).slice(0, 20),
    [rows, showAll]
  );

  const triggerCount = useMemo(
    () => rows.filter((r) => r.alertTriggered).length,
    [rows]
  );
  const uniqueAlerts = useMemo(
    () => new Set(rows.map((r) => r.alertName || r.alertId)).size,
    [rows]
  );
  const lastTrigger = useMemo(() => {
    const triggered = rows.filter((r) => r.alertTriggered);
    if (triggered.length === 0) return null;
    const dates = triggered
      .map((r) => (r.timestamp ? new Date(r.timestamp).getTime() : 0))
      .filter(Boolean);
    return dates.length ? new Date(Math.max(...dates)) : null;
  }, [rows]);
  const daysSinceLastTrigger = lastTrigger
    ? Math.floor((nowMs - lastTrigger.getTime()) / (24 * 60 * 60 * 1000))
    : null;

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <Card size="sm">
          <CardContent className="pt-3">
            <p className="text-muted-foreground text-xs">Total triggers</p>
            <p className="text-lg font-semibold">{triggerCount}</p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="pt-3">
            <p className="text-muted-foreground text-xs">Total evaluations</p>
            <p className="text-lg font-semibold">{rows.length}</p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="pt-3">
            <p className="text-muted-foreground text-xs">Unique alerts</p>
            <p className="text-lg font-semibold">{uniqueAlerts}</p>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardContent className="pt-3">
            <p className="text-muted-foreground text-xs">Days since last trigger</p>
            <p className="text-lg font-semibold">
              {daysSinceLastTrigger != null ? daysSinceLastTrigger : "—"}
            </p>
          </CardContent>
        </Card>
      </div>
      <div className="space-y-2">
        {displayRows.map((row, idx) => (
          <details
            key={row.id ?? `${row.timestamp}-${idx}`}
            className="border rounded-md overflow-hidden"
          >
            <summary className="px-3 py-2 cursor-pointer list-none flex items-center gap-2 hover:bg-muted/50">
              <span>{row.alertTriggered ? "✅" : "❌"}</span>
              <span className="font-medium">
                {row.alertName || row.alertId?.slice(0, 8) || "Alert"}
              </span>
              <span className="text-muted-foreground text-xs">
                {row.timestamp ? `${formatStamp(row.timestamp, tz)} ${zoneLabel(tz, row.timestamp)}` : "—"}
              </span>
              <ChevronDownIcon className="size-4 ml-auto" />
            </summary>
            <div className="px-3 pb-3 pt-0 grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm border-t">
              <div>
                <p><strong>Triggered:</strong> {row.alertTriggered ? "Yes ✅" : "No ❌"}</p>
                <p><strong>Source:</strong> {row.evaluationType ?? "—"}</p>
                <p><strong>Execution time:</strong> {row.executionTimeMs != null ? `${row.executionTimeMs} ms` : "N/A"}</p>
              </div>
              <div>
                <p className="font-medium">Condition details</p>
                <pre className="text-xs whitespace-pre-wrap bg-muted p-2 rounded mt-1">
                  {formatCondition(row.triggerReason)}
                </pre>
              </div>
            </div>
          </details>
        ))}
      </div>
    </>
  );
}

export function ByTickerTab({ seedTicker }: { seedTicker: string }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [showAllEvaluations, setShowAllEvaluations] = useState(false);
  const [daysBack, setDaysBack] = useState(30);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    if (!seedTicker) return;
    // Intentional external-sync effect: mirror an incoming seed ticker (from a
    // ?ticker= redirect or a drill-in from Errors/Browse) into the editable
    // local search state.
    /* eslint-disable react-hooks/set-state-in-effect */
    setSearchTerm(seedTicker);
    setSelectedTicker(seedTicker);
    setHasSearched(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [seedTicker]);

  const { data: searchResults, isFetching: searchLoading } = useStockSearch(
    searchTerm,
    hasSearched && searchTerm.length >= 2
  );
  const tickerToShow =
    selectedTicker || (searchResults?.length === 1 ? searchResults[0].ticker : null);
  const { data: historyRows, isLoading: historyLoading } = useTriggerHistoryByTicker(
    tickerToShow ?? "",
    { includeAllEvaluations: showAllEvaluations, limit: 500, daysBack }
  );
  const { data: allAlerts } = useAlertsForHistory();

  const alertsForTicker = useMemo(() => {
    if (!tickerToShow || !allAlerts) return [];
    return allAlerts.filter((a) => a.ticker === tickerToShow);
  }, [tickerToShow, allAlerts]);

  const selectedCompany = useMemo(() => {
    if (!tickerToShow || !searchResults) return null;
    return searchResults.find((r) => r.ticker === tickerToShow) ?? null;
  }, [tickerToShow, searchResults]);

  const handleSearch = () => {
    setHasSearched(true);
    if (searchResults?.length === 1) setSelectedTicker(searchResults[0].ticker);
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap items-end">
        <div className="flex-1 min-w-[200px]">
          <label className="text-xs text-muted-foreground block mb-1">
            Search by ticker or company name
          </label>
          <Input
            placeholder="e.g. AAPL or Apple"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              // Clear any previously-selected ticker so a stale card/history
              // doesn't linger while the user types a new search.
              setSelectedTicker(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
          />
        </div>
        <Button onClick={handleSearch} type="button">
          <SearchIcon className="size-4 mr-1" />
          Search
        </Button>
      </div>

      {!hasSearched || searchTerm.length < 2 ? (
        <>
          <p className="text-sm text-muted-foreground">
            Enter at least 2 characters and click Search to find companies.
          </p>
          <div className="flex flex-wrap gap-2">
            {POPULAR_TICKERS.map((t) => (
              <Button
                key={t}
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearchTerm(t);
                  setSelectedTicker(t);
                  setHasSearched(true);
                }}
              >
                {t}
              </Button>
            ))}
          </div>
        </>
      ) : searchLoading ? (
        <p className="text-sm text-muted-foreground">Searching…</p>
      ) : !searchResults?.length ? (
        <p className="text-sm text-amber-600">No companies found matching &quot;{searchTerm}&quot;</p>
      ) : (
        <>
          {searchResults.length > 1 && (
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Select company</label>
              <Select
                value={selectedTicker ?? ""}
                onValueChange={(v) => setSelectedTicker(v)}
              >
                <SelectTrigger className="w-full max-w-md">
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  {searchResults.map((r) => (
                    <SelectItem key={r.ticker} value={r.ticker}>
                      {r.ticker} — {r.name} ({r.exchange})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {selectedCompany && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Company</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div>
                      <p className="text-muted-foreground text-xs">Ticker</p>
                      <p className="font-semibold">{selectedCompany.ticker}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Company</p>
                      <p className="font-semibold truncate" title={selectedCompany.name}>
                        {selectedCompany.name.length > 30 ? selectedCompany.name.slice(0, 30) + "…" : selectedCompany.name}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Exchange</p>
                      <p className="font-semibold">{selectedCompany.exchange}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Type</p>
                      <p className="font-semibold">{selectedCompany.type}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Active alerts ({alertsForTicker.length})</CardTitle>
                </CardHeader>
                <CardContent>
                  {alertsForTicker.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No active alerts for {selectedCompany.ticker}.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {alertsForTicker.map((alert) => {
                        const conds = getConditionStrings(alert.conditions);
                        return (
                          <details key={alert.alertId} className="border rounded-md">
                            <summary className="px-3 py-2 cursor-pointer list-none font-medium">
                              {alert.name} — {alert.timeframe}
                            </summary>
                            <div className="px-3 pb-3 text-sm border-t space-y-1">
                              <p>Timeframe: {alert.timeframe}</p>
                              <p>Exchange: {alert.exchange ?? "—"}</p>
                              {conds.length > 0 && (
                                <div>
                                  <p className="font-medium">Conditions:</p>
                                  {conds.map((c, i) => (
                                    <pre key={i} className="text-xs bg-muted p-2 rounded mt-1">
                                      {c}
                                    </pre>
                                  ))}
                                </div>
                              )}
                            </div>
                          </details>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Alert trigger history</CardTitle>
                  <div className="flex flex-wrap gap-4 items-center mt-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={showAllEvaluations}
                        onChange={(e) => setShowAllEvaluations(e.target.checked)}
                      />
                      Show all evaluations (not just triggers)
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="text-sm">Days of history:</label>
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={daysBack}
                        onChange={(e) => setDaysBack(Number(e.target.value) || 30)}
                        className="w-20"
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {historyLoading ? (
                    <p className="text-sm text-muted-foreground">Loading history…</p>
                  ) : !historyRows?.length ? (
                    <p className="text-sm text-muted-foreground">
                      No trigger history found for {selectedCompany.ticker}.
                    </p>
                  ) : (
                    <TriggerHistoryList rows={historyRows} showAll={showAllEvaluations} />
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
