// Ported from stockalert/apps/ui/web/app/scanner/_components/ScanToAlertDialog.tsx (the Next UI, deleted in P8 Step 5).
// Reworked in viz for every scan (reit-viz/docs/scan-to-alerts-plan.md): single names or ratio pairs, one timeframe
// or timeframe groups, the matches or everything scanned, as one alert each or one nightly scan alert. The alerts
// carry the exact condition strings the scan sent (viz/scan-alerts.ts builds them).
import * as React from "react";
import Link from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import type { ScanMatch } from "../../../../../../server/stockAlerts/gen/price/v1/price";
import type { ScannerLastScan } from "@/stock-alerts/lib/store/scanner";
import { ALERTS_KEY } from "@/stock-alerts/lib/store/alerts";
import { createAlert as createScreenAlert } from "@/lib/alerts";
import {
  alertDuplicateKey,
  alertTimeframe,
  defaultScanAlertPrefix,
  SCAN_ALERT_BATCH,
  scanAlertCap,
  scanAlertRequests,
  scanAlertSpec,
  scanAlertSubjects,
  scanAlertUniverseNote,
  scanNeedsHourly,
} from "@/stock-alerts/viz/scan-alerts";
import { createScanAlerts, existingAlertKeys, type ScanAlertsResult } from "@/stock-alerts/viz/scan-alert-actions";
import { SCANNER_PRESET_KEY, type ScanAlertConfig } from "@/stock-alerts/viz/scan-alert-reopen";

const TF_LABEL: Record<string, string> = {
  "1h": "Hourly",
  "1d": "Daily",
  "1wk": "Weekly",
  "1mo": "Monthly",
};

const EXISTING_KEYS = ["scan-alerts", "existing-keys"] as const;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matches: ScanMatch[];
  scan: ScannerLastScan | null;
};

export function ScanToAlertDialog({ open, onOpenChange, matches, scan }: Props) {
  const queryClient = useQueryClient();
  const [how, setHow] = React.useState<"alerts" | "nightly">("alerts");
  const [which, setWhich] = React.useState<"matches" | "all">("matches");
  const [once, setOnce] = React.useState(true);
  const [prefix, setPrefix] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = React.useState<ScanAlertsResult | null>(null);
  const [saved, setSaved] = React.useState<{ id: number; name: string } | null>(null);

  const existing = useQuery({ queryKey: EXISTING_KEYS, queryFn: existingAlertKeys, enabled: open && !!scan, staleTime: 0 });
  const existingSet = React.useMemo(() => new Set(existing.data ?? []), [existing.data]);

  const pairs = !!scan?.universe.pairMode;
  const noun = pairs ? "pair" : "stock";
  const matchCount = React.useMemo(
    () => (scan ? (pairs ? scanAlertSubjects(scan.universe, "matches", matches).pairs.length : scanAlertSubjects(scan.universe, "matches", matches).names.length) : 0),
    [scan, pairs, matches],
  );
  const allCount = scan ? (pairs ? scan.universe.pairs.length : scan.universe.names.length) : 0;

  // Reset each time the dialog opens: the matches when there are some, else everything scanned.
  React.useEffect(() => {
    if (!open || !scan) return;
    setResult(null);
    setSaved(null);
    setProgress(null);
    setHow("alerts");
    setWhich(matchCount > 0 ? "matches" : "all");
    setOnce(true);
    setPrefix(defaultScanAlertPrefix(scan.label, scan));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scan]);

  const requests = React.useMemo(
    () => (scan ? scanAlertRequests(scan, scan.universe, which, matches, { prefix, triggerOnChange: once }) : []),
    [scan, which, matches, prefix, once],
  );
  const fresh = React.useMemo(() => requests.filter((r) => !existingSet.has(alertDuplicateKey(r))), [requests, existingSet]);
  const dupCount = requests.length - fresh.length;
  const hourly = scan ? scanNeedsHourly(scan) : false;
  const cap = scan ? scanAlertCap(scan) : 0;
  const overCap = fresh.length > cap;
  const checkTf = scan ? TF_LABEL[alertTimeframe(scan)] ?? alertTimeframe(scan) : "";

  const createAlerts = async () => {
    if (!scan || !fresh.length || overCap) return;
    setCreating(true);
    setResult(null);
    const agg: ScanAlertsResult = { created: 0, failed: 0, skippedDuplicates: dupCount, errors: [] };
    setProgress({ done: 0, total: fresh.length });
    try {
      for (let i = 0; i < fresh.length; i += SCAN_ALERT_BATCH) {
        const r = await createScanAlerts(fresh.slice(i, i + SCAN_ALERT_BATCH));
        agg.created += r.created;
        agg.failed += r.failed;
        agg.skippedDuplicates += r.skippedDuplicates;
        agg.errors.push(...r.errors);
        setProgress({ done: Math.min(i + SCAN_ALERT_BATCH, fresh.length), total: fresh.length });
      }
      setResult(agg);
      if (agg.created > 0) toast.success(`Created ${agg.created.toLocaleString()} alert${agg.created === 1 ? "" : "s"}`);
      if (agg.failed > 0) toast.error(`${agg.failed.toLocaleString()} alert${agg.failed === 1 ? "" : "s"} couldn't be created`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to create alerts");
      if (agg.created || agg.failed) setResult(agg);
    } finally {
      setCreating(false);
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: EXISTING_KEYS });
      void queryClient.invalidateQueries({ queryKey: ALERTS_KEY });
    }
  };

  const saveNightly = async () => {
    if (!scan) return;
    const name = prefix.trim() || defaultScanAlertPrefix(scan.label, scan);
    setCreating(true);
    try {
      const config: ScanAlertConfig = { label: name, editor: scan.editor };
      const a = await createScreenAlert({
        name,
        screenId: "alert-scanner",
        route: "/stock-alerts/scanner",
        presetKey: SCANNER_PRESET_KEY,
        config,
        spec: scanAlertSpec(scan, scan.universe, name),
        mode: "new",
      });
      setSaved({ id: a.id, name });
      toast.success("Saved the nightly scan alert");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the scan alert");
    } finally {
      setCreating(false);
    }
  };

  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0;
  const done = !!result || !!saved;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!creating) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-xl" data-testid="scan-alerts-dialog">
        <DialogHeader>
          <DialogTitle>Create alerts from this scan</DialogTitle>
          <DialogDescription>
            The conditions this scan ran, on the {noun}s it scanned: one alert per {noun}, or one nightly scan alert.
          </DialogDescription>
        </DialogHeader>

        {!scan ? null : result ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Created" value={result.created} tone="good" />
              <Stat label="Already had one" value={result.skippedDuplicates} tone="muted" />
              <Stat label="Failed" value={result.failed} tone={result.failed ? "bad" : "muted"} />
            </div>
            <p className="text-xs text-muted-foreground">
              Each is named “{prefix.trim()} · …”: search that name in Alerts or Delete Alerts to find them together.
            </p>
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
        ) : saved ? (
          <div className="space-y-2 text-sm" data-testid="scan-alerts-saved">
            <p>
              Saved <strong>{saved.name}</strong>. Its first run (tonight, after the US close) records who passes
              today; after that the Inbox gets one card with the {noun}s that newly pass.
            </p>
            <p className="text-xs text-muted-foreground">Change or delete it on Nightly Screens.</p>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <ScanConditions scan={scan} />
            {scan.stoppedEarly && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs" data-testid="scan-alerts-stopped">
                This scan stopped part-way, so its matches are from part of the list.
              </p>
            )}

            <fieldset className="space-y-1.5">
              <legend className="text-xs text-muted-foreground mb-1">How</legend>
              <Choice name="scan-alerts-how" checked={how === "alerts"} onPick={() => setHow("alerts")} testId="scan-alerts-how-alerts"
                label={`One alert per ${noun}`}
                hint="Checked at each close like any alert: Inbox, phone and Discord when it fires." />
              <Choice name="scan-alerts-how" checked={how === "nightly"} onPick={() => setHow("nightly")} testId="scan-alerts-how-nightly"
                label="One nightly scan alert"
                hint={`Re-runs this scan on all ${allCount.toLocaleString()} ${noun}${allCount === 1 ? "" : "s"} after each US close and posts the ones that newly pass to the Inbox as one card. Never to Discord.`} />
            </fieldset>

            {how === "alerts" ? (
              <>
                <fieldset className="space-y-1.5">
                  <legend className="text-xs text-muted-foreground mb-1">For</legend>
                  <Choice name="scan-alerts-which" checked={which === "matches"} disabled={matchCount === 0} onPick={() => setWhich("matches")} testId="scan-alerts-which-matches"
                    label={`The ${noun}s that matched (${matchCount.toLocaleString()})`} />
                  <Choice name="scan-alerts-which" checked={which === "all"} onPick={() => setWhich("all")} testId="scan-alerts-which-all"
                    label={`Everything scanned (${allCount.toLocaleString()})`}
                    hint="Pings when any of them starts to pass." />
                </fieldset>

                <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-1" data-testid="scan-alerts-count">
                  <p>
                    <strong className="text-sm">{fresh.length.toLocaleString()}</strong> new alert{fresh.length === 1 ? "" : "s"}
                    {existing.isPending ? " (checking which ones you already have…)" : dupCount > 0 ? `; ${dupCount.toLocaleString()} ${dupCount === 1 ? "is" : "are"} skipped: you already have that alert` : ""}.
                  </p>
                  {existing.isError && <p className="text-muted-foreground">Couldn't check your alerts first; any you already have are still skipped.</p>}
                  {overCap && (
                    <p className="text-destructive" data-testid="scan-alerts-over-cap">
                      That's more than {cap.toLocaleString()} separate alerts{hourly ? " that read hourly bars" : ""}. Use one nightly
                      scan alert instead{which === "all" && matchCount > 0 && matchCount <= cap ? ", or pick the matches only" : ", or narrow the scan"}.
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    Checked after each {checkTf.toLowerCase()} close{pairs ? " of the first stock's exchange" : " of its exchange"}.
                    {scan.lookbackDays > 0 ? ` This scan looked back ${scan.lookbackDays} bars; an alert reads the newest bar only.` : ""}
                  </p>
                </div>

                <div className="flex items-start gap-2">
                  <Checkbox id="scan-trigger-on-change" checked={once} disabled={creating} onCheckedChange={(c) => setOnce(!!c)} className="mt-0.5" />
                  <div className="space-y-0.5">
                    <Label htmlFor="scan-trigger-on-change">Alert once per setup</Label>
                    <p className="text-xs text-muted-foreground">
                      Ping on the bar the conditions first become true, not again on every bar they stay true.
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-1" data-testid="scan-alerts-nightly-note">
                <p>{scanAlertUniverseNote(scan.universe)}</p>
                <p className="text-muted-foreground">
                  The first run records who passes today; after that you get only {noun}s that newly pass.
                  {hourly ? " It runs once a night, not every hour." : ""}
                  {scan.lookbackDays > 0 ? ` It keeps this scan's look-back of ${scan.lookbackDays} bars.` : ""}
                </p>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="scan-alerts-name" className="text-xs">{how === "alerts" ? "Name (each alert adds its ticker)" : "Name"}</Label>
              <Input id="scan-alerts-name" value={prefix} disabled={creating} onChange={(e) => setPrefix(e.target.value)} maxLength={120} data-testid="scan-alerts-name" />
            </div>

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
          {done ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button asChild>
                {saved ? <Link href="/alerts/screens">Nightly Screens</Link> : <Link href="/alerts">Go to Alerts</Link>}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={creating} onClick={() => onOpenChange(false)}>Cancel</Button>
              {how === "alerts" ? (
                <Button disabled={creating || !scan || fresh.length === 0 || overCap || existing.isPending} onClick={createAlerts} data-testid="scan-alerts-create">
                  {creating ? "Creating…" : `Create ${fresh.length.toLocaleString()} alert${fresh.length === 1 ? "" : "s"}`}
                </Button>
              ) : (
                <Button disabled={creating || !scan || allCount === 0} onClick={saveNightly} data-testid="scan-alerts-save-nightly">
                  {creating ? "Saving…" : "Save scan alert"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The conditions as they ran: one list, or one per timeframe. */
function ScanConditions({ scan }: { scan: ScannerLastScan }) {
  const groups = scan.mixed ? scan.groups : [{ timeframe: scan.timeframe, conditions: scan.conditions, logic: scan.combinationLogic }];
  return (
    <div className="rounded-md border bg-muted/30 p-3 space-y-2" data-testid="scan-alerts-conditions">
      {groups.map((g, gi) => (
        <div key={gi}>
          <div className="text-xs text-muted-foreground mb-1">
            {TF_LABEL[g.timeframe] ?? g.timeframe}
            {g.conditions.length > 1 ? ((g.logic || "AND").toUpperCase() === "OR" ? " · any of these" : " · all of these") : ""}
          </div>
          <div className="space-y-1">
            {g.conditions.map((c, i) => (
              <pre key={i} className="whitespace-pre-wrap rounded bg-background p-1.5 font-mono text-xs">{c}</pre>
            ))}
          </div>
        </div>
      ))}
      {groups.length > 1 && (
        <div className="text-xs text-muted-foreground">{(scan.groupLogic || "AND").toUpperCase() === "OR" ? "Any timeframe" : "Every timeframe"} must pass.</div>
      )}
    </div>
  );
}

function Choice({ name, checked, onPick, label, hint, disabled, testId }: {
  name: string;
  checked: boolean;
  onPick: () => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  testId: string;
}) {
  return (
    <label className={`flex items-start gap-2 rounded-md px-1 py-0.5 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onPick} className="mt-1 accent-primary" data-testid={testId} />
      <span>
        <span className="block">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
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
