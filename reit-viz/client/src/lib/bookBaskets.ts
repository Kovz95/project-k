// The Book's two baskets in the browser (docs/book-baskets-plan.md): the rule is shared/bookBaskets.ts; this keeps
// the weighting choice (the server pref `reit-viz:book-baskets`, for every device) and builds the two baskets from the
// Book as it stands now. lib/autoBaskets lists them first among the derived baskets, so Charts and every basket picker
// take them like any basket; they change when the Book or the choice does.

import { useSyncExternalStore } from "react";
import {
  BOOK_BASKETS_PREF,
  BOOK_BASKET_DEFAULTS,
  BOOK_BASKET_IDS,
  BOOK_BASKET_NAMES,
  bookLegSpec,
  normBookBasketChoice,
  type BookBasketChoice,
  type BookBasketSide,
  type BookLegSpec,
  type BookLegWeights,
} from "@shared/bookBaskets";
import { getBook, onBookChange } from "@/lib/bookStore";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import type { Basket } from "@/lib/useBaskets";

function readLocal(): BookBasketChoice {
  try {
    if (typeof localStorage === "undefined") return { ...BOOK_BASKET_DEFAULTS };
    const raw = localStorage.getItem(BOOK_BASKETS_PREF);
    return normBookBasketChoice(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...BOOK_BASKET_DEFAULTS };
  }
}

let choice: BookBasketChoice = readLocal();
let choiceJson = JSON.stringify(choice);
let hydrated = false;
/** A pick made while the server's copy was being read: it wins over that copy, and is saved once it has come. */
let pickedEarly = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function applyChoice(next: BookBasketChoice): boolean {
  const json = JSON.stringify(next);
  if (json === choiceJson) return false;
  choice = next;
  choiceJson = json;
  emit();
  return true;
}

export const getBookBasketChoice = (): BookBasketChoice => choice;

/** Pick a scheme or a rebalance: saved for every device once the server's copy has been read. */
export function setBookBasketChoice(next: Partial<BookBasketChoice>): void {
  const n = normBookBasketChoice({ ...choice, ...next });
  if (!applyChoice(n)) return;
  if (hydrated) saveServerPref(BOOK_BASKETS_PREF, n);
  else pickedEarly = true;
}

/** Subscribe to the choice and to the Book (either changes the baskets). */
export function onBookBasketsChange(cb: () => void): () => void {
  listeners.add(cb);
  const offBook = onBookChange(cb);
  return () => { listeners.delete(cb); offBook(); };
}

export function useBookBasketChoice(): BookBasketChoice {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    getBookBasketChoice,
    getBookBasketChoice,
  );
}

export interface BookLeg {
  side: BookBasketSide;
  id: string;
  name: string;
  spec: BookLegSpec & { sizes: BookLegWeights };
}

/** Both legs of the Book as it stands now, under the current choice (a leg with no names has no tickers). */
export function bookLegs(c: BookBasketChoice = choice): Record<BookBasketSide, BookLeg> {
  const b = getBook();
  const leg = (side: BookBasketSide): BookLeg => ({
    side,
    id: BOOK_BASKET_IDS[side],
    name: BOOK_BASKET_NAMES[side],
    spec: bookLegSpec((side === "long" ? b.longs : b.shorts).map((p) => ({ t: p.t, w: p.w })), c),
  });
  return { long: leg("long"), short: leg("short") };
}

/** The legs with names, as baskets (lib/useBaskets' shape), for the derived basket list. */
export function bookBaskets(): Basket[] {
  const legs = bookLegs();
  return (["long", "short"] as const)
    .map((s) => legs[s])
    .filter((l) => l.spec.tickers.length > 0)
    .map((l) => ({
      id: l.id,
      name: l.name,
      tickers: l.spec.tickers,
      // Stable timestamps, as the auto baskets have: these are derived, not created.
      createdAt: 0,
      updatedAt: 0,
      weighting: l.spec.weighting,
      rebalance: l.spec.rebalance,
      customWeights: l.spec.customWeights,
      volLookback: l.spec.volLookback,
    }));
}

if (typeof window !== "undefined") {
  void loadServerPref<BookBasketChoice>(BOOK_BASKETS_PREF)
    .then((v) => { if (v && !pickedEarly) applyChoice(normBookBasketChoice(v)); })
    .catch(() => {})
    .finally(() => {
      hydrated = true;
      if (pickedEarly) saveServerPref(BOOK_BASKETS_PREF, choice);
    });
}
