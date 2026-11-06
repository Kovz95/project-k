// After a run: which names produced nothing, so they never just go missing.
// Watches `running` and remembers the list the run started with.
import { useEffect, useMemo, useRef, useState } from "react";

export function RunSkipNote({
  running,
  attempted,
  results,
  stopped = false,
  metric,
  testId,
}: {
  running: boolean;
  attempted: { ticker: string }[];
  results: { ticker: string }[];
  /** The user cancelled, so unfinished names were never tried. */
  stopped?: boolean;
  /** The metric the run read, when it wasn't price. */
  metric?: string;
  testId: string;
}) {
  const [names, setNames] = useState<string[] | null>(null);
  const wasRunning = useRef(false);
  const latest = useRef(attempted);
  latest.current = attempted;
  useEffect(() => {
    if (running && !wasRunning.current) setNames(latest.current.map((t) => t.ticker));
    wasRunning.current = running;
  }, [running]);

  const skipped = useMemo(() => {
    if (running || !names) return [];
    const done = new Set(results.map((r) => r.ticker));
    return names.filter((t) => !done.has(t));
  }, [running, names, results]);

  if (!names || skipped.length === 0) return null;
  const ran = names.length - skipped.length;
  const why = metric
    ? `No ${metric} series (price-only names have none), no prices, too little history, or no signals.`
    : "No prices, too little history, or no signals.";
  return (
    <div className="text-[10px] leading-snug text-yellow-400" data-testid={testId}>
      {stopped
        ? `Stopped: ${ran.toLocaleString()} of ${names.length.toLocaleString()} names finished.`
        : `Ran ${ran.toLocaleString()} of ${names.length.toLocaleString()} names. ${skipped.length.toLocaleString()} skipped. ${why}`}
      {!stopped && (
        <div className="max-h-16 overflow-y-auto font-mono text-muted-foreground break-words" data-testid={`${testId}-names`}>
          {skipped.join(", ")}
        </div>
      )}
    </div>
  );
}
