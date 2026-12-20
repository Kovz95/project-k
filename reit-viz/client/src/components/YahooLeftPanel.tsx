// Names still on Yahoo (docs/one-price-source-plan.md step 8 part 1): every name Yahoo still answered since the price
// source switch went on (the copy of the alert store answers the rest), by what it answered (daily bars, hourly bars,
// live quotes), whether FMP has it, and the calls that ask Yahoo itself. These are the names Yahoo's removal would
// cost. GET /api/bars/yahoo-left (?fmp=1 asks FMP). Part 2: a name the copy misses is asked of the store, which keeps
// it when FMP has it; GET /api/bars/kept lists what was asked and how it went.
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronDown, ChevronRight, Loader2, RefreshCw, Unplug } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";

type Use = "daily" | "hourly" | "quote";
type Why = "extension" | "adv-currency" | "compare" | "repair" | "other";

interface Row {
  ticker: string;
  kind: "index" | "future" | "fx" | "crypto" | "listing";
  uses: Use[];
  daily: number;
  hourly: number;
  quote: number;
  first: string;
  last: string;
  seeded: boolean;
  heldNow: boolean;
  fmp: { symbol: string | null; name?: string; exchange?: string; at: string } | null;
  gu: { ticker: string; listed: boolean; fmp: boolean; prices?: boolean; alertSymbol: string | null; held: boolean } | null;
}

interface Answer {
  on: boolean;
  hourlyOn: boolean;
  /** Step 8 part 3: nothing asks Yahoo (in effect), and when the switch was set. */
  yahooOff?: boolean;
  yahooOffAt?: string | null;
  since: string;
  seeded: { at: string; daily: number; hourly: number } | null;
  counts: {
    names: number; heldNow: number; byKind: Record<string, number>; daily: number; hourly: number; quote: number; fmpHas: number; fmpNone: number; fmpUnasked: number;
    gu: { none: number; noPrices?: number; retired: number; fmpCant: number; listedNotHeld: number; heldByRow: number };
  };
  forced: Partial<Record<Why, { asks: number; names: number }>>;
  forcedNames: Partial<Record<Why, { asks: number; names: string[] }>>;
  searches: { asked: number; withYahooHits: number };
  rows: Row[];
  fmpCheck: { asked: number; has: number; none: number } | { error: string } | null;
}

type KeepStatus = "held" | "kept" | "pending" | "none" | "unasked";
interface Kept {
  asked?: number;
  remembered?: Record<KeepStatus, number>;
  names?: Array<{ name: string; status: KeepStatus; symbol?: string; reason?: string; at: number }>;
}

const n = (x: number) => x.toLocaleString("en-US");
const KIND: Record<Row["kind"], string> = { index: "Index", future: "Future", fx: "FX rate", crypto: "Crypto", listing: "Listing" };
const USE: Record<Use, string> = { daily: "daily bars", hourly: "hourly bars", quote: "live quotes" };
const WHY: Record<Why, string> = {
  extension: "the daily price update (workbook closes)",
  "adv-currency": "ADV (a listing without a quote currency)",
  compare: "the copy's comparisons with Yahoo",
  repair: "Data Management's Yahoo repair",
  other: "other callers",
};

export default function YahooLeftPanel() {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  useExpandedSync("yahoo-left", open, setOpen);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [kept, setKept] = useState<Kept | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHeld, setShowHeld] = useState(false);

  const load = useCallback(async (fmp = false) => {
    setLoading(true);
    setError(null);
    try {
      const [json, k] = await Promise.all([
        (await apiRequest("GET", `/api/bars/yahoo-left${fmp ? "?fmp=1" : ""}`)).json(),
        apiRequest("GET", "/api/bars/kept").then((r) => r.json()).catch(() => null),
      ]);
      if (json?.error) throw new Error(json.error);
      setAnswer(json as Answer);
      setKept(k as Kept | null);
    } catch (e: any) {
      setError(e?.message ?? "Couldn't read it");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (open && !answer) void load(); }, [open, answer, load]);

  const c = answer?.counts;
  const rows = (answer?.rows ?? []).filter((r) => showHeld || !r.heldNow);
  const check = answer?.fmpCheck;

  return (
    <div className="rounded-md border border-border" data-testid="yahoo-left">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setOpen((v) => !v)}
        data-testid="yahoo-left-toggle"
      >
        <div className="flex items-center gap-1.5">
          <Unplug className="w-3.5 h-3.5" />
          Names still on Yahoo
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          {c && <span className="ml-1 px-1.5 rounded border border-border">{n(c.names)} name{c.names === 1 ? "" : "s"}</span>}
        </div>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2 text-xs" data-testid="yahoo-left-body">
          {error && <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />{error}</div>}
          <div className="flex items-start justify-between gap-2 text-muted-foreground">
            <span>
              The price database (FMP's prices) answers every name it holds. Yahoo still answers the names below, which the
              price database doesn't hold: these are what removing Yahoo would cost, unless the price database keeps them first.
              {answer && !answer.on && <> The price source switch is off, so nothing is counted.</>}
              {answer?.yahooOff && <span data-testid="yahoo-left-off"> Yahoo is off{answer.yahooOffAt ? <> since {formatMoment(answer.yahooOffAt, tv)}</> : null}: nothing asks it, and a name the price database can't keep has no prices.</span>}
              {answer && <> Counted since {formatMoment(answer.since, tv)}{answer.seeded && <>, with {n(answer.seeded.daily + answer.seeded.hourly)} found from the Yahoo files written since the switches went on</>}.</>}
            </span>
            <span className="flex items-center gap-3 shrink-0">
              <button className="underline hover:text-foreground disabled:opacity-50" disabled={loading} onClick={() => void load(true)} data-testid="yahoo-left-fmp">Ask FMP</button>
              <button className="flex items-center gap-1 hover:text-foreground" onClick={() => void load()} title="Read it again"><RefreshCw className="w-3 h-3" /> Reload</button>
            </span>
          </div>
          {check && "error" in check && <div className="text-red-400">FMP didn't answer: {check.error}</div>}
          {check && !("error" in check) && <div className="text-muted-foreground">Asked FMP about {n(check.asked)}: it has {n(check.has)}, none of {n(check.none)}.</div>}

          {c && (
            <div data-testid="yahoo-left-counts">
              <span className="font-medium">{n(c.names)} names</span>
              {Object.keys(c.byKind).length > 0 && <> ({Object.entries(c.byKind).map(([k, v]) => `${n(v)} ${KIND[k as Row["kind"]]?.toLowerCase() ?? k}`).join(", ")})</>}
              : Yahoo answered {n(c.daily)} with daily bars, {n(c.hourly)} with hourly bars, {n(c.quote)} with live quotes.
              FMP has {n(c.fmpHas)}, none for {n(c.fmpNone)}{c.fmpUnasked > 0 && <>, {n(c.fmpUnasked)} not asked yet</>}.
              {c.heldNow > 0 && <> {n(c.heldNow)} more are held now.</>}
              {" "}In the Global Universe: {c.gu.noPrices ? <>{n(c.gu.noPrices)} with no prices (FMP has none, left out of the lists), </> : null}{n(c.gu.retired)} retired from the alert database, {n(c.gu.fmpCant)} FMP can't price, {n(c.gu.listedNotHeld)} listed but not in the price database, {n(c.gu.heldByRow)} held under their row (a page asked by another spelling), {n(c.gu.none)} not in it.
            </div>
          )}
          {answer && Object.keys(answer.forced).length > 0 && (
            <div className="text-muted-foreground" data-testid="yahoo-left-forced">
              Asked of Yahoo itself: {(Object.entries(answer.forced) as [Why, { asks: number; names: number }][]).map(([w, f]) => `${WHY[w]}, ${n(f.names)} name${f.names === 1 ? "" : "s"}`).join("; ")}.
            </div>
          )}
          {kept?.remembered && (
            <div className="text-muted-foreground" data-testid="yahoo-left-kept">
              Kept on ask: a name the price database didn't hold was asked of it, which keeps it when FMP has it.{" "}
              {(() => {
                const r = kept.remembered!;
                const keptNames = (kept.names ?? []).filter((x) => x.status === "held" || x.status === "kept");
                return (
                  <>
                    {n(r.held + r.kept)} held or kept{keptNames.length > 0 && <> ({keptNames.slice(0, 40).map((x) => (x.symbol && x.symbol !== x.name ? `${x.name} → ${x.symbol}` : x.name)).join(", ")}{keptNames.length > 40 ? ", …" : ""})</>},{" "}
                    {n(r.pending)} being filled, {n(r.none)} with no FMP prices{r.unasked > 0 && <>, {n(r.unasked)} to ask again</>}.
                  </>
                );
              })()}
            </div>
          )}
          {answer && answer.searches.asked > 0 && (
            <div className="text-muted-foreground">Searches: {n(answer.searches.asked)}, of which {n(answer.searches.withYahooHits)} offered Yahoo's hits for names the price database doesn't hold.</div>
          )}

          {rows.length > 0 && (
            <table className="w-full text-[11px]" data-testid="yahoo-left-table">
              <thead className="text-muted-foreground">
                <tr className="text-left">
                  <th className="py-1 pr-2 font-medium">Name</th>
                  <th className="py-1 pr-2 font-medium">Kind</th>
                  <th className="py-1 pr-2 font-medium">Yahoo answered</th>
                  <th className="py-1 pr-2 font-medium">Last asked</th>
                  <th className="py-1 pr-2 font-medium">Global Universe</th>
                  <th className="py-1 font-medium">FMP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ticker} className="border-t border-border/50 align-top" data-testid={`yahoo-left-${r.ticker}`}>
                    <td className="py-1 pr-2 font-mono">{r.ticker}{r.heldNow && <span className="text-muted-foreground font-sans"> (held now)</span>}</td>
                    <td className="py-1 pr-2">{KIND[r.kind]}</td>
                    <td className="py-1 pr-2">{r.uses.map((u) => (r[u] > 0 ? `${USE[u]} ×${n(r[u])}` : USE[u])).join(", ")}</td>
                    <td className="py-1 pr-2 whitespace-nowrap">{formatMoment(r.last, tv)}</td>
                    <td className="py-1 pr-2">
                      {!r.gu ? <span className="text-muted-foreground">not in it</span>
                        : r.gu.prices === false ? "no prices: FMP has none, left out"
                        : !r.gu.listed ? "retired from the alert database"
                        : !r.gu.fmp ? "FMP can't price"
                        : r.gu.held ? <>held as <span className="font-mono">{r.gu.alertSymbol}</span></>
                        : <>listed as <span className="font-mono">{r.gu.alertSymbol ?? "?"}</span>, not in the price database</>}
                    </td>
                    <td className="py-1">
                      {!r.fmp ? <span className="text-muted-foreground">not asked</span>
                        : r.fmp.symbol ? <><span className="font-mono">{r.fmp.symbol}</span>{r.fmp.name && <span className="text-muted-foreground"> {r.fmp.name}{r.fmp.exchange ? ` (${r.fmp.exchange})` : ""}</span>}</>
                        : <span className="text-amber-500">none</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {c && c.heldNow > 0 && (
            <button className="underline text-muted-foreground hover:text-foreground" onClick={() => setShowHeld((v) => !v)}>
              {showHeld ? "Hide the names held now" : `Show the ${n(c.heldNow)} names held now`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
