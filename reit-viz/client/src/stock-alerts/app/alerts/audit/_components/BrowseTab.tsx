// Ported from stockalert/apps/ui/web/app/alerts/audit/_components/BrowseTab.tsx (the Next UI, deleted in P8 Step 5).
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePortfolios } from "@/stock-alerts/lib/hooks/useAlertHistory";
import {
  searchAlerts,
  type SearchAlertsFilters,
} from "@/stock-alerts/actions/alert-actions";
import { getConditionStrings, triggeredTimeZone } from "@/stock-alerts/lib/alert-filters";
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
import { ChevronDownIcon } from "lucide-react";
import { formatDate } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";

const PAGE_SIZE = 50;
const EMPTY_PORTFOLIO_SENTINEL = "__empty_portfolio__";

// Server-side trigger-status buckets (mapped by toFilterRequest). "All" = no
// filter. These key off alerts.last_triggered, so they're exact — unlike the old
// audit-summary set membership.
const TRIGGER_STATUS_OPTIONS = [
  "All",
  "Never",
  "Today",
  "This Week",
  "This Month",
  "This Year",
] as const;
type TriggerStatus = (typeof TRIGGER_STATUS_OPTIONS)[number];

type AppliedFilters = { filters: SearchAlertsFilters; label: string };

export function BrowseTab({ onOpenTicker }: { onOpenTicker: (ticker: string) => void }) {
  const tz = useTimeZone();
  const { data: portfolios } = usePortfolios();

  const [search, setSearch] = useState("");
  const [triggerStatus, setTriggerStatus] = useState<TriggerStatus>("All");
  const [portfolioId, setPortfolioId] = useState<string>("");
  const [applied, setApplied] = useState<AppliedFilters | null>(null);
  const [page, setPage] = useState(1);

  const portfolioById = useMemo(() => {
    const map = new Map<string, { name: string; tickers: string[] }>();
    portfolios?.forEach((p) =>
      map.set(p.portfolioId, { name: p.name, tickers: p.tickers ?? [] })
    );
    return map;
  }, [portfolios]);

  const buildFilters = (): AppliedFilters => {
    const filters: SearchAlertsFilters = {};
    const parts: string[] = [];
    if (search.trim()) {
      filters.search = search.trim();
      parts.push(`“${search.trim()}”`);
    }
    if (triggerStatus !== "All") {
      filters.triggeredFilter = triggerStatus;
      parts.push(triggerStatus === "Never" ? "Never triggered" : `Triggered ${triggerStatus.toLowerCase()}`);
    }
    if (portfolioId) {
      const p = portfolioById.get(portfolioId);
      // Resolve the portfolio to its holdings server-side; an empty portfolio
      // sends a sentinel so the result set is empty rather than unfiltered.
      filters.tickers = p && p.tickers.length > 0 ? p.tickers : [EMPTY_PORTFOLIO_SENTINEL];
      parts.push(`Portfolio: ${p?.name ?? portfolioId}`);
    }
    return { filters, label: parts.length ? parts.join(" · ") : "All alerts" };
  };

  const handleApply = () => {
    setPage(1);
    setApplied(buildFilters());
  };

  // "Today" is a day in the zone shown now, not the one at the time of Apply.
  const timeZone = triggeredTimeZone(applied?.filters.triggeredFilter ?? "All", tz);
  const { data, isFetching, error } = useQuery({
    queryKey: ["audit-browse-alerts", applied?.filters, timeZone, page],
    queryFn: () => searchAlerts({ ...applied!.filters, timeZone }, page, PAGE_SIZE),
    enabled: applied != null,
  });

  const alerts = data?.alerts ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filters</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">
                Ticker or company
              </label>
              <Input
                placeholder="e.g. AAPL or Apple"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleApply()}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Trigger status</label>
              <Select value={triggerStatus} onValueChange={(v: TriggerStatus) => setTriggerStatus(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRIGGER_STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s === "All" ? "All" : s === "Never" ? "Never triggered" : `Triggered ${s.toLowerCase()}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Portfolio</label>
              <Select value={portfolioId || "__all__"} onValueChange={(v) => setPortfolioId(v === "__all__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="All portfolios" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All portfolios</SelectItem>
                  {portfolios?.map((p) => (
                    <SelectItem key={p.portfolioId} value={p.portfolioId}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleApply}>Apply filters</Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load alerts."}
        </div>
      )}

      {applied && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Results: {totalCount.toLocaleString()} alert{totalCount !== 1 ? "s" : ""}
            </CardTitle>
            <p className="text-muted-foreground text-xs">{applied.label}</p>
          </CardHeader>
          <CardContent>
            {isFetching ? (
              <p className="text-sm text-muted-foreground">Loading alerts…</p>
            ) : alerts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No alerts match the filters.</p>
            ) : (
              <>
                <div className="space-y-2">
                  {alerts.map((alert) => {
                    const conds = getConditionStrings(alert.conditions);
                    const portfolioNames = alert.ticker
                      ? (portfolios ?? [])
                          .filter((p) => p.tickers?.includes(alert.ticker))
                          .map((p) => p.name)
                      : [];
                    return (
                      <details key={alert.alertId} className="border rounded-md">
                        <summary className="px-3 py-2 cursor-pointer list-none font-medium flex items-center gap-2">
                          <strong>{alert.isRatio ? alert.ratio : alert.ticker}</strong> — {alert.name}
                          {alert.lastTriggered && (
                            <span className="text-muted-foreground font-normal text-xs">
                              last triggered {formatDate(alert.lastTriggered, tz)}
                            </span>
                          )}
                          <ChevronDownIcon className="size-4 ml-auto" />
                        </summary>
                        <div className="px-3 pb-3 text-sm border-t space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <p>Stock: {alert.stockName || alert.ticker}</p>
                            <p>Exchange: {alert.exchange || "—"}</p>
                            <p>Timeframe: {alert.timeframe || "—"}</p>
                          </div>
                          {portfolioNames.length > 0 && (
                            <p>Portfolio: {portfolioNames.join(", ")}</p>
                          )}
                          {conds.length > 0 && (
                            <div>
                              <p className="font-medium">Conditions:</p>
                              {conds.map((c, i) => (
                                <pre key={i} className="text-xs bg-muted p-2 rounded mt-1">{c}</pre>
                              ))}
                            </div>
                          )}
                          {alert.ticker && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onOpenTicker(alert.ticker)}
                            >
                              View full history
                            </Button>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center justify-between gap-2 pt-4">
                    <span className="text-xs text-muted-foreground">
                      Page {page} of {totalPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page <= 1 || isFetching}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page >= totalPages || isFetching}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
