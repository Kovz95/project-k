// Attribution basis families that the loaded universe can actually use: a
// family is offered when any ticker carries its FY1 or FY2 estimate series
// (e.g. EPRA only appears when European names with EPRA estimates are loaded).
// "Default" resolves per ticker, so it is always offered.
import { useMemo } from "react";
import { BASIS_FAMILIES, getBasisDef, type BasisFamily } from "@/lib/attribution";
import { useUniverse } from "@/lib/universeContext";

export function availableBasisFamilies(tickers: { metrics?: string[] }[] | null | undefined): BasisFamily[] {
  if (!tickers?.length) return BASIS_FAMILIES;
  const have = new Set<string>();
  for (const t of tickers) for (const m of t.metrics || []) have.add(m);
  return BASIS_FAMILIES.filter((f) =>
    f === "Default" || (["FY1", "FY2"] as const).some((p) => {
      const e = getBasisDef(f, p).estimate;
      return !!e && have.has(e);
    }));
}

export function useBasisFamilies(): BasisFamily[] {
  const { rawTickers } = useUniverse();
  return useMemo(() => availableBasisFamilies(rawTickers as { metrics?: string[] }[]), [rawTickers]);
}
