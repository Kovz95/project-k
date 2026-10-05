// Series health (docs/series-availability-plan.md, Phase 4): the server audit
// from GET /api/series-audit — tickers whose data stopped, series that went
// stale per ticker, derived metrics with no source rows, and what became stale
// with the latest upload. The server recomputes it whenever the data changes,
// so this panel is the "after every upload" check.
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, HeartPulse, Loader2, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";

interface SeriesAudit {
  generatedAt: string;
  lastDate: string;
  tickers: number;
  staleTickers: { ticker: string; lastDate: string }[];
  staleSeries: Record<string, { ticker: string; lastDate: string }[]>;
  derivedMissing: { metric: string; sources: string[] }[];
  macroCalendar?: { type: string; lastScheduled: string; needsUpdate: boolean }[];
  newSinceLast: {
    staleTickers: string[];
    staleSeries: { ticker: string; metric: string; lastDate: string }[];
  } | null;
  previousGeneratedAt: string | null;
}

export default function SeriesHealthPanel({ refreshKey }: { refreshKey?: unknown }) {
  const [open, setOpen] = useState(false);
  const [audit, setAudit] = useState<SeriesAudit | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await apiRequest("GET", "/api/series-audit");
      const json = await resp.json();
      if (json?.error) throw new Error(json.error);
      setAudit(json as SeriesAudit);
    } catch (e: any) {
      setError(e?.message ?? "Series audit failed");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load on mount and again after each upload (refreshKey changes).
  useEffect(() => { void load(); }, [load, refreshKey]);

  const newStale = audit?.newSinceLast;
  const newCount = (newStale?.staleTickers.length ?? 0) + (newStale?.staleSeries.length ?? 0);
  const staleSeriesRows = audit
    ? Object.entries(audit.staleSeries).sort((a, b) => b[1].length - a[1].length)
    : [];
  const calendarDue = audit?.macroCalendar?.filter((c) => c.needsUpdate) ?? [];
  const issues = audit ? audit.staleTickers.length + audit.derivedMissing.length + calendarDue.length : 0;

  return (
    <div className="rounded-md border border-border" data-testid="series-health">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setOpen((v) => !v)}
        data-testid="series-health-toggle"
      >
        <div className="flex items-center gap-1.5">
          <HeartPulse className="w-3.5 h-3.5" />
          Series Health
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          {audit && newCount > 0 && (
            <span className="ml-1 px-1.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30" data-testid="series-health-new">
              {newCount} new since last upload
            </span>
          )}
          {audit && newCount === 0 && issues === 0 && (
            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          )}
        </div>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2 text-xs">
          {error && (
            <div className="flex items-center gap-1.5 text-red-400"><AlertCircle className="w-3 h-3" />{error}</div>
          )}
          {audit && (
            <>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{audit.tickers} tickers · data through {audit.lastDate}</span>
                <button className="flex items-center gap-1 hover:text-foreground" onClick={() => void load()} title="Re-check">
                  <RefreshCw className="w-3 h-3" /> Re-check
                </button>
              </div>

              {newStale && newCount > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2 space-y-1" data-testid="series-health-new-list">
                  <div className="font-medium text-amber-400">New since the previous upload</div>
                  {newStale.staleTickers.length > 0 && (
                    <div>Stopped updating: <span className="font-mono">{newStale.staleTickers.join(", ")}</span></div>
                  )}
                  {newStale.staleSeries.slice(0, 30).map((s) => (
                    <div key={`${s.ticker}|${s.metric}`} className="font-mono text-[11px]">
                      {s.ticker} · {s.metric} <span className="text-muted-foreground">last {s.lastDate}</span>
                    </div>
                  ))}
                  {newStale.staleSeries.length > 30 && (
                    <div className="text-muted-foreground">…and {newStale.staleSeries.length - 30} more</div>
                  )}
                </div>
              )}

              <div>
                <div className="font-medium">Tickers whose data stopped ({audit.staleTickers.length})</div>
                {audit.staleTickers.length === 0 ? (
                  <div className="text-muted-foreground">None — every ticker is current.</div>
                ) : (
                  audit.staleTickers.map((t) => (
                    <div key={t.ticker} className="font-mono text-[11px]" data-testid={`series-health-ticker-${t.ticker}`}>
                      {t.ticker} <span className="text-muted-foreground">ends {t.lastDate}</span>
                    </div>
                  ))
                )}
              </div>

              <div>
                <div className="font-medium">Calculated metrics without source data ({audit.derivedMissing.length})</div>
                {audit.derivedMissing.length === 0 ? (
                  <div className="text-muted-foreground">None.</div>
                ) : (
                  audit.derivedMissing.map((d) => (
                    <div key={d.metric} className="text-[11px]">
                      <span className="font-mono">{d.metric}</span>{" "}
                      <span className="text-muted-foreground">needs {d.sources.join(" + ")}</span>
                    </div>
                  ))
                )}
              </div>

              {audit.macroCalendar && (
                <div data-testid="series-health-calendar">
                  <div className="font-medium">Macro event calendar</div>
                  <div className={calendarDue.length ? "text-amber-400" : "text-muted-foreground"}>
                    {audit.macroCalendar.map((c) => `${c.type} through ${c.lastScheduled}`).join(" · ")}
                    {calendarDue.length > 0 && " — schedule running out: extend scripts/generate-macro-events.py"}
                  </div>
                </div>
              )}

              <details>
                <summary className="cursor-pointer font-medium">
                  Stale series by metric ({staleSeriesRows.length} metrics) — hidden from pickers
                </summary>
                <div className="mt-1 max-h-48 overflow-y-auto space-y-0.5">
                  {staleSeriesRows.map(([m, list]) => (
                    <div key={m} className="text-[11px]" title={list.map((x) => `${x.ticker} ${x.lastDate}`).join(", ")}>
                      <span className="font-mono">{m}</span>{" "}
                      <span className="text-muted-foreground">
                        {list.length} ticker{list.length === 1 ? "" : "s"} — e.g. {list.slice(0, 3).map((x) => `${x.ticker} ${x.lastDate}`).join(", ")}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}
