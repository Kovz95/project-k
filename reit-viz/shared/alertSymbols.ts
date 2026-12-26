// Symbols between the alert app and viz's Charts (merge plan P7), shared by the
// client (Create Alert, Open in Charts) and the server (Breadth's universes, the
// live Global Universe: docs/universe-sync-plan.md).
//
// The alert app stores FMP symbols; viz's Charts loads Yahoo symbols. They are
// the same for almost every listing, apart from these:
//   - Bucharest:           FMP .BU               → Yahoo .RO (FMP carries no Bucharest data; listings retired 2026-12-05)
//   - BSE India codes:     FMP numeric 500002.NS → Yahoo names (ABB.BO): found by ISIN. Since migration 021 the
//                          alert database lists BSE names as FMP does (ABB.BO); the 4 FMP lacks keep their codes.
//   - Bulgaria, Zagreb, Ljubljana: Yahoo has no data.
// Until migration 021 (2026-12-05) the alert database also spelled Iceland .IS
// (Istanbul's suffix on FMP), Toronto units -UT.TO and Santiago classes
// AGUAS.A.SN, none of which FMP quotes. It now uses FMP's (= Yahoo's) .IC, -UN.TO
// and AGUAS-A.SN; toChartSymbol still reads the old spellings.

import RESPELLINGS from "./alertSymbolRespellings.json";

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
  // A BSE India code (Yahoo takes 500002.BO): the listing migration 021 gave it.
  const bse = /^(\d+)\.(?:BO|NS)$/.exec(sym);
  if (bse) return RESPELL.get(`${bse[1]}.NS`) ?? sym;
  return RESPELL.get(sym) ?? sym;
}

/** A Charts symbol viz can't hand to the alert app: a basket, or nothing. */
export function isAlertableChartSymbol(sym: string | null | undefined): boolean {
  const s = (sym ?? "").trim();
  return !!s && !s.startsWith("BASKET:") && !s.includes("BASKET:");
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

// ── FactSet codes → alert listings (docs/universe-sync-plan.md §5.1) ─────────
// The one rule both apps use: viz's Global Universe rows carry FactSet codes
// (fdsTicker "2330-TW", "BT.A-GB", "500325-IN"); the alert database lists FMP
// symbols. A port of the screen loader's to_fmp (stockalert/migration/
// refresh_stock_universe.py, deleted; scripts/universe-refresh.ts loads a new
// screen with this instead), with FMP's own spellings where that script's were
// wrong (Iceland .IC, every share class with a dash, Toronto units -UN.TO), then
// the listings migration 021 respelled (alertSymbolRespellings.json).

/** Listings respelled by migration 021: old alert symbol → the one FMP quotes. */
export const RESPELL: ReadonlyMap<string, string> = new Map(
  (RESPELLINGS.respell as string[][]).map(([from, to]) => [from, to] as [string, string]),
);
export const NOT_ON_FMP: ReadonlySet<string> = new Set<string>(RESPELLINGS.notOnFmp as string[]);

/** FactSet region → FMP suffix ("" = US, bare). */
const FDS_SUFFIX: Record<string, string> = {
  US: "", GB: ".L", UK: ".L", CA: ".TO", AU: ".AX", JP: ".T", DE: ".DE", FR: ".PA", ES: ".MC", IT: ".MI", CH: ".SW",
  NL: ".AS", BE: ".BR", SE: ".ST", NO: ".OL", DK: ".CO", FI: ".HE", AT: ".VI", PT: ".LS", IE: ".IR", GR: ".AT",
  PL: ".WA", CZ: ".PR", HU: ".BD", RO: ".BU", TR: ".IS", ZA: ".JO", SG: ".SI", IN: ".NS", KR: ".KS", TW: ".TW",
  TH: ".BK", ID: ".JK", MY: ".KL", PH: ".PS", VN: ".VN", NZ: ".NZ", SA: ".SR", AE: ".DU", BR: ".SA", MX: ".MX",
  AR: ".BA", CL: ".SN", CO: ".CN", PE: ".LM", HK: ".HK", IS: ".IC",
};
/** Venues listed on a second FMP suffix: Korea's KOSDAQ, Taiwan's TPEx. */
const ALT_SUFFIX: Record<string, string> = { KR: ".KQ", TW: ".TWO" };
/** Numeric codes FMP zero-pads to 4 digits. */
const PAD4 = new Set(["MY", "HK", "JP", "KR", "TW", "TH", "ID", "PH"]);
/** Markets FMP carries no prices for (checked 2026-12-05): Bucharest, Zagreb, Sofia, Ljubljana. */
const NO_FMP_REGIONS = new Set(["RO", "HR", "BG", "SI"]);

/**
 * The alert symbols a FactSet code can be listed under, best first: one for
 * most markets, two where FMP splits a country by venue (Korea, Taiwan). A code
 * with no region (a bare US ticker, an alert symbol) comes back as it is.
 */
export function fdsToAlertSymbols(fds: string): string[] {
  const code = String(fds ?? "").trim().toUpperCase();
  const m = /^(.+)-([A-Z]{2})$/.exec(code);
  if (!m) return code ? [RESPELL.get(code) ?? code] : [];
  let base = m[1];
  const reg = m[2];
  const suffix = FDS_SUFFIX[reg];
  if (suffix === undefined) return [code.replace(/-([A-Z]{2})$/, ".$1")]; // as the screen loader spelled it
  if (reg === "US") {
    if (base.endsWith(".EQ")) base = base.slice(0, -3); // FactSet's equity-line marker: COMP.EQ → COMP
    else base = base.replace(/\.([A-Z])$/, "-$1"); // share class: BRK.B → BRK-B (units QLEP.UT stay: FMP has none)
    return [RESPELL.get(base) ?? base];
  }
  const raw = base;
  if (reg === "CA" && base.endsWith(".UT")) base = `${base.slice(0, -3)}-UN`; // unit trust: AP.UT → AP-UN.TO
  else if (reg === "TR") base = base.replace(/\.E$/, ""); // Borsa Istanbul's equity marker: ASELS.E → ASELS
  else if (["SE", "DK", "NO", "FI", "CA"].includes(reg)) base = base.replace(/\.([A-Z]{1,2})$/, "-$1"); // VOLV.B → VOLV-B
  else base = base.replace(/\.([A-Z])$/, "-$1"); // BT.A → BT-A.L, AGUAS.A → AGUAS-A.SN
  const pad = (b: string) => (/^\d+$/.test(b) && PAD4.has(reg) ? b.padStart(4, "0") : b);
  base = pad(base);
  const out = [base + suffix, ...(ALT_SUFFIX[reg] ? [base + ALT_SUFFIX[reg]] : [])];
  // Last, the screen loader's own spelling, for a listing FMP doesn't carry that
  // kept it (ANDINA.B.SN): a class with a dot outside the Nordics and Canada.
  const legacy = pad(raw) + suffix;
  if (!["SE", "DK", "NO", "FI", "CA", "TR"].includes(reg) && !out.includes(legacy)) out.push(legacy);
  return [...new Set(out.map((s) => RESPELL.get(s) ?? s))];
}

/** False for a FactSet code FMP carries no prices for (its market, or the listing itself). */
export function fdsOnFmp(fds: string): boolean {
  const reg = /-([A-Z]{2})$/.exec(String(fds ?? "").trim().toUpperCase())?.[1];
  if (reg && NO_FMP_REGIONS.has(reg)) return false;
  return !fdsToAlertSymbols(fds).some((s) => NOT_ON_FMP.has(s));
}

