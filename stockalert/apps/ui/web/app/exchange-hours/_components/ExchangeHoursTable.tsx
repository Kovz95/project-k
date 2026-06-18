"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useExchangeHours, type ExchangeHoursData } from "@/lib/hooks/useScheduler";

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

function StatusBadge({ row }: { row: Row }) {
  if (!row.supported) {
    return <Badge variant="outline" className="text-muted-foreground">No schedule</Badge>;
  }
  return row.isOpen ? (
    <Badge className="bg-green-600 text-white hover:bg-green-600">Open</Badge>
  ) : (
    <Badge variant="secondary">Closed</Badge>
  );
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

export function ExchangeHoursTable() {
  const { data, isLoading, error } = useExchangeHours();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  const openCount = data?.rows.filter((r) => r.isOpen).length ?? 0;
  const supportedCount = data?.rows.filter((r) => r.supported).length ?? 0;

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
              {data.rows.length - supportedCount} without a schedule.
            </>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex items-center justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            {rows.length} of {data?.rows.length ?? 0} exchanges shown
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

        {isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Opens in</TableHead>
                  <TableHead>Exchange</TableHead>
                  <TableHead className="text-right">Open (ET)</TableHead>
                  <TableHead className="text-right">Close (ET)</TableHead>
                  <TableHead className="text-right">Open (local)</TableHead>
                  <TableHead className="text-right">Close (local)</TableHead>
                  <TableHead>Timezone</TableHead>
                  <TableHead className="text-right">Stocks</TableHead>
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
                {rows.map((row) => (
                  <TableRow key={row.exchange}>
                    <TableCell>
                      <StatusBadge row={row} />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTimeUntilOpen(row, nowMs)}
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
                      {row.supported ? to12h(row.closeEt) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.supported ? to12h(row.openLocal) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.supported ? to12h(row.closeLocal) : "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{row.timezone || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.stockCount}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 ? (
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
