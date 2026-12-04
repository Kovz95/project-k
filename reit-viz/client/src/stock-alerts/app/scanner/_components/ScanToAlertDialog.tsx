// Ported from stockalert/apps/ui/web/app/scanner/_components/ScanToAlertDialog.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import Link from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/stock-alerts/components/ui/dialog";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  createAlertsBulk,
  type CreateAlertInput,
  type BulkCreateResult,
} from "@/stock-alerts/actions/alert-actions";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import type { ScannerTimeframe } from "@/stock-alerts/lib/store/scanner";

// Chunked to stay well under Next's server-action body limit, and to give the
// user incremental progress on large match sets. Mirrors the Add Alert bulk path.
const BATCH = 300;

const TF_LABEL: Record<string, string> = {
  "1h": "Hourly",
  "1d": "Daily",
  "1wk": "Weekly",
  "1mo": "Monthly",
};

/** A `_<tf>` operand (e.g. `ema(20)_weekly[-1]`): a multi-timeframe setup. */
const CROSS_TF_OPERAND = /_(hourly|daily|weekly|monthly)\[/;

export type ScanSpec = {
  conditions: string[];
  combinationLogic: string;
  timeframe: ScannerTimeframe;
  mixed: boolean;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matches: ScanMatch[];
  spec: ScanSpec | null;
};

export function ScanToAlertDialog({ open, onOpenChange, matches, spec }: Props) {
  const [creating, setCreating] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = React.useState<BulkCreateResult | null>(null);
  const [triggerOnChange, setTriggerOnChange] = React.useState(false);

  // One alert per distinct matched ticker.
  const items = React.useMemo(() => {
    const seen = new Set<string>();
    const out: { ticker: string; stockName?: string; exchange?: string; country?: string }[] = [];
    for (const m of matches) {
      const t = m.ticker?.trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push({
        ticker: t,
        stockName: m.name || t,
        exchange: m.exchange || undefined,
        country: m.country || undefined,
      });
    }
    return out;
  }, [matches]);

  const dupCount = matches.length - items.length;

  // Reset transient state each time the dialog opens. Multi-timeframe setups
  // (the pullback preset) default to alert-once: one ping per pullback.
  React.useEffect(() => {
    if (open) {
      setResult(null);
      setProgress(null);
      setTriggerOnChange((spec?.conditions ?? []).some((c) => CROSS_TF_OPERAND.test(c)));
    }
  }, [open, spec]);

  // A mixed-timeframe scan snapshots no flat conditions, so we can't rebuild the
  // alert's condition struct from it here — gate it with a pointer to Add Alert.
  const mixed = spec == null || spec.mixed || spec.conditions.length === 0;

  const handleCreate = async () => {
    if (!spec || mixed || items.length === 0) return;

    const shared = {
      ticker1: "",
      ticker2: "",
      combinationLogic: spec.combinationLogic || "AND",
      action: "",
      timeframe: spec.timeframe,
      triggerOnChange,
      exchange: "",
      country: "",
      ratio: "No",
      isRatio: false,
      // Same struct the Add Alert form produces: { condition_1: { conditions, combination_logic } }
      conditions: {
        condition_1: {
          conditions: spec.conditions,
          combination_logic: spec.combinationLogic || "AND",
        },
      } as unknown as CreateAlertInput["conditions"],
    } satisfies Omit<CreateAlertInput, "name" | "stockName" | "ticker">;

    setCreating(true);
    setResult(null);
    const agg: BulkCreateResult = { created: 0, failed: 0, skippedDuplicates: 0, errors: [] };
    setProgress({ done: 0, total: items.length });
    try {
      for (let i = 0; i < items.length; i += BATCH) {
        const batch = items.slice(i, i + BATCH);
        const r = await createAlertsBulk(shared, batch);
        agg.created += r.created;
        agg.failed += r.failed;
        agg.skippedDuplicates += r.skippedDuplicates;
        agg.errors.push(...r.errors);
        setProgress({ done: Math.min(i + BATCH, items.length), total: items.length });
      }
      setResult(agg);
      if (agg.created > 0) toast.success(`Created ${agg.created} alert${agg.created === 1 ? "" : "s"}`);
      if (agg.failed > 0) toast.error(`${agg.failed} alert${agg.failed === 1 ? "" : "s"} failed to create`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to create alerts");
    } finally {
      setCreating(false);
      setProgress(null);
    }
  };

  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!creating) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create alerts from scan</DialogTitle>
          <DialogDescription>
            {mixed
              ? "Mixed-timeframe scans can't be turned into alerts automatically yet."
              : "One recurring alert per matched symbol, using the exact conditions this scan ran."}
          </DialogDescription>
        </DialogHeader>

        {mixed ? (
          <p className="text-sm text-muted-foreground">
            This scan used mixed-timeframe groups. Build the alert directly on the{" "}
            <Link href="/alerts/add" className="underline font-medium">Add Alert</Link> page —
            the scan-to-alert bridge currently supports single-timeframe scans.
          </p>
        ) : result ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Created" value={result.created} tone="good" />
              <Stat label="Duplicates" value={result.skippedDuplicates} tone="muted" />
              <Stat label="Failed" value={result.failed} tone={result.failed ? "bad" : "muted"} />
            </div>
            {result.errors.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-md border bg-muted/30 p-2 font-mono text-xs space-y-0.5">
                {result.errors.slice(0, 20).map((e, i) => (
                  <div key={i} className="text-destructive break-all">{e}</div>
                ))}
                {result.errors.length > 20 && (
                  <div className="text-muted-foreground">…and {result.errors.length - 20} more</div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>
              This will create <strong>{items.length.toLocaleString()}</strong> alert
              {items.length === 1 ? "" : "s"} — one per matched symbol
              {dupCount > 0 ? ` (${dupCount} duplicate ticker${dupCount === 1 ? "" : "s"} collapsed)` : ""}.
            </p>
            <div className="rounded-md border bg-muted/30 p-3 space-y-2">
              <Row label="Timeframe" value={TF_LABEL[spec?.timeframe ?? "1d"] ?? spec?.timeframe} />
              <Row label="Combine conditions with" value={(spec?.combinationLogic || "AND").toUpperCase()} />
              <div>
                <div className="text-xs text-muted-foreground mb-1">Conditions</div>
                <div className="space-y-1">
                  {(spec?.conditions ?? []).map((c, i) => (
                    <pre key={i} className="whitespace-pre-wrap rounded bg-background p-1.5 font-mono text-xs">{c}</pre>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="scan-trigger-on-change"
                checked={triggerOnChange}
                disabled={creating}
                onCheckedChange={(c) => setTriggerOnChange(!!c)}
                className="mt-0.5"
              />
              <div className="space-y-0.5">
                <Label htmlFor="scan-trigger-on-change">Alert once per setup</Label>
                <p className="text-xs text-muted-foreground">
                  Ping only on the bar the conditions first become true, not again on
                  every bar they stay true.
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Names are generated as “&lt;Company&gt; Alert”. Alerts that already exist are skipped.
            </p>
            {progress && (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                </div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  Creating {progress.done.toLocaleString()}/{progress.total.toLocaleString()}…
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button asChild><Link href="/alerts">Go to Alerts</Link></Button>
            </>
          ) : mixed ? (
            <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          ) : (
            <>
              <Button variant="outline" disabled={creating} onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button disabled={creating || items.length === 0} onClick={handleCreate}>
                {creating ? "Creating…" : `Create ${items.length.toLocaleString()} alert${items.length === 1 ? "" : "s"}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "good" | "bad" | "muted" }) {
  const color =
    tone === "good" ? "text-emerald-600 dark:text-emerald-400"
    : tone === "bad" ? "text-destructive"
    : "text-foreground";
  return (
    <div className="rounded-md border p-2 text-center">
      <div className={`text-lg font-semibold tabular-nums ${color}`}>{value.toLocaleString()}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}
