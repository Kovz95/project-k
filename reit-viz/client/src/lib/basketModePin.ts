// Optimizer basket mode + a template's saved list (lib/universePin.ts).
//
// In basket mode the run list IS the page's `basketTickers` (BasketPicker). A
// preset saves that exact list plus `basketSourceId` (the saved basket it was
// loaded from, "" when hand-built). Applying it:
//   exact → basketTickers = the saved list
//   live  → basketTickers = the linked basket's CURRENT members (no link: the saved list)
// The page renders <UniversePinBanner pin liveTickers={basketPin.liveTickers} … />.
//
// A pin set while basket mode is active belongs to basket mode: leaving basket
// mode clears it, so it never narrows the Universe-mode list afterwards.
import { useEffect, useMemo, useRef } from "react";
import { useBaskets } from "@/lib/useBaskets";
import { dedupeUpperTickers } from "@/lib/basketUtils";
import type { UniversePin } from "@/lib/universePin";

export function useBasketModePin({
  active,
  pin,
  basketTickers,
  setBasketTickers,
  sourceId,
  max = 50,
}: {
  /** mode === "basket" (stock-by-stock or combined). */
  active: boolean;
  pin: UniversePin;
  basketTickers: string[];
  setBasketTickers: (t: string[]) => void;
  sourceId: string;
  /** The page's BasketPicker maxTickers. */
  max?: number;
}): { liveTickers: string[]; linkedName: string | null } {
  const { baskets, getBasket } = useBaskets();
  const linked = sourceId ? getBasket(sourceId) : undefined;
  const liveMembers = useMemo(
    () => (linked ? dedupeUpperTickers(linked.tickers).slice(0, max) : null),
    // getBasket reads the module cache; re-resolve when the basket list changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linked?.id, linked?.updatedAt, baskets, max],
  );
  const liveKey = liveMembers ? liveMembers.join(",") : "";

  const state = pin.state;
  const pinKey = state ? `${state.name}|${state.savedAt}|${state.tickers.length}` : "";
  const mode = state?.mode;

  // Which pin (if any) was set while basket mode was active.
  const basketPinKey = useRef("");
  useEffect(() => {
    if (active && pinKey) basketPinKey.current = pinKey;
  }, [active, pinKey]);

  // Leaving basket mode drops a basket-mode pin.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active && pinKey && basketPinKey.current === pinKey) pin.clear();
    wasActive.current = active;
  }, [active, pinKey, pin.clear]);

  // Drive the list from the pin's mode.
  const setRef = useRef(setBasketTickers);
  setRef.current = setBasketTickers;
  useEffect(() => {
    if (!active || !state) return;
    if (mode === "exact") setRef.current(state.tickers.slice(0, max));
    else if (liveMembers) setRef.current(liveMembers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, pinKey, mode, liveKey, max]);

  const liveTickers = liveMembers ?? (mode === "exact" && state ? state.tickers : basketTickers);
  return { liveTickers, linkedName: linked?.name ?? null };
}
