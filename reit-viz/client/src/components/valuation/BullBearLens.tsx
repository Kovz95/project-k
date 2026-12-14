// Valuation Workbench › Bull / Bear lens (docs/bull-bear-multiple-plan.md B1; layout and the
// All names view: docs/bull-bear-layout-plan.md).
// One name: a bear and a bull P/FFO from four anchors (own history, peer-relative,
// growth-justified, rates), the blend, the implied prices at today's consensus
// (multiple only — the estimate is held flat) and R/R = upside ÷ |downside|. The charts
// fill the page (bullBearCharts.tsx draws them at their box's size).
// All names: every name in the Workbench's scope in one table (BullBearAllNames.tsx).
// Data: lib/bullBearData (cached per session); compute: lib/bullBearMultiple (one row, main thread).
// The subject's own anchors (own, rates) arrive first; peer-based ones (peer,
// growth) once the peer group has loaded.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useAppContext } from "@/lib/appContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { useDataRev } from "@/lib/dataRefresh";
import { PEER_GROUP_KEYS, type PeerGroupKey } from "@/lib/classTaxonomy";
import { parseAttributionPair } from "@/lib/attribution";
import { BB_PERIODS, loadBullBearInput, loadBullBearInputs, loadTenYear, type BBPeriod } from "@/lib/bullBearData";
import { ANCHOR_KEYS, ANCHOR_LABELS, buildContext, bullBearAt, type AnchorKey, type BBRow, type BBSettings, type BBTickerInput, type RateSeries } from "@/lib/bullBearMultiple";
import { type TickerOption, TickerSearchSelect } from "@/components/TickerSearchSelect";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import "@/lib/hints/bullBear"; // registers the bb-* hint catalog
import { TARGETS_KEY, BANDS, HORIZONS, LOOKBACKS, PEER_LABELS, SHOCKS, BEAR_WIDENS, DEFAULT_UI, Seg, fin, fx, fpct, fusd, move, quantileOf, settingsFrom, readUiSettings, peerPool, type BBUiSettings } from "@/components/valuation/bullBearControls";
import { ChartBox, Distribution, FootballField, HistoryChart } from "@/components/valuation/bullBearCharts";
import { BullBearAllNames } from "@/components/valuation/BullBearAllNames";

type BBView = "one" | "all";
const VIEWS: { k: BBView; label: string }[] = [{ k: "one", label: "One name" }, { k: "all", label: "All names" }];

/** A card in the One name summary row. */
function Card({ title, children, sub, className = "", testId }: { title: ReactNode; children: ReactNode; sub?: ReactNode; className?: string; testId?: string }) {
  return (
    <div className={`border border-border rounded px-3 py-1.5 min-w-0 ${className}`} data-testid={testId}>
      <div className="text-[10px] text-muted-foreground truncate">{title}</div>
      <div className="text-base font-bold leading-tight">{children}</div>
      {sub !== undefined && <div className="text-[10px] text-muted-foreground truncate">{sub}</div>}
    </div>
  );
}

export interface BullBearLensProps {
  subject?: string;
  onSubjectChange?: (subject: string) => void;
  tickerOptions: TickerOption[];
  /** One-shot settings (screener row hand-off); the Workbench clears it after this render. */
  settingsRequest?: Partial<BBUiSettings> | null;
  /** The Workbench scope bar's names: the All names view's rows. */
  scopeTickers?: string[];
}

export function BullBearLens({ subject = "", onSubjectChange, tickerOptions, settingsRequest = null, scopeTickers = [] }: BullBearLensProps) {
  const { filteredTickersList } = useAppContext();
  const plain = !!subject && !parseAttributionPair(subject) && !subject.startsWith("BASKET:");
  const options = useMemo(() => tickerOptions.filter((o) => !o.ticker.startsWith("BASKET:") && !o.ticker.includes("/")), [tickerOptions]);
  const nameOf = useMemo(() => new Map(filteredTickersList.map((t: any) => [t.ticker as string, t.name as string | undefined])), [filteredTickersList]);

  // ── Settings (workspace-persisted) ──
  const [period, setPeriod] = useState<BBPeriod>("FY1");
  const [band, setBand] = useState<number>(20);
  const [horizon, setHorizon] = useState<number>(252);
  const [lookback, setLookback] = useState<number>(2520);
  const [peerLevel, setPeerLevel] = useState<PeerGroupKey>("subindustry");
  const [shock, setShock] = useState<"hist" | number>("hist");
  const [bearWiden, setBearWiden] = useState<number>(DEFAULT_UI.bearWiden);
  const [axis, setAxis] = useState<"mult" | "price">("mult");
  const [selected, setSelected] = useState<AnchorKey>("own");
  const [view, setView] = useState<BBView>("one");
  // The All names view stays mounted after its first visit, so switching back keeps its rows.
  const [allMounted, setAllMounted] = useState(false);
  useEffect(() => { if (view === "all") setAllMounted(true); }, [view]);
  const serialize = useCallback(() => ({ period, band, horizon, lookback, peerLevel, shock, bearWiden, axis, selected, view }), [period, band, horizon, lookback, peerLevel, shock, bearWiden, axis, selected, view]);
  const applyUi = useCallback((u: Partial<BBUiSettings>) => {
    if (u.period) setPeriod(u.period);
    if (u.band !== undefined) setBand(u.band);
    if (u.horizon !== undefined) setHorizon(u.horizon);
    if (u.lookback !== undefined) setLookback(u.lookback);
    if (u.peerLevel) setPeerLevel(u.peerLevel);
    if (u.shock !== undefined) setShock(u.shock);
    if (u.bearWiden !== undefined) setBearWiden(u.bearWiden);
  }, []);
  const restore = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    applyUi(readUiSettings(c));
    if (c.axis === "mult" || c.axis === "price") setAxis(c.axis);
    if ((ANCHOR_KEYS as string[]).includes(c.selected)) setSelected(c.selected);
    if (c.view === "one" || c.view === "all") setView(c.view);
  }, [applyUi]);
  useWorkspaceTab("valuation-bullbear", serialize, restore);
  // One-shot settings from the Valuation Screener's Bull / Bear tab (row → lens).
  // Declared after the workspace restore so it wins on that visit.
  // A hand-off names one ticker, so it opens the One name view.
  useEffect(() => { if (settingsRequest) { applyUi(settingsRequest); setView("one"); } }, [settingsRequest, applyUi]);
  const ui: BBUiSettings = useMemo(() => ({ period, band, horizon, lookback, peerLevel, shock, bearWiden }), [period, band, horizon, lookback, peerLevel, shock, bearWiden]);
  const openOne = useCallback((t: string) => { setView("one"); onSubjectChange?.(t); }, [onSubjectChange]);

  const settings: BBSettings = useMemo(() => settingsFrom({ band, horizon, lookback, peerLevel, shock, bearWiden }), [band, horizon, lookback, peerLevel, shock, bearWiden]);

  // ── Your multiple, per ticker + period (server prefs, per data mode) ──
  const [targets, setTargets] = useState<Record<string, number>>({});
  useEffect(() => { void loadServerPref<Record<string, number>>(TARGETS_KEY).then((v) => { if (v && typeof v === "object") setTargets(v); }); }, []);
  const tKey = `${subject}|${period}`;
  const target = fin(targets[tKey]) ? targets[tKey] : NaN;
  const [targetDraft, setTargetDraft] = useState("");
  useEffect(() => { setTargetDraft(fin(target) ? String(target) : ""); }, [tKey, target]);
  const commitTarget = (raw: string) => {
    const v = parseFloat(raw);
    setTargets((prev) => {
      const next = { ...prev };
      if (fin(v) && v > 0 && v < 500) next[tKey] = Math.round(v * 100) / 100; else delete next[tKey];
      saveServerPref(TARGETS_KEY, next);
      return next;
    });
  };

  // ── Data: subject first, then its peer group ──
  const [inputs, setInputs] = useState<BBTickerInput[]>([]);
  const [rates, setRates] = useState<RateSeries | null>(null);
  const [loadMsg, setLoadMsg] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const metas = useMemo(() => filteredTickersList.map((t: any) => ({ ticker: t.ticker, subindustry: t.subindustry, industry: t.industry, industryGroup: t.industryGroup, sector: t.sector })), [filteredTickersList]);
  const metasRef = useRef(metas); metasRef.current = metas;
  const dataRev = useDataRev(); // the nightly price update clears the session caches: reload
  useEffect(() => {
    if (!plain) { setInputs([]); return; }
    let cancelled = false;
    setLoadErr(""); setInputs([]);
    (async () => {
      setLoadMsg(`Loading ${subject}…`);
      const [me, r] = await Promise.all([loadBullBearInput(subject, period), loadTenYear()]);
      if (cancelled) return;
      setRates(r);
      if (!me) { setLoadErr(`${subject} has no positive P/FFO ${period} history — names without FFO (or with negative FFO) are left out.`); setLoadMsg(""); return; }
      setInputs([me]);
      // Peer pool (shared rule, bullBearControls.peerPool): the narrowest rung at or
      // above max(peer level, industry) with ≥ 12 names.
      const pool = peerPool([subject], metasRef.current, peerLevel).filter((t) => t !== subject);
      if (!pool.length) { setLoadMsg(""); return; }
      setLoadMsg(`Loading ${pool.length} peers… 0/${pool.length}`);
      const { inputs: peers } = await loadBullBearInputs(pool, period, (d, t) => { if (!cancelled) setLoadMsg(`Loading ${t} peers… ${d}/${t}`); });
      if (cancelled) return;
      setInputs([me, ...peers]);
      setLoadMsg("");
    })().catch((e) => { if (!cancelled) { setLoadErr(String(e?.message ?? e)); setLoadMsg(""); } });
    return () => { cancelled = true; };
  }, [subject, plain, period, peerLevel, dataRev]);

  // ── Compute whenever the inputs or settings change ──
  // One subject on the main thread: with lazy per-name prep the row costs a few
  // ms (the universe screener runs the same engine in workers/bullBear.worker.ts).
  const [row, setRow] = useState<BBRow | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!inputs.length || inputs[0].ticker !== subject) { setRow(null); return; }
    setBusy(true);
    const id = window.setTimeout(() => {
      try { setRow(bullBearAt(buildContext(inputs, metas, rates, settings, [subject]), subject)); }
      catch (e: any) { setLoadErr(String(e?.message ?? e)); }
      finally { setBusy(false); }
    }, 0);
    return () => window.clearTimeout(id);
  }, [inputs, rates, settings, metas, subject]);

  const me = inputs[0]?.ticker === subject ? inputs[0] : null;
  const peersPending = !!loadMsg && inputs.length === 1;

  const one = view === "one";
  const rrTone = (r: BBRow) => (fin(r.down) && r.down >= 0 ? "text-emerald-400" : fin(r.skew) ? (r.skew >= 1.5 ? "text-emerald-400" : r.skew <= 0.67 ? "text-rose-400" : "") : "");

  return (
    // Fills the Workbench body (flex-1, no max widths): One name scrolls as a page, All names
    // scrolls inside its table.
    <div className={`flex flex-col gap-2 p-3 flex-1 min-h-0 min-w-0 ${one ? "overflow-y-auto" : "overflow-hidden"}`} data-testid="bb-lens" data-view={view}>
      {/* Controls */}
      <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 flex-shrink-0">
        <Seg testId="bb-view" options={VIEWS} value={view} onChange={setView} />
        {one && <TickerSearchSelect options={options} value={plain ? subject : ""} valueLabel={plain ? `${subject}${nameOf.get(subject) ? " · " + nameOf.get(subject) : ""}` : "Pick a ticker"} onChange={(t) => onSubjectChange?.(t)} testId="bb-ticker" />}
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Multiple:</span><Seg testId="bb-period" options={BB_PERIODS.map((p) => ({ k: p.key, label: p.key }))} value={period} onChange={setPeriod} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Band:</span><Seg testId="bb-band" options={BANDS} value={band} onChange={setBand} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Horizon:</span><Seg testId="bb-horizon" options={HORIZONS} value={horizon} onChange={setHorizon} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Lookback:</span><Seg testId="bb-lookback" options={LOOKBACKS} value={lookback} onChange={setLookback} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Peers:</span><Seg testId="bb-peers" options={PEER_GROUP_KEYS.map((k) => ({ k, label: PEER_LABELS[k] }))} value={peerLevel} onChange={setPeerLevel} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">10Y move:</span><Seg testId="bb-shock" options={SHOCKS} value={shock} onChange={setShock} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Widen bear:</span><Seg testId="bb-bear-widen" options={BEAR_WIDENS} value={bearWiden as 1 | 1.25 | 1.5} onChange={setBearWiden} /></div>
        {one && <div className="flex items-center gap-1">
          <span className="text-[10px] text-muted-foreground">Your P/FFO:</span>
          <Hinted id="bb-target">
            <input value={targetDraft} onChange={(e) => setTargetDraft(e.target.value)} onBlur={(e) => commitTarget(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commitTarget((e.target as HTMLInputElement).value); }}
              placeholder="e.g. 18" inputMode="decimal" className="w-[56px] bg-transparent border border-border rounded px-1 py-0.5 text-[10px]" data-testid="bb-target" disabled={!plain} />
          </Hinted>
        </div>}
        {one && plain && <OpenInChartsButton ticker={subject} source="Valuation · Bull / Bear" testId="bb-open-charts" />}
        <HintExplainer id="bb-anchors" />
        {one && (loadMsg || busy) && <span className="text-[10px] text-muted-foreground flex items-center gap-1" data-testid="bb-loading"><Loader2 className="w-3 h-3 animate-spin" />{loadMsg || "Computing…"}</span>}
        {!one && <span className="text-[10px] text-muted-foreground" data-testid="bb-all-scope-note">Rows = the {scopeTickers.length} names in the scope bar above; peers come from the whole universe.</span>}
      </div>

      {one && !plain && <div className="text-xs text-muted-foreground p-4" data-testid="bb-single-only">Bull / Bear works on single names — pick a ticker (pairs and baskets have no P/FFO consensus of their own), or switch to All names.</div>}
      {one && loadErr && <div className="text-xs text-rose-400 px-1" data-testid="bb-error">{loadErr}</div>}

      {one && plain && row && me && <>
        {/* Summary: cards spread across the full width */}
        <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(190px,1fr))] flex-shrink-0" data-testid="bb-summary">
          <Card title={`P/FFO ${period} · ${row.date}`} sub={`own-history pctile ${fx(row.pct, 0)} · $${fusd(row.close)} · est ${fx(row.est, 2)}`}>
            <span data-testid="bb-m0">{fx(row.m0)}×</span>
          </Card>
          <Card title={<>Bear · Mid · Bull (blend of {row.nOk}){bearWiden !== 1 && fin(row.bearRaw) && row.bearRaw !== row.bear ? <span data-testid="bb-bear-widened"> · bear widened ×{bearWiden} from {fx(row.bearRaw)}</span> : null}</>}
            sub={`$${fusd(row.bearPrice)} · $${fusd(row.mid * row.est)} · $${fusd(row.bullPrice)}`}>
            <span data-testid="bb-blend"><span className="text-rose-400">{fx(row.bear)}</span> · {fx(row.mid)} · <span className="text-emerald-400">{fx(row.bull)}</span></span>
          </Card>
          <Card title="Downside / Upside" sub={`to mid ${fpct(row.toMid)}`}>
            <span className="text-rose-400" data-testid="bb-down">{fpct(row.down)}</span> / <span className="text-emerald-400" data-testid="bb-up">{fpct(row.up)}</span>
          </Card>
          <Card title={<span title="Upside to bull ÷ |downside to bear|, downside floored at 2%; all ↑ = the bear case is above today">R/R (up ÷ down)</span>}
            sub={<span data-testid="bb-agree">{row.disagree ? <span className="text-amber-400">anchors disagree (mids {fx(row.spread * 100, 0)}% apart)</span> : <>anchors agree ({fx(row.spread * 100, 0)}% apart)</>}</span>}>
            <span className={rrTone(row)} data-testid="bb-skew">{fin(row.down) && row.down >= 0 ? "all ↑" : fx(row.skew, 2)}</span>
          </Card>
          {fin(target) && <Card className="border-sky-400/50" testId="bb-yours" title={`Your ${fx(target)}×`}
            sub={fin(row.bear) && fin(row.bull) ? (target < row.bear ? "below the bear case" : target > row.bull ? "above the bull case" : "inside the blended range") : ""}>
            <span className="text-sky-400">${fusd(target * row.est)} ({fpct(move(row.m0, target))})</span>
          </Card>}
        </div>
        {peersPending && <div className="text-[10px] text-muted-foreground flex-shrink-0" data-testid="bb-peers-pending">Own-history and rates anchors shown; peer-relative and growth arrive when the peer group has loaded.</div>}

        {/* Charts fill the height below the summary. Wide screens: range by anchor and the
            distribution on the left, the P/FFO history down the right, the anchor table full
            width underneath. Below xl: one column of fixed heights, and the lens scrolls.
            No min-h override on the grid: its content-based minimum keeps the footnote clear. */}
        <div className="grid gap-3 grid-cols-1 xl:grid-cols-2 xl:grid-rows-[minmax(250px,1fr)_minmax(200px,0.8fr)_auto] flex-none xl:flex-1" data-testid="bb-charts">
          <section className="flex flex-col min-w-0 min-h-0 border border-border rounded p-2 gap-1 xl:col-start-1 xl:row-start-1" data-testid="bb-panel-field">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold whitespace-nowrap">Range by anchor</span>
              <Seg testId="bb-axis" options={[{ k: "mult", label: "P/FFO" }, { k: "price", label: "Price" }] as const} value={axis} onChange={setAxis} />
              <span className="text-[10px] text-muted-foreground truncate min-w-0" title="Click an anchor's bar for its outcome distribution.">bars = bear → bull ({band}th–{100 - band}th pct of each anchor's outcomes), tick = mid, amber = today; ✗ = not used in the blend. Click a row for its distribution.</span>
            </div>
            <ChartBox className="h-[300px] xl:h-auto xl:flex-1">{(w, h) => <FootballField row={row} target={target} axis={axis} selected={selected} onSelect={setSelected} width={w} height={h} />}</ChartBox>
          </section>

          <section className="flex flex-col min-w-0 min-h-0 border border-border rounded p-2 gap-1 xl:col-start-2 xl:row-start-1 xl:row-span-2" data-testid="bb-panel-history">
            <div className="text-[11px] font-semibold truncate">P/FFO {period} history <span className="text-[10px] font-normal text-muted-foreground">(shaded = blended bear → bull; grey lines = own-history p10 / p90, what Re-Rate's ↓Cheap / ↑Rich use)</span></div>
            <ChartBox className="h-[320px] xl:h-auto xl:flex-1">{(w, h) => <HistoryChart input={me} row={row} lookback={lookback} target={target} width={w} height={h} />}</ChartBox>
          </section>

          <section className="flex flex-col min-w-0 min-h-0 border border-border rounded p-2 gap-1 xl:col-start-1 xl:row-start-2" data-testid="bb-panel-dist">
            <div className="text-[11px] font-semibold truncate">{ANCHOR_LABELS[selected]} — outcome distribution <span className="text-[10px] font-normal text-muted-foreground">(red = below its bear case, green = above its bull case)</span></div>
            <ChartBox className="h-[220px] xl:h-auto xl:flex-1">{(w, h) => <Distribution row={row} k={selected} target={target} width={w} height={h} />}</ChartBox>
          </section>

          {/* Anchor table */}
          <section className="min-w-0 border border-border rounded p-2 overflow-x-auto xl:col-span-2 xl:row-start-3" data-testid="bb-panel-anchors">
            <table className="text-[11px] w-full" data-testid="bb-anchors">
              <thead><tr className="text-muted-foreground text-left">
                {([
                  ["anchor", "Anchor", "left", { does: "One of the four ways to a bear and a bull P/FFO (see the ? next to the toolbar)." }],
                  ["used", "In blend?", "left", { does: "✓ = this anchor is part of the blended range (the median of the ✓ anchors).", read: "✗ = computed but left out (growth that doesn't explain multiples, or a multiple that rose with rates)." }],
                  ["bear", `Bear P/FFO ${period}`, "right", { does: `This anchor's bear case: the ${band}th percentile of its outcomes for the multiple.`, read: "The anchor's own bear, before any blend-level bear widening." }],
                  ["mid", `Mid P/FFO ${period}`, "right", { does: "This anchor's median outcome for the multiple." }],
                  ["bull", `Bull P/FFO ${period}`, "right", { does: `This anchor's bull case: the ${100 - band}th percentile of its outcomes.` }],
                  ["bearPrice", "Bear price", "right", { does: "Bear P/FFO × today's consensus estimate (estimate held flat), in $." }],
                  ["bullPrice", "Bull price", "right", { does: "Bull P/FFO × today's consensus estimate (estimate held flat), in $." }],
                  ["move", "Down to bear / up to bull", "right", { does: "% price move from today's multiple to this anchor's bear (red) and bull (green)." }],
                  ...(fin(target) ? [["yours", "Your P/FFO percentile", "right", { does: "Share of this anchor's outcomes below your target multiple (0–100).", read: "Low = your multiple is near this anchor's bear end; high = near its bull end." }]] : []),
                  ["n", "Sample size", "right", { does: "Observations behind the anchor: past windows / days / peers / weeks, depending on the anchor.", read: "Small samples are noisy." }],
                  ["note", "What it says", "left", { does: "The anchor's own read, including which peer level or fit it used." }],
                ] as Array<[string, string, "left" | "right", { does: string; read?: string }]>).map(([k, label, align, hint]) => (
                  <th key={k} className={`${k === "anchor" ? "py-0.5 " : ""}${k === "note" ? "" : "pr-2 "}align-bottom font-normal ${align === "right" ? "text-right" : ""}`}>
                    <ColHead label={label} col={k} hint={hint} hintId={`bb-anchors-col-${k}`} align={align} />
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {ANCHOR_KEYS.map((k) => {
                  const a = row.anchors[k];
                  return (
                    <tr key={k} onClick={() => setSelected(k)} className={`border-t border-border/50 cursor-pointer align-top ${selected === k ? "bg-primary/10" : "hover:bg-muted/40"} ${a.ok ? "" : "text-muted-foreground"}`} data-testid={`bb-anchor-${k}`} data-ok={a.ok ? "true" : "false"}>
                      <td className="py-1 pr-2 font-semibold whitespace-nowrap">{ANCHOR_LABELS[k]}</td>
                      <td className="py-1 pr-2">{a.ok ? "✓" : "✗"}</td>
                      <td className="py-1 pr-2 text-right">{fx(a.bear)}</td><td className="py-1 pr-2 text-right">{fx(a.mid)}</td><td className="py-1 pr-2 text-right">{fx(a.bull)}</td>
                      <td className="py-1 pr-2 text-right">{fusd(a.bear * row.est)}</td><td className="py-1 pr-2 text-right">{fusd(a.bull * row.est)}</td>
                      <td className="py-1 pr-2 text-right whitespace-nowrap"><span className="text-rose-400">{fpct(move(row.m0, a.bear), 0)}</span> / <span className="text-emerald-400">{fpct(move(row.m0, a.bull), 0)}</span></td>
                      {fin(target) && <td className="py-1 pr-2 text-right" title="Share of this anchor's outcomes below your multiple">{fx(quantileOf(a.samples, target), 0)}th pct</td>}
                      <td className="py-1 pr-2 text-right">{a.n || "—"}</td>
                      <td className="py-1 text-muted-foreground min-w-[240px]">{a.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>

        <div className="text-[10px] text-muted-foreground flex-shrink-0" data-testid="bb-footnote">
          Multiple only: the consensus estimate is held at today's value, so a price = multiple × today's estimate. Own-history and rates ranges use the constant-maturity (NTM) P/FFO, which has no February roll step.
          Validated 2026-11-13 on prod (72 names, monthly 2013–2025): a 20/80 blend held 52.6% of 12-month outcomes (target 60%; 26.9% fell below the bear case), so the bear case is widened ×1.5 by default (fit ×1.49); with it the range held 59.7% (19.8% below / 20.5% above, on target). "Widen bear: Off" shows the raw blend. R/R (upside ÷ |downside|, "Up ÷ down" on the Valuation Screener) did not predict 12-month returns (IC −0.04, t −1.3): use it for framing, not timing.
        </div>
      </>}

      {allMounted && (
        <div className={one ? "hidden" : "flex flex-col flex-1 min-h-0"}>
          <BullBearAllNames active={!one} subjects={scopeTickers} universe={filteredTickersList as any[]} ui={ui} targets={targets} axis={axis} onOpen={openOne} />
        </div>
      )}
    </div>
  );
}
