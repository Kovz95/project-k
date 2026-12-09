// Valuation Screener › Bull / Bear tab (docs/bull-bear-multiple-plan.md B2): every name in
// the shared scope with its bear / mid / bull P/FFO (four anchors, median blend), implied
// prices at today's consensus (multiple only), downside / upside and Skew — sortable,
// filterable, CSV. A row opens the Workbench Bull / Bear lens with the same settings.
// Peers come from the whole workbook universe (not just the scope), so screening a
// sub-industry still compares each name with its full peer group.
// Data: lib/bullBearData (session-cached); compute: workers/bullBear.worker.ts, with a
// main-thread fallback (chunked) if the worker fails or stalls.
import { usePersistedSort } from "@/lib/useTableSort";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Download, ExternalLink, Filter, FlaskConical, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { P as PlayIcon } from "@/lib/play";
import { PagePresets } from "@/components/PagePresets";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { G, GH } from "@/lib/columns/glossary";
import { downloadCsv } from "@/components/valuation/AttributionLens";
import { loadServerPref } from "@/lib/serverPrefs";
import type { ScreenerScope } from "@/components/valuation/screenerScope";
import { BB_PERIODS, loadBullBearInputs, loadTenYear } from "@/lib/bullBearData";
import { ANCHOR_KEYS, ANCHOR_LABELS, buildContext, bullBearAt, type AnchorKey, type BBRow } from "@/lib/bullBearMultiple";
import { runBullBearRows, runBullBearValidation, type BBRunPayload } from "@/lib/bullBearRun";
import type { BBValidateResult, BBRvSummary } from "@/lib/bullBearValidate";
import type { CalibKey, CalibStat } from "@/lib/bullBearMultiple";
import { PEER_GROUP_KEYS } from "@/lib/classTaxonomy";
import { ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf } from "@/lib/valuationAsOf";
import {
  TARGETS_KEY, BANDS, HORIZONS, LOOKBACKS, PEER_LABELS, SHOCKS, BEAR_WIDENS, DEFAULT_UI, Seg, fin, fx, fpct, fusd, move,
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

// `label` is also the table header (docs/plain-english-headers-plan.md C11; "P/FFO now"
// gets the live FY1 / FY2 / LTM in the header). Hover text: BBS_HELP. Sort and filters
// persist by key.
export const BBS_COLUMNS: FilterColumn<BBSlimRow & { yours?: number; yoursMove?: number }>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "name", type: "text", label: "Name", get: (r) => r.name },
  { key: "subindustry", type: "cat", label: "Sub-industry", get: (r) => r.subindustry || null },
  { key: "m0", type: "num", label: "P/FFO now", get: (r) => r.m0 },
  { key: "pct", type: "num", label: "Richness vs own hist. (0–100)", get: (r) => r.pct },
  { key: "bear", type: "num", label: "Bear P/FFO", get: (r) => r.bear },
  { key: "mid", type: "num", label: "Mid P/FFO", get: (r) => r.mid },
  { key: "bull", type: "num", label: "Bull P/FFO", get: (r) => r.bull },
  { key: "down", type: "num", label: "Downside to bear (%)", get: (r) => r.down },
  { key: "up", type: "num", label: "Upside to bull (%)", get: (r) => r.up },
  { key: "skew", type: "num", label: G.upOverDown, get: (r) => r.skew },
  { key: "bearPrice", type: "num", label: "Bear price", get: (r) => r.bearPrice },
  { key: "bullPrice", type: "num", label: "Bull price", get: (r) => r.bullPrice },
  { key: "spread", type: "num", label: "Anchor spread (%)", get: (r) => r.spread },
  { key: "disagree", type: "bool", label: "Anchors disagree (spread > 25%)", get: (r) => r.disagree },
  { key: "nOk", type: "num", label: "Anchors used (of 4)", get: (r) => r.nOk },
  { key: "yours", type: "num", label: "Your P/FFO", get: (r) => r.yours },
  { key: "yoursMove", type: "num", label: "Move to your P/FFO (%)", get: (r) => r.yoursMove },
];

const BBS_HELP: Record<string, { does: string; read?: string; note?: string }> = {
  ticker: { does: "Ticker." },
  name: { does: "Company name." },
  subindustry: { does: "Sub-industry. Hover a cell for the peer count and the peer level actually used." },
  m0: { does: "Today's P/FFO on the period picked in the toolbar (FY1 / FY2 / LTM)." },
  pct: { ...GH.richness("own history (constant-maturity NTM P/FFO, over the lookback window)"), read: "100 = the most expensive it has been in that history, 0 = the cheapest." },
  bear: { does: "Blended bear case: the median of the used anchors' bear multiples.", read: "Widened by the Widen bear setting (×1.5 by default)." },
  mid: { does: "Blended mid: the median of the used anchors' mid multiples." },
  bull: { does: "Blended bull case: the median of the used anchors' bull multiples." },
  down: { does: "% price move from today's multiple to the blended bear (usually negative)." },
  up: { does: "% price move from today's multiple to the blended bull." },
  skew: {
    does: "Upside to bull ÷ |downside to bear|, with the downside floored at 2%.",
    read: "1.5 or more = green, 0.67 or less = red. \"all ↑\" = the bear case is above today's multiple.",
    note: "Did not predict 12-month returns (rank corr. −0.04, t −1.3, validated 2026-11-13): use it for framing, not timing.",
  },
  bearPrice: { does: "Blended bear P/FFO × today's consensus estimate (estimate held flat), in $." },
  bullPrice: { does: "Blended bull P/FFO × today's consensus estimate (estimate held flat), in $." },
  spread: { does: "How far apart the used anchors' mid multiples are, as % of today's multiple.", read: "Above 25% (amber) = the anchors disagree." },
  nOk: { does: "Anchors in the blend, out of 4 (own history, peer-relative, growth-justified, rates)." },
  yours: { does: "Your target P/FFO for this name and period (set in the Workbench Bull / Bear lens)." },
  yoursMove: { does: "% price move from today's multiple to your target P/FFO." },
};
const ANCHOR_RANGE_HEAD: Record<AnchorKey, string> = { own: "Own-history range", peer: "Peer range", growth: "Growth range", rates: "Rates range" };

type SortKey = string;

const pct1 = (n: number, d: number) => (d > 0 ? (n / d) * 100 : NaN);
const CALIB_LABELS: Record<CalibKey, string> = { ...ANCHOR_LABELS, blend: "Blend" } as Record<CalibKey, string>;

function CalibCells({ st, lo }: { st: CalibStat; lo: number }) {
  const inT = 100 - 2 * lo;
  const b = pct1(st.below, st.n), i = pct1(st.inside, st.n), a = pct1(st.above, st.n);
  const tone = (v: number, t: number) => (!fin(v) ? "" : Math.abs(v - t) <= 5 ? "text-emerald-300" : Math.abs(v - t) <= 10 ? "text-amber-300" : "text-rose-300");
  return <>
    <td className="px-2 text-right">{st.n}</td>
    <td className={`px-2 text-right ${tone(b, lo)}`}>{fx(b, 1)}%</td>
    <td className={`px-2 text-right font-semibold ${tone(i, inT)}`}>{fx(i, 1)}%</td>
    <td className={`px-2 text-right ${tone(a, lo)}`}>{fx(a, 1)}%</td>
  </>;
}

/** Calibration table headers (Observations / Below bear / Inside range / Above bull). */
function calibHeads(lo: number, idBase: string) {
  const inT = 100 - 2 * lo;
  const cols: Array<[string, string, { does: string; read?: string }]> = [
    ["n", "Observations", { does: "(name, rebalance date) samples with a realised outcome at the horizon." }],
    ["below", `Below bear (target ${lo}%)`, { does: "Share of realised re-rates that ended below the bear case.", read: `Should be about ${lo}%; green within 5 points of target, amber within 10.` }],
    ["inside", `Inside range (target ${inT}%)`, { does: "Share of realised re-rates that ended between the bear and bull cases.", read: `Should be about ${inT}%.` }],
    ["above", `Above bull (target ${lo}%)`, { does: "Share of realised re-rates that ended above the bull case.", read: `Should be about ${lo}%.` }],
  ];
  return cols.map(([k, label, hint]) => (
    <th key={k} className="px-2 text-right align-bottom"><ColHead label={label} col={k} hint={hint} hintId={`${idBase}-col-${k}`} align="right" /></th>
  ));
}

function RvTable({ name, rv, testId }: { name: string; rv: BBRvSummary | null; testId: string }) {
  if (!rv) return <div className="text-[10px] text-muted-foreground" data-testid={testId}>{name}: not enough history for the rank test.</div>;
  const hLast = rv.horizons[rv.horizons.length - 1];
  const q = rv.buckets.filter((b) => b.h === hLast).sort((x, y) => x.bucket - y.bucket);
  const sig = (t: number | null | undefined, m: number | null | undefined) => (t != null && m != null && Math.abs(t) >= 2 ? (m > 0 ? "text-emerald-300" : "text-rose-300") : "");
  return (
    <table className="text-[10px]" data-testid={testId}>
      <thead><tr className="text-muted-foreground"><th className="px-2 text-left">{name}</th>{rv.labels.map((l) => <th key={l} className="px-2 text-right">{l}</th>)}</tr></thead>
      <tbody>
        <tr><td className="px-2 text-muted-foreground"><Hinted id={`${testId}-row-ic`} hint={{ ...GH.rankCorr(), read: "Cell = mean (Newey–West t). |t| ≥ 2 is the bar." }} span><span>{G.rankCorr()} (mean, t)</span></Hinted></td>{rv.summaries.map((s) => <td key={s.h} className={`px-2 text-right ${sig(s.icT, s.icMean)}`}>{s.icMean == null ? "—" : `${s.icMean.toFixed(3)} (${s.icT == null ? "—" : s.icT.toFixed(1)})`}</td>)}</tr>
        <tr><td className="px-2 text-muted-foreground">{G.topMinusBottom()}</td>{rv.summaries.map((s) => <td key={s.h} className={`px-2 text-right ${sig(s.lsT, s.lsMean)}`}>{s.lsMean == null ? "—" : `${fpct(s.lsMean * 100, 1)} (t ${s.lsT == null ? "—" : s.lsT.toFixed(1)})`}</td>)}</tr>
        <tr><td className="px-2 text-muted-foreground">Rebalances won</td>{rv.summaries.map((s) => <td key={s.h} className="px-2 text-right">{s.lsHit == null ? "—" : `${(s.lsHit * 100).toFixed(0)}%`}</td>)}</tr>
        <tr><td className="px-2 text-muted-foreground">{rv.labels[rv.labels.length - 1]} by quintile (Q1 = best)</td><td className="px-2 text-right" colSpan={rv.labels.length}>{q.map((b) => `Q${b.bucket + 1} ${fpct(b.mean * 100, 1)}`).join(" · ")}</td></tr>
      </tbody>
    </table>
  );
}

function ValidatePanel({ val, withSettings, open, onToggle }: { val: BBValidateResult; withSettings: BBUiSettings | null; open: boolean; onToggle: () => void }) {
  const lo = Math.round(val.qLo * 100);
  const groups = Object.entries(val.byGroup).sort((a, b) => b[1].n - a[1].n).slice(0, 14);
  const blend = val.byKey.blend;
  const inside = pct1(blend.inside, blend.n);
  const hLabel = HORIZONS.find((h) => h.k === withSettings?.horizon)?.label ?? "";
  const s12 = val.skew?.summaries[val.skew.summaries.length - 1];
  const c12 = val.cheap?.summaries[val.cheap.summaries.length - 1];
  const sig = (t: number | null | undefined) => t != null && Math.abs(t) >= 2;
  const verdict = (() => {
    if (!s12 || s12.icMean == null) return "";
    const sk = sig(s12.icT) && s12.icMean > 0;
    const ch = !!c12 && c12.icMean != null && sig(c12.icT) && c12.icMean > 0;
    if (sk && (!ch || s12.icMean > (c12?.icMean ?? 0) + 0.02)) return "Up ÷ down ranked 12-month returns better than plain cheapness on this sample.";
    if (sk && ch) return "Up ÷ down ranked 12-month returns, but no better than plain cheapness: it is mostly a cheapness signal.";
    if (ch) return "Plain cheapness ranked 12-month returns; Up ÷ down did not add to it.";
    return "Neither Up ÷ down nor plain cheapness ranked 12-month returns reliably (|t| < 2): use the ranges for framing, not timing.";
  })();
  return (
    <div className="px-3 py-2 border-b border-border bg-card/30 text-[10px]" data-testid="bbs-validate">
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={onToggle} className="font-semibold text-[11px] inline-flex items-center gap-1" data-testid="bbs-validate-toggle">{open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}Validate</button>
        <span className="text-muted-foreground" data-testid="bbs-validate-headline">
          {val.first} → {val.last} · {val.dates} rebalance dates · ~{val.indep.toFixed(0)} independent obs. · blend held <b className="text-foreground">{fx(inside, 1)}%</b> inside its {lo}/{100 - lo} band (target {100 - 2 * lo}%)
          {(val.bearWiden ?? 1) !== 1 && <> · bear widened ×{val.bearWiden}</>}
          {val.fittedBearWiden != null && <span data-testid="bbs-validate-fitted"> · fitted bear widening <b className="text-foreground">×{val.fittedBearWiden.toFixed(2)}</b> (would have put {lo}% below the bear case)</span>}
          {withSettings && <> · P/FFO {withSettings.period}, {hLabel}</>}
        </span>
      </div>
      {open && <div className="flex flex-wrap gap-6 mt-2">
        <div>
          <div className="font-semibold mb-1">Calibration: where the realised {hLabel} re-rate landed</div>
          <table data-testid="bbs-validate-calib">
            <thead><tr className="text-muted-foreground"><th className="px-2 text-left">Anchor</th>{calibHeads(lo, "bbs-validate-calib")}</tr></thead>
            <tbody>{(["own", "peer", "growth", "rates", "blend"] as CalibKey[]).map((k) => <tr key={k} className={k === "blend" ? "border-t border-border font-semibold" : ""}><td className="px-2">{CALIB_LABELS[k]}</td><CalibCells st={val.byKey[k]} lo={lo} /></tr>)}</tbody>
          </table>
        </div>
        <div>
          <div className="font-semibold mb-1">Blend by sub-industry</div>
          <table data-testid="bbs-validate-groups">
            <thead><tr className="text-muted-foreground"><th className="px-2 text-left">Sub-industry</th>{calibHeads(lo, "bbs-validate-groups")}</tr></thead>
            <tbody>{groups.map(([g, st]) => <tr key={g}><td className="px-2 truncate max-w-[200px]" title={g}>{g}</td><CalibCells st={st} lo={lo} /></tr>)}</tbody>
          </table>
        </div>
        <div className="flex flex-col gap-2">
          <div className="font-semibold">Does Up ÷ down rank forward price returns?</div>
          <RvTable name="Up ÷ down (high = better)" rv={val.skew} testId="bbs-validate-skew" />
          <RvTable name="Control: cheap vs own history" rv={val.cheap} testId="bbs-validate-cheap" />
          <div className="text-muted-foreground max-w-[520px]" data-testid="bbs-validate-verdict">{verdict} Month-end rebalances, point-in-time (each date sees only data up to it); t-stats Newey-West. Price returns, no dividends.</div>
        </div>
      </div>}
    </div>
  );
}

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
  const [sort, setSort] = usePersistedSort<{ key: SortKey; dir: 1 | -1 }>("bullbear-screener", { key: "skew", dir: -1 });
  const cf = useColumnFilters(BBS_COLUMNS, { persistKey: "bullbear-screener" });

  // ── Results (persisted via useWorkspaceState, never usePersistedState) ──
  const [rows, setRows] = useState<BBSlimRow[]>([]);
  const [ranWith, setRanWith] = useState<BBUiSettings | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const cancelRef = useRef(false);
  // Last run's loaded inputs (the Validate pass reuses them, no reload).
  const lastRun = useRef<(BBRunPayload & { groups: Record<string, string> }) | null>(null);
  const [val, setVal] = useState<BBValidateResult | null>(null);
  const [valWith, setValWith] = useState<BBUiSettings | null>(null);
  const [valBusy, setValBusy] = useState(false);
  const [valMsg, setValMsg] = useState("");
  const [showVal, setShowVal] = useState(true);
  const valCancel = useRef<(() => void) | null>(null);
  useWorkspaceState("bullbear-screener",
    () => ({ rows: running ? [] : rows, ranWith, skipped, val, valWith }),
    (st: any) => {
      if (!st || typeof st !== "object") return;
      if (Array.isArray(st.rows)) setRows(st.rows.filter((r: any) => r && typeof r.ticker === "string").map(revive));
      if (st.ranWith) setRanWith({ ...DEFAULT_UI, ...readUiSettings(st.ranWith) });
      if (Array.isArray(st.skipped)) setSkipped(st.skipped.filter((t: any) => typeof t === "string"));
      if (st.val && typeof st.val === "object" && st.val.byKey) setVal(st.val);
      if (st.valWith) setValWith({ ...DEFAULT_UI, ...readUiSettings(st.valWith) });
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
      lastRun.current = { ...payload, groups: Object.fromEntries(allTickers.filter((t) => subj.includes(t.ticker)).map((t) => [t.ticker, t.subindustry || "-"])) };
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

  // Validate (B3): walk-forward calibration + Skew rank test, in the worker.
  async function validate() {
    const p = lastRun.current;
    if (!p || !ranWith) return;
    setValBusy(true); setValMsg("Starting…"); setShowVal(true);
    const job = runBullBearValidation(p, 21, (d, t, phase) => setValMsg(phase === "rank" ? `Ranking forward returns ${d}/${t}…` : `Walking forward ${d}/${t} rebalance dates…`));
    valCancel.current = job.cancel;
    try {
      const r = await job.promise;
      setVal(r); setValWith(ranWith); setValMsg("");
    } catch (e: any) {
      if (e?.message !== "cancelled") setValMsg(`Validation failed: ${e?.message ?? e}`);
    } finally {
      setValBusy(false); valCancel.current = null;
    }
  }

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

  // Header text = the BBS_COLUMNS label (same words as the filter chips) unless overridden.
  const Th = ({ k, label, right }: { k: string; label?: string; right?: boolean }) => (
    <th className={`px-2 py-1.5 cursor-pointer select-none hover:text-foreground align-bottom ${right ? "text-right" : "text-left"}`} data-col={k}>
      <span className={`inline-flex items-end gap-0.5 ${right ? "justify-end" : ""}`}>
        <Hinted id={`bbs-col-${k}`} hint={BBS_HELP[k]} span>
          <span onClick={() => onSort(k)} data-testid={`bbs-sort-${k}`} className="whitespace-normal max-w-[8rem] leading-tight">{label ?? BBS_COLUMNS.find((c) => c.key === k)?.label ?? k}</span>
        </Hinted>
        {sort.key === k && (sort.dir === 1 ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
        {BBS_COLUMNS.some((c) => c.key === k) && <ColumnFilterButton cf={cf} columnKey={k} rows={withYours} />}
      </span>
    </th>
  );

  const openLens = (r: BBSlimRow) => {
    try { sessionStorage.setItem(BB_HANDOFF_KEY, JSON.stringify({ ticker: r.ticker, ...(ranWith ?? ui) })); } catch { /* blocked */ }
  };

  const asOfData = useValuationAsOf();
  function exportCsv() {
    const asOfCols = asOfCsvCols(asOfData);
    const head = ["ticker", "name", "subindustry", "date", "close", "pffo", "pctile", "bear", "mid", "bull", "down_pct", "up_pct", "skew", "bear_price", "bull_price", "spread_pct", "disagree", "anchors_used",
      ...ANCHOR_KEYS.flatMap((k) => [`${k}_bear`, `${k}_bull`, `${k}_used`]), "your_pffo", "your_move_pct", ...asOfCols.headers];
    const f = (v: number, d = 2) => (fin(v) ? v.toFixed(d) : "");
    const lines = sorted.map((r) => [r.ticker, `"${(r.name ?? "").replace(/"/g, "'")}"`, `"${r.subindustry}"`, r.date, f(r.close), f(r.m0), f(r.pct, 0), f(r.bear), f(r.mid), f(r.bull), f(r.down), f(r.up), f(r.skew), f(r.bearPrice), f(r.bullPrice), f(r.spread, 0), r.disagree ? 1 : 0, r.nOk,
      ...ANCHOR_KEYS.flatMap((k) => [f(r.a[k].bear), f(r.a[k].bull), r.a[k].ok ? 1 : 0]), f(r.yours ?? NaN), f(r.yoursMove ?? NaN), ...asOfCols.row(r.ticker, r.date)].join(","));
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
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Widen bear:</span><Seg testId="bbs-bear-widen" options={BEAR_WIDENS} value={ui.bearWiden as 1 | 1.25 | 1.5} onChange={set("bearWiden")} /></div>
        <Hinted id="bbs-anchors-toggle">
          <button onClick={() => setShowAnchors((v) => !v)} data-testid="bbs-anchors-toggle"
            className={`px-1.5 py-0.5 text-[10px] border rounded ${showAnchors ? "border-primary/60 bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}>Anchor columns {showAnchors ? "on" : "off"}</button>
        </Hinted>
        <HintExplainer id="bb-anchors" />
        <ValuationAsOfChip tickers={subjects} testId="bbs-asof-chip" />
        <div className="flex-1" />
        {running ? (
          <Hinted id="bbs-cancel"><Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { cancelRef.current = true; setRunning(false); setProgress(""); }} data-testid="bbs-cancel"><X className="w-3 h-3 mr-1" />Cancel</Button></Hinted>
        ) : (
          <Hinted id="bbs-run"><Button size="sm" className="h-7 text-[11px]" onClick={run} disabled={!scope.loaded || subjects.length === 0} data-testid="bbs-run"><PlayIcon className="w-3 h-3 mr-1" />Run on {subjects.length}</Button></Hinted>
        )}
        {valBusy ? (
          <Hinted id="bbs-validate-cancel"><Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => { valCancel.current?.(); setValBusy(false); setValMsg(""); }} data-testid="bbs-validate-cancel"><X className="w-3 h-3 mr-1" />Stop validating</Button></Hinted>
        ) : (
          <Hinted id="bbs-validate-run"><Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={validate} disabled={running || !lastRun.current || !rows.length} data-testid="bbs-validate-run"><FlaskConical className="w-3 h-3 mr-1" />Validate</Button></Hinted>
        )}
        <Hinted id="bbs-export"><Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={exportCsv} disabled={!rows.length} data-testid="bbs-export"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
      </div>
      <div className="px-3 py-1 flex items-center gap-3 text-[10px] text-muted-foreground border-b border-border/50 flex-wrap">
        {running && <span className="inline-flex items-center gap-1" data-testid="bbs-progress"><Loader2 className="w-3 h-3 animate-spin text-amber-400" />{progress || "Working…"}</span>}
        {!running && rows.length > 0 && <span data-testid="bbs-summary">
          {rows.length} names · <span className="text-emerald-400">{counts.up}</span> with Up ÷ down ≥ 1.5 · <span className="text-rose-400">{counts.down}</span> ≤ 0.67 · <span className="text-amber-400">{counts.dis}</span> where the anchors disagree
          {ranWith && <> · P/FFO {ranWith.period}, {ranWith.band}/{100 - ranWith.band}, {HORIZONS.find((h) => h.k === ranWith.horizon)?.label}</>}
          {skipped.length > 0 && <span title={skipped.join(", ")}> · {skipped.length} skipped (no positive P/FFO)</span>}
        </span>}
        {stale && !running && <span className="text-amber-400" data-testid="bbs-stale">settings changed since the last run — Run again to apply</span>}
        {err && <span className="text-rose-400" data-testid="bbs-error">{err}</span>}
        <span className="ml-auto">Multiple only: prices = multiple × today's consensus. Validated 2026-11-13 on prod: a raw 20/80 blend held 52.6% of 12-month outcomes (target 60%), so the bear is widened ×1.5 by default (fit ×1.49 → 59.7% inside, on target); Up ÷ down did not rank returns (rank corr. −0.04, t −1.3).</span>
      </div>
      {(valBusy || valMsg) && <div className="px-3 py-1 text-[10px] text-muted-foreground border-b border-border/50 inline-flex items-center gap-1" data-testid="bbs-validate-progress">{valBusy && <Loader2 className="w-3 h-3 animate-spin text-amber-400" />}{valMsg}</div>}
      {val && <ValidatePanel val={val} withSettings={valWith} open={showVal} onToggle={() => setShowVal((v) => !v)} />}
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
            <thead className="sticky top-0 bg-card text-muted-foreground border-b border-border z-20 [&_th]:bg-card">
              <tr>
                <Th k="ticker" />
                <Th k="name" />
                <Th k="subindustry" />
                <Th k="m0" label={`P/FFO ${period}`} right />
                <Th k="pct" right />
                <Th k="bear" right />
                <Th k="mid" right />
                <Th k="bull" right />
                <Th k="down" right />
                <Th k="up" right />
                <Th k="skew" right />
                <Th k="bearPrice" right />
                <Th k="bullPrice" right />
                <Th k="spread" right />
                <Th k="nOk" right />
                {showAnchors && ANCHOR_KEYS.map((k) => (
                  <th key={k} className="px-2 py-1.5 text-right align-bottom">
                    <ColHead label={ANCHOR_RANGE_HEAD[k]} col={`anchor-${k}`} align="right" hintId={`bbs-col-anchor-${k}`}
                      hint={{ does: `The ${ANCHOR_LABELS[k]} anchor's bear – bull P/FFO.`, read: "✗ = computed but not in the blend." }} />
                  </th>
                ))}
                <Th k="yours" right />
                <Th k="yoursMove" right />
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.ticker} className="border-b border-border/30 hover:bg-ink/5" data-testid={`bbs-row-${r.ticker}`}>
                  <td className="px-2 py-1 font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="Valuation Screener · Bull / Bear" testId={`bbs-open-charts-${r.ticker}`} className="ml-1.5" /><ValuationRowMark ticker={r.ticker} /></td>
                  <td className="px-2 py-1 text-foreground/70 truncate max-w-[170px]" title={r.name}>{r.name}</td>
                  <td className="px-2 py-1 text-foreground dark:text-foreground/60 truncate max-w-[150px]" title={`${r.subindustry} · peers: ${r.peers} at ${r.peerLevel}`}>{r.subindustry}</td>
                  <td className="px-2 py-1 text-right">{fx(r.m0)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fx(r.pct, 0)}</td>
                  <td className="px-2 py-1 text-right text-rose-300">{fx(r.bear)}</td>
                  <td className="px-2 py-1 text-right">{fx(r.mid)}</td>
                  <td className="px-2 py-1 text-right text-emerald-300">{fx(r.bull)}</td>
                  <td className="px-2 py-1 text-right text-rose-300">{fpct(r.down, 0)}</td>
                  <td className="px-2 py-1 text-right text-emerald-300">{fpct(r.up, 0)}</td>
                  <td className={`px-2 py-1 text-right font-semibold ${fin(r.skew) ? (r.skew >= 1.5 ? "text-emerald-300" : r.skew <= 0.67 ? "text-rose-300" : "") : "text-muted-foreground"}`} data-testid={`bbs-skew-${r.ticker}`} title={fin(r.down) && r.down >= 0 ? "The bear case is above today's multiple — no downside on this read" : undefined}>{fin(r.down) && r.down >= 0 ? <span className="text-emerald-300 dark:text-emerald-300/80 font-normal">all ↑</span> : fx(r.skew, 2)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fusd(r.bearPrice)}</td>
                  <td className="px-2 py-1 text-right text-foreground/70">{fusd(r.bullPrice)}</td>
                  <td className={`px-2 py-1 text-right ${r.disagree ? "text-amber-400" : "text-foreground dark:text-foreground/60"}`}>{fin(r.spread) && r.nOk > 0 ? `${fx(r.spread, 0)}%` : "—"}</td>
                  <td className="px-2 py-1 text-right text-foreground dark:text-foreground/60">{r.nOk}</td>
                  {showAnchors && ANCHOR_KEYS.map((k) => <td key={k} className={`px-2 py-1 text-right whitespace-nowrap ${r.a[k].ok ? "" : "text-muted-foreground dark:text-muted-foreground/85"}`}>{fin(r.a[k].bear) ? `${fx(r.a[k].bear)}–${fx(r.a[k].bull)}` : "—"}{r.a[k].ok ? "" : " ✗"}</td>)}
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
