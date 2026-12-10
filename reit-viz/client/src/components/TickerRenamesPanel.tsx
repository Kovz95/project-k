// Ticker renames (Data Management dialog): carry a symbol change (EQR → VMRK)
// through everything saved — presets, walls, baskets, workspaces, templates,
// custom charts, annotations — via /api/ticker-renames (server/tickerRenames.ts).
// Shows saved references to tickers missing from the workbook, a preview of
// what a rename would touch, and the applied renames with Undo.
import { formatDate } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Replace, Undo2 } from "lucide-react";
import { API_BASE } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

interface Hit { store: string; label: string; paths: string[]; kind: "live" | "history" | "report" }
interface Preview { from: string; inUniverse: boolean; hits: Hit[] }
interface RenameRecord { id: string; from: string; to: string; appliedAt: string; changed: number; places: string[]; undoneAt?: string }
interface Dangling { ticker: string; excluded: boolean; places: string[] }

const DISMISS_KEY = "reit-viz:ticker-renames:dismissed";
const loadDismissed = (): string[] => { try { const j = JSON.parse(localStorage.getItem(DISMISS_KEY) || "[]"); return Array.isArray(j) ? j : []; } catch { return []; } };

// Plain fetch (not apiRequest): the server's { error } message is what the
// user should see, not "409: {…}".
async function getJson(method: "GET" | "POST", url: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API_BASE}${url}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = r.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error("This server doesn't support ticker renames yet");
  const j = await r.json();
  if (!r.ok || j?.error) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j;
}

const KIND_LABEL: Record<Hit["kind"], string> = {
  live: "will be renamed",
  history: "history — left as recorded",
  report: "not changed (check by hand)",
};

export default function TickerRenamesPanel({ refreshKey }: { refreshKey?: unknown }) {
  const tz = useTimeZone();
  const [open, setOpen] = useState(false);
  useExpandedSync("ticker-renames", open, setOpen);
  const [dangling, setDangling] = useState<Dangling[] | null>(null);
  const [renames, setRenames] = useState<RenameRecord[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(loadDismissed);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([getJson("GET", "/api/ticker-renames/dangling"), getJson("GET", "/api/ticker-renames")]);
      setDangling(d.dangling ?? []);
      setRenames(r.renames ?? []);
    } catch { setUnsupported(true); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const dismiss = (t: string) => {
    const next = [...new Set([...dismissed, t])];
    setDismissed(next);
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(next)); } catch {}
  };
  const visible = (dangling ?? []).filter((d) => !dismissed.includes(d.ticker));

  const doPreview = async (fromT = from) => {
    const f = fromT.trim().toUpperCase();
    if (!f) return;
    setBusy(true); setMsg(null);
    try { setPreview(await getJson("GET", `/api/ticker-renames/preview?from=${encodeURIComponent(f)}`)); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); setPreview(null); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    const f = from.trim().toUpperCase(), t = to.trim().toUpperCase();
    if (!f || !t) return;
    const live = preview?.hits.filter((h) => h.kind === "live") ?? [];
    if (!window.confirm(`Rename ${f} → ${t} in ${live.length} saved place${live.length === 1 ? "" : "s"}? A backup is kept and Undo is available. The app reloads afterwards so no open page re-saves the old values.`)) return;
    setBusy(true); setMsg(null);
    try {
      const j = await getJson("POST", "/api/ticker-renames/apply", { from: f, to: t });
      setMsg({ ok: true, text: `Renamed ${f} → ${t}: ${j.record.changed} reference${j.record.changed === 1 ? "" : "s"} in ${j.record.places.length} place${j.record.places.length === 1 ? "" : "s"}. Reloading…` });
      setTimeout(() => window.location.reload(), 1500);
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };
  const undo = async (r: RenameRecord) => {
    if (!window.confirm(`Undo ${r.from} → ${r.to}? Every value it changed goes back to what it was before the rename.`)) return;
    setBusy(true); setMsg(null);
    try {
      await getJson("POST", `/api/ticker-renames/${encodeURIComponent(r.id)}/undo`);
      setMsg({ ok: true, text: `Undid ${r.from} → ${r.to}. Reloading…` });
      setTimeout(() => window.location.reload(), 1500);
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  if (unsupported) return null;
  return (
    <div className="rounded-md border border-border" data-testid="ticker-renames-panel">
      <button className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors" onClick={() => setOpen((o) => !o)} data-testid="ticker-renames-toggle">
        <span className="flex items-center gap-1.5">
          <Replace className="w-3.5 h-3.5" /> Ticker renames
          {visible.length > 0 && (
            <span className="ml-1 px-1.5 rounded bg-amber-500/15 text-amber-300 font-mono" data-testid="ticker-renames-badge">{visible.length} missing</span>
          )}
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3 text-xs">
          <p className="text-muted-foreground leading-snug">
            When a company's ticker changes (EQR → VMRK), rename it here and every saved preset, wall, basket, workspace, template and
            chart note follows. Snapshots stay as recorded; exclusions and classification overrides are listed but not changed.
          </p>

          {visible.length > 0 && (
            <div className="space-y-1" data-testid="ticker-renames-dangling">
              <div className="flex items-center gap-1 text-amber-300"><AlertTriangle className="w-3.5 h-3.5" /> Saved items use tickers that aren't in the workbook:</div>
              {visible.map((d) => (
                <div key={d.ticker} className="flex items-center gap-2" data-testid={`ticker-renames-dangling-${d.ticker}`}>
                  <span className="font-mono font-semibold">{d.ticker}</span>
                  <span className="text-muted-foreground truncate flex-1" title={d.places.join("\n")}>{d.places.length} place{d.places.length === 1 ? "" : "s"}{d.excluded ? " · excluded" : ""}</span>
                  <button className="underline text-muted-foreground hover:text-foreground" onClick={() => { setFrom(d.ticker); setTo(""); void doPreview(d.ticker); }} data-testid={`ticker-renames-pick-${d.ticker}`}>rename…</button>
                  <button className="text-muted-foreground hover:text-foreground" onClick={() => dismiss(d.ticker)} title="Hide (e.g. an outside Yahoo symbol you plot on purpose)">×</button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input className="h-7 w-24 px-2 bg-background border border-border rounded font-mono uppercase" placeholder="old" value={from} onChange={(e) => { setFrom(e.target.value); setPreview(null); }} data-testid="ticker-renames-from" />
            <span className="text-muted-foreground">→</span>
            <input className="h-7 w-24 px-2 bg-background border border-border rounded font-mono uppercase" placeholder="new" value={to} onChange={(e) => setTo(e.target.value)} data-testid="ticker-renames-to" />
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!from.trim() || busy} onClick={() => void doPreview()} data-testid="ticker-renames-preview">Preview</Button>
            <Button size="sm" className="h-7 text-xs" disabled={!preview || !to.trim() || busy || !preview.hits.some((h) => h.kind === "live")} onClick={() => void apply()} data-testid="ticker-renames-apply">Rename</Button>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
          </div>

          {preview && (
            <div className="space-y-1" data-testid="ticker-renames-hits">
              {preview.inUniverse && <div className="text-amber-300">{preview.from} is still in the workbook — renaming saved items would point them away from live data.</div>}
              {preview.hits.length === 0 && <div className="text-muted-foreground">{preview.from} isn't referenced anywhere saved.</div>}
              {(["live", "history", "report"] as const).map((kind) => {
                const hs = preview.hits.filter((h) => h.kind === kind);
                if (!hs.length) return null;
                return (
                  <div key={kind}>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{KIND_LABEL[kind]}</div>
                    {hs.map((h) => (
                      <div key={h.store} className="flex gap-2" title={h.paths.join("\n")} data-testid={`ticker-renames-hit-${kind}`}>
                        <span className="truncate flex-1">{h.label}</span>
                        <span className="text-muted-foreground font-mono">{h.paths.length}×</span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {msg && <div className={msg.ok ? "text-emerald-400" : "text-destructive"} data-testid="ticker-renames-msg">{msg.text}</div>}

          {renames.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">applied renames</div>
              {[...renames].reverse().slice(0, 8).map((r) => (
                <div key={r.id} className="flex items-center gap-2" data-testid={`ticker-renames-record-${r.from}-${r.to}`}>
                  <span className="font-mono">{r.from} → {r.to}</span>
                  <span className="text-muted-foreground flex-1 truncate" title={r.places.join("\n")}>{formatDate(r.appliedAt, tz)} · {r.changed} refs{r.undoneAt ? " · undone" : ""}</span>
                  {!r.undoneAt && (
                    <button className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => void undo(r)} disabled={busy} data-testid={`ticker-renames-undo-${r.from}-${r.to}`}><Undo2 className="w-3 h-3" /> Undo</button>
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
