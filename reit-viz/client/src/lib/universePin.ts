// Saved-universe pin for templates (PagePresets / PresetBar / bespoke stores).
//
// A template stores BOTH how the universe was defined (basket id, group rules,
// class filters, typed names: the page's own config) AND the exact tickers the
// page was running on when it was saved (`TemplateUniverse`). On apply the user
// picks "As defined (live)" or "Exact saved list". The page owns a
// `useUniversePin` and, while it is in "exact" mode, runs on the saved tickers
// (taken from its broadest row pool) instead of its live filter chain.
//
// Page contract (see components/UniversePinBanner.tsx for the banner):
//   const pin = useUniversePin();
//   const runRows = pin.exact ? pin.pick(poolRows, (r) => r.ticker) : liveRows;
//   <PagePresets … universe={() => runRows.map((r) => r.ticker)} pin={pin} />
//   <UniversePinBanner pin={pin} liveTickers={liveRows.map((r) => r.ticker)} available={poolRows.map((r) => r.ticker)} />
//   serialize: { …, universePin: pin.serialize() }   hydrate: pin.hydrate(s.universePin)
import { useCallback, useMemo, useState } from "react";

/** The run list stored on a template next to its config. */
export interface TemplateUniverse {
  tickers: string[];
  /** ISO timestamp of the save. */
  savedAt: string;
}

export type PinMode = "exact" | "live";

export interface UniversePinState {
  /** Template the list came from. */
  name: string;
  tickers: string[];
  savedAt: string;
  mode: PinMode;
}

export interface UniversePin {
  state: UniversePinState | null;
  /** True while the page should run on the saved list. */
  exact: boolean;
  /** Upper-cased saved tickers while exact, else null. */
  set: Set<string> | null;
  /** Apply a template's saved list in the given mode (live keeps it only for the diff banner). */
  use: (name: string, universe: TemplateUniverse, mode: PinMode) => void;
  setMode: (mode: PinMode) => void;
  clear: () => void;
  /** Rows of `pool` whose ticker is in the saved list, in saved-list order. */
  pick: <T>(pool: readonly T[], tickerOf: (row: T) => string | null | undefined) => T[];
  /** Saved tickers as-is (exact) or null — for pages whose universe is a plain ticker list. */
  tickers: string[] | null;
  serialize: () => UniversePinState | null;
  hydrate: (s: unknown) => void;
}

export function isTemplateUniverse(u: unknown): u is TemplateUniverse {
  return !!u && typeof u === "object" && Array.isArray((u as any).tickers) && (u as any).tickers.length > 0;
}

/** Build the stored snapshot from the page's current run list (dedup, keep order). */
export function makeTemplateUniverse(tickers: readonly (string | null | undefined)[] | null | undefined): TemplateUniverse | undefined {
  if (!tickers) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tickers) {
    if (typeof t !== "string") continue;
    const s = t.trim();
    if (!s || seen.has(s.toUpperCase())) continue;
    seen.add(s.toUpperCase());
    out.push(s);
  }
  return out.length ? { tickers: out, savedAt: new Date().toISOString() } : undefined;
}

/** Saved vs live: names the live definition now adds / no longer has. */
export function diffUniverse(saved: readonly string[], live: readonly string[]): { added: string[]; dropped: string[] } {
  const s = new Set(saved.map((t) => t.toUpperCase()));
  const l = new Set(live.map((t) => t.toUpperCase()));
  return {
    added: live.filter((t) => !s.has(t.toUpperCase())),
    dropped: saved.filter((t) => !l.has(t.toUpperCase())),
  };
}

export function useUniversePin(): UniversePin {
  const [state, setState] = useState<UniversePinState | null>(null);

  const use = useCallback((name: string, universe: TemplateUniverse, mode: PinMode) => {
    setState({ name, tickers: [...universe.tickers], savedAt: universe.savedAt, mode });
  }, []);
  const setMode = useCallback((mode: PinMode) => setState((s) => (s ? { ...s, mode } : s)), []);
  const clear = useCallback(() => setState(null), []);

  const exact = state?.mode === "exact";
  const set = useMemo(() => (exact && state ? new Set(state.tickers.map((t) => t.toUpperCase())) : null), [exact, state]);
  const order = useMemo(() => {
    const m = new Map<string, number>();
    if (exact && state) state.tickers.forEach((t, i) => m.set(t.toUpperCase(), i));
    return m;
  }, [exact, state]);

  const pick = useCallback(<T,>(pool: readonly T[], tickerOf: (row: T) => string | null | undefined): T[] => {
    if (!set) return [...pool];
    const seen = new Set<string>();
    const out: T[] = [];
    for (const r of pool) {
      const t = tickerOf(r);
      if (!t) continue;
      const k = t.toUpperCase();
      if (!set.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push(r);
    }
    return out.sort((a, b) => (order.get(String(tickerOf(a)).toUpperCase()) ?? 0) - (order.get(String(tickerOf(b)).toUpperCase()) ?? 0));
  }, [set, order]);

  const serialize = useCallback(() => state, [state]);
  const hydrate = useCallback((s: unknown) => {
    if (s === null) { setState(null); return; }
    if (!s || typeof s !== "object") return; // absent: leave as-is
    const v = s as any;
    if (!Array.isArray(v.tickers) || !v.tickers.length) return;
    setState({
      name: typeof v.name === "string" ? v.name : "Template",
      tickers: v.tickers.filter((t: unknown) => typeof t === "string"),
      savedAt: typeof v.savedAt === "string" ? v.savedAt : "",
      mode: v.mode === "live" ? "live" : "exact",
    });
  }, []);

  return {
    state, exact, set, use, setMode, clear, pick,
    tickers: exact && state ? state.tickers : null,
    serialize, hydrate,
  };
}
