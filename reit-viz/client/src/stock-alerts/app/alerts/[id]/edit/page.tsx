// Ported from stockalert/apps/ui/web/app/alerts/[id]/edit/page.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useParams, useRouter } from "@/stock-alerts/lib/nav";
import Link from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { ArrowLeftIcon } from "lucide-react";
import { useAlert, useUpdateAlert } from "@/stock-alerts/lib/hooks/useAlerts";
import type { AlertData } from "@/stock-alerts/actions/alert-actions";
import { getConditionStrings } from "@/stock-alerts/lib/alert-filters";
import {
  TIMEFRAMES,
  EXCHANGES,
  COUNTRIES,
  COUNTRY_CODE_TO_NAME,
} from "@/stock-alerts/app/alerts/add/_components/constants";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { OnceADayCheckbox } from "@/stock-alerts/viz/once-a-day/OnceADayCheckbox";
import { repeatWithinDayFor } from "@/stock-alerts/viz/once-a-day/once-a-day";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";

/** Older alerts stored words ("daily"); the form uses the 1d/1wk/1h/1mo tokens. */
function normalizeTimeframe(tf: string): string {
  const map: Record<string, string> = {
    hourly: "1h",
    daily: "1d",
    weekly: "1wk",
    monthly: "1mo",
  };
  return map[tf.toLowerCase()] ?? tf;
}

/** Build select options, keeping the alert's current value even if it's not a preset. */
function withCurrent(options: readonly string[], current: string): string[] {
  if (!current || options.includes(current)) return [...options];
  return [current, ...options];
}

function EditAlertForm({ alert }: { alert: AlertData }) {
  const router = useRouter();
  const update = useUpdateAlert();

  const [name, setName] = React.useState(alert.name);
  const [ticker, setTicker] = React.useState(alert.ticker);
  const [ticker1, setTicker1] = React.useState(alert.ticker1);
  const [ticker2, setTicker2] = React.useState(alert.ticker2);
  const [timeframe, setTimeframe] = React.useState(normalizeTimeframe(alert.timeframe));
  const [exchange, setExchange] = React.useState(alert.exchange || "All");
  const [country, setCountry] = React.useState(alert.country || "All");
  const [triggerOnChange, setTriggerOnChange] = React.useState(alert.triggerOnChange);
  const [oncePerDay, setOncePerDay] = React.useState(!alert.repeatWithinDay);

  const conditions = React.useMemo(() => getConditionStrings(alert.conditions), [alert.conditions]);
  const timeframeOptions = withCurrent(TIMEFRAMES.map((t) => t.value), timeframe);
  const exchangeOptions = withCurrent(EXCHANGES, exchange);
  const countryOptions = withCurrent(COUNTRIES, country);

  const missingTicker = alert.isRatio
    ? !ticker1.trim() || !ticker2.trim()
    : !ticker.trim();
  const canSave = name.trim().length > 0 && !missingTicker && !update.isPending;

  const handleSave = async () => {
    if (!canSave) return;
    try {
      await update.mutateAsync({
        alertId: alert.alertId,
        name: name.trim(),
        stockName: alert.stockName,
        ticker: alert.isRatio ? "" : ticker.trim(),
        ticker1: alert.isRatio ? ticker1.trim() : "",
        ticker2: alert.isRatio ? ticker2.trim() : "",
        combinationLogic: alert.combinationLogic,
        timeframe,
        exchange: exchange === "All" ? "" : exchange,
        country: country === "All" ? "" : country,
        ratio: alert.ratio,
        isRatio: alert.isRatio,
        // Preserve the condition logic untouched (full-replace update).
        conditions: alert.conditions,
        multiTimeframeParams: alert.multiTimeframeParams,
        mixedTimeframeParams: alert.mixedTimeframeParams,
        rawPayload: alert.rawPayload,
        triggerOnChange,
        // Only an hourly alert keeps the choice: on another timeframe the cap is put back.
        repeatWithinDay: repeatWithinDayFor(timeframe, oncePerDay),
      });
      toast.success("Alert updated");
      router.push("/alerts");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to update alert");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="alert-name">Name</Label>
            <Input id="alert-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          {alert.isRatio ? (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ticker1">Ticker 1 (numerator)</Label>
                <Input id="ticker1" value={ticker1} onChange={(e) => setTicker1(e.target.value)} className="font-mono" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ticker2">Ticker 2 (denominator)</Label>
                <Input id="ticker2" value={ticker2} onChange={(e) => setTicker2(e.target.value)} className="font-mono" />
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="ticker">Ticker</Label>
              <Input id="ticker" value={ticker} onChange={(e) => setTicker(e.target.value)} className="font-mono" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Timeframe</Label>
              <Select value={timeframe} onValueChange={setTimeframe}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {timeframeOptions.map((v) => {
                    const preset = TIMEFRAMES.find((t) => t.value === v);
                    return <SelectItem key={v} value={v}>{preset?.label ?? v}</SelectItem>;
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Exchange</Label>
              <Select value={exchange} onValueChange={setExchange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {exchangeOptions.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Country</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {countryOptions.map((v) => (
                    <SelectItem key={v} value={v}>{COUNTRY_CODE_TO_NAME[v] ?? v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="trigger-on-change"
              checked={triggerOnChange}
              onCheckedChange={(c) => setTriggerOnChange(!!c)}
              className="mt-0.5"
            />
            <div className="space-y-0.5">
              <Label htmlFor="trigger-on-change">Alert once per setup</Label>
              <p className="text-xs text-muted-foreground">
                Ping only on the bar the conditions first become true, not again on
                every bar they stay true.
              </p>
            </div>
          </div>

          <OnceADayCheckbox timeframe={timeframe} checked={oncePerDay} onChange={setOncePerDay} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Conditions
            {alert.combinationLogic && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                (combine with {alert.combinationLogic})
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {conditions.length > 0 ? (
            <div className="space-y-1">
              {conditions.map((c, i) => (
                <pre key={i} className="overflow-x-auto rounded bg-muted p-2 font-mono text-xs">{c}</pre>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              This alert uses advanced (multi/mixed-timeframe) conditions.
            </p>
          )}
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-muted-foreground">
            Conditions are shown read-only here and preserved unchanged. To change the
            logic, recreate the alert on the{" "}
            <Link href="/alerts/add" className="font-medium underline">Add Alert</Link> page.
          </p>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button onClick={handleSave} disabled={!canSave}>
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
        <Button variant="outline" asChild>
          <Link href="/alerts">Cancel</Link>
        </Button>
      </div>
    </div>
  );
}

export default function EditAlertPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const { data: alert, isLoading, error } = useAlert(id);

  return (
    <div className="p-6 flex flex-col gap-6 max-w-3xl">
      <div className="flex flex-col gap-1">
        <Link
          href="/alerts"
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" /> Back to alerts
        </Link>
        <h1 className="text-2xl font-bold">Edit alert</h1>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
          {error.message}
        </div>
      ) : !alert ? (
        <div className="rounded-lg border bg-muted/20 p-6 text-sm text-muted-foreground">
          Alert not found. It may have been deleted.
        </div>
      ) : (
        <EditAlertForm alert={alert} />
      )}
    </div>
  );
}
