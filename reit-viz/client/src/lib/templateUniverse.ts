// The run list a template stores next to its config (moved out of lib/universePin, which re-exports it, so that the
// server can read and write a page's templates without React: server/mcp/pageTemplates).

/** The run list stored on a template next to its config. */
export interface TemplateUniverse {
  tickers: string[];
  /** ISO timestamp of the save. */
  savedAt: string;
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

/** A page's saved pin (lib/universePin UniversePinState) on exactly these names, as a nightly screen saved from
 *  the connector reopens the page with it (server/alerts/pageScreenSpecs.ts, server/mcp/pageScreens.ts). */
export const exactPinOf = (names: string[]) => ({ name: "Nightly screen", tickers: names, savedAt: "", mode: "exact" as const });
