/**
 * Shared "scope to a basket" control for universe-scoped pages.
 *
 * `useBasketScope(storageKey?)` owns the selected-basket state (optionally
 * persisted per page in localStorage) and resolves it to a member set;
 * `<BasketScopeSelect scope={...} />` renders the compact picker. Pages apply
 * the scope at their existing ticker-filter choke point via `scope.inScope(tk)`
 * (a no-op when no basket is selected), on top of the app-wide universe filter.
 */
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useBaskets, type Basket } from "@/lib/useBaskets";
import { basketOutsiders } from "@/lib/basketMembers";
import { isTwinLevelAutoBasket, isAutoBasketId } from "@/lib/autoBaskets";
import { foreignModeLabel } from "@/lib/dataMode";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Hinted } from "@/components/Hinted";
import { SHARED_WIDGET_HINTS } from "@/lib/hints/sharedWidgets";

const ALL = "__all__";

export interface BasketScope {
  baskets: Basket[];
  basketId: string;
  setBasketId: (id: string) => void;
  /** Name of the active basket, or null when unscoped. */
  basketName: string | null;
  /** Upper-cased member set of the active basket, or null when unscoped. */
  members: Set<string> | null;
  /** True when the ticker passes the scope (always true with no basket). */
  inScope: (ticker: string) => boolean;
}

export function useBasketScope(storageKey?: string): BasketScope {
  const { baskets, getBasket } = useBaskets();
  const [basketId, setBasketIdState] = useState<string>(() => {
    if (!storageKey || typeof window === "undefined") return "";
    try { return window.localStorage.getItem(storageKey) || ""; } catch { return ""; }
  });

  const setBasketId = useCallback((id: string) => {
    setBasketIdState(id);
    if (storageKey && typeof window !== "undefined") {
      try {
        if (id) window.localStorage.setItem(storageKey, id);
        else window.localStorage.removeItem(storageKey);
      } catch { /* quota/priv-mode — selection just won't persist */ }
    }
  }, [storageKey]);

  const active = basketId ? getBasket(basketId) : undefined;
  const members = useMemo(
    () => active ? new Set(active.tickers.map((t) => t.toUpperCase())) : null,
    // getBasket reads the module cache; re-resolve when the basket list changes.
    [active?.id, active?.updatedAt, baskets],
  );

  const inScope = useCallback(
    (ticker: string) => !members || members.has(ticker.toUpperCase()),
    [members],
  );

  return {
    baskets,
    basketId,
    setBasketId,
    basketName: active?.name ?? null,
    members,
    inScope,
  };
}

/** Run pages: says the basket's outside names are in the run, and on what data. */
export function BasketPriceOnlyNote({ scope, count }: { scope: BasketScope; count: number }) {
  if (!scope.members || count === 0) return null;
  return (
    <div className="text-[10px] text-sky-300" data-testid="basket-price-only-note">
      {count.toLocaleString()} of {scope.members.size.toLocaleString()} basket members are outside the workbook: price-only, from the alert price store, local-currency returns.
    </div>
  );
}

/** Workbook-only pages: says how many basket members can't appear, and why. */
export function BasketLeftOutNote({ scope }: { scope: BasketScope }) {
  const { data: book } = useQuery<{ ticker: string }[]>({
    queryKey: ["tickers-list"],
    queryFn: async () => (await import("@/lib/dataService")).getTickers(),
    enabled: !!scope.members,
  });
  const left = book ? basketOutsiders(scope.members, book).length : 0;
  if (!scope.members || left === 0) return null;
  return (
    <div className="text-[10px] text-yellow-400" data-testid="basket-left-out-note">
      {left.toLocaleString()} of {scope.members.size.toLocaleString()} basket members left out: this view needs fundamentals, and they aren't in the workbook.
    </div>
  );
}

export function BasketScopeSelect({
  scope, className, allLabel = "All tickers",
}: {
  scope: BasketScope;
  className?: string;
  allLabel?: string;
}) {
  return (
    <Select
      value={scope.basketId || ALL}
      onValueChange={(v) => scope.setBasketId(v === ALL ? "" : v)}
    >
      <Hinted id="shared-basketscope-select" hint={scope.basketName ? { ...SHARED_WIDGET_HINTS["shared-basketscope-select"], read: `Scoped to "${scope.basketName}" (${scope.members?.size ?? 0} members). ${SHARED_WIDGET_HINTS["shared-basketscope-select"].read ?? ""}` } : undefined}><SelectTrigger
        className={className ?? "h-7 w-[150px] text-xs"}
        data-testid="basket-scope-select"
      >
        <SelectValue placeholder={allLabel} />
      </SelectTrigger></Hinted>
      <SelectContent>
        <SelectItem value={ALL} className="text-xs">{allLabel}</SelectItem>
        {/* Auto baskets of a duplicate level (BICS economy/subsector) are hidden
            unless one is the current scope. */}
        {scope.baskets.filter((b) => b.id === scope.basketId || !isTwinLevelAutoBasket(b)).map((b) => (
          <SelectItem key={b.id} value={b.id} className="text-xs">
            🧺 {b.name} ({b.tickers.length}){!isAutoBasketId(b.id) && foreignModeLabel((b as { dataMode?: string }).dataMode) ? ` · ${foreignModeLabel((b as { dataMode?: string }).dataMode)}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
