// Valuation Screener › Bull / Bear tab (docs/bull-bear-multiple-plan.md B2): every name in
// the shared scope with its bear / mid / bull P/FFO (four anchors, median blend), implied
// prices at today's consensus (multiple only), downside / upside and Skew — sortable,
// filterable, CSV. A row opens the Workbench Bull / Bear lens with the same settings.
// Peers come from the whole workbook universe (not just the scope), so screening a
// sub-industry still compares each name with its full peer group.
// Data: lib/bullBearData (session-cached); compute: workers/bullBear.worker.ts, with a
// main-thread fallback (chunked) if the worker fails or stalls.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Download, ExternalLink, Filter, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { P as PlayIcon } from "@/lib/play";
import { PagePresets } from "@/components/PagePresets";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import { loadServerPref } from "@/lib/serverPrefs";
import type { ScreenerScope } from "@/components/valuation/screenerScope";
import { BB_PERIODS, loadBullBearInputs, loadTenYear } from "@/lib/bullBearData";
import { ANCHOR_KEYS, ANCHOR_LABELS, buildContext, bullBearAt, type AnchorKey, type BBRow } from "@/lib/bullBearMultiple";
import { runBullBearRows, type BBRunPayload } from "@/lib/bullBearRun";
import { PEER_GROUP_KEYS } from "@/lib/classTaxonomy";
import {
  TARGETS_KEY, BANDS, HORIZONS, LOOKBACKS, PEER_LABELS, SHOCKS, DEFAULT_UI, Seg, fin, fx, fpct, fusd, move,
  settingsFrom, readUiSettings, peerPool, type BBUiSettings,
} from "@/components/valuation/bullBearControls";
import "@/lib/hints/bullBear";
import "@/lib/hints/bullBearScreener";

/** Hand-off key read by the Valuation Workbench (opens the Bull / Bear lens). */
export const BB_HANDOFF_KEY = "reit-viz:bullbear-handoff";

/** One table row — a slim copy of the engine row (no samples), safe to persist. */
export interface BBSlimRow {
  ticker: string; name: string; subindustry: string; peerLevel: string; peers: number; date: string;
  close: number; m0: number; pct: number; est: number;
  bear: number; mid: number; bull: number; down: number; toMid: number; up: number; skew: number;
  bearPrice: number; bullPrice: number; spread: number; disagree: boolean; nOk: number;
  a: Record<AnchorKey, { bear: number; bull: number; ok: boolean }>;
}

const slim = (r: BBRow, meta: { name?: string; subindustry?: string } | undefined): BBSlimRow => ({
  ticker: r.ticker, name: meta?.name ?? r.ticker, subindustry: meta?.subindustry ?? "", peerLevel: r.peerLevel, peers: r.peers.length, date: r.date,
  close: r.close, m0: r.m0, pct: r.pct, est: r.est, bear: r.bear, mid: r.mid, bull: r.bull, down: r.down, toMid: r.toMid, up: r.up, skew: r.skew,
  bearPrice: r.bearPrice, bullPrice: r.bullPrice, spread: r.spread * 100, disagree: r.disagree, nOk: r.nOk,
  a: Object.fromEntries(ANCHOR_KEYS.map((k) => [k, { bear: r.anchors[k].bear, bull: r.anchors[k].bull, ok: r.anchors[k].ok }])) as BBSlimRow["a"],
});
/** JSON turns NaN into null — revive numbers on restore. */
const num = (v: any) => (typeof v === "number" ? v : NaN);
const revive = (r: any): BBSlimRow => ({
  ...r,
  ...Object.fromEntries(["close", "m0", "pct", "est", "bear", "mid", "bull", "down", "toMid", "up", "skew", "bearPrice", "bullPrice", "spread"].map((k) => [k, num(r[k])])),
  a: Object.fromEntries(ANCHOR_KEYS.map((k) => [k, { bear: num(r.a?.[k]?.bear), bull: num(r.a?.[k]?.bull), ok: !!r.a?.[k]?.ok }])) as BBSlimRow["a"],
});

export const BBS_COLUMNS: FilterColumn<BBSlimRow & { yours?: number; yoursMove?: number }>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "name", type: "text", label: "Name", get: (r) => r.name },
  { key: "subindustry", type: "cat", label: "Sub-industry", get: (r) => r.subindustry || null },
  { key: "m0", type: "num", label: "P/FFO", get: (r) => r.m0 },
  { key: "pct", type: "num", label: "Pctile", get: (r) => r.pct },
  { key: "bear", type: "num", label: "Bear", get: (r) => r.bear },
  { key: "mid", type: "num", label: "Mid", get: (r) => r.mid },
  { key: "bull", type: "num", label: "Bull", get: (r) => r.bull },
  { key: "down", type: "num", label: "↓ Bear %", get: (r) => r.down },
  { key: "up", type: "num", label: "↑ Bull %", get: (r) => r.up },
  { key: "skew", type: "num", label: "Skew", get: (r) => r.skew },
  { key: "bearPrice", type: "num", label: "Bear $", get: (r) => r.bearPrice },
  { key: "bullPrice", type: "num", label: "Bull $", get: (r) => r.bullPrice },
  { key: "spread", type: "num", label: "Spread %", get: (r) => r.spread },
  { key: "disagree", type: "bool", label: "Disagree", get: (r) => r.disagree },
  { key: "nOk", type: "num", label: "Used", get: (r) => r.nOk },
  { key: "yours", type: "num", label: "Your P/FFO", get: (r) => r.yours },
  { key: "yoursMove", type: "num", label: "Yours %", get: (r) => r.yoursMove },
];

type SortKey = string;
// Rows take < 1 s in the worker; a silent worker past this is stuck (seen on the Vite dev
// server: module fetches queued behind the peer loads) and the main-thread fallback runs.
const TIMEOUT_MS = 15_000;

export function BullBearScreenerTab({ scope }: { scope: ScreenerScope }) {
  const { allTickers, filteredPool } = scope;
  const subjects = useMemo(() => filteredPool.map((t) => t.ticker), [filteredPool]);

  // ── Settings ──
  const [ui, setUi] = useState<BBUiSettings>(DEFAULT_UI);
  const set = <K extends keyof BBUiSettings>(k: K) => (v: BBUiSettings[K]) => setUi((p) => ({ ...p, [k]: v }));
  const [showAnchors, setShowAnchors] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "skew", dir: -1 });
  const cf = useColumnFilters(BBS_COLUMNS, { persistKey: "bullbear-screener" });

  // ── Results (persisted via useWorkspaceState, never usePersistedState) ──
  const [rows, setRows] = useState<BBSlimRow[]>([]);
  const [ranWith, setRanWith] = useState<BBUiSettings | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const cancelRef = useRef(false);
  useWorkspaceState("bullbear-screener",
    () => ({ rows: running ? [] : rows, ranWith, skipped }),
    (st: any) => {
      if (!st || typeof st !== "object") return;
      if (Array.isArray(st.rows)) setRows(st.rows.filter((r: any) => r && typeof r.ticker === "string").map(revive));
      if (st.ranWith) setRanWith({ ...DEFAULT_UI, ...readUiSettings(st.ranWith) });
      if (Array.isArray(st.skipped)) setSkipped(st.skipped.filter((t: any) => typeof t === "string"));
    },
    { resultFields: ["rows"] });
  const serializeWs = useCallback(() => ({ ...ui, showAnchors, sort, colFilters: cf.filters }), [ui, showAnchors, sort, cf.filters]);
  const restoreWs = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    setUi((p) => ({ ...p, ...readUiSettings(c) }));
    if (typeof c.showAnchors === "boolean") setShowAnchors(c.showAnchors);
    if (c.sort && typeof c.sort.key === "string" && (c.sort.dir === 1 || c.sort.dir === -1)) setSort(c.sort);
    if (c.colFilters !== undefined) cf.setAll(c.colFilters);
  }, [cf.setAll]);
  useWorkspaceTab("valuation-screener-bullbear", serializeWs, restoreWs);

  // ── Your multiples (server pref, per data mode) ──
  const [targets, setTargets] = useState<Record<string, number>>({});
  useEffect(() => { void loadServerPref<Record<string, number>>(TARGETS_KEY).then((v) => { if (v && typeof v === "object") setTargets(v); }); }, []);

  // ── Run ──
  async function run() {
    if (!subjects.length) return;
    cancelRef.current = false;
    setRunning(true); setErr(""); setProgress("");
    const st = ui;
    try {
      const pool = peerPool(subjects, allTickers, st.peerLevel);
      const { inputs, skipped: sk } = await loadBullBearInputs(pool, st.period, (d, t) => setProgress(`Loading P/FFO ${d}/${t} (scope ${subjects.length} + peers)`));
      if (cancelRef.current) return;
      const rates = await loadTenYear();
      const metas = allTickers.map((t) => ({ ticker: t.ticker, subindustry: t.subindustry, industry: t.industry, industryGroup: t.industryGroup, sector: t.sector }));
      const settings = settingsFrom(st);
      const subj = subjects.filter((t) => inputs.some((i) => i.ticker === t));
      setProgress(`Computing ${subj.length} names…`);
      const payload: BBRunPayload = { inputs, metas, rates, settings, subjects: subj };
      let out: BBRow[];
      const job = runBullBearRows(payload);
      try {
        out = await Promise.race([job.promise, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("worker timeout")), TIMEOUT_MS))]);
      } catch (e: any) {
        job.cancel();
        if (cancelRef.current) return;
        // Fallback: the same engine on the main thread, a few names per frame.
        console.warn("bull/bear worker failed — computing on the main thread", e?.message);
        const ctx = buildContext(inputs, metas, rates, settings, subj);
        out = [];
        for (let i = 0; i < subj.length; i++) {
          const r = bullBearAt(ctx, subj[i]);
          if (r) out.push(r);
          if (i % 5 === 4) { setProgress(`Computing ${i + 1}/${subj.length} (main thread)…`); await new Promise((res) => setTimeout(res, 0)); if (cancelRef.current) return; }
        }
      }
      if (cancelRef.current) return;
      const byT = new Map(allTickers.map((t) => [t.ticker, t]));
      setRows(out.map((r) => slim(r, byT.get(r.ticker))));
      setSkipped(subjects.filter((t) => sk.includes(t)));
      setRanWith(st);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setRunning(false); setProgress("");
    }
  }
  const stale = !!ranWith && JSON.stringify(ranWith) !== JSON.stringify(ui);

  // ── Table ──
  const period = ranWith?.period ?? ui.period;
  const withYours = useMemo(() => rows.map((r) => {
    const y = targets[`${r.ticker}|${period}`];
    return { ...r, yours: fin(y) ? y : NaN, yoursMove: fin(y) ? move(r.m0, y) : NaN };
  }), [rows, targets, period]);
  const filtered = useMemo(() => cf.apply(withYours), [cf.apply, withYours]);
  const sorted = useMemo(() => {
    const col = BBS_COLUMNS.find((c) => c.key === sort.key);
    const get = (r: any) => (col ? col.get(r) : r[sort.key]);
    return [...filtered].sort((a, b) => {
      const va = get(a), vb = get(b);
      const na = va === null || va === undefined || (typeof va === "number" && !Number.isFinite(va));
      const nb = vb === null || vb === undefined || (typeof vb === "number" && !Number.isFinite(vb));
      if (na || nb) return na === nb ? 0 : na ? 1 : -1; // blanks last either way
      if (typeof va === "string" || typeof vb === "string") return String(va).localeCompare(String(vb)) * sort.dir;
      return ((va as number) - (vb as number)) * sort.dir;
    });
  }, [filtered, sort]);
  const onSort = (k: SortKey) => setSort((s) => (s.key === k ? { key: k, dir: (s.dir * -1) as 1 | -1 } : { key: k, dir: k === "ticker" || k === "name" || k === "subindustry" ? 1 : -1 }));

  const Th = ({ k, label, right, title }: { k: string; label: string; right?: boolean; title?: string }) => (
    <th className={`px-2 py-1.5 whitespace-nowrap cursor-pointer select-none hover:text-foreground ${right ? "text-right" : "text-left"}`} title={title}>
      <span className={`inline-flex items-center gap-0.5 ${right ? "justify-end" : ""}`}>
        <span onClick={() => onSort(k)} data-testid={`bbs-sort-${k}`}>{label}</span>
        {sort.key === k && (sort.dir === 1 ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
        {BBS_COLUMNS.some((c) => c.key === k) && <ColumnFilterButton cf={cf} columnKey={k} rows={withYours} />}
      </span>
    </th>
  );

  const openLens = (r: BBSlimRow) => {
    try { sessionStorage.setItem(BB_HANDOFF_KEY, JSON.stringify({ ticker: r.ticker, ...(ranWith ?? ui) })); } catch { /* blocked */ }
  };

  function exportCsv() {
    const head = ["ticker", "name", "subindustry", "date", "close", "pffo", "pctile", "bear", "mid", "bull", "down_pct", "up_pct", "skew", "bear_price", "bull_price", "spread_pct", "disagree", "anchors_used",
      ...ANCHOR_KEYS.flatMap((k) => [`${k}_bear`, `${k}_bull`, `${k}_used`]), "your_pffo", "your_move_pct"];
    const f = (v: number, d = 2) => (fin(v) ? v.toFixed(d) : "");
    const lines = sorted.map((r) => [r.ticker, `"${(r.name ?? "").replace(/"/g, "'")}"`, `"${r.subindustry}"`, r.date, f(r.close), f(r.m0), f(r.pct, 0), f(r.bear), f(r.mid), f(r.bull), f(r.down), f(r.up), f(r.skew), f(r.bearPrice), f(r.bullPrice), f(r.spread, 0), r.disagree ? 1 : 0, r.nOk,
      ...ANCHOR_KEYS.flatMap((k) => [f(r.a[k].bear), f(r.a[k].bull), r.a[k].ok ? 1 : 0]), f(r.yours ?? NaN), f(r.yoursMove ?? NaN)].join(","));
    const st = ranWith ?? ui;
    downloadCsv([`# bull/bear P/FFO ${st.period} | band ${st.band}/${100 - st.band} | horizon ${st.horizon}d | lookback ${st.lookback}d | peers ${st.peerLevel} | 10Y ${st.shock}`, head.join(","), ...lines].join("\n"), `bull_bear_pffo_${st.period}.csv`);
  }

  const counts = useMemo(() => ({ up: rows.filter((r) => fin(r.skew) && r.skew >= 1.5).length, down: rows.filter((r) => fin(r.skew) && r.skew <= 0.67).length, dis: rows.filter((r) => r.disagree).length }), [rows]);

  return (
    <div className="flex flex-col h-full min-h-0 font-mono text-xs" data-testid="bbs-tab">
      <div className="px-3 py-2 border-b border-border flex items-center flex-wrap gap-x-3 gap-y-1.5">
        <PagePresets storageKey="reit-viz:bullbear-screener:presets" label="Templates" testIdPrefix="bbs-presets"
          capture={() => ({ ...ui, showAnchors, colFilters: cf.filters })}
          apply={(c: any) => { setUi((p) => ({ ...p, ...readUiSettings(c) })); if (typeof c?.showAnchors === "boolean") setShowAnchors(c.showAnchors); if (c?.colFilters !== undefined) cf.setAll(c.colFilters); }}
          universe={() => subjects} />
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Multiple:</span><Seg testId="bbs-period" options={BB_PERIODS.map((p) => ({ k: p.key, label: p.key }))} value={ui.period} onChange={set("period")} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Band:</span><Seg testId="bbs-band" options={BANDS} value={ui.band} onChange={set("band")} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Horizon:</span><Seg testId="bbs-horizon" options={HORIZONS} value={ui.horizon} onChange={set("horizon")} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Lookback:</span><Seg testId="bbs-lookback" options={LOOKBACKS} value={ui.lookback} onChange={set("lookback")} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Peers:</span><Seg testId="bbs-peers" options={PEER_GROUP_KEYS.map((k) => ({ k, label: PEER_LABELS[k] }))} value={ui.peerLevel} onChange={set("peerLevel")} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">10Y move:</span><Seg testId="bbs-shock" options={SHOCKS} value={ui.shock} onChange={set("shock")} /></div>
        <Hinted id="bbs-anchors-toggle">
          <button onClick={() => setShowAnchors((v) => !v)} data-testid="bbs-anchors-toggle"
            className={`px-1.5 py-0.5 text-[10px] border rounded ${showAnchors ? "border-primary/60 bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}>Anchor columns {showAnchors ? "on" : "off"}</button>
        </Hinted>
        <HintExplainer id="bb-anchors" />
        <div className="flex-1" />
        {running ? (
          <Hinted id="bbs-cancel"><Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { cancelRef.current = true; setRunning(false); setProgress(""); }} data-testid="bbs-cancel"><X className="w-3 h-3 mr-1" />Cancel</Button></Hinted>
        ) : (
          <Hinted id="bbs-run"><Button size="sm" className="h-7 text-[11px]" onClick={run} disabled={!scope.loaded || subjects.length === 0} data-testid="bbs-run"><PlayIcon className="w-3 h-3 mr-1" />Run on {subjects.length}</Button></Hinted>
        )}
        <Hinted id="bbs-export"><Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={exportCsv} disabled={!rows.length} data-testid="bbs-export"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
      </div>
      <div className="px-3 py-1 flex items-center gap-3 text-[10px] text-muted-foreground border-b border-border/50 flex-wrap">
        {running && <span className="inline-flex items-center gap-1" data-testid="bbs-progress"><Loader2 className="w-3 h-3 animate-spin text-amber-400" />{progress || "Working…"}</span>}
        {!running && rows.length > 0 && <span data-testid="bbs-summary">
          {rows.length} names · <span className="text-emerald-400">{counts.up}</span> with Skew ≥ 1.5 · <span className="text-rose-400">{counts.down}</span> ≤ 0.67 · <span className="text-amber-400">{counts.dis}</span> where the anchors disagree
          {ranWith && <> · P/FFO {ranWith.period}, {ranWith.band}/{100 - ranWith.band}, {HORIZONS.find((h) => h.k === ranWith.horizon)?.label}</>}
          {skipped.length > 0 && <span title={skipped.join(", ")}> · {skipped.length} skipped (no positive P/FFO)</span>}
        </span>}
        {stale && !running && <span className="text-amber-400" data-testid="bbs-stale">settings changed since the last run — Run again to apply</span>}
        {err && <span className="text-rose-400" data-testid="bbs-error">{err}</span>}
        <span className="ml-auto">Multiple only: prices = multiple × today's consensus. Validated 2026-11-13: a 20/80 blend held 54% of 12-month outcomes (target 60%).</span>
      </div>
      {rows.length > 0 && <ColumnFilterBar cf={cf} shown={sorted.length} total={rows.length} className="px-3 py-1 border-b border-border bg-card/40" />}
      <div className="flex-1 min-h-0 overflow-auto">
        {rows.length === 0 && !running ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-sm gap-2" data-testid="bbs-empty">
            <Filter className="w-10 h-10 opacity-30" />
            <div>Pick a scope above, then <span className="text-foreground font-medium">Run</span>.</div>
            <div className="text-[10px] opacity-70 max-w-md text-center">Each name gets a bear and a bull P/FFO from four anchors — own history, peers, growth, rates — exactly as in the Workbench's Bull / Bear lens. Peers are drawn from the whole universe, so loading takes longer than the scope alone.</div>
          </div>
        ) : (
          <table className="w-full text-[11px]" data-testid="bbs-table">
            <thead className="sticky top-0 bg-card/95 backdrop-blur text-muted-foreground border-b border-border z-10">
              <tr>
                <Th k="ticker" label="Ticker" />
                <Th k="name" label="Name" />
                <Th k="subindustry" label="Sub-industry" />
                <Th k="m0" label="P/FFO" right />
                <Th k="pct" label="Pctile" right title="Where today's P/FFO sits in its own history (NTM basis, lookback window)" />
                <Th k="bear" label="Bear" right />
                <Th k="mid" label="Mid" right />
                <Th k="bull" label="Bull" right />
                <Th k="down" label="↓ Bear" right />
                <Th k="up" label="↑ Bull" right />
                <Th k="skew" label="Skew" right title="Upside to the bull case ÷ |downside to the bear case| (downside floored at 2%; all ↑ = the bear case is above today)" />
                <Th k="bearPrice" label="Bear $" right />
                <Th k="bullPrice" label="Bull $" right />
                <Th k="spread" label="Agree" right title="Spread of the anchors' mid multiples as % of today's — wide (> 25%) = the anchors disagree" />
                <Th k="nOk" label="Used" right title="Anchors in the blend (of 4)" />
                {showAnchors && ANCHOR_KEYS.map((k) => <th key={k} className="px-2 py-1.5 text-right whitespace-nowrap">{ANCHOR_LABELS[k]}</th>)}
                <Th k="yours" label="Yours" right title="Your P/FFO for this name (set in the Workbench lens)" />
                <Th k="yoursMove" label="Yours %" right />
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.ticker} className="border-b border-border/30 hover:bg-white/5" data-testid={`bbs-row-${r.ticker}`}>
                  <td className="px-2 py-1 font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Valuation Screener · Bull / Bear" testId={`bbs-open-charts-${r.ticker}`} className="ml-1.5" /></td>
                  <td className="px-2 py-1 text-foreground/70 truncate max-w-[170px]" title={r.name}>{r.name}</td>
                  <td className="px-2 py-1 text-foreground/60 truncate max-w-[150px]" title={`${r.subindustry} · peers: ${r.peers} at ${r.peerLevel}`}>{r.subindustry}</td>
                  <td className="px-2 py-1 text-right">{fx(r.m0)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fx(r.pct, 0)}</td>
                  <td className="px-2 py-1 text-right text-rose-300">{fx(r.bear)}</td>
                  <td className="px-2 py-1 text-right">{fx(r.mid)}</td>
                  <td className="px-2 py-1 text-right text-emerald-300">{fx(r.bull)}</td>
                  <td className="px-2 py-1 text-right text-rose-300">{fpct(r.down, 0)}</td>
                  <td className="px-2 py-1 text-right text-emerald-300">{fpct(r.up, 0)}</td>
                  <td className={`px-2 py-1 text-right font-semibold ${fin(r.skew) ? (r.skew >= 1.5 ? "text-emerald-300" : r.skew <= 0.67 ? "text-rose-300" : "") : "text-muted-foreground"}`} data-testid={`bbs-skew-${r.ticker}`} title={!fin(r.skew) && fin(r.down) && r.down >= 0 ? "The bear case is above today's multiple — no downside on this read" : undefined}>{!fin(r.skew) && fin(r.down) && r.down >= 0 ? <span className="text-emerald-300/80 font-normal">all ↑</span> : fx(r.skew, 2)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fusd(r.bearPrice)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fusd(r.bullPrice)}</td>
                  <td className={`px-2 py-1 text-right ${r.disagree ? "text-amber-400" : "text-foreground/60"}`}>{fin(r.spread) && r.nOk > 0 ? `${fx(r.spread, 0)}%` : "—"}</td>
                  <td className="px-2 py-1 text-right text-foreground/60">{r.nOk}</td>
                  {showAnchors && ANCHOR_KEYS.map((k) => <td key={k} className={`px-2 py-1 text-right whitespace-nowrap ${r.a[k].ok ? "" : "text-muted-foreground/60"}`}>{fin(r.a[k].bear) ? `${fx(r.a[k].bear)}–${fx(r.a[k].bull)}` : "—"}{r.a[k].ok ? "" : " ✗"}</td>)}
                  <td className="px-2 py-1 text-right text-sky-300">{fx(r.yours)}</td>
                  <td className="px-2 py-1 text-right text-sky-300">{fpct(r.yoursMove, 0)}</td>
                  <td className="px-2 py-1 text-right">
                    <a href="#/valuation-workbench" onClick={() => openLens(r)} data-testid={`bbs-open-${r.ticker}`} className="inline-flex items-center gap-0.5 text-[10px] text-amber-400 hover:text-amber-300" title="Open in the Workbench's Bull / Bear lens with these settings">lens <ExternalLink className="w-2.5 h-2.5" /></a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
