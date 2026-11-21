// Banner for a template's saved ticker list (lib/universePin.ts). Shows which
// list the page is running on and what changed between the saved list and the
// live definition, with a one-click switch between the two.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useMemo, useState } from "react";
import { ListChecks, X } from "lucide-react";
import { diffUniverse, type UniversePin } from "@/lib/universePin";

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
}

function Names({ label, names, tone, testId }: { label: string; names: string[]; tone: string; testId: string }) {
  const [open, setOpen] = useState(false);
  useExpandedSync(`pin-names:${testId}`, open, setOpen);
  if (!names.length) return null;
  return (
    <span className="inline-flex items-baseline gap-1">
      <button className={`underline decoration-dotted ${tone}`} onClick={() => setOpen((o) => !o)} data-testid={testId}>
        {label} {names.length}
      </button>
      {open && <span className="text-muted-foreground [overflow-wrap:anywhere]">({names.join(", ")})</span>}
    </span>
  );
}

export function UniversePinBanner({
  pin,
  liveTickers,
  available,
  testIdPrefix = "universe-pin",
  className = "",
}: {
  pin: UniversePin;
  /** The page's run list under the live definition (ignoring the pin). */
  liveTickers: readonly string[];
  /** Every ticker the page could run on (its broadest pool); saved names outside it are reported as unavailable. Omit to skip that check. */
  available?: readonly string[];
  testIdPrefix?: string;
  className?: string;
}) {
  const s = pin.state;
  const diff = useMemo(() => (s ? diffUniverse(s.tickers, liveTickers) : { added: [], dropped: [] }), [s, liveTickers]);
  const missing = useMemo(() => {
    if (!s || !available) return [];
    const a = new Set(available.map((t) => t.toUpperCase()));
    return s.tickers.filter((t) => !a.has(t.toUpperCase()));
  }, [s, available]);
  if (!s) return null;
  const date = fmtDate(s.savedAt);
  const same = !diff.added.length && !diff.dropped.length;
  const running = s.mode === "exact" ? s.tickers.length - missing.length : liveTickers.length;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-primary/30 bg-primary/5 px-2 py-1 text-[11px] ${className}`}
      data-testid={testIdPrefix}
      data-mode={s.mode}
    >
      <ListChecks className="w-3.5 h-3.5 text-primary shrink-0" />
      <span>
        {s.mode === "exact" ? "Exact saved list" : "Live definition"} from <b>{s.name}</b>
        {date && <span className="text-muted-foreground"> (saved {date})</span>}
        : <b data-testid={`${testIdPrefix}-count`}>{running}</b> names
      </span>
      {same ? (
        <span className="text-muted-foreground" data-testid={`${testIdPrefix}-same`}>Same names as when saved.</span>
      ) : (
        <span className="inline-flex flex-wrap gap-x-2">
          <span className="text-muted-foreground">Live definition vs saved:</span>
          <Names label="+ new" names={diff.added} tone="text-emerald-700 dark:text-emerald-400" testId={`${testIdPrefix}-added`} />
          <Names label="− gone" names={diff.dropped} tone="text-rose-700 dark:text-rose-400" testId={`${testIdPrefix}-dropped`} />
        </span>
      )}
      {s.mode === "exact" && missing.length > 0 && (
        <Names label="Not available now:" names={missing} tone="text-amber-700 dark:text-amber-400" testId={`${testIdPrefix}-missing`} />
      )}
      <span className="ml-auto inline-flex items-center gap-2">
        {s.mode === "exact" ? (
          <button className="text-primary hover:underline" onClick={() => pin.setMode("live")} data-testid={`${testIdPrefix}-to-live`}>
            Use live definition
          </button>
        ) : (
          <button className="text-primary hover:underline" onClick={() => pin.setMode("exact")} data-testid={`${testIdPrefix}-to-exact`}>
            Use exact saved list ({s.tickers.length})
          </button>
        )}
        <button className="p-0.5 text-muted-foreground hover:text-foreground" onClick={pin.clear} aria-label="Dismiss saved list" data-testid={`${testIdPrefix}-clear`}>
          <X className="w-3 h-3" />
        </button>
      </span>
    </div>
  );
}
