// Rank Matrix (docs/rank-matrix-plan.md): every ranking side by side. Stocks tab = the
// seven single-stock rankings as oriented percentiles + Agreement (equal-weight mean)
// + Split (best − worst); Pairs tab = the pair rankings. Kernels: lib/rankMatrix (pure),
// lib/rankMatrixRun (load once → each ranking's own worker).
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, Square, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { scopeTargets, scopeSymbol } from "@/lib/boundedRun";
import { usePersistedState } from "@/lib/persistedState";
import { RM_COLUMNS, buildMatrix, columnCorr, isSplit, type RMColKey, type RMColumn, type RMRow } from "@/lib/rankMatrix";
import { loadOhlc, colStrength, colLevel, colPca, colSeasonal, colAnalogs, colEarnings, colSignal, histSeasonal, histAnalogs, monthEndDates, type RMName, type RMOhlc } from "@/lib/rankMatrixRun";
import { validateMatrix, forwardByMonth, type RMHist, type RMValidate } from "@/lib/rankMatrixValidate";
import { PairMatrixTab } from "@/components/rankMatrix/PairMatrixTab";
import "@/lib/hints/rankMatrix";

const heat = (p: number) => `hsla(${(p / 100) * 130}, 70%, 42%, ${0.18 + Math.abs(p - 50) / 50 * 0.5})`;
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
type SortKey = RMColKey | "agreement" | "split" | "name";
const VAL_YEARS = 5, VAL_H = 21;
type ColState = { status: "idle" | "running" | "done" | "error"; done: number; total: number; error?: string };

export default function RankMatrix() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);
  const universeNarrowed = useMemo(() => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers), [allTickers, universeTickers]);
  const group = useGroupScope(universeNarrowed as ScopeRow[], "rmx");
  const basketScope = useBasketScope("reit-viz:basket-scope:rank-matrix");
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  const targets = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, basketScope.members, basketScope.inScope, basketExtras],
  );
  const rowBy = useMemo(() => { const m = new Map<string, ScopeRow>(); for (const r of [...group.pool, ...basketExtras]) m.set(scopeSymbol(r).toUpperCase(), r); return m; }, [group.pool, basketExtras]);
  const names = useMemo<RMName[]>(() => {
    const wb = new Set(allTickers.map((t) => t.ticker.toUpperCase()));
    return [...new Map(targets.map((t) => [t.ticker.toUpperCase(), t])).values()].map((t) => {
      const r = rowBy.get(t.ticker.toUpperCase());
      return { ticker: t.ticker, inWorkbook: wb.has(t.ticker.toUpperCase()), group: String((r as any)?.subindustry ?? (r as any)?.industry ?? "") };
    });
  }, [targets, rowBy, allTickers]);

  const [tab, setTab] = usePersistedState<"stocks" | "pairs">("reit-viz:rank-matrix:tab", "stocks");
  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="rmx-page">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-sm font-bold">Rank Matrix</h1>
        <span className="text-[11px] text-muted-foreground">Every ranking side by side — where a name ranks well on one and poorly on another.</span>
        <div className="flex gap-1 ml-auto">
          {(["stocks", "pairs"] as const).map((t) => (
            <Hinted key={t} id={`rmx-tab-${t}`}>
              <button type="button" onClick={() => setTab(t)} className={`px-2 py-0.5 rounded border text-[11px] ${tab === t ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:bg-accent"}`} data-testid={`rmx-tab-${t}`}>{t === "stocks" ? "Stocks" : "Pairs"}</button>
            </Hinted>
          ))}
        </div>
      </div>
      <div className="flex items-start gap-3 flex-wrap">
        <div className="flex-1 min-w-[360px] max-w-[720px]"><GroupScopeControl scope={group} dailySessions /></div>
        <div className="flex flex-col gap-1">
          <BasketScopeSelect scope={basketScope} className="h-6 w-[160px] text-[10px] font-mono" />
          <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
        </div>
      </div>
      {tab === "stocks" ? <StockMatrix names={names} /> : <PairMatrixTab names={names} />}
    </div>
  );
}

function StockMatrix({ names }: { names: RMName[] }) {
  const [cols, setCols] = useState<Partial<Record<RMColKey, RMColumn>>>({});
  const [state, setState] = useState<Partial<Record<RMColKey | "prices", ColState>>>({});
  const [ranKey, setRanKey] = useState("");
  const [running, setRunning] = useState(false);
  const [sort, setSort] = usePersistedState<{ k: SortKey; dir: 1 | -1 }>("reit-viz:rank-matrix:sort", { k: "agreement", dir: -1 });
  const [onlySplits, setOnlySplits] = usePersistedState("reit-viz:rank-matrix:only-splits", false);
  const [minHave, setMinHave] = usePersistedState("reit-viz:rank-matrix:min-have", 3);
  const [levelCounts, setLevelCounts] = usePersistedState("reit-viz:rank-matrix:level-counts", true);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [showCorr, setShowCorr] = useState(false);
  const cancel = useRef(false);
  // Validate (P2): prices and the month-end histories stay in memory only.
  const pxRef = useRef<Map<string, RMOhlc> | null>(null);
  const [extraHist, setExtraHist] = useState<Partial<Record<RMColKey, RMHist>>>({});
  const [valBusy, setValBusy] = useState("");
  const [valErr, setValErr] = useState("");
  const scopeKey = names.map((n) => n.ticker).join(",");

  const run = async () => {
    cancel.current = false; setRunning(true); setCols({}); setRanKey(scopeKey);
    const init: typeof state = { prices: { status: "running", done: 0, total: names.length } };
    for (const c of RM_COLUMNS) init[c.k] = { status: "running", done: 0, total: 0 };
    setState(init);
    const isCancelled = () => cancel.current;
    const prog = (k: RMColKey | "prices", done: number, total: number) => setState((s) => ({ ...s, [k]: { ...(s[k] ?? { status: "running" }), status: "running", done, total } }));
    const settle = (k: RMColKey, p: Promise<RMColumn>) => p.then((c) => { if (!cancel.current) { setCols((x) => ({ ...x, [k]: c })); setState((s) => ({ ...s, [k]: { ...(s[k] as ColState), status: "done" } })); } })
      .catch((e) => setState((s) => ({ ...s, [k]: { ...(s[k] as ColState), status: "error", error: String(e?.message ?? e) } })));
    // Earnings and Live signal have their own loaders — start them at once.
    const early = [settle("earnings", colEarnings(names, prog, isCancelled)), settle("signal", colSignal(names, prog, isCancelled))];
    setExtraHist({}); setValErr("");
    const px = await loadOhlc(names, prog, isCancelled);
    pxRef.current = px;
    setState((s) => ({ ...s, prices: { status: "done", done: px.size, total: names.length } }));
    const groupOf = new Map(names.map((n) => [n.ticker, n.group]));
    if (!cancel.current) await Promise.all([
      ...early,
      settle("strength", colStrength(px, prog, isCancelled)),
      settle("level", colLevel(px, prog, isCancelled)),
      settle("pca", colPca(px, prog, isCancelled)),
      settle("seasonal", colSeasonal(px, groupOf, prog, isCancelled)),
      settle("analogs", colAnalogs(px, prog, isCancelled)),
    ]);
    setRunning(false);
  };
  const stop = () => { cancel.current = true; setRunning(false); setValBusy(""); };

  const validate = async () => {
    const px = pxRef.current; if (!px) return;
    cancel.current = false; setValErr("");
    try {
      const asOfs = monthEndDates(px, VAL_YEARS);
      const groupOf = new Map(names.map((n) => [n.ticker, n.group]));
      const next: Partial<Record<RMColKey, RMHist>> = { ...extraHist };
      if (!next.seasonal) { setValBusy("seasonal history"); next.seasonal = await histSeasonal(px, groupOf, asOfs, () => {}); }
      if (!next.analogs && !cancel.current) {
        setValBusy("analog history");
        next.analogs = await histAnalogs(px, VAL_YEARS, (_k, d, t) => setValBusy(`analog history ${d}/${t} month-ends`), () => cancel.current);
      }
      if (!cancel.current) setExtraHist(next);
    } catch (e: any) { if (!cancel.current) setValErr(e?.message ?? "Validate failed"); }
    finally { setValBusy(""); }
  };

  const colList = useMemo(() => RM_COLUMNS.map((c) => cols[c.k]).filter((c): c is RMColumn => !!c), [cols]);
  const include = useMemo(() => RM_COLUMNS.filter((c) => c.k !== "level" || levelCounts).map((c) => c.k), [levelCounts]);
  const rows = useMemo(() => (colList.length ? buildMatrix(names.map((n) => n.ticker), colList, include, minHave) : []), [colList, names, include, minHave]);
  const shown = useMemo(() => {
    const v = rows.filter((r) => Object.keys(r.cells).length > 0 && (!onlySplits || isSplit(r)));
    const key = (r: RMRow): number | string | null => sort.k === "name" ? r.name : sort.k === "agreement" ? r.agreement : sort.k === "split" ? r.split?.gap ?? null : r.cells[sort.k]?.pct ?? null;
    return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, onlySplits, sort]);
  const stale = ranKey && ranKey !== scopeKey && !running;
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.short;
  const th = (k: SortKey, label: string, title: string) => (
    <th className="px-1.5 text-right whitespace-nowrap cursor-pointer select-none hover:text-foreground" title={title} onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : k === "name" ? 1 : -1 }))} data-testid={`rmx-sort-${k}`}>
      {label}{sort.k === k ? (sort.dir < 0 ? " ▼" : " ▲") : ""}
    </th>
  );
  const csv = () => {
    const head = ["ticker", "agreement", "columns", "split_gap", "split_best", "split_worst", ...RM_COLUMNS.flatMap((c) => [`${c.k}_rank`, `${c.k}_pct`, `${c.k}_reading`])];
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [r.name, f2(r.agreement, 1), r.have, f2(r.split?.gap, 1), r.split ? short(r.split.best) : "", r.split ? short(r.split.worst) : "", ...RM_COLUMNS.flatMap((c) => { const x = r.cells[c.k]; return x ? [x.rank, x.pct.toFixed(1), q(x.text)] : ["", "", ""]; })].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "rank_matrix.csv"; a.click();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        {running ? (
          <Hinted id="rmx-cancel"><Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={stop} data-testid="rmx-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="rmx-run"><Button size="sm" className="h-7 text-[11px] gap-1" disabled={names.length < 8} onClick={() => void run()} data-testid="rmx-run"><Play className="w-3 h-3" /> Rank {names.length.toLocaleString()} names on all 7</Button></Hinted>
        )}
        <Hinted id="rmx-min-have"><label className="flex items-center gap-1">Agreement needs ≥
          <select value={minHave} onChange={(e) => setMinHave(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="rmx-min-have">{[1, 2, 3, 4, 5].map((x) => <option key={x} value={x}>{x}</option>)}</select> rankings</label></Hinted>
        <Hinted id="rmx-level-counts"><label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={levelCounts} onChange={(e) => setLevelCounts(e.target.checked)} data-testid="rmx-level-counts" />Level proximity counts</label></Hinted>
        <Hinted id="rmx-only-splits"><label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={onlySplits} onChange={(e) => setOnlySplits(e.target.checked)} data-testid="rmx-only-splits" />Splits only (top 20% on one, bottom 20% on another)</label></Hinted>
        {colList.length >= 2 && <Hinted id="rmx-corr-toggle"><button type="button" className="underline" onClick={() => setShowCorr((v) => !v)} data-testid="rmx-corr-toggle">{showCorr ? "hide" : "show"} how the rankings agree</button></Hinted>}
        {rows.length > 0 && <Hinted id="rmx-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="rmx-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>}
      </div>
      {(running || colList.length > 0) && (
        <div className="flex items-center gap-1.5 flex-wrap text-[10px]" data-testid="rmx-status">
          {(["prices", ...RM_COLUMNS.map((c) => c.k)] as const).map((k) => {
            const s = state[k]; if (!s) return null;
            const label = k === "prices" ? "Prices" : short(k as RMColKey);
            return (
              <span key={k} className={`px-1.5 py-0.5 rounded border ${s.status === "done" ? "border-emerald-500/40 text-emerald-300" : s.status === "error" ? "border-rose-500/40 text-rose-300" : "border-border text-muted-foreground"}`} title={s.error ?? ""} data-testid={`rmx-status-${k}`}>
                {s.status === "running" && <Loader2 className="inline w-3 h-3 animate-spin mr-0.5" />}{label}{s.status === "running" && s.total ? ` ${s.done}/${s.total}` : ""}{s.status === "done" && k !== "prices" ? ` ${cols[k as RMColKey]?.cells.size ?? 0}` : ""}{s.status === "done" && k === "prices" ? ` ${s.done}/${s.total}` : ""}{s.status === "error" ? " failed" : ""}
              </span>
            );
          })}
        </div>
      )}
      {stale && <div className="text-[11px] text-muted-foreground">Scope changed — rank again.</div>}
      <div className="text-[10px] text-muted-foreground leading-snug">
        Each column is that ranking at its defaults, as a <b>percentile within the scope, higher = more bullish</b> (green top, red bottom). <b>Agreement</b> = the average percentile across the rankings a name has (equal weight). <b>Split</b> = its best minus its worst ranking. Each header shows that ranking's own walk-forward Validate t — greyed when |t| &lt; 2: <b>none of these is a proven edge on its own</b>, and averaging rankings without an edge doesn't create one.
      </div>
      {showCorr && colList.length >= 2 && <CorrStrip cols={colList} />}
      {colList.length === RM_COLUMNS.length && !running && (
        <ValidateBlock cols={cols} extra={extraHist} px={pxRef.current} include={include} minHave={minHave} busy={valBusy} err={valErr} onRun={() => void validate()} onCancel={stop} />
      )}
      {rows.length > 0 && (
        <div className="overflow-auto max-h-[70vh] border border-border/40 rounded">
          <table className="text-[11px] font-mono w-full" data-testid="rmx-table">
            <thead className="sticky top-0 bg-card text-muted-foreground text-[10px] z-10"><tr>
              <th className="px-1.5 text-left cursor-pointer" onClick={() => setSort((s) => ({ k: "name", dir: s.k === "name" ? (-s.dir as 1 | -1) : 1 }))} data-testid="rmx-sort-name">Name{sort.k === "name" ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</th>
              {th("agreement", "Agreement", "Average percentile across the rankings the name has (equal weight)")}
              {th("split", "Split", "Best ranking's percentile minus worst ranking's")}
              {RM_COLUMNS.map((c) => {
                const col = cols[c.k]; const t = col?.t;
                return (
                  <th key={c.k} className="px-1.5 text-right whitespace-nowrap cursor-pointer select-none hover:text-foreground" onClick={() => setSort((s) => ({ k: c.k, dir: s.k === c.k ? (-s.dir as 1 | -1) : -1 }))} title={`${c.label}: higher = ${c.orient}.\nValidate: ${t == null ? col?.tNote ?? "—" : `t ${t.toFixed(2)} (${col?.tNote})`}`} data-testid={`rmx-sort-${c.k}`}>
                    <div>{c.short}{!c.directional ? "*" : ""}{sort.k === c.k ? (sort.dir < 0 ? " ▼" : " ▲") : ""}</div>
                    <div className={`text-[9px] font-normal ${t != null && Math.abs(t) >= 2 ? "text-foreground font-semibold" : "opacity-60"}`} data-testid={`rmx-t-${c.k}`}>{t == null ? (col ? "t —" : "") : `t ${t.toFixed(2)}`}</div>
                  </th>
                );
              })}
              <th />
            </tr></thead>
            <tbody>
              {shown.map((r) => (
                <MatrixRow key={r.name} r={r} open={openRow === r.name} onToggle={() => setOpenRow((o) => (o === r.name ? null : r.name))} short={short} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <div className="text-[10px] text-muted-foreground">{shown.length} of {rows.length} names shown · * Level proximity isn't a bullish/bearish call — "closer to support" ranks higher; untick "Level proximity counts" to keep it out of Agreement and Split.</div>}
    </div>
  );
}

function MatrixRow({ r, open, onToggle, short }: { r: RMRow; open: boolean; onToggle: () => void; short: (k: RMColKey) => string }) {
  return (
    <>
      <tr className="border-t border-border/30 hover:bg-accent/20 cursor-pointer" onClick={onToggle} data-testid={`rmx-row-${r.name}`}>
        <td className="px-1.5 font-bold whitespace-nowrap">{open ? <ChevronDown className="inline w-3 h-3" /> : <ChevronRight className="inline w-3 h-3" />} {r.name}</td>
        <td className="px-1.5 text-right font-semibold" style={r.agreement != null ? { background: heat(r.agreement) } : undefined}>{r.agreement == null ? "—" : <>{r.agreement.toFixed(0)}<span className="text-[9px] text-muted-foreground"> · {r.have}</span></>}</td>
        <td className="px-1.5 text-right whitespace-nowrap" title={r.split ? `best: ${short(r.split.best)} ${r.cells[r.split.best]!.pct.toFixed(0)} · worst: ${short(r.split.worst)} ${r.cells[r.split.worst]!.pct.toFixed(0)}` : ""}>
          {r.split ? <>{r.split.gap.toFixed(0)} <span className="text-[9px] text-muted-foreground">{short(r.split.best)}↑ {short(r.split.worst)}↓</span></> : "—"}
        </td>
        {RM_COLUMNS.map((c) => {
          const x = r.cells[c.k];
          return <td key={c.k} className="px-1.5 text-right whitespace-nowrap" style={x ? { background: heat(x.pct) } : undefined} title={x ? x.text : "no reading"} data-testid={`rmx-cell-${r.name}-${c.k}`}>{x ? <>#{x.rank} <span className="text-[9px] opacity-80">· {x.pct.toFixed(0)}</span></> : <span className="opacity-30">—</span>}</td>;
        })}
        <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={r.name} source="Rank Matrix" testId={`rmx-chart-${r.name}`} /></td>
      </tr>
      {open && (
        <tr className="bg-muted/20" data-testid={`rmx-card-${r.name}`}><td colSpan={RM_COLUMNS.length + 4} className="px-3 py-2">
          <div className="space-y-1">
            {RM_COLUMNS.map((c) => {
              const x = r.cells[c.k];
              return (
                <div key={c.k} className="flex items-center gap-2 text-[11px]">
                  <span className="w-36 text-muted-foreground">{c.label}</span>
                  <div className="w-48 h-2.5 bg-muted rounded overflow-hidden">{x && <div className="h-full" style={{ width: `${Math.max(2, x.pct)}%`, background: heat(x.pct).replace(/[\d.]+\)$/, "0.9)") }} />}</div>
                  <span className="w-20 font-mono">{x ? `#${x.rank} · ${x.pct.toFixed(0)}` : "—"}</span>
                  <span className="text-muted-foreground truncate">{x ? x.text : "no reading (no data, no live signal, or not enough history)"}</span>
                </div>
              );
            })}
          </div>
        </td></tr>
      )}
    </>
  );
}

function CorrStrip({ cols }: { cols: RMColumn[] }) {
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.short;
  return (
    <div className="border border-border/40 rounded p-2" data-testid="rmx-corr">
      <div className="text-[10px] text-muted-foreground mb-1">How much the rankings agree today — Spearman ρ between two columns over the names both have. Near 0 = independent views (the ones worth combining); high = they say the same thing.</div>
      <table className="text-[10px] font-mono">
        <thead><tr><th />{cols.map((c) => <th key={c.k} className="px-1.5 text-right text-muted-foreground">{short(c.k)}</th>)}</tr></thead>
        <tbody>{cols.map((a) => (
          <tr key={a.k}><td className="pr-2 text-muted-foreground">{short(a.k)}</td>{cols.map((b) => {
            if (a.k === b.k) return <td key={b.k} className="px-1.5 text-right opacity-30">—</td>;
            const { rho, n } = columnCorr(a, b);
            return <td key={b.k} className="px-1.5 text-right" style={rho != null ? { background: `hsla(${rho > 0 ? 200 : 20}, 70%, 45%, ${Math.min(0.7, Math.abs(rho))})` } : undefined} title={`${n} names in both`}>{rho == null ? "—" : rho.toFixed(2)}</td>;
          })}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ValidateBlock({ cols, extra, px, include, minHave, busy, err, onRun, onCancel }: {
  cols: Partial<Record<RMColKey, RMColumn>>; extra: Partial<Record<RMColKey, RMHist>>; px: Map<string, RMOhlc> | null;
  include: RMColKey[]; minHave: number; busy: string; err: string; onRun: () => void; onCancel: () => void;
}) {
  const hists = useMemo(() => {
    const h: Partial<Record<RMColKey, RMHist>> = {};
    for (const c of RM_COLUMNS) { const x = extra[c.k] ?? cols[c.k]?.hist; if (x) h[c.k] = x; }
    return h;
  }, [cols, extra]);
  const ready = RM_COLUMNS.every((c) => hists[c.k]);
  const val = useMemo<RMValidate | null>(() => {
    if (!ready || !px) return null;
    const yms = [...(hists.strength?.keys() ?? [])].sort();
    const since = yms.length ? yms[Math.max(0, yms.length - VAL_YEARS * 12)] : "0000-00";
    const fwd = forwardByMonth(px, VAL_H, since);
    return validateMatrix(hists, fwd, VAL_H, include, minHave);
  }, [ready, hists, px, include, minHave]);
  const short = (k: RMColKey) => RM_COLUMNS.find((c) => c.k === k)!.short;
  const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
  const best = val ? [...val.columns].filter((c) => c.ic.t != null).sort((a, b) => Math.abs(b.ic.t!) - Math.abs(a.ic.t!))[0] : null;
  const a = val?.agreement;
  const verdict = !val || !a || a.ic.t == null ? "" :
    a.ic.t >= 2 ? `Agreement predicted the next ${VAL_H} days: IC t ${a.ic.t.toFixed(2)}, top-minus-bottom third ${pct(a.tmb.mean)} a month (t ${f2(a.tmb.t)}).${best && Math.abs(best.ic.t!) > a.ic.t ? ` But ${short(best.k)} alone did better (t ${best.ic.t!.toFixed(2)}).` : " Better than any single ranking on the same months."}`
    : a.ic.t <= -2 ? `Agreement predicted the WRONG way (IC t ${a.ic.t.toFixed(2)}): names most rankings liked went on to lag.`
    : `Agreement didn't predict the next ${VAL_H} days (IC t ${a.ic.t.toFixed(2)}, top-minus-bottom third ${pct(a.tmb.mean)}, t ${f2(a.tmb.t)}). Combining rankings that lack an edge didn't create one.`;
  const row = (label: string, s: { mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number }, kind: "ic" | "ret", what: string, id: string, bold = false) => (
    <tr key={id} className={`border-t border-border/40 ${bold ? "font-semibold" : ""}`} data-testid={`rmx-val-${id}`}>
      <td className="pr-3 py-0.5">{label}</td>
      <td className="pr-2 text-right font-mono">{kind === "ic" ? f2(s.mean, 3) : pct(s.mean)}</td>
      <td className={`pr-2 text-right font-mono ${Math.abs(s.t ?? 0) >= 2 ? "font-bold" : ""}`}>{f2(s.t)}</td>
      <td className="pr-2 text-right font-mono">{s.hit == null ? "—" : `${s.hit.toFixed(0)}%`}</td>
      <td className="pr-2 text-right font-mono">{s.months}</td>
      <td className="text-[10px] text-muted-foreground">{what}</td>
    </tr>
  );
  return (
    <div className="border border-border/40 rounded p-2 space-y-1" data-testid="rmx-validate">
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <span className="font-semibold text-foreground text-[11px]">Validate Agreement and Split</span>
        <span>— at each month-end over {VAL_YEARS}y, all seven rankings rebuilt from data up to that date only (each ranking's own point-in-time history), percentiles within that month's names, Agreement and Split exactly as above; outcome = each name's next {VAL_H}-day return. t is Newey-West on the monthly series.</span>
        {!ready && !busy && <Hinted id="rmx-val-run"><Button size="sm" className="h-6 text-[10px] gap-1" onClick={onRun} data-testid="rmx-val-run"><Play className="w-3 h-3" /> Validate (builds the Seasonal and Analogs histories)</Button></Hinted>}
        {busy && <span className="inline-flex items-center gap-1" data-testid="rmx-val-busy"><Loader2 className="w-3 h-3 animate-spin" /> {busy} <button type="button" className="underline" onClick={onCancel}>cancel</button></span>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {val && (
        <>
          <div className="text-[11px]" data-testid="rmx-val-verdict"><b>{verdict}</b></div>
          <table className="text-[11px]" data-testid="rmx-val-table">
            <thead className="text-muted-foreground"><tr><th className="text-left pr-3">Test</th><th className="text-right pr-2">Mean</th><th className="text-right pr-2">t</th><th className="text-right pr-2">Months +</th><th className="text-right pr-2">Months</th><th className="text-left">What it asks</th></tr></thead>
            <tbody>
              {row("Agreement (IC)", a!.ic, "ic", "do names most rankings like go on to do better?", "agree-ic", true)}
              {row("Agreement top − bottom ⅓", a!.tmb, "ret", `mean ${VAL_H}-day return, top third by Agreement minus bottom third`, "agree-tmb", true)}
              {row("… among consensus names", val.consensusIc, "ic", "Agreement IC where the rankings agree with each other (Split below that month's median)", "consensus")}
              {row("… among contested names", val.contestedIc, "ic", "Agreement IC where the rankings disagree (Split above the median)", "contested")}
              {row("Most − least contested ⅓", val.splitSpread, "ret", "do names the rankings disagree on behave differently?", "split")}
              {val.columns.map((c) => row(`${RM_COLUMNS.find((x) => x.k === c.k)!.label} alone (IC)`, c.ic, "ic", `the same test on that ranking alone${include.includes(c.k) ? "" : " (not in Agreement)"}`, `col-${c.k}`))}
            </tbody>
          </table>
          <div className="text-[10px] text-muted-foreground">{val.decisions.toLocaleString()} scored name-months over {val.months} month-ends. Nine tests here plus the settings above: one |t| ≥ 2 among them can be luck.</div>
        </>
      )}
    </div>
  );
}
