// React state for a pair set (lib/pairSet). Remembered per page in this browser;
// workspaces override through serialize / hydrate.
import { useCallback, useEffect, useMemo, useState } from "react";
import { EMPTY_PAIR_SET, migrateLegacy, pairIdentities, resolvePairs, unorderedKey, withFlip, withLegs, withPair, withoutLeg, withoutPair, type PairSetState } from "@/lib/pairSet";

export interface PairSet {
  state: PairSetState;
  legs: string[];
  /** Resolved oriented "A/B" keys. */
  pairs: string[];
  has: (a: string, b: string) => boolean;
  addPair: (a: string, b: string) => void;
  addLeg: (t: string) => void;
  /** Appends legs; returns how many did not fit under the leg cap. */
  addLegs: (list: readonly string[]) => number;
  removeLeg: (t: string) => void;
  clearLegs: () => void;
  removePair: (key: string) => void;
  flip: (key: string) => void;
  clear: () => void;
  serialize: () => PairSetState;
  hydrate: (saved: unknown) => void;
}

const storageName = (key: string) => `reit-viz:pair-set:${key}`;

function load(key?: string, legacyKey?: string): PairSetState {
  if (!key) return EMPTY_PAIR_SET;
  try {
    const raw = localStorage.getItem(storageName(key)) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
    return raw ? migrateLegacy(JSON.parse(raw)) : EMPTY_PAIR_SET;
  } catch {
    return EMPTY_PAIR_SET;
  }
}

/** @param legacyKey older localStorage key read once when the new one is empty. */
export function usePairSet(storageKey?: string, legacyKey?: string): PairSet {
  const [state, setState] = useState<PairSetState>(() => load(storageKey, legacyKey));

  useEffect(() => {
    if (!storageKey) return;
    try { localStorage.setItem(storageName(storageKey), JSON.stringify(state)); } catch { /* storage full or blocked */ }
  }, [state, storageKey]);

  const pairs = useMemo(() => resolvePairs(state), [state]);
  const identities = useMemo(() => pairIdentities(state), [state]);

  const has = useCallback((a: string, b: string) => identities.has(unorderedKey(a, b)), [identities]);
  const addPair = useCallback((a: string, b: string) => setState((s) => withPair(s, a, b)), []);
  const addLeg = useCallback((t: string) => setState((s) => withLegs(s, [t]).state), []);
  const addLegs = useCallback((list: readonly string[]) => {
    const { state: next, dropped } = withLegs(state, list);
    setState(next);
    return dropped;
  }, [state]);
  const removeLeg = useCallback((t: string) => setState((s) => withoutLeg(s, t)), []);
  const clearLegs = useCallback(() => setState((s) => ({ ...s, legs: [], excluded: [] })), []);
  const removePair = useCallback((key: string) => setState((s) => withoutPair(s, key)), []);
  const flip = useCallback((key: string) => setState((s) => withFlip(s, key)), []);
  const clear = useCallback(() => setState(EMPTY_PAIR_SET), []);
  const serialize = useCallback(() => state, [state]);
  const hydrate = useCallback((saved: unknown) => {
    if (saved != null) setState(migrateLegacy(saved));
  }, []);

  return useMemo(
    () => ({ state, legs: state.legs, pairs, has, addPair, addLeg, addLegs, removeLeg, clearLegs, removePair, flip, clear, serialize, hydrate }),
    [state, pairs, has, addPair, addLeg, addLegs, removeLeg, clearLegs, removePair, flip, clear, serialize, hydrate],
  );
}
