// Symbols between the alert app and viz's Charts (merge plan P7), shared by the
// client (Create Alert, Open in Charts) and the server (Breadth's universes).
//
// The alert app stores FMP symbols; viz's Charts loads Yahoo symbols. They are
// the same for almost every listing (checked 2026-12-04 against two symbols of
// every exchange the alert database holds), apart from these:
//   - Bucharest:           FMP .BU               → Yahoo .RO
//   - OMX Nordic Iceland:  FMP .IS               → Yahoo .IC (Istanbul is .IS on both)
//   - Toronto units:       FMP -UT.TO            → Yahoo -UN.TO
//   - Santiago classes:    FMP AGUAS.A.SN        → Yahoo AGUAS-A.SN
//   - BSE India:           FMP numeric 500002.NS → Yahoo names (ABB.BO): found by ISIN
//   - Bulgaria, Zagreb, Ljubljana: Yahoo has no data.

export type ChartSymbol =
  | { kind: "symbol"; symbol: string }
  /** Only the ISIN can name it on Yahoo (BSE India's numeric codes). */
  | { kind: "isin"; isin: string }
  | { kind: "none"; reason: string };

const NO_YAHOO = new Set(["BULGARIA", "ZAGREB", "LJUBLJANA"]);

/** The Yahoo symbol for an alert-app (FMP) symbol on `exchange`. */
export function toChartSymbol(fmp: string, exchange = "", isin = ""): ChartSymbol {
  const sym = fmp.trim().toUpperCase();
  const ex = exchange.trim().toUpperCase();
  if (!sym) return { kind: "none", reason: "no symbol" };
  if (NO_YAHOO.has(ex)) return { kind: "none", reason: `Charts has no data for ${titleCase(ex)} listings` };
  if (ex === "BSE INDIA" && /^\d+\.NS$/.test(sym)) {
    return isin ? { kind: "isin", isin } : { kind: "none", reason: "BSE India codes need an ISIN to find on Charts" };
  }
  if (sym.endsWith(".BU")) return { kind: "symbol", symbol: sym.slice(0, -3) + ".RO" };
  if (ex === "OMX NORDIC ICELAND" && sym.endsWith(".IS")) return { kind: "symbol", symbol: sym.slice(0, -3) + ".IC" };
  if (sym.endsWith("-UT.TO")) return { kind: "symbol", symbol: sym.slice(0, -6) + "-UN.TO" };
  const cls = /^([A-Z0-9]+)\.([A-Z])\.SN$/.exec(sym);
  if (cls) return { kind: "symbol", symbol: `${cls[1]}-${cls[2]}.SN` };
  return { kind: "symbol", symbol: sym };
}

/**
 * The alert-app symbol most likely to match a Yahoo symbol from viz: the
 * inverse of the spelling rules above. Add Alert then checks it against its
 * own symbol list, and leaves it in the search box if it isn't there (a BSE
 * India name, a listing the alert database doesn't hold).
 */
export function toAlertTicker(yahoo: string): string {
  const sym = yahoo.trim().toUpperCase();
  if (sym.endsWith(".RO")) return sym.slice(0, -3) + ".BU";
  if (sym.endsWith(".IC")) return sym.slice(0, -3) + ".IS";
  if (sym.endsWith("-UN.TO")) return sym.slice(0, -6) + "-UT.TO";
  const cls = /^([A-Z0-9]+)-([A-Z])\.SN$/.exec(sym);
  if (cls) return `${cls[1]}.${cls[2]}.SN`;
  return sym;
}

/** A Charts symbol viz can't hand to the alert app: a basket, or nothing. */
export function isAlertableChartSymbol(sym: string | null | undefined): boolean {
  const s = (sym ?? "").trim();
  return !!s && !s.startsWith("BASKET:") && !s.includes("BASKET:");
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
