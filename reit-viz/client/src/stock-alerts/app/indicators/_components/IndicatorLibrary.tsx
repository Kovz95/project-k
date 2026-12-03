// Ported from stockalert/apps/ui/web/app/indicators/_components/IndicatorLibrary.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { toast } from "sonner";
import { CheckIcon, ChevronRightIcon, CopyIcon, SearchIcon } from "lucide-react";
import { Input } from "@/stock-alerts/components/ui/input";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card } from "@/stock-alerts/components/ui/card";
import { cn } from "@/lib/utils";
import {
  INDICATOR_LIBRARY,
  INDICATOR_COUNT,
  MA_TYPES,
  MA_SLOPE_MA_TYPES,
  MA_INPUT_SOURCES,
  ZSCORE_NOTE,
  type IndicatorEntry,
  type IndicatorSignal,
} from "@/stock-alerts/lib/indicator-library";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      aria-label="Copy expression"
      className="text-muted-foreground hover:text-foreground shrink-0 rounded p-1 transition-colors"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          toast.success("Expression copied");
          setTimeout(() => setCopied(false), 1200);
        } catch {
          toast.error("Couldn't copy to clipboard");
        }
      }}
    >
      {copied ? (
        <CheckIcon className="size-3.5" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}
    </button>
  );
}

function SignalRow({ signal }: { signal: IndicatorSignal }) {
  return (
    <div className="flex items-start gap-3 py-1.5">
      <div className="min-w-40 shrink-0 text-sm font-medium sm:min-w-52">
        {signal.label}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {signal.example ? (
          <>
            <code className="bg-muted text-foreground min-w-0 flex-1 overflow-x-auto rounded px-2 py-1 font-mono text-xs whitespace-pre">
              {signal.example}
            </code>
            <CopyButton text={signal.example} />
          </>
        ) : (
          <span className="text-muted-foreground text-xs italic">
            Configure in the alert builder
          </span>
        )}
      </div>
    </div>
  );
}

function IndicatorCard({
  entry,
  signals,
  open,
  onToggle,
}: {
  entry: IndicatorEntry;
  signals: IndicatorSignal[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Card className="overflow-hidden py-0">
      <button
        type="button"
        onClick={onToggle}
        className="hover:bg-muted/50 flex w-full items-center gap-3 px-4 py-3 text-left transition-colors"
      >
        <ChevronRightIcon
          className={cn(
            "text-muted-foreground size-4 shrink-0 transition-transform",
            open && "rotate-90"
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{entry.name}</span>
            <code className="text-muted-foreground font-mono text-xs">{entry.key}</code>
          </div>
          <p className="text-muted-foreground truncate text-xs">{entry.description}</p>
        </div>
        <Badge variant="secondary" className="shrink-0 text-xs">
          {signals.length} signal{signals.length !== 1 ? "s" : ""}
        </Badge>
      </button>
      {open && (
        <div className="border-t px-4 py-2">
          <div className="divide-border/50 divide-y">
            {signals.map((s) => (
              <SignalRow key={s.value} signal={s} />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

type FilteredEntry = { entry: IndicatorEntry; signals: IndicatorSignal[] };
type FilteredGroup = { group: string; indicators: FilteredEntry[] };

function filterLibrary(query: string): FilteredGroup[] {
  const q = query.trim().toLowerCase();
  const result: FilteredGroup[] = [];

  for (const group of INDICATOR_LIBRARY) {
    const indicators: FilteredEntry[] = [];
    for (const entry of group.indicators) {
      const metaMatch =
        !q ||
        entry.name.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        group.group.toLowerCase().includes(q);

      if (metaMatch) {
        indicators.push({ entry, signals: entry.signals });
        continue;
      }

      const signalMatches = entry.signals.filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.value.toLowerCase().includes(q) ||
          s.example.toLowerCase().includes(q)
      );
      if (signalMatches.length > 0) {
        indicators.push({ entry, signals: signalMatches });
      }
    }
    if (indicators.length > 0) result.push({ group: group.group, indicators });
  }

  return result;
}

export function IndicatorLibrary() {
  const [query, setQuery] = React.useState("");
  const [openKeys, setOpenKeys] = React.useState<Set<string>>(new Set());

  const groups = React.useMemo(() => filterLibrary(query), [query]);
  const searching = query.trim().length > 0;

  const matchedIndicators = groups.reduce((n, g) => n + g.indicators.length, 0);
  const matchedSignals = groups.reduce(
    (n, g) => n + g.indicators.reduce((m, i) => m + i.signals.length, 0),
    0
  );

  const toggle = (key: string) =>
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            className="pl-9"
            placeholder="Search indicators, signals, or expressions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <p className="text-muted-foreground text-sm">
          {searching
            ? `${matchedIndicators} indicator${matchedIndicators !== 1 ? "s" : ""} · ${matchedSignals} signal${matchedSignals !== 1 ? "s" : ""}`
            : `${INDICATOR_COUNT} indicators`}
        </p>
      </div>

      {groups.length === 0 && (
        <p className="text-muted-foreground text-sm">
          No indicators or signals match “{query}”.
        </p>
      )}

      {groups.map((group) => (
        <section key={group.group} className="flex flex-col gap-2">
          <h2 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            {group.group}
          </h2>
          <div className="flex flex-col gap-2">
            {group.indicators.map(({ entry, signals }) => (
              <IndicatorCard
                key={entry.key}
                entry={entry}
                signals={signals}
                open={searching || openKeys.has(entry.key)}
                onToggle={() => toggle(entry.key)}
              />
            ))}
          </div>
        </section>
      ))}

      {!searching && (
        <Card className="gap-3 p-4 text-sm">
          <h2 className="font-semibold">Shared building blocks</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-muted-foreground mb-1 text-xs font-medium">
                Moving-average types
              </p>
              <div className="flex flex-wrap gap-1">
                {MA_TYPES.map((t) => (
                  <Badge key={t} variant="outline" className="text-xs">
                    {t}
                  </Badge>
                ))}
              </div>
              <p className="text-muted-foreground mt-2 mb-1 text-xs font-medium">
                MA Slope &amp; Curvature MA types
              </p>
              <div className="flex flex-wrap gap-1">
                {MA_SLOPE_MA_TYPES.map((t) => (
                  <Badge key={t} variant="outline" className="text-xs">
                    {t}
                  </Badge>
                ))}
              </div>
            </div>
            <div>
              <p className="text-muted-foreground mb-1 text-xs font-medium">
                MA input sources (compute a MA over an indicator, not price)
              </p>
              <div className="flex flex-wrap gap-1">
                {MA_INPUT_SOURCES.map((s) => (
                  <Badge key={s.value} variant="outline" className="text-xs">
                    {s.label}
                  </Badge>
                ))}
              </div>
              <p className="text-muted-foreground mt-2 mb-1 text-xs font-medium">
                Z-score wrap
              </p>
              <p className="text-muted-foreground text-xs">{ZSCORE_NOTE}</p>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
