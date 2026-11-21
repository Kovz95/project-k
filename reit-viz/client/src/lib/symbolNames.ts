// Company names for symbols outside the workbook (picked from Yahoo search or the Global
// Universe), remembered so a compared-stock pane can say "NVDA · NVIDIA Corporation"
// (docs/charts-compare-stocks-plan.md C3). Per browser; small and bounded.
const KEY = "reit-viz:symbol-names:v1";
const CAP = 300;

function read(): Record<string, string> {
  try { const j = JSON.parse(localStorage.getItem(KEY) || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; }
}

export function rememberSymbolName(symbol: string, name: string | undefined | null): void {
  const sym = symbol.trim().toUpperCase();
  const nm = (name ?? "").trim();
  if (!sym || !nm || nm.toUpperCase() === sym) return;
  try {
    const m = read();
    delete m[sym];
    m[sym] = nm;
    const keys = Object.keys(m);
    for (const k of keys.slice(0, Math.max(0, keys.length - CAP))) delete m[k];
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch { /* storage off: labels fall back to the symbol */ }
}

export function rememberedSymbolName(symbol: string): string | undefined {
  return read()[symbol.trim().toUpperCase()];
}
