// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/ImportTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { toast } from "sonner";
import { DownloadIcon, EyeIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/stock-alerts/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/stock-alerts/components/ui/alert-dialog";
import { useImportInboxFromDiscord } from "@/stock-alerts/lib/hooks/useInbox";
import type { ImportResultData } from "@/stock-alerts/actions/inbox-actions";

const SOURCE_LABELS: Record<string, string> = {
  economy: "Economy routing",
  custom: "Custom channel",
  ticker: "Ticker channel",
  portfolio: "Portfolio",
};

export function ImportTab() {
  const importer = useImportInboxFromDiscord();
  const [split, setSplit] = React.useState(false);
  // The plan on show and the options it was made with; importing is offered
  // only for the plan the user has looked at.
  const [plan, setPlan] = React.useState<{ split: boolean; data: ImportResultData } | null>(null);
  const [done, setDone] = React.useState<ImportResultData | null>(null);

  async function previewPlan() {
    const res = await importer.mutateAsync({ dryRun: true, splitByTimeframe: split });
    if (res.ok) {
      setPlan({ split, data: res.data });
      setDone(null);
    } else {
      toast.error(res.error);
    }
  }

  async function runImport() {
    if (!plan) return;
    const res = await importer.mutateAsync({ dryRun: false, splitByTimeframe: plan.split });
    if (res.ok) {
      setDone(res.data);
      setPlan(null);
      toast.success(
        `Created ${res.data.created} channel${res.data.created === 1 ? "" : "s"} and set ${res.data.routesSet} route${res.data.routesSet === 1 ? "" : "s"}.`
      );
    } else {
      toast.error(res.error);
    }
  }

  const willCreate = plan ? plan.data.channels.filter((c) => !c.skipped).length : 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Import my Discord setup</CardTitle>
          <CardDescription>
            Builds in-app channels from your Discord configuration: one per routed economy, plus one per custom
            condition channel, ticker channel and portfolio. Discord itself is not changed. Channels whose name
            is already taken are skipped, and routing cells that already have a channel keep it, so running
            this again only adds what&apos;s missing.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2">
            <Checkbox id="import-split" checked={split} onCheckedChange={(v) => setSplit(Boolean(v))} />
            <div className="space-y-0.5">
              <Label htmlFor="import-split" className="cursor-pointer">
                Split routed channels by timeframe
              </Label>
              <p className="text-xs text-muted-foreground">
                One channel per economy and timeframe (e.g. &quot;Technology (daily)&quot;) instead of one per economy
                covering every timeframe.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={previewPlan} disabled={importer.isPending}>
              <EyeIcon />
              {importer.isPending && !plan ? "Loading…" : "Preview import"}
            </Button>
            {plan && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button disabled={importer.isPending || plan.split !== split || willCreate === 0}>
                    <DownloadIcon />
                    {importer.isPending ? "Importing…" : `Import ${willCreate} channel${willCreate === 1 ? "" : "s"}`}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Import {willCreate} channels?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This creates the channels, routes and rules shown in the preview. You can rename or delete
                      them afterwards.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={runImport}>Import</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
          {plan && plan.split !== split && (
            <p className="text-xs text-muted-foreground">The option changed since the preview; preview again to import.</p>
          )}
        </CardContent>
      </Card>

      {plan && <PlanTable title="Preview" data={plan.data} />}
      {done && <PlanTable title="Imported" data={done} />}
    </div>
  );
}

function PlanTable({ title, data }: { title: string; data: ImportResultData }) {
  const skipped = data.channels.filter((c) => c.skipped).length;
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}: {data.channels.length - skipped} to create{skipped > 0 ? `, ${skipped} skipped` : ""}
      </h3>
      {data.channels.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in the Discord configuration to import.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>From</TableHead>
                <TableHead className="text-right">Routes</TableHead>
                <TableHead className="text-right">Rules</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.channels.map((c, i) => (
                <TableRow key={`${c.name}\u0000${i}`} className={c.skipped ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">{c.name || "—"}</TableCell>
                  <TableCell>{c.category}</TableCell>
                  <TableCell>{SOURCE_LABELS[c.source] ?? c.source}</TableCell>
                  <TableCell className="text-right">{c.routes.length || ""}</TableCell>
                  <TableCell className="text-right">{c.rules.length || ""}</TableCell>
                  <TableCell>
                    {c.skipped ? (
                      <span className="text-xs">Skipped: {c.skipReason}</span>
                    ) : c.enabled ? (
                      <Badge variant="secondary">{c.channelId ? "created" : "will create"}</Badge>
                    ) : (
                      <Badge variant="outline" title="Disabled in Discord, or its webhook is a placeholder">
                        {c.channelId ? "created, disabled" : "will create, disabled"}
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
