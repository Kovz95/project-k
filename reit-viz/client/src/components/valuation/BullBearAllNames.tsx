// Valuation Workbench › Bull / Bear › All names (docs/bull-bear-layout-plan.md §2.2): every name in
// the Workbench's scope in one table: today's P/FFO, the blended bear / mid / bull (multiples and
// prices), the moves to each, R/R (upside ÷ |downside|) and a range bar per row on one shared %
// axis. A row opens its football field and P/FFO history inline; Expand all opens every row.
// Same engine, settings and peers as the One name view, so a row matches that name's view.
// Runs by itself when shown and again when the scope or a setting changes (loads are cached for
// the session, so a change is a ~1 s recompute in the worker).
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { ScrollTable, STICKY_HEAD, HEAD_CELL, STICKY_COL, STICKY_CORNER } from "@/components/ScrollTable";
import { ValuationRowMark } from "@/components/ValuationAsOf";
import { GH } from "@/lib/columns/glossary";
import { usePersistedSort } from "@/lib/useTableSort";
import { useDataRev } from "@/lib/dataRefresh";
import { quantile } from "@/lib/valuationContext";
import { asOfCsvCols, useValuationAsOf } from "@/lib/valuationAsOf";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import { ANCHOR_KEYS, ANCHOR_LABELS, type BBRow, type BBTickerInput } from "@/lib/bullBearMultiple";
import { HORIZONS, fin, fx, fpct, fusd, move, type BBUiSettings } from "@/components/valuation/bullBearControls";
import { runBullBearUniverse } from "@/components/valuation/bullBearUniverse";
import { ChartBox, FootballField, HistoryChart, RangeBar } from "@/components/valuation/bullBearCharts";

export interface BBUniverseName { ticker: string; name?: string; subindustry?: string; industry?: string; industryGroup?: string; sector?: string }

interface AllRow {
  t: string; name: string; sub: string; r: BBRow;
  midPrice: number; yours: number; yoursMove: number;
}

type Hint = { does: string; read?: string; note?: string };
/** `group`: the section header the column sits under (its own label is then short). */
type Group = "mult" | "move" | "price";
interface Col { k: string; label: string; right?: boolean; group?: Group; get?: (x: AllRow) => number | string | null; hint: Hint }

const RR_HINT: Hint = {
  does: "Upside to the bull case ÷ |downside to the bear case|, with the downside floored at 2% (called Up ÷ down on the Valuation Screener).",
  read: "1.5 or more = green, 0.67 or less = red. \"all ↑\" = the bear case is above today's multiple; below 0 = even the bull case is under today's price.",
  note: "Did not predict 12-month returns (rank corr. −0.04, t −1.3, validated 2026-11-13): use it for framing, not timing.",
};

const GROUPS: Record<Group, { label: (period: string) => string; hint: Hint }> = {
  mult: { label: (p) => `Blended P/FFO ${p}`, hint: { does: "The blended bear / mid / bull multiples: the median of the used anchors' bear, mid and bull.", read: "The bear is widened by the Widen bear setting (×1.5 by default)." } },
  move: { label: () => "Price move to it (%)", hint: { does: "% price move from today's multiple to the blended bear, mid and bull (estimate held flat)." } },
  price: { label: () => "Implied price ($)", hint: { does: "The blended bear / mid / bull P/FFO × today's consensus estimate (estimate held flat)." } },
};

function columns(period: string): Col[] {
  return [
    { k: "ticker", label: "Ticker", get: (x) => x.t, hint: { does: "Ticker. Click the row to open its charts; Open = the One name view." } },
    { k: "name", label: "Name", get: (x) => x.name, hint: { does: "Company name." } },
    { k: "sub", label: "Sub-industry", get: (x) => x.sub || null, hint: { does: "Sub-industry. Hover a cell for the peer count and the peer level actually used." } },
    { k: "close", label: "Price ($)", right: true, get: (x) => x.r.close, hint: { does: "Last close." } },
    {
      k: "est", label: period === "LTM" ? "FFO LTM ($)" : `FFO ${period} est ($)`, right: true, get: (x) => x.r.est,
      hint: {
        does: `${period === "LTM" ? "FFO per share over the last twelve months" : `Consensus FFO per share for ${period === "FY1" ? "this" : "next"} fiscal year`}: the denominator of P/FFO ${period}. Price ÷ P/FFO now.`,
        read: "Held flat: every implied price is a P/FFO × this number, so the bear and bull moves are re-rating only.",
        note: "Estimates stay at the workbook's date between uploads (the mark next to the ticker shows it). From a company's Q4 report until the next upload, FY1 is the next year's estimate.",
      },
    },
    { k: "m0", label: `P/FFO ${period} now`, right: true, get: (x) => x.r.m0, hint: { does: `Today's P/FFO on the ${period} basis.` } },
    { k: "pct", label: "Richness (0–100)", right: true, get: (x) => x.r.pct, hint: { ...GH.richness("own history (constant-maturity NTM P/FFO, over the lookback window)"), read: "100 = the most expensive it has been in that history, 0 = the cheapest." } },
    { k: "range", label: "Range: bear → bull (% move)", hint: { does: "The price move to the blended bear case (red) and bull case (green), on one scale shared by every row. Black tick = mid, amber line = today, dashed blue = your P/FFO.", read: "A long green part and a short red part = more room up than down. ◂ / ▸ = the bar runs past the axis." } },
    { k: "rr", label: "R/R (up ÷ down)", right: true, get: (x) => x.r.skew, hint: RR_HINT },
    { k: "bear", label: "Bear", right: true, group: "mult", get: (x) => x.r.bear, hint: { does: "Blended bear P/FFO: the median of the used anchors' bear multiples, widened by the Widen bear setting." } },
    { k: "mid", label: "Mid", right: true, group: "mult", get: (x) => x.r.mid, hint: { does: "Blended mid P/FFO: the median of the used anchors' mid multiples." } },
    { k: "bull", label: "Bull", right: true, group: "mult", get: (x) => x.r.bull, hint: { does: "Blended bull P/FFO: the median of the used anchors' bull multiples." } },
    { k: "down", label: "Bear", right: true, group: "move", get: (x) => x.r.down, hint: { does: "% price move from today's multiple to the blended bear case (usually negative)." } },
    { k: "toMid", label: "Mid", right: true, group: "move", get: (x) => x.r.toMid, hint: { does: "% price move from today's multiple to the blended mid." } },
    { k: "up", label: "Bull", right: true, group: "move", get: (x) => x.r.up, hint: { does: "% price move from today's multiple to the blended bull case." } },
    { k: "bearPrice", label: "Bear", right: true, group: "price", get: (x) => x.r.bearPrice, hint: { does: "Bear P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "midPrice", label: "Mid", right: true, group: "price", get: (x) => x.midPrice, hint: { does: "Mid P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "bullPrice", label: "Bull", right: true, group: "price", get: (x) => x.r.bullPrice, hint: { does: "Bull P/FFO × today's consensus estimate (estimate held flat)." } },
    { k: "spread", label: "Anchor spread (%)", right: true, get: (x) => (x.r.nOk > 0 ? x.r.spread * 100 : NaN), hint: { does: "How far apart the used anchors' mid multiples are, as % of today's multiple. Hover a cell for how many of the 4 anchors are in the blend.", read: "Above 25% (amber) = the anchors disagree: read the range with care." } },
    { k: "yours", label: "Your P/FFO", right: true, get: (x) => x.yours, hint: { does: "Your own P/FFO for this name and basis (set in the One name view), and the price move to it." } },
  ];
}

const TEXT_KEYS = new Set(["ticker", "name", "sub"]);

export function BullBearAllNames({ active, subjects, universe, ui, targets, axis, onOpen }: {
  /** Visible: runs only while shown. */
  active: boolean;
  /** The Workbench scope's names (rows). */
  subjects: string[];
  /** The whole universe (names, classes; the peers come from it). */
  universe: BBUniverseName[];
  ui: BBUiSettings;
  targets: Record<string, number>;
  axis: "mult" | "price";
  onOpen: (ticker: string) => void;
}) {
  const [rows, setRows] = useState<BBRow[]>([]);
  const [inputs, setInputs] = useState<Map<string, BBTickerInput>>(new Map());
  const [skipped, setSkipped] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const [ranKey, setRanKey] = useState("");
  const [ranWith, setRanWith] = useState<BBUiSettings | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [sort, setSort] = usePersistedSort<{ key: string; dir: 1 | -1 }>("bullbear-all", { key: "rr", dir: -1 });
  const genRef = useRef(0);
  const dataRev = useDataRev(); // the nightly price update: the session caches clear, so run again

  // ── Run (auto): scope + settings + data revision ──
  const key = useMemo(() => JSON.stringify({ s: [...subjects].sort(), ui, dataRev }), [subjects, ui, dataRev]);
  const latest = useRef({ subjects, universe, ui });
  latest.current = { subjects, universe, ui };
  useEffect(() => {
    if (!active || key === ranKey) return;
    if (!subjects.length) { setRows([]); setRanKey(key); return; }
    const gen = ++genRef.current;
    const id = window.setTimeout(async () => {
      const { subjects: subj, universe: all, ui: st } = latest.current;
      const live = () => gen === genRef.current;
      setRunning(true); setErr(""); setProgress("");
      try {
        const res = await runBullBearUniverse({ subjects: subj, all, ui: st, onProgress: (m) => { if (live()) setProgress(m); }, cancelled: () => !live() });
        if (!res || !live()) return;
        setRows(res.rows); setInputs(res.inputs); setSkipped(res.skipped); setRanWith(st); setRanKey(key);
      } catch (e: any) {
        if (live()) { setErr(String(e?.message ?? e)); setRanKey(key); }
      } finally {
        if (live()) { setRunning(false); setProgress(""); }
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [active, key, ranKey, subjects.length]);

  // ── Table ──
  const period = ranWith?.period ?? ui.period;
  const nameOf = useMemo(() => new Map(universe.map((u) => [u.ticker, u])), [universe]);
  // "Your P/FFO" only when you have set one for a name in the table (saves width for the range bar).
  const anyYours = useMemo(() => rows.some((r) => fin(targets[`${r.ticker}|${period}`])), [rows, targets, period]);
  const cols = useMemo(() => columns(period).filter((c) => c.k !== "yours" || anyYours), [period, anyYours]);
  const all: AllRow[] = useMemo(() => rows.map((r) => {
    const u = nameOf.get(r.ticker);
    const y = targets[`${r.ticker}|${period}`];
    return { t: r.ticker, name: u?.name ?? r.ticker, sub: u?.subindustry ?? "", r, midPrice: fin(r.mid) ? r.mid * r.est : NaN, yours: fin(y) ? y : NaN, yoursMove: fin(y) ? move(r.m0, y) : NaN };
  }), [rows, nameOf, targets, period]);
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.k === sort.key) ?? cols.find((c) => c.k === "rr")!;
    const get = col.get ?? (() => null);
    return [...all].sort((a, b) => {
      const va = get(a), vb = get(b);
      const na = va === null || va === undefined || (typeof va === "number" && !Number.isFinite(va));
      const nb = vb === null || vb === undefined || (typeof vb === "number" && !Number.isFinite(vb));
      if (na || nb) return na === nb ? 0 : na ? 1 : -1; // blanks last either way
      if (typeof va === "string" || typeof vb === "string") return String(va).localeCompare(String(vb)) * sort.dir;
      return ((va as number) - (vb as number)) * sort.dir;
    });
  }, [all, cols, sort]);
  const onSort = (k: string) => setSort((s) => (s.key === k ? { key: k, dir: (s.dir * -1) as 1 | -1 } : { key: k, dir: TEXT_KEYS.has(k) ? 1 : -1 }));

  // One % axis for every row's range bar: robust ends (3rd / 97th percentile), rounded to 5%.
  const [axLo, axHi] = useMemo(() => {
    const d = rows.map((r) => r.down).filter(fin).sort((a, b) => a - b);
    const u = rows.map((r) => r.up).filter(fin).sort((a, b) => a - b);
    const lo = d.length ? Math.min(-5, quantile(d, 0.03)) : -20;
    const hi = u.length ? Math.max(5, quantile(u, 0.97)) : 20;
    return [Math.floor(lo / 5) * 5, Math.ceil(hi / 5) * 5];
  }, [rows]);
  const pcAx = (v: number) => ((v - axLo) / (axHi - axLo || 1)) * 100;

  const counts = useMemo(() => {
    const rr = rows.map((r) => r.skew).filter(fin).sort((a, b) => a - b);
    return { up: rr.filter((v) => v >= 1.5).length, down: rr.filter((v) => v <= 0.67).length, dis: rows.filter((r) => r.disagree).length, med: rr.length ? quantile(rr, 0.5) : NaN };
  }, [rows]);

  const allOpen = sorted.length > 0 && sorted.every((x) => expanded.has(x.t));
  const toggle = (t: string) => setExpanded((p) => { const n = new Set(p); if (n.has(t)) n.delete(t); else n.add(t); return n; });

  const asOfData = useValuationAsOf();
  function exportCsv() {
    const asOfCols = asOfCsvCols(asOfData);
    const st = ranWith ?? ui;
    const f = (v: number, d = 2) => (fin(v) ? v.toFixed(d) : "");
    const head = ["ticker", "name", "subindustry", "date", "close", "ffo_est", "pffo", "pctile", "bear", "mid", "bull", "bear_price", "mid_price", "bull_price", "down_pct", "to_mid_pct", "up_pct", "rr", "spread_pct", "disagree", "anchors_used",
      ...ANCHOR_KEYS.flatMap((k) => [`${k}_bear`, `${k}_mid`, `${k}_bull`, `${k}_used`]), "your_pffo", "your_move_pct", ...asOfCols.headers];
    const lines = sorted.map((x) => {
      const r = x.r;
      return [x.t, `"${x.name.replace(/"/g, "'")}"`, `"${x.sub}"`, r.date, f(r.close), f(r.est, 4), f(r.m0), f(r.pct, 0), f(r.bear), f(r.mid), f(r.bull), f(r.bearPrice), f(x.midPrice), f(r.bullPrice), f(r.down), f(r.toMid), f(r.up), f(r.skew), f(r.spread * 100, 0), r.disagree ? 1 : 0, r.nOk,
        ...ANCHOR_KEYS.flatMap((k) => [f(r.anchors[k].bear), f(r.anchors[k].mid), f(r.anchors[k].bull), r.anchors[k].ok ? 1 : 0]), f(x.yours), f(x.yoursMove), ...asOfCols.row(x.t, r.date)].join(",");
    });
    downloadCsv([`# bull/bear all names, P/FFO ${st.period} | band ${st.band}/${100 - st.band} | horizon ${st.horizon}d | lookback ${st.lookback}d | peers ${st.peerLevel} | 10Y ${st.shock} | widen bear x${st.bearWiden}`, head.join(","), ...lines].join("\n"), `bull_bear_all_${st.period}.csv`);
  }

  const nCols = cols.length + 1;
  const stale = !running && ranKey !== key && rows.length > 0;

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-1.5" data-testid="bb-all">
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <Hinted id="bb-all-expand-all">
          <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={!sorted.length} data-testid="bb-all-expand-all"
            onClick={() => setExpanded(allOpen ? new Set() : new Set(sorted.map((x) => x.t)))}>
            {allOpen ? <ChevronDown className="w-3 h-3 mr-1" /> : <ChevronRight className="w-3 h-3 mr-1" />}{allOpen ? "Collapse all" : "Expand all"}
          </Button>
        </Hinted>
        <Hinted id="bb-all-csv">
          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={exportCsv} disabled={!rows.length} data-testid="bb-all-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>
        </Hinted>
        <Hinted id="bb-all-refresh">
          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setRanKey("")} disabled={running || !subjects.length} data-testid="bb-all-refresh"><RefreshCw className="w-3 h-3 mr-1" />Run again</Button>
        </Hinted>
        {running && <span className="inline-flex items-center gap-1" data-testid="bb-all-progress"><Loader2 className="w-3 h-3 animate-spin text-amber-400" />{progress || "Working…"}</span>}
        {!running && rows.length > 0 && <span data-testid="bb-all-summary">
          {rows.length} names in the scope · <span className="text-emerald-400">{counts.up}</span> with R/R ≥ 1.5 · <span className="text-rose-400">{counts.down}</span> ≤ 0.67 · median {fx(counts.med, 2)} · <span className="text-amber-400">{counts.dis}</span> where the anchors disagree
          {ranWith && <> · P/FFO {ranWith.period}, {ranWith.band}/{100 - ranWith.band}, {HORIZONS.find((h) => h.k === ranWith.horizon)?.label}{ranWith.bearWiden !== 1 ? `, bear ×${ranWith.bearWiden}` : ""}</>}
          {skipped.length > 0 && <span title={skipped.join(", ")}> · {skipped.length} skipped (no positive P/FFO)</span>}
        </span>}
        {stale && <span className="text-amber-400">updating…</span>}
        {!subjects.length && <span data-testid="bb-all-empty-scope">No names in the scope bar above.</span>}
        {err && <span className="text-rose-400" data-testid="bb-all-error">{err}</span>}
      </div>

      <ScrollTable fill testId="bb-all-scroll" className="border border-border rounded">
        <table className="w-full text-[11px]" data-testid="bb-all-table">
          {/* Two header rows: Bear / Mid / Bull sit under their section (Blended P/FFO, Price move,
              Implied price), every other column spans both rows. Columns other than the range bar
              shrink to their content (w-px), so the bar takes the spare width and the table fits. */}
          <thead className={`${STICKY_HEAD} text-muted-foreground`}>
            <tr>
              {cols.map((c, i) => {
                if (c.group) {
                  if (cols[i - 1]?.group === c.group) return null;
                  const g = GROUPS[c.group];
                  return (
                    <th key={`g-${c.group}`} colSpan={cols.filter((x) => x.group === c.group).length} className={`px-1.5 pt-1.5 pb-0.5 text-center font-normal border-b border-border/60 ${HEAD_CELL}`}>
                      <ColHead label={g.label(period)} col={`grp-${c.group}`} hint={g.hint} hintId={`bb-all-grp-${c.group}`} align="center" wrap={false} />
                    </th>
                  );
                }
                return (
                  <th key={c.k} rowSpan={2} className={`px-1.5 py-1.5 align-bottom font-normal border-b border-border ${HEAD_CELL} ${c.right ? "text-right" : "text-left"} ${c.k === "ticker" ? STICKY_CORNER : ""} ${c.k === "range" ? "min-w-[220px]" : "w-px"}`}>
                    {c.k === "range" ? (
                      <div className="flex flex-col gap-0.5">
                        <ColHead label={c.label} col={c.k} hint={c.hint} hintId={`bb-all-col-${c.k}`} wrap={false} />
                        <div className="relative h-3 text-[9px]" data-testid="bb-all-axis">
                          <span className="absolute left-0">{axLo}%</span>
                          {axLo < 0 && axHi > 0 && <span className="absolute -translate-x-1/2 text-amber-400" style={{ left: `${pcAx(0)}%` }}>0</span>}
                          <span className="absolute right-0">+{axHi}%</span>
                        </div>
                      </div>
                    ) : (
                      <ColHead label={c.label} col={c.k} hint={c.hint} hintId={`bb-all-col-${c.k}`} align={c.right ? "right" : "left"}
                        active={sort.key === c.k} dir={sort.dir === 1 ? "asc" : "desc"} onSort={() => onSort(c.k)} />
                    )}
                  </th>
                );
              })}
              <th rowSpan={2} className={`px-1.5 py-1.5 w-px border-b border-border ${HEAD_CELL}`} />
            </tr>
            <tr>
              {cols.filter((c) => c.group).map((c) => (
                <th key={c.k} className={`px-1.5 pb-1.5 pt-0.5 align-bottom font-normal w-px text-right border-b border-border ${HEAD_CELL}`}>
                  <ColHead label={c.label} col={c.k} hint={c.hint} hintId={`bb-all-col-${c.k}`} align="right" wrap={false}
                    active={sort.key === c.k} dir={sort.dir === 1 ? "asc" : "desc"} onSort={() => onSort(c.k)} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((x) => {
              const r = x.r;
              const open = expanded.has(x.t);
              const allUp = fin(r.down) && r.down >= 0;
              const cell = (c: Col) => {
                const td = "px-1.5 py-1 whitespace-nowrap";
                switch (c.k) {
                  case "ticker": return (
                    <td key={c.k} className={`${td} font-semibold ${STICKY_COL}`}>
                      {open ? <ChevronDown className="inline w-3 h-3 mr-0.5 -mt-0.5" /> : <ChevronRight className="inline w-3 h-3 mr-0.5 -mt-0.5 text-muted-foreground" />}{x.t}<ValuationRowMark ticker={x.t} />
                    </td>);
                  case "name": return <td key={c.k} className={`${td} text-foreground/70`} title={x.name}><div className="truncate max-w-[150px]">{x.name}</div></td>;
                  case "sub": return <td key={c.k} className={`${td} text-foreground/70`} title={`${x.sub} · peers: ${r.peers.length} at ${r.peerLevel}`}><div className="truncate max-w-[120px]">{x.sub}</div></td>;
                  case "close": return <td key={c.k} className={`${td} text-right`}>{fusd(r.close)}</td>;
                  case "est": return <td key={c.k} className={`${td} text-right text-foreground/80`} data-testid={`bb-all-est-${x.t}`}>{fusd(r.est)}</td>;
                  case "m0": return <td key={c.k} className={`${td} text-right`}>{fx(r.m0)}</td>;
                  case "pct": return <td key={c.k} className={`${td} text-right text-foreground/70`}>{fx(r.pct, 0)}</td>;
                  case "range": return <td key={c.k} className="px-1.5 py-1"><RangeBar down={r.down} toMid={r.toMid} up={r.up} yours={x.yoursMove} lo={axLo} hi={axHi} testId={`bb-all-range-${x.t}`} /></td>;
                  case "rr": return (
                    <td key={c.k} className={`${td} text-right font-semibold ${allUp ? "" : fin(r.skew) ? (r.skew >= 1.5 ? "text-emerald-300" : r.skew <= 0.67 ? "text-rose-300" : "") : "text-muted-foreground"}`} data-testid={`bb-all-rr-${x.t}`}
                      title={allUp ? "The bear case is above today's multiple: no downside on this read" : undefined}>
                      {allUp ? <span className="text-emerald-300 font-normal">all ↑</span> : fx(r.skew, 2)}
                    </td>);
                  case "bear": return <td key={c.k} className={`${td} text-right text-rose-300`}>{fx(r.bear)}</td>;
                  case "mid": return <td key={c.k} className={`${td} text-right`}>{fx(r.mid)}</td>;
                  case "bull": return <td key={c.k} className={`${td} text-right text-emerald-300`}>{fx(r.bull)}</td>;
                  case "down": return <td key={c.k} className={`${td} text-right text-rose-300`}>{fpct(r.down, 0)}</td>;
                  case "toMid": return <td key={c.k} className={`${td} text-right`}>{fpct(r.toMid, 0)}</td>;
                  case "up": return <td key={c.k} className={`${td} text-right text-emerald-300`}>{fpct(r.up, 0)}</td>;
                  case "bearPrice": return <td key={c.k} className={`${td} text-right text-foreground/70`}>{fusd(r.bearPrice)}</td>;
                  case "midPrice": return <td key={c.k} className={`${td} text-right text-foreground/70`}>{fusd(x.midPrice)}</td>;
                  case "bullPrice": return <td key={c.k} className={`${td} text-right text-foreground/70`}>{fusd(r.bullPrice)}</td>;
                  case "spread": return <td key={c.k} className={`${td} text-right ${r.disagree ? "text-amber-400" : "text-foreground/70"}`} title={`${r.nOk} of 4 anchors in the blend`}>{r.nOk > 0 ? `${fx(r.spread * 100, 0)}%` : "—"}</td>;
                  case "yours": return <td key={c.k} className={`${td} text-right text-sky-300`}>{fin(x.yours) ? <>{fx(x.yours)} <span className="text-[10px]">({fpct(x.yoursMove, 0)})</span></> : ""}</td>;
                  default: return <td key={c.k} />;
                }
              };
              return (
                <Fragment key={x.t}>
                  <tr className={`border-b border-border/30 cursor-pointer ${open ? "bg-primary/10" : "hover:bg-ink/5"}`} onClick={() => toggle(x.t)} data-testid={`bb-all-row-${x.t}`} data-open={open ? "true" : undefined}>
                    {cols.map(cell)}
                    <td className="px-1.5 py-1 text-right">
                      <Hinted id="bb-all-open">
                        <button onClick={(e) => { e.stopPropagation(); onOpen(x.t); }} data-testid={`bb-all-open-${x.t}`} className="text-[10px] text-amber-400 hover:text-amber-300 underline-offset-2 hover:underline">Open</button>
                      </Hinted>
                    </td>
                  </tr>
                  {open && (
                    <tr className="border-b border-border/50 bg-muted/10" data-testid={`bb-all-detail-${x.t}`}>
                      <td colSpan={nCols} className="px-3 py-2">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground mb-0.5"><span className="text-foreground font-semibold">{x.t}: range by anchor</span> · bars = bear → bull, tick = mid, amber = today, ✗ = not in the blend</div>
                            <ChartBox className="h-[210px]">{(w, h) => <FootballField row={r} target={x.yours} axis={axis} width={w} height={h} compact />}</ChartBox>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground mb-0.5"><span className="text-foreground font-semibold">P/FFO {period} history</span> · shaded = blended bear → bull, grey = own-history p10 / p90</div>
                            <ChartBox className="h-[210px]">{(w, h) => { const inp = inputs.get(x.t); return inp ? <HistoryChart input={inp} row={r} lookback={(ranWith ?? ui).lookback} target={x.yours} width={w} height={h} /> : null; }}</ChartBox>
                          </div>
                        </div>
                        <div className="mt-1.5 grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-0.5 text-[10px] text-muted-foreground">
                          {ANCHOR_KEYS.map((k) => {
                            const a = r.anchors[k];
                            return <div key={k} className="min-w-0"><span className={a.ok ? "text-foreground" : ""}>{ANCHOR_LABELS[k]} {a.ok ? "✓" : "✗"}</span> {fin(a.bear) ? `${fx(a.bear)}–${fx(a.bull)}×` : ""} · {a.note}</div>;
                          })}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!sorted.length && (
              <tr><td colSpan={nCols} className="px-3 py-8 text-center text-muted-foreground" data-testid="bb-all-placeholder">
                {running ? "Loading every name's P/FFO and its peers (the first time takes a little while; after that a change takes about a second)…" : subjects.length ? "No rows yet." : "No names in the scope."}
              </td></tr>
            )}
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}
