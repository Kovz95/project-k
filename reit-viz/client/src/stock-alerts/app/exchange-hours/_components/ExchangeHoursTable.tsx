// Ported from stockalert/apps/ui/web/app/exchange-hours/_components/ExchangeHoursTable.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useEffect, useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/stock-alerts/components/ui/table";
import { Input } from "@/stock-alerts/components/ui/input";
import { Button } from "@/stock-alerts/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/stock-alerts/components/ui/card";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/stock-alerts/components/ui/tooltip";
import { ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useExchangeHours, type ExchangeHoursData } from "@/stock-alerts/lib/hooks/useScheduler";

type Row = ExchangeHoursData["rows"][number];

type StatusFilter = "all" | "open" | "closed" | "noschedule";

type Filters = {
  status: StatusFilter;
  exchange: string;
  openEt: string;
  closeEt: string;
  openLocal: string;
  closeLocal: string;
  timeUntil: string;
  timezone: string;
  stocksMin: string;
  stocksMax: string;
};

const EMPTY_FILTERS: Filters = {
  status: "all",
  exchange: "",
  openEt: "",
  closeEt: "",
  openLocal: "",
  closeLocal: "",
  timeUntil: "",
  timezone: "",
  stocksMin: "",
  stocksMax: "",
};

/** Convert a "HH:MM" (24-hour) clock string to 12-hour form, e.g. "16:00" -> "4:00 PM". */
function to12h(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm || "—";
  const hour24 = Number(m[1]);
  const minutes = m[2];
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minutes} ${period}`;
}

/**
 * Human-readable time until the exchange next opens.
 * - "Open" while the market is trading
 * - "—" when there is no schedule (or no computed next open)
 * - otherwise a live countdown: "Xd Yh", "Hh Mm", or "Mm Ss" as it nears
 */
function formatTimeUntilOpen(row: Row, nowMs: number): string {
  if (!row.supported) return "—";
  if (row.isOpen) return "Open";
  if (!row.nextOpenUnix) return "—";

  let diff = row.nextOpenUnix * 1000 - nowMs;
  if (diff <= 0) return "Opening…";

  const dayMs = 86_400_000;
  const hourMs = 3_600_000;
  const minMs = 60_000;

  const days = Math.floor(diff / dayMs);
  diff -= days * dayMs;
  const hours = Math.floor(diff / hourMs);
  diff -= hours * hourMs;
  const minutes = Math.floor(diff / minMs);
  diff -= minutes * minMs;
  const seconds = Math.floor(diff / 1000);

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds}s`;
}

/** Absolute next-open time (exchange-local + ET) for the countdown tooltip, or null. */
function formatNextOpen(row: Row): string | null {
  if (!row.supported || row.isOpen || !row.nextOpenUnix) return null;
  const d = new Date(row.nextOpenUnix * 1000);
  const opts: Intl.DateTimeFormatOptions = {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  };
  try {
    const local = d.toLocaleString("en-US", { ...opts, timeZone: row.timezone || "UTC" });
    const et = d.toLocaleString("en-US", { ...opts, timeZone: "America/New_York" });
    return `Opens ${local} local · ${et} ET`;
  } catch {
    return null;
  }
}

const STATUS_CHIPS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "noschedule", label: "No schedule" },
];

function StatusBadge({ row }: { row: Row }) {
  if (!row.supported) {
    return <Badge variant="outline" className="text-muted-foreground">No schedule</Badge>;
  }
  return (
    <div className="flex items-center gap-1">
      {row.isHoliday ? (
        <Badge className="bg-amber-500 text-white hover:bg-amber-500">Holiday</Badge>
      ) : row.isOpen ? (
        <Badge className="bg-green-600 text-white hover:bg-green-600">Open</Badge>
      ) : (
        <Badge variant="secondary">Closed</Badge>
      )}
      {row.isHalfDay && !row.isHoliday ? (
        <Badge
          variant="outline"
          className="border-amber-500/50 text-amber-600 dark:text-amber-400"
        >
          ½ day
        </Badge>
      ) : null}
    </div>
  );
}

/** Close-time cell content: shows the early close (amber) on a half-day, else the regular close. */
function closeDisplay(row: Row, regular: string, early: string) {
  if (!row.supported) return "—";
  if (row.isHalfDay && early) {
    return (
      <span
        className="text-amber-600 dark:text-amber-400"
        title={`Early close today · regular ${to12h(regular)}`}
      >
        {to12h(early)}
      </span>
    );
  }
  return to12h(regular);
}

/** A compact text filter input rendered under a column header. */
function ColumnFilterInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder ?? "Filter…"}
      className="h-8 text-xs font-normal"
    />
  );
}

type SortKey =
  | "status"
  | "timeUntil"
  | "exchange"
  | "openEt"
  | "closeEt"
  | "openLocal"
  | "closeLocal"
  | "timezone"
  | "stocks";

type SortState = { key: SortKey | null; dir: "asc" | "desc" };

// statusRank groups rows by status: Closed first, then Open, then No-schedule
// (ascending). Toggling the sort direction flips the grouping.
function statusRank(row: Row): number {
  if (!row.supported) return 2;
  return row.isOpen ? 1 : 0;
}

// sortValue returns a comparable (number or string) for a row + column. Times
// are compared as zero-padded "HH:MM" (lexicographic == chronological), with
// unsupported rows pushed to the end. "Opens in" sorts open markets first, then
// by the actual next-open instant.
function sortValue(row: Row, key: SortKey): number | string {
  switch (key) {
    case "status":
      return statusRank(row);
    case "timeUntil":
      if (row.isOpen) return -1;
      if (!row.supported || !row.nextOpenUnix) return Number.POSITIVE_INFINITY;
      return row.nextOpenUnix;
    case "exchange":
      return row.exchange.toLowerCase();
    case "openEt":
      return row.supported ? row.openEt : "99:99";
    case "closeEt":
      return row.supported ? row.closeEt : "99:99";
    case "openLocal":
      return row.supported ? row.openLocal : "99:99";
    case "closeLocal":
      return row.supported ? row.closeLocal : "99:99";
    case "timezone":
      return (row.timezone || "~").toLowerCase();
    case "stocks":
      return row.stockCount;
  }
}

/** A clickable column header that toggles sorting on its column. */
function SortableHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState;
  onSort: (k: SortKey) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <TableHead className={align === "right" ? "text-right" : undefined}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={`Sort by ${label}`}
        className={cn(
          "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-foreground",
          align === "right" && "flex-row-reverse",
          active ? "text-foreground" : "text-muted-foreground"
        )}
      >
        <span>{label}</span>
        <Icon className={cn("size-3.5", active ? "opacity-100" : "opacity-40")} />
      </button>
    </TableHead>
  );
}

export function ExchangeHoursTable() {
  const { data, isLoading, error } = useExchangeHours();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  // Default sort surfaces the useful rows first: open markets, then the ones
  // opening soonest.
  const [sort, setSort] = useState<SortState>({ key: "timeUntil", dir: "asc" });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Cycle each column: unsorted → ascending → descending → unsorted.
  const handleSort = (key: SortKey) =>
    setSort((s) => {
      if (s.key !== key) return { key, dir: "asc" };
      if (s.dir === "asc") return { key, dir: "desc" };
      return { key: null, dir: "asc" };
    });

  // Tick once a second so the countdown column stays live. The countdown cells only
  // render client-side (after the query resolves; SSR shows the skeleton), so the
  // lazy Date.now() initializer can't cause a hydration mismatch.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const hasActiveFilters = useMemo(
    () => JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS),
    [filters]
  );

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const contains = (haystack: string, needle: string) =>
      needle.trim() === "" || haystack.toLowerCase().includes(needle.trim().toLowerCase());

    return all.filter((row) => {
      // Status
      if (filters.status === "open" && !row.isOpen) return false;
      if (filters.status === "closed" && (!row.supported || row.isOpen)) return false;
      if (filters.status === "noschedule" && row.supported) return false;

      // Text columns (match the displayed, 12-hour values)
      if (!contains(`${row.exchange} ${row.displayName}`, filters.exchange)) return false;
      if (!contains(to12h(row.openEt), filters.openEt)) return false;
      if (!contains(to12h(row.closeEt), filters.closeEt)) return false;
      if (!contains(to12h(row.openLocal), filters.openLocal)) return false;
      if (!contains(to12h(row.closeLocal), filters.closeLocal)) return false;
      if (!contains(row.timezone, filters.timezone)) return false;
      if (!contains(formatTimeUntilOpen(row, nowMs), filters.timeUntil)) return false;

      // Stocks numeric range
      const min = filters.stocksMin.trim() === "" ? null : Number(filters.stocksMin);
      const max = filters.stocksMax.trim() === "" ? null : Number(filters.stocksMax);
      if (min !== null && !Number.isNaN(min) && row.stockCount < min) return false;
      if (max !== null && !Number.isNaN(max) && row.stockCount > max) return false;

      return true;
    });
  }, [data, filters, nowMs]);

  const sortedRows = useMemo(() => {
    if (!sort.key) return rows;
    const key = sort.key;
    const factor = sort.dir === "asc" ? 1 : -1;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = sortValue(a, key);
      const bv = sortValue(b, key);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv));
      if (cmp !== 0) return cmp * factor;
      // Stable, readable tiebreak within a group: always A–Z by exchange code.
      return a.exchange.localeCompare(b.exchange);
    });
    return copy;
  }, [rows, sort]);

  const openCount = data?.rows.filter((r) => r.isOpen).length ?? 0;
  const supportedCount = data?.rows.filter((r) => r.supported).length ?? 0;
  const holidayCount = data?.rows.filter((r) => r.supported && r.isHoliday).length ?? 0;

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
        <p className="text-sm text-destructive">{(error as Error).message}</p>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Exchange Trading Hours</CardTitle>
        <CardDescription>
          Regular session open/close for every exchange in the database, shown in US
          Eastern (ET) and the exchange&apos;s local time (12-hour clock).
          {data?.referenceEt ? (
            <>
              {" "}
              All times as of <span className="font-medium">{data.referenceEt}</span>.{" "}
              {data.rows.length} exchanges &middot; {openCount} open now &middot;{" "}
              {holidayCount > 0 ? <>{holidayCount} on holiday &middot; </> : null}
              {data.rows.length - supportedCount} without a schedule.
            </>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1">
            {STATUS_CHIPS.map((c) => (
              <Button
                key={c.value}
                variant={filters.status === c.value ? "default" : "outline"}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setFilter("status", c.value)}
              >
                {c.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <p className="text-xs text-muted-foreground">
              {rows.length} of {data?.rows.length ?? 0} shown
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFilters(EMPTY_FILTERS)}
              disabled={!hasActiveFilters}
            >
              Clear filters
            </Button>
          </div>
        </div>

        {isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHeader label="Status" sortKey="status" sort={sort} onSort={handleSort} />
                  <SortableHeader label="Opens in" sortKey="timeUntil" sort={sort} onSort={handleSort} />
                  <SortableHeader label="Exchange" sortKey="exchange" sort={sort} onSort={handleSort} />
                  <SortableHeader label="Open (ET)" sortKey="openEt" sort={sort} onSort={handleSort} align="right" />
                  <SortableHeader label="Close (ET)" sortKey="closeEt" sort={sort} onSort={handleSort} align="right" />
                  <SortableHeader label="Open (local)" sortKey="openLocal" sort={sort} onSort={handleSort} align="right" />
                  <SortableHeader label="Close (local)" sortKey="closeLocal" sort={sort} onSort={handleSort} align="right" />
                  <SortableHeader label="Timezone" sortKey="timezone" sort={sort} onSort={handleSort} />
                  <SortableHeader label="Stocks" sortKey="stocks" sort={sort} onSort={handleSort} align="right" />
                </TableRow>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="align-top">
                    <Select
                      value={filters.status}
                      onValueChange={(v) => setFilter("status", v as StatusFilter)}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All</SelectItem>
                        <SelectItem value="open">Open</SelectItem>
                        <SelectItem value="closed">Closed</SelectItem>
                        <SelectItem value="noschedule">No schedule</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.timeUntil}
                      onChange={(v) => setFilter("timeUntil", v)}
                      placeholder="e.g. Open, 2h, 1d"
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.exchange}
                      onChange={(v) => setFilter("exchange", v)}
                      placeholder="Name…"
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.openEt}
                      onChange={(v) => setFilter("openEt", v)}
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.closeEt}
                      onChange={(v) => setFilter("closeEt", v)}
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.openLocal}
                      onChange={(v) => setFilter("openLocal", v)}
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.closeLocal}
                      onChange={(v) => setFilter("closeLocal", v)}
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <ColumnFilterInput
                      value={filters.timezone}
                      onChange={(v) => setFilter("timezone", v)}
                      placeholder="Zone…"
                    />
                  </TableHead>
                  <TableHead className="align-top">
                    <div className="flex items-center gap-1">
                      <Input
                        value={filters.stocksMin}
                        onChange={(e) => setFilter("stocksMin", e.target.value)}
                        placeholder="min"
                        inputMode="numeric"
                        className="h-8 w-16 text-xs"
                      />
                      <span className="text-xs text-muted-foreground">–</span>
                      <Input
                        value={filters.stocksMax}
                        onChange={(e) => setFilter("stocksMax", e.target.value)}
                        placeholder="max"
                        inputMode="numeric"
                        className="h-8 w-16 text-xs"
                      />
                    </div>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedRows.map((row) => {
                  const nextOpenTip = formatNextOpen(row);
                  return (
                  <TableRow
                    key={row.exchange}
                    className={cn(row.isOpen && "bg-green-500/5 hover:bg-green-500/10")}
                  >
                    <TableCell>
                      <StatusBadge row={row} />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {nextOpenTip ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default underline decoration-dotted underline-offset-2">
                              {formatTimeUntilOpen(row, nowMs)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{nextOpenTip}</TooltipContent>
                        </Tooltip>
                      ) : (
                        formatTimeUntilOpen(row, nowMs)
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{row.exchange}</div>
                      {row.displayName && row.displayName !== row.exchange ? (
                        <div className="text-xs text-muted-foreground">{row.displayName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.supported ? to12h(row.openEt) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {closeDisplay(row, row.closeEt, row.earlyCloseEt)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.supported ? to12h(row.openLocal) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {closeDisplay(row, row.closeLocal, row.earlyCloseLocal)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{row.timezone || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.stockCount}</TableCell>
                  </TableRow>
                  );
                })}
                {sortedRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center text-muted-foreground">
                      No exchanges match the filter.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
