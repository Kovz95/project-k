// Delete one ticker (Data Management dialog): removes a single ticker's market
// data from the ACTIVE data mode via /api/data/delete-ticker (server/routes.ts),
// keeping a backup that "Recently deleted" can restore. Fundamentals uploads,
// baskets, classifications and saved charts are not touched. Row trash icons in
// the uploaded-workbooks table open this panel pre-filled (`request`).
import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { API_BASE } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { DATA_MODE_LABEL, isDataMode } from "@/lib/dataMode";

interface DeletedItem { id: string; ticker: string; deletedAt: string; bytes: number; present: boolean }

// Plain fetch (not apiRequest): the server's { error } text is what the user should see.
async function getJson(method: "GET" | "POST", url: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API_BASE}${url}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = r.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error("This server doesn't support deleting tickers yet");
  const j = await r.json();
  if (!r.ok || j?.error) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j;
}

const fmtBytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export default function DeleteTickerPanel({
  refreshKey, request, onChanged,
}: {
  refreshKey?: unknown;
  /** Open pre-filled with this ticker (row trash icon); `nonce` re-triggers. */
  request?: { ticker: string; nonce: number } | null;
  /** Data changed (delete / restore): refresh status, sources and client caches. */
  onChanged?: () => void;
}) {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  useExpandedSync("delete-ticker", open, setOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tickers, setTickers] = useState<string[]>([]);
  const [modeLabel, setModeLabel] = useState("this data mode");
  const [deleted, setDeleted] = useState<DeletedItem[]>([]);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, mode, del] = await Promise.all([
        getJson("GET", "/api/tickers"),
        getJson("GET", "/api/data-mode").catch(() => null),
        getJson("GET", "/api/data/deleted-tickers"),
      ]);
      setTickers((Array.isArray(list) ? list : []).map((t: any) => String(t?.ticker)).filter(Boolean).sort());
      const fromDel: unknown = del?.mode;
      const fromStatus: unknown = mode?.active;
      const active = isDataMode(fromDel) ? fromDel : isDataMode(fromStatus) ? fromStatus : null;
      if (active) setModeLabel(DATA_MODE_LABEL[active]);
      setDeleted(del.items ?? []);
      setUnsupported(false);
    } catch { setUnsupported(true); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  // Row trash icon: open, pre-fill, ask to confirm, bring the panel into view.
  useEffect(() => {
    if (!request) return;
    setOpen(true);
    setQuery(request.ticker);
    setPending(request.ticker);
    setMsg(null);
    requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [request]);

  const match = useMemo(() => {
    const q = query.trim().toUpperCase();
    return q ? tickers.find((t) => t.toUpperCase() === q) ?? null : null;
  }, [query, tickers]);

  const doDelete = async (ticker: string) => {
    setBusy(true); setMsg(null);
    try {
      const r = await getJson("POST", "/api/data/delete-ticker", { ticker });
      setMsg({ ok: true, text: `Deleted ${r.ticker} — ${r.remaining} ticker${r.remaining === 1 ? "" : "s"} left. Restore it below if that was a mistake.` });
      setPending(null); setQuery("");
      await load();
      onChanged?.();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? String(e) });
    } finally { setBusy(false); }
  };

  const doRestore = async (item: DeletedItem) => {
    setBusy(true); setMsg(null);
    try {
      const r = await getJson("POST", `/api/data/deleted-tickers/${encodeURIComponent(item.id)}/restore`);
      setMsg({ ok: true, text: `Restored ${r.ticker}.` });
      await load();
      onChanged?.();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? String(e) });
    } finally { setBusy(false); }
  };

  const doDiscard = async (item: DeletedItem) => {
    setBusy(true); setMsg(null);
    try {
      await getJson("POST", `/api/data/deleted-tickers/${encodeURIComponent(item.id)}/discard`);
      setDiscardId(null);
      await load();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? String(e) });
    } finally { setBusy(false); }
  };

  if (unsupported) return null;
  return (
    <div ref={rootRef} className="rounded-md border border-border" data-testid="delete-ticker-panel">
      <button className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors" onClick={() => setOpen((o) => !o)} data-testid="delete-ticker-toggle">
        <span className="flex items-center gap-1.5">
          <Trash2 className="w-3.5 h-3.5" /> Delete a ticker
          {deleted.length > 0 && (
            <span className="ml-1 px-1.5 rounded bg-muted text-muted-foreground font-mono" data-testid="delete-ticker-badge">{deleted.length} restorable</span>
          )}
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3 text-xs">
          <p className="text-muted-foreground leading-snug">
            Removes one ticker's prices, estimates and events from the <strong>{modeLabel}</strong> data. The other data mode, fundamentals
            uploads, baskets, classifications and saved charts are not touched, and a backup is kept so you can restore it. To only hide a
            ticker from screens and lists, use the trash icon on the Universe page instead.
          </p>

          <div className="flex items-center gap-1.5">
            <input
              className="h-7 w-32 px-2 bg-background border border-border rounded font-mono uppercase"
              placeholder="Ticker"
              list="delete-ticker-options"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPending(null); setMsg(null); }}
              onKeyDown={(e) => { if (e.key === "Enter" && match) setPending(match); }}
              data-testid="delete-ticker-input"
            />
            <datalist id="delete-ticker-options">
              {tickers.map((t) => <option key={t} value={t} />)}
            </datalist>
            <Button
              size="sm" variant="outline"
              className="h-7 text-xs text-red-400 hover:text-red-300"
              disabled={!match || busy}
              onClick={() => match && setPending(match)}
              data-testid="delete-ticker-start"
            >
              <Trash2 className="w-3 h-3 mr-1" /> Delete…
            </Button>
            {query.trim() && !match && <span className="text-muted-foreground">not in the {modeLabel} data</span>}
          </div>

          {pending && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 space-y-2" data-testid="delete-ticker-confirm">
              <div className="text-red-400">
                Delete <strong className="font-mono">{pending}</strong> from the {modeLabel} market data? Its prices, estimates and events
                go now; charts and screens stop showing it. You can restore it under "Recently deleted".
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1 h-7 text-xs" onClick={() => setPending(null)} disabled={busy} data-testid="delete-ticker-cancel">Cancel</Button>
                <Button variant="destructive" size="sm" className="flex-1 h-7 text-xs" onClick={() => void doDelete(pending)} disabled={busy} data-testid="delete-ticker-confirm-btn">
                  {busy ? <><Loader2 className="w-3 h-3 mr-1 animate-spin" />Deleting…</> : <><Trash2 className="w-3 h-3 mr-1" />Delete {pending}</>}
                </Button>
              </div>
            </div>
          )}

          {msg && <div className={msg.ok ? "text-emerald-400" : "text-destructive"} data-testid="delete-ticker-msg">{msg.text}</div>}

          {deleted.length > 0 && (
            <div className="space-y-1" data-testid="delete-ticker-deleted">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Recently deleted ({modeLabel})</div>
              {deleted.map((d) => (
                <div key={d.id} className="flex items-center gap-2" data-testid={`delete-ticker-item-${d.ticker}`}>
                  <span className="font-mono font-semibold w-16">{d.ticker}</span>
                  <span className="text-muted-foreground flex-1 truncate">
                    {formatMoment(d.deletedAt, tv)} · {fmtBytes(d.bytes)}{d.present ? " · back in the data (re-uploaded)" : ""}
                  </span>
                  {discardId === d.id ? (
                    <span className="flex items-center gap-1.5">
                      <span className="text-red-400">Discard backup for good?</span>
                      <button className="underline text-red-400 hover:text-red-300" onClick={() => void doDiscard(d)} disabled={busy} data-testid={`delete-ticker-discard-yes-${d.ticker}`}>Yes</button>
                      <button className="underline text-muted-foreground hover:text-foreground" onClick={() => setDiscardId(null)}>No</button>
                    </span>
                  ) : (
                    <>
                      <button
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
                        onClick={() => void doRestore(d)}
                        disabled={busy || d.present}
                        title={d.present ? `${d.ticker} is in the data again — delete it first to restore this backup` : `Put ${d.ticker} back as it was`}
                        data-testid={`delete-ticker-restore-${d.ticker}`}
                      >
                        <RotateCcw className="w-3 h-3" /> Restore
                      </button>
                      <button className="text-muted-foreground hover:text-red-400" onClick={() => setDiscardId(d.id)} disabled={busy} title="Discard this backup" data-testid={`delete-ticker-discard-${d.ticker}`}>
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
