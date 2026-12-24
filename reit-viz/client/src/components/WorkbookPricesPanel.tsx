// Workbook names' prices (docs/one-price-source-plan.md step 6, choice V1): whether each workbook name is drawn on the
// price database's (FMP's) bars, with its valuations rebuilt on them, or held on the workbook's. The daily price update
// checks every name against the price database (server/workbookPrices.ts); a name that disagrees is held until you
// decide it here. GET /api/workbook-prices, POST /api/workbook-prices/decision.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, ChevronDown, ChevronRight, Database, Loader2, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { formatCalendarDay, formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";

type Flag =
  | { kind: "units"; ratio: number }
  | { kind: "scale"; ratio: number }
  | { kind: "step"; date: string; before: number; after: number; split?: string }
  | { kind: "stops"; side: "charts" | "alert"; last: string };
type Use = "store" | "workbook";

interface Check {
  symbol: string | null;
  factor: number;
  shared: number;
  over1: number;
  worst?: { date: string; pct: number };
  flags: Flag[];
  listed?: boolean;
  decision?: Use;
  use: Use;
  why?: string[];
  rebuilt?: boolean;
  /** A step's two levels (server/workbookPrices.ts): its valuations stay at the workbook's level on each side. */
  level?: { date: string; before: number; after: number };
}

interface Answer {
  on: boolean;
  at: string | null;
  workbook: { on: boolean; synced: boolean; checkedAt: string; names: Record<string, Check>; rebuilt: number; days: number; kept: number } | null;
  decisions: Record<string, { use: Use; at: string }>;
  lastRun: { at: string; ok: boolean; message: string } | null;
}

/** A disagreement FMP's prices can't be used through: keep the workbook's, or fix the workbook. */
// server/workbookPrices.ts lastingFlags: another scale (unless a step explains it) or the store's bars ending.
const lasting = (c: Check) =>
  !c.symbol || !c.shared || c.flags.some((f) => f.kind === "stops" && f.side === "alert")
  || (c.flags.some((f) => f.kind === "scale") && !c.flags.some((f) => f.kind === "step"));
const n = (x: number) => x.toLocaleString("en-US");

export default function WorkbookPricesPanel() {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  useExpandedSync("workbook-prices", open, setOpen);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await (await apiRequest("GET", "/api/workbook-prices")).json();
      if (json?.error) throw new Error(json.error);
      setAnswer(json as Answer);
      return json as Answer;
    } catch (e: any) {
      setError(e?.message ?? "Couldn't read it");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (open && !answer) void load(); }, [open, answer, load]);

  // After a decision the daily price update runs again: follow it until its check is newer.
  useEffect(() => {
    if (!applying) return;
    let stop = false;
    const since = applying;
    const t0 = Date.now();
    const tick = async () => {
      if (stop) return;
      const a = await load();
      if (stop) return;
      if ((a?.workbook?.checkedAt ?? "") > since || Date.now() - t0 > 180_000) { setApplying(null); return; }
      setTimeout(() => void tick(), 5000);
    };
    const first = setTimeout(() => void tick(), 3000);
    return () => { stop = true; clearTimeout(first); };
  }, [applying, load]);

  const decide = async (ticker: string, use: Use | null) => {
    setError(null);
    try {
      const res = await apiRequest("POST", "/api/workbook-prices/decision", { ticker, use });
      const json = await res.json();
      if (json?.error) throw new Error(json.error);
      setApplying(new Date().toISOString());
    } catch (e: any) {
      setError(e?.message ?? "Couldn't save it");
    }
  };

  const wb = answer?.workbook ?? null;
  const names = useMemo(() => Object.entries(wb?.names ?? {}).sort(([a], [b]) => a.localeCompare(b)), [wb]);
  const held = names.filter(([, c]) => c.use === "workbook");
  const onStore = names.filter(([, c]) => c.use === "store");

  return (
    <div className="rounded-md border border-border" data-testid="workbook-prices">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setOpen((v) => !v)}
        data-testid="workbook-prices-toggle"
      >
        <div className="flex items-center gap-1.5">
          <Database className="w-3.5 h-3.5" />
          Workbook names' prices: the workbook's or the price database's
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          {wb && (
            <span className="ml-1 px-1.5 rounded border border-border">
              {answer!.on ? `${n(wb.rebuilt)} on FMP's prices` : "switch off"} · {n(held.length)} held
            </span>
          )}
        </div>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2 text-xs" data-testid="workbook-prices-body">
          {error && <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />{error}</div>}
          <div className="flex items-start justify-between gap-2 text-muted-foreground">
            <span data-testid="workbook-prices-status">
              {!answer ? null : answer.on
                ? <>On since {answer.at ? formatMoment(answer.at, tv) : "—"}: a name that passes its check is drawn on the price database's (FMP's) daily bars, and its price multiples and yields are rebuilt on them, each as FMP's close ÷ the workbook's own estimate. EV multiples, estimates and fundamentals stay the workbook's.</>
                : <>Off: every workbook name keeps the workbook's prices. The check below is what turning it on would do.</>}
              {wb && <> Checked {formatMoment(wb.checkedAt, tv)}{answer!.on && <> · {n(wb.days)} workbook days set to FMP's bar, {n(wb.kept)} kept (FMP has no bar)</>}.</>}
              {wb && !wb.synced && <> The copy of the price database hasn't synced yet, so nothing was checked.</>}
              {applying && <span className="text-foreground"> Applying: the daily price update runs again…</span>}
            </span>
            <button className="flex items-center gap-1 hover:text-foreground shrink-0" onClick={() => void load()} title="Read it again">
              <RefreshCw className="w-3 h-3" /> Reload
            </button>
          </div>
          {answer && !wb && <div className="text-muted-foreground">No check yet: it runs with the daily price update.</div>}

          {wb && (
            <>
              <div data-testid="workbook-prices-counts">
                <span className="font-medium">{n(names.length)} workbook names</span>: {n(onStore.length)} pass (or you moved them), {n(held.length)} held on the workbook's prices.
              </div>
              {held.length > 0 && (
                <div className="space-y-1" data-testid="workbook-prices-held">
                  <div className="text-muted-foreground">
                    Held names disagree with the price database. Compare them in Price sources below, then decide: FMP's prices (their valuations are rebuilt on them) or the workbook's (as today). Another scale, or FMP's bars ending, can only be kept until the workbook is fixed. A step (a split or spin-off one side didn't adjust) can move: Charts then draws FMP's bars, step and all, and the name's valuations stay at the workbook's level on each side of it.
                  </div>
                  <table className="w-full text-[11px]">
                    <thead className="text-muted-foreground">
                      <tr className="text-left">
                        <th className="py-1 pr-2 font-medium">Name</th>
                        <th className="py-1 pr-2 font-medium">Why it is held</th>
                        <th className="py-1 pr-2 font-medium">Your decision</th>
                        <th className="py-1 font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {held.map(([t, c]) => (
                        <tr key={t} className="border-t border-border/50 align-top" data-testid={`workbook-held-${t}`}>
                          <td className="py-1 pr-2 font-mono">{t}{c.symbol && c.symbol !== t && <span className="text-muted-foreground"> ({c.symbol})</span>}</td>
                          <td className="py-1 pr-2">{(c.why ?? []).join(" · ")}</td>
                          <td className="py-1 pr-2">{c.decision === "workbook" ? <>workbook's prices{answer!.decisions[t]?.at ? `, ${formatMoment(answer!.decisions[t].at, tv)}` : ""}</> : c.decision === "store" ? "FMP's (not possible: see why)" : "—"}</td>
                          <td className="py-1 whitespace-nowrap space-x-2">
                            {!lasting(c) && <button className="underline hover:text-foreground disabled:opacity-50" disabled={!!applying} onClick={() => void decide(t, "store")}>Use FMP's prices</button>}
                            {c.decision !== "workbook" && <button className="underline hover:text-foreground disabled:opacity-50" disabled={!!applying} onClick={() => void decide(t, "workbook")}>Keep the workbook's</button>}
                            {c.decision && <button className="underline hover:text-foreground disabled:opacity-50" disabled={!!applying} onClick={() => void decide(t, null)}>Undo</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <button className="underline text-muted-foreground hover:text-foreground" onClick={() => setAll((v) => !v)} data-testid="workbook-prices-all">
                {all ? "Hide the names that pass" : `Show the ${n(onStore.length)} names that pass`}
              </button>
              {all && (
                <table className="w-full text-[11px]" data-testid="workbook-prices-table">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1 pr-2 font-medium">Name</th>
                      <th className="py-1 pr-2 font-medium">Price database symbol</th>
                      <th className="py-1 pr-2 font-medium text-right">Days compared</th>
                      <th className="py-1 pr-2 font-medium text-right">Largest difference</th>
                      <th className="py-1 pr-2 font-medium">Units</th>
                      <th className="py-1 font-medium">Drawn on</th>
                    </tr>
                  </thead>
                  <tbody>
                    {onStore.map(([t, c]) => (
                      <tr key={t} className="border-t border-border/50">
                        <td className="py-1 pr-2 font-mono">{t}</td>
                        <td className="py-1 pr-2 font-mono">{c.symbol}</td>
                        <td className="py-1 pr-2 text-right tabular-nums">{n(c.shared)}</td>
                        <td className="py-1 pr-2 text-right tabular-nums">{c.worst ? `${c.worst.pct > 0 ? "+" : ""}${c.worst.pct.toFixed(2)}% (${formatCalendarDay(c.worst.date)})` : "—"}</td>
                        <td className="py-1 pr-2">{c.factor === 1 ? "same" : c.factor === 100 ? "×100 (pence)" : "÷100"}{c.level && <span className="text-muted-foreground"> · a step on {formatCalendarDay(c.level.date)}: valuations at the workbook's level ({c.level.before.toPrecision(3)} before, {c.level.after.toPrecision(3)} after)</span>}</td>
                        <td className="py-1">{c.rebuilt ? "FMP's prices" : answer!.on ? "the workbook's (not rebuilt this run)" : "the workbook's (switch off)"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
