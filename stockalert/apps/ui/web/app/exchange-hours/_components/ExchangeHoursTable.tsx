"use client";

import { useMemo, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useExchangeHours, type ExchangeHoursData } from "@/lib/hooks/useScheduler";

type Row = ExchangeHoursData["rows"][number];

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

export function ExchangeHoursTable() {
  const { data, isLoading, error } = useExchangeHours();
  const [search, setSearch] = useState("");
  const [openOnly, setOpenOnly] = useState(false);

  const rows = useMemo(() => {
    let r = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    if (q) {
      r = r.filter(
        (row) =>
          row.exchange.toLowerCase().includes(q) ||
          row.displayName.toLowerCase().includes(q) ||
          row.timezone.toLowerCase().includes(q)
      );
    }
    if (openOnly) r = r.filter((row) => row.isOpen);
    return r;
  }, [data, search, openOnly]);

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
          Eastern (ET) and the exchange&apos;s local time.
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
        <div className="mb-4 flex flex-wrap items-center gap-4">
          <Input
            placeholder="Filter by exchange, name, or timezone…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-xs"
          />
          <div className="flex items-center gap-2">
            <Checkbox
              id="open-only"
              checked={openOnly}
              onCheckedChange={(v) => setOpenOnly(Boolean(v))}
            />
            <Label htmlFor="open-only" className="text-sm">
              Open now only
            </Label>
          </div>
        </div>

        {isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Exchange</TableHead>
                  <TableHead className="text-right">Open (ET)</TableHead>
                  <TableHead className="text-right">Close (ET)</TableHead>
                  <TableHead className="text-right">Open (local)</TableHead>
                  <TableHead className="text-right">Close (local)</TableHead>
                  <TableHead>Timezone</TableHead>
                  <TableHead className="text-right">Stocks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.exchange}>
                    <TableCell>
                      <StatusBadge row={row} />
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{row.exchange}</div>
                      {row.displayName && row.displayName !== row.exchange ? (
                        <div className="text-xs text-muted-foreground">{row.displayName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.supported ? row.openEt : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.supported ? row.closeEt : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.supported ? row.openLocal : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.supported ? row.closeLocal : "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{row.timezone || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.stockCount}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-muted-foreground">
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
