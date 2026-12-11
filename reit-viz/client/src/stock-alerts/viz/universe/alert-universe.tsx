// viz's own groups (the Long/Short Book, saved and auto baskets, your tags) as
// lists of alert symbols, for the Scanner and Add Alert. The picker is the one
// Breadth and Weekly Ranks use, and the symbols are matched the way Breadth's
// are (server/stockAlerts/vizActions/alert-symbols.ts).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { UniversePicker } from "@/components/UniversePicker";
import { useBaskets, savedBasketsLoaded } from "@/lib/useBaskets";
import { getAutoBaskets } from "@/lib/autoBaskets";
import { useBook } from "@/lib/bookStore";
import { bookTickers, resolveUniverse, type Universe } from "@/stock-alerts/viz/breadth/universe";
import { matchUniverse, type UniverseSymbols, type UnmatchedTicker } from "@/stock-alerts/viz/universe/universe-actions";

/** What the picker needs, and the names one of its keys stands for. */
function useVizUniverses() {
  const { baskets } = useBaskets();
  const book = useBook();
  const ready = savedBasketsLoaded() && getAutoBaskets().length > 0;
  const bookCounts = React.useMemo(
    () => ({ all: bookTickers(book, "all").length, long: bookTickers(book, "long").length, short: bookTickers(book, "short").length }),
    [book]
  );
  const resolve = React.useCallback((key: string) => resolveUniverse(key, baskets, book, ready), [baskets, book, ready]);
  return { baskets, bookCounts, resolve };
}

const query = (tickers: string[]) => ({
  queryKey: ["viz", "match-universe", tickers] as const,
  queryFn: () => matchUniverse(tickers),
  staleTime: 10 * 60_000,
});

export type AlertUniverse = {
  universe: Universe;
  /** Alert symbols, or null while there's no answer: nothing to scan, never "everything". */
  symbols: string[] | null;
  unmatched: UnmatchedTicker[];
  requested: number;
  loading: boolean;
  /** Why there are no symbols, in a sentence. */
  problem: string | null;
};

/** The alert symbols of a Universe key ("" = none picked yet). */
export function useAlertUniverse(key: string, enabled = true): AlertUniverse {
  const { resolve } = useVizUniverses();
  const universe = React.useMemo(() => resolve(key), [resolve, key]);
  const tickers = key && universe.state === "ok" ? universe.tickers ?? [] : [];
  const q = useQuery({ ...query(tickers), enabled: enabled && tickers.length > 0 });
  const loading = enabled && (universe.state === "loading" || (tickers.length > 0 && q.isPending));
  const problem = !enabled || loading
    ? null
    : !key
      ? "Pick a list."
      : universe.state === "missing"
        ? "This basket no longer exists. Pick another."
        : !tickers.length
          ? `${universe.label} has no names.`
          : q.error
            ? `Couldn't look the names up: ${q.error.message}`
            : q.data && !q.data.matched.length
              ? `None of the names in ${universe.label} are in the alert app's price database.`
              : null;
  const symbols = React.useMemo(() => (q.data && tickers.length ? alertSymbolsOf(q.data) : null), [q.data, tickers.length]);
  return { universe, symbols, unmatched: tickers.length ? q.data?.unmatched ?? [] : [], requested: tickers.length, loading, problem };
}

/** Two viz tickers can be one listing (VMRK and EQR): each symbol once. */
export const alertSymbolsOf = (r: UniverseSymbols): string[] => [...new Set(r.matched.map((m) => m.symbol))];

export function AlertUniversePicker({
  value,
  onPick,
  label,
  testId,
  triggerClassName = "h-8 text-sm max-w-[260px]",
}: {
  value: string;
  onPick: (key: string) => void;
  /** Shown in place of the picked list's name (a "Fill from…" button). */
  label?: string;
  testId: string;
  triggerClassName?: string;
}) {
  const { baskets, bookCounts, resolve } = useVizUniverses();
  const u = resolve(value);
  return (
    <UniversePicker
      activeKey={value}
      activeLabel={label ?? (!value ? "" : u.state === "loading" ? "Loading…" : u.state === "missing" ? "Basket deleted" : u.label)}
      activeCount={label || !value ? null : u.tickers?.length ?? null}
      placeholder="Pick a list"
      searchPlaceholder="Search baskets and tags…"
      baskets={baskets}
      bookCounts={bookCounts}
      onPick={onPick}
      testId={testId}
      triggerClassName={triggerClassName}
    />
  );
}

/** "38 of 40 names found. Not in the alert app's price database: …" */
export function UnmatchedNames({ unmatched, requested, testId }: { unmatched: UnmatchedTicker[]; requested: number; testId?: string }) {
  const [open, setOpen] = React.useState(false);
  if (!unmatched.length) return null;
  const shown = open ? unmatched : unmatched.slice(0, 12);
  return (
    <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs" data-testid={testId}>
      <span className="font-medium">
        {requested - unmatched.length} of {requested} names found.
      </span>{" "}
      Not in the alert app&apos;s price database, so left out:{" "}
      {shown.map((u, i) => (
        <React.Fragment key={u.ticker}>
          {i > 0 && ", "}
          <span className="font-medium">{u.ticker}</span>
          {u.tried !== u.ticker && <span className="text-muted-foreground"> ({u.tried})</span>}
        </React.Fragment>
      ))}
      {unmatched.length > shown.length && (
        <button type="button" className="ml-1 underline" onClick={() => setOpen(true)}>
          +{unmatched.length - shown.length} more
        </button>
      )}
    </p>
  );
}

/**
 * "Fill from a book, basket or tag": picks one and writes its alert symbols
 * into a ticker box. The names it couldn't match are listed under the button.
 */
export function FillFromUniverse({ onFill, testId }: { onFill: (symbols: string[]) => void; testId: string }) {
  const { resolve } = useVizUniverses();
  const [miss, setMiss] = React.useState<{ unmatched: UnmatchedTicker[]; requested: number } | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function fill(key: string) {
    const u = resolve(key);
    setMiss(null);
    if (u.state === "loading") return void toast.error("Your baskets are still loading. Try again in a moment.");
    if (u.state !== "ok" || !u.tickers?.length) return void toast.error(`${u.state === "ok" ? u.label : "That basket"} has no names.`);
    setBusy(true);
    try {
      const r = await matchUniverse(u.tickers);
      const symbols = alertSymbolsOf(r);
      if (r.unmatched.length) setMiss({ unmatched: r.unmatched, requested: u.tickers.length });
      if (!symbols.length) return void toast.error(`None of the names in ${u.label} are in the alert app's price database.`);
      onFill(symbols);
      toast.success(`Filled ${symbols.length} symbol${symbols.length === 1 ? "" : "s"} from ${u.label}.`);
    } catch (e) {
      toast.error(`Couldn't look the names up: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <AlertUniversePicker value="" onPick={fill} label={busy ? "Looking up…" : "Fill from the Book, a basket or a tag"} testId={testId} triggerClassName="h-8 text-xs" />
      {miss && <UnmatchedNames {...miss} testId={`${testId}-unmatched`} />}
    </div>
  );
}
