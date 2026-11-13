// Valuation Workbench › Bull / Bear lens (docs/bull-bear-multiple-plan.md B1).
// One ticker: a bear and a bull P/FFO from four anchors (own history, peer-relative,
// growth-justified, rates), the blend, the implied prices at today's consensus
// (multiple only — the estimate is held flat) and Skew = upside ÷ |downside|.
// Data: lib/bullBearData (cached per session); compute: lib/bullBearMultiple (one row, main thread).
// The subject's own anchors (own, rates) arrive first; peer-based ones (peer,
// growth) once the peer group has loaded.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAppContext } from "@/lib/appContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { PEER_GROUP_KEYS, type PeerGroupKey } from "@/lib/classTaxonomy";
import { parseAttributionPair } from "@/lib/attribution";
import { BB_PERIODS, loadBullBearInput, loadBullBearInputs, loadTenYear, type BBPeriod } from "@/lib/bullBearData";
import { ANCHOR_KEYS, ANCHOR_LABELS, DEFAULT_BB_SETTINGS, buildContext, bullBearAt, type AnchorKey, type BBRow, type BBSettings, type BBTickerInput, type RateSeries } from "@/lib/bullBearMultiple";
import { type TickerOption, TickerSearchSelect } from "@/components/TickerSearchSelect";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/bullBear"; // registers the bb-* hint catalog

const TARGETS_KEY = "reit-viz:bullbear:targets";

const BANDS = [{ k: 10, label: "10/90" }, { k: 20, label: "20/80" }, { k: 25, label: "25/75" }] as const;
const HORIZONS = [{ k: 63, label: "3M" }, { k: 126, label: "6M" }, { k: 252, label: "12M" }] as const;
const LOOKBACKS = [{ k: 1260, label: "5Y" }, { k: 2520, label: "10Y" }, { k: 100000, label: "Max" }] as const;
const PEER_LABELS: Record<PeerGroupKey, string> = { subindustry: "Sub-ind.", industry: "Industry", industryGroup: "Ind. group", sector: "Sector" };
const SHOCKS: { k: "hist" | number; label: string }[] = [{ k: "hist", label: "Hist" }, { k: 50, label: "±50bp" }, { k: 100, label: "±100bp" }];

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const fx = (x: number | undefined, d = 1) => (fin(x) ? x.toFixed(d) : "—");
const fpct = (x: number | undefined, d = 1) => (fin(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(d)}%` : "—");
const fusd = (x: number | undefined) => (fin(x) ? (x >= 1000 ? x.toFixed(0) : x.toFixed(2)) : "—");
const move = (m0: number, m: number) => (fin(m0) && fin(m) && m0 > 0 ? (m / m0 - 1) * 100 : NaN);
/** Share of an anchor's outcome samples below `x` (0–100). */
const quantileOf = (samples: number[] | undefined, x: number) => {
  if (!samples?.length || !fin(x)) return NaN;
  return (samples.filter((v) => v < x).length / samples.length) * 100;
};

function Seg<T extends string | number>({ testId, options, value, onChange }: { testId: string; options: readonly { k: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-0.5 border border-border rounded">
      {options.map((o) => (
        <Hinted key={String(o.k)} id={testId}>
          <button onClick={() => onChange(o.k)} data-testid={`${testId}-${o.k}`} data-active={value === o.k ? "true" : undefined}
            className={`px-1.5 py-0.5 text-[10px] ${value === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button>
        </Hinted>
      ))}
    </div>
  );
}

// ── Football field: one bar per anchor, bear → bull, mid tick, today + your line ──
function FootballField({ row, target, axis, selected, onSelect }: { row: BBRow; target: number; axis: "mult" | "price"; selected: AnchorKey; onSelect: (k: AnchorKey) => void }) {
  const k = axis === "price" ? row.est : 1;
  const bars = [
    { key: "blend" as const, label: "Blend", bear: row.bear, mid: row.mid, bull: row.bull, ok: row.nOk > 0 },
    ...ANCHOR_KEYS.map((a) => ({ key: a, label: ANCHOR_LABELS[a], bear: row.anchors[a].bear, mid: row.anchors[a].mid, bull: row.anchors[a].bull, ok: row.anchors[a].ok })),
  ];
  const vals = [row.m0, ...(fin(target) ? [target] : []), ...bars.flatMap((b) => [b.bear, b.bull])].filter(fin);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.06 || 1;
  lo -= pad; hi += pad;
  const W = 660, L = 140, R = 40, rowH = 26, top = 18, H = top + bars.length * rowH + 22;
  const x = (v: number) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const ticks = Array.from({ length: 6 }, (_, i) => lo + ((hi - lo) * i) / 5);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[760px] select-none" data-testid="bb-field">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={x(t)} x2={x(t)} y1={top - 4} y2={H - 18} className="stroke-border" strokeWidth={0.5} />
          <text x={x(t)} y={H - 6} textAnchor="middle" className="fill-muted-foreground" fontSize={9}>{axis === "price" ? fusd(t * k) : `${t.toFixed(1)}×`}</text>
        </g>
      ))}
      {bars.map((b, i) => {
        const y = top + i * rowH;
        const has = fin(b.bear) && fin(b.bull);
        const isSel = b.key === selected;
        return (
          <g key={b.key} onClick={() => b.key !== "blend" && onSelect(b.key)} style={{ cursor: b.key === "blend" ? "default" : "pointer" }} data-testid={`bb-field-row-${b.key}`}>
            <text x={L - 8} y={y + 13} textAnchor="end" fontSize={10} className={b.ok ? (isSel ? "fill-primary" : "fill-foreground") : "fill-muted-foreground"} fontWeight={b.key === "blend" ? 700 : 400}>{b.label}{b.key !== "blend" && !b.ok ? " ✗" : ""}</text>
            {has && <rect x={x(b.bear)} y={y + 4} width={Math.max(1, x(b.bull) - x(b.bear))} height={rowH - 10} rx={2}
              className={b.key === "blend" ? "fill-primary/70" : b.ok ? "fill-primary/35" : "fill-muted-foreground/20"} />}
            {has && fin(b.mid) && <line x1={x(b.mid)} x2={x(b.mid)} y1={y + 2} y2={y + rowH - 4} className="stroke-foreground" strokeWidth={1.5} />}
            {has && <>
              <text x={x(b.bear) - 3} y={y + 13} textAnchor="end" fontSize={9} className="fill-rose-400">{axis === "price" ? fusd(b.bear * k) : b.bear.toFixed(1)}</text>
              <text x={x(b.bull) + 3} y={y + 13} fontSize={9} className="fill-emerald-400">{axis === "price" ? fusd(b.bull * k) : b.bull.toFixed(1)}</text>
            </>}
            {!has && <text x={L + 4} y={y + 13} fontSize={9} className="fill-muted-foreground">not available</text>}
          </g>
        );
      })}
      <line x1={x(row.m0)} x2={x(row.m0)} y1={top - 6} y2={H - 18} className="stroke-amber-400" strokeWidth={1.5} />
      <text x={x(row.m0)} y={top - 8} textAnchor="middle" fontSize={9} className="fill-amber-400">today {axis === "price" ? fusd(row.close) : `${row.m0.toFixed(1)}×`}</text>
      {fin(target) && <>
        <line x1={x(target)} x2={x(target)} y1={top - 6} y2={H - 18} className="stroke-sky-400" strokeWidth={1.5} strokeDasharray="4 3" />
        <text x={x(target)} y={H - 18 + 10} textAnchor="middle" fontSize={9} className="fill-sky-400">yours</text>
      </>}
    </svg>
  );
}

// ── P/FFO history over the lookback with the blended range and the static extremes ──
function HistoryChart({ input, row, lookback, target }: { input: BBTickerInput; row: BBRow; lookback: number; target: number }) {
  const n = input.dates.length;
  const start = Math.max(0, n - 1 - lookback);
  const step = Math.max(1, Math.floor((n - start) / 600));
  const pts: { d: string; v: number }[] = [];
  for (let i = start; i < n; i += step) if (fin(input.raw[i])) pts.push({ d: input.dates[i], v: input.raw[i] });
  if (pts[pts.length - 1]?.d !== input.dates[n - 1] && fin(input.raw[n - 1])) pts.push({ d: input.dates[n - 1], v: input.raw[n - 1] });
  if (pts.length < 2) return null;
  const own = row.anchors.own.extra;
  const p10 = fin(own?.p10 as number) ? (own!.p10 as number) : NaN, p90 = fin(own?.p90 as number) ? (own!.p90 as number) : NaN;
  const vals = [...pts.map((p) => p.v), row.bear, row.bull, p10, p90, target].filter(fin);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
  const W = 640, H = 170, L = 36, R = 8, T = 8, B = 18;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const yt = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const years = pts.map((p, i) => ({ i, y: p.d.slice(0, 4) })).filter((p, i, a) => i === 0 || p.y !== a[i - 1].y);
  const everyYear = Math.ceil(years.length / 10);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[760px]" data-testid="bb-history">
      {yt.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} /><text x={L - 4} y={y(v) + 3} textAnchor="end" fontSize={9} className="fill-muted-foreground">{v.toFixed(0)}×</text></g>)}
      {years.filter((_, k) => k % everyYear === 0).map((p) => <text key={p.i} x={x(p.i)} y={H - 5} fontSize={9} className="fill-muted-foreground">{p.y}</text>)}
      {fin(row.bear) && fin(row.bull) && <rect x={L} width={W - L - R} y={y(row.bull)} height={Math.max(1, y(row.bear) - y(row.bull))} className="fill-primary/15" />}
      {fin(row.bear) && <line x1={L} x2={W - R} y1={y(row.bear)} y2={y(row.bear)} className="stroke-rose-400" strokeWidth={1} strokeDasharray="5 3" />}
      {fin(row.bull) && <line x1={L} x2={W - R} y1={y(row.bull)} y2={y(row.bull)} className="stroke-emerald-400" strokeWidth={1} strokeDasharray="5 3" />}
      {fin(p10) && <line x1={L} x2={W - R} y1={y(p10)} y2={y(p10)} className="stroke-muted-foreground/50" strokeWidth={0.75} />}
      {fin(p90) && <line x1={L} x2={W - R} y1={y(p90)} y2={y(p90)} className="stroke-muted-foreground/50" strokeWidth={0.75} />}
      {fin(target) && <line x1={L} x2={W - R} y1={y(target)} y2={y(target)} className="stroke-sky-400" strokeWidth={1} strokeDasharray="2 3" />}
      <path d={path} fill="none" className="stroke-foreground" strokeWidth={1.2} />
      <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1].v)} r={3} className="fill-amber-400" />
    </svg>
  );
}

// ── One anchor's outcome distribution (its samples are ≤101 evenly spaced quantiles) ──
function Distribution({ row, k, target }: { row: BBRow; k: AnchorKey; target: number }) {
  const a = row.anchors[k];
  const s = a.samples ?? [];
  if (s.length < 5) return <div className="text-[10px] text-muted-foreground px-1" data-testid="bb-dist">No distribution for {ANCHOR_LABELS[k]}.</div>;
  const lo = Math.min(s[0], row.m0, fin(target) ? target : s[0]), hi = Math.max(s[s.length - 1], row.m0, fin(target) ? target : s[0]);
  const nb = 24, w = (hi - lo) / nb || 1;
  const bins = new Array(nb).fill(0);
  for (const v of s) bins[Math.min(nb - 1, Math.max(0, Math.floor((v - lo) / w)))]++;
  const mx = Math.max(...bins);
  const W = 640, H = 92, L = 36, R = 8, T = 6, B = 16;
  const x = (v: number) => L + ((v - lo) / (hi - lo || 1)) * (W - L - R);
  const bh = (c: number) => (c / mx) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[760px]" data-testid="bb-dist">
      {bins.map((c, i) => {
        const v0 = lo + i * w;
        const tone = v0 + w <= a.bear ? "fill-rose-400/60" : v0 >= a.bull ? "fill-emerald-400/60" : "fill-primary/40";
        return <rect key={i} x={x(v0) + 0.5} width={Math.max(1, x(v0 + w) - x(v0) - 1)} y={H - B - bh(c)} height={bh(c)} className={tone} />;
      })}
      <line x1={x(row.m0)} x2={x(row.m0)} y1={T} y2={H - B} className="stroke-amber-400" strokeWidth={1.5} />
      {fin(target) && <line x1={x(target)} x2={x(target)} y1={T} y2={H - B} className="stroke-sky-400" strokeWidth={1.5} strokeDasharray="4 3" />}
      {[lo, (lo + hi) / 2, hi].map((v, i) => <text key={i} x={x(v)} y={H - 4} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fontSize={9} className="fill-muted-foreground">{v.toFixed(1)}×</text>)}
    </svg>
  );
}

export interface BullBearLensProps {
  subject?: string;
  onSubjectChange?: (subject: string) => void;
  tickerOptions: TickerOption[];
}

export function BullBearLens({ subject = "", onSubjectChange, tickerOptions }: BullBearLensProps) {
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
  const [axis, setAxis] = useState<"mult" | "price">("mult");
  const [selected, setSelected] = useState<AnchorKey>("own");
  const serialize = useCallback(() => ({ period, band, horizon, lookback, peerLevel, shock, axis, selected }), [period, band, horizon, lookback, peerLevel, shock, axis, selected]);
  const restore = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    if (BB_PERIODS.some((p) => p.key === c.period)) setPeriod(c.period);
    if (BANDS.some((b) => b.k === c.band)) setBand(c.band);
    if (HORIZONS.some((h) => h.k === c.horizon)) setHorizon(c.horizon);
    if (LOOKBACKS.some((l) => l.k === c.lookback)) setLookback(c.lookback);
    if ((PEER_GROUP_KEYS as readonly string[]).includes(c.peerLevel)) setPeerLevel(c.peerLevel);
    if (SHOCKS.some((s) => s.k === c.shock)) setShock(c.shock);
    if (c.axis === "mult" || c.axis === "price") setAxis(c.axis);
    if ((ANCHOR_KEYS as string[]).includes(c.selected)) setSelected(c.selected);
  }, []);
  useWorkspaceTab("valuation-bullbear", serialize, restore);

  const settings: BBSettings = useMemo(() => ({
    ...DEFAULT_BB_SETTINGS, qLo: band / 100, qHi: 1 - band / 100, horizon, lookback, peerLevel, rateShock: shock,
  }), [band, horizon, lookback, peerLevel, shock]);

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
      // Peer pool: the narrowest rung at or above max(peer level, industry) with ≥ 12 names —
      // enough for the premium and the growth cross-section (which steps up inside it).
      const all = metasRef.current;
      const mine = all.find((m) => m.ticker === subject);
      const startK = Math.max(PEER_GROUP_KEYS.indexOf(peerLevel), PEER_GROUP_KEYS.indexOf("industry"));
      let pool: string[] = [];
      for (let k = startK; mine && k < PEER_GROUP_KEYS.length; k++) {
        const key = PEER_GROUP_KEYS[k], cls = (mine as any)[key];
        if (!cls) continue;
        pool = all.filter((m) => m.ticker !== subject && (m as any)[key] === cls).map((m) => m.ticker);
        if (pool.length >= 12) break;
      }
      if (!pool.length) { setLoadMsg(""); return; }
      setLoadMsg(`Loading ${pool.length} peers… 0/${pool.length}`);
      const { inputs: peers } = await loadBullBearInputs(pool, period, (d, t) => { if (!cancelled) setLoadMsg(`Loading ${t} peers… ${d}/${t}`); });
      if (cancelled) return;
      setInputs([me, ...peers]);
      setLoadMsg("");
    })().catch((e) => { if (!cancelled) { setLoadErr(String(e?.message ?? e)); setLoadMsg(""); } });
    return () => { cancelled = true; };
  }, [subject, plain, period, peerLevel]);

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

  return (
    <div className="flex flex-col gap-2 p-3 h-full overflow-y-auto" data-testid="bb-lens">
      {/* Controls */}
      <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5">
        <TickerSearchSelect options={options} value={plain ? subject : ""} valueLabel={plain ? `${subject}${nameOf.get(subject) ? " · " + nameOf.get(subject) : ""}` : "Pick a ticker"} onChange={(t) => onSubjectChange?.(t)} testId="bb-ticker" />
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Multiple:</span><Seg testId="bb-period" options={BB_PERIODS.map((p) => ({ k: p.key, label: p.key }))} value={period} onChange={setPeriod} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Band:</span><Seg testId="bb-band" options={BANDS} value={band} onChange={setBand} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Horizon:</span><Seg testId="bb-horizon" options={HORIZONS} value={horizon} onChange={setHorizon} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Lookback:</span><Seg testId="bb-lookback" options={LOOKBACKS} value={lookback} onChange={setLookback} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">Peers:</span><Seg testId="bb-peers" options={PEER_GROUP_KEYS.map((k) => ({ k, label: PEER_LABELS[k] }))} value={peerLevel} onChange={setPeerLevel} /></div>
        <div className="flex items-center gap-1"><span className="text-[10px] text-muted-foreground">10Y move:</span><Seg testId="bb-shock" options={SHOCKS} value={shock} onChange={setShock} /></div>
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-muted-foreground">Your P/FFO:</span>
          <Hinted id="bb-target">
            <input value={targetDraft} onChange={(e) => setTargetDraft(e.target.value)} onBlur={(e) => commitTarget(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commitTarget((e.target as HTMLInputElement).value); }}
              placeholder="e.g. 18" inputMode="decimal" className="w-[56px] bg-transparent border border-border rounded px-1 py-0.5 text-[10px]" data-testid="bb-target" disabled={!plain} />
          </Hinted>
        </div>
        {plain && <OpenInChartsButton ticker={subject} source="Valuation · Bull / Bear" testId="bb-open-charts" />}
        <HintExplainer id="bb-anchors" />
        {(loadMsg || busy) && <span className="text-[10px] text-muted-foreground flex items-center gap-1" data-testid="bb-loading"><Loader2 className="w-3 h-3 animate-spin" />{loadMsg || "Computing…"}</span>}
      </div>

      {!plain && <div className="text-xs text-muted-foreground p-4" data-testid="bb-single-only">Bull / Bear works on single names — pick a ticker (pairs and baskets have no P/FFO consensus of their own).</div>}
      {loadErr && <div className="text-xs text-rose-400 px-1" data-testid="bb-error">{loadErr}</div>}

      {plain && row && me && <>
        {/* Summary */}
        <div className="flex items-stretch flex-wrap gap-2" data-testid="bb-summary">
          <div className="border border-border rounded px-2 py-1">
            <div className="text-[10px] text-muted-foreground">P/FFO {period} · {row.date}</div>
            <div className="text-sm font-bold" data-testid="bb-m0">{fx(row.m0)}×</div>
            <div className="text-[10px] text-muted-foreground">own-history pctile {fx(row.pct, 0)} · ${fusd(row.close)} · est {fx(row.est, 2)}</div>
          </div>
          <div className="border border-border rounded px-2 py-1">
            <div className="text-[10px] text-muted-foreground">Bear · Mid · Bull (blend of {row.nOk})</div>
            <div className="text-sm font-bold" data-testid="bb-blend"><span className="text-rose-400">{fx(row.bear)}</span> · {fx(row.mid)} · <span className="text-emerald-400">{fx(row.bull)}</span></div>
            <div className="text-[10px] text-muted-foreground">${fusd(row.bearPrice)} – ${fusd(row.bullPrice)}</div>
          </div>
          <div className="border border-border rounded px-2 py-1">
            <div className="text-[10px] text-muted-foreground">Downside / Upside</div>
            <div className="text-sm font-bold"><span className="text-rose-400" data-testid="bb-down">{fpct(row.down)}</span> / <span className="text-emerald-400" data-testid="bb-up">{fpct(row.up)}</span></div>
            <div className="text-[10px] text-muted-foreground">to mid {fpct(row.toMid)}</div>
          </div>
          <div className="border border-border rounded px-2 py-1">
            <div className="text-[10px] text-muted-foreground">Skew (up ÷ |down|)</div>
            <div className={`text-sm font-bold ${fin(row.skew) ? (row.skew >= 1.5 ? "text-emerald-400" : row.skew <= 0.67 ? "text-rose-400" : "") : ""}`} data-testid="bb-skew">{fx(row.skew, 2)}</div>
            <div className="text-[10px]" data-testid="bb-agree">{row.disagree ? <span className="text-amber-400">anchors disagree (mids {fx(row.spread * 100, 0)}% apart)</span> : <span className="text-muted-foreground">anchors agree ({fx(row.spread * 100, 0)}% apart)</span>}</div>
          </div>
          {fin(target) && <div className="border border-sky-400/50 rounded px-2 py-1" data-testid="bb-yours">
            <div className="text-[10px] text-muted-foreground">Your {fx(target)}×</div>
            <div className="text-sm font-bold text-sky-400">${fusd(target * row.est)} ({fpct(move(row.m0, target))})</div>
            <div className="text-[10px] text-muted-foreground">{fin(row.bear) && fin(row.bull) ? (target < row.bear ? "below the bear case" : target > row.bull ? "above the bull case" : "inside the blended range") : ""}</div>
          </div>}
        </div>
        {peersPending && <div className="text-[10px] text-muted-foreground" data-testid="bb-peers-pending">Own-history and rates anchors shown; peer-relative and growth arrive when the peer group has loaded.</div>}

        {/* Football field */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold">Range by anchor</span>
          <Seg testId="bb-axis" options={[{ k: "mult", label: "P/FFO" }, { k: "price", label: "Price" }] as const} value={axis} onChange={setAxis} />
          <span className="text-[10px] text-muted-foreground">bars = bear → bull ({band}th–{100 - band}th pct of each anchor's outcomes), tick = mid, amber = today; ✗ = not used in the blend. Click a row for its distribution.</span>
        </div>
        <FootballField row={row} target={target} axis={axis} selected={selected} onSelect={setSelected} />

        {/* Anchor table */}
        <table className="text-[10px] w-full max-w-[1100px]" data-testid="bb-anchors">
          <thead><tr className="text-muted-foreground text-left">
            <th className="py-0.5 pr-2">Anchor</th><th className="pr-2">Used</th><th className="pr-2 text-right">Bear</th><th className="pr-2 text-right">Mid</th><th className="pr-2 text-right">Bull</th>
            <th className="pr-2 text-right">Bear $</th><th className="pr-2 text-right">Bull $</th><th className="pr-2 text-right">↓ / ↑</th>
            {fin(target) && <th className="pr-2 text-right">Yours at</th>}<th className="pr-2 text-right">n</th><th>What it says</th>
          </tr></thead>
          <tbody>
            {ANCHOR_KEYS.map((k) => {
              const a = row.anchors[k];
              return (
                <tr key={k} onClick={() => setSelected(k)} className={`border-t border-border/50 cursor-pointer ${selected === k ? "bg-primary/10" : "hover:bg-muted/40"} ${a.ok ? "" : "text-muted-foreground"}`} data-testid={`bb-anchor-${k}`} data-ok={a.ok ? "true" : "false"}>
                  <td className="py-0.5 pr-2 font-semibold">{ANCHOR_LABELS[k]}</td>
                  <td className="pr-2">{a.ok ? "✓" : "✗"}</td>
                  <td className="pr-2 text-right">{fx(a.bear)}</td><td className="pr-2 text-right">{fx(a.mid)}</td><td className="pr-2 text-right">{fx(a.bull)}</td>
                  <td className="pr-2 text-right">{fusd(a.bear * row.est)}</td><td className="pr-2 text-right">{fusd(a.bull * row.est)}</td>
                  <td className="pr-2 text-right whitespace-nowrap"><span className="text-rose-400">{fpct(move(row.m0, a.bear), 0)}</span> / <span className="text-emerald-400">{fpct(move(row.m0, a.bull), 0)}</span></td>
                  {fin(target) && <td className="pr-2 text-right" title="Share of this anchor's outcomes below your multiple">{fx(quantileOf(a.samples, target), 0)}th pct</td>}
                  <td className="pr-2 text-right">{a.n || "—"}</td>
                  <td className="text-muted-foreground">{a.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Distribution + history */}
        <div className="text-[11px] font-semibold mt-1">{ANCHOR_LABELS[selected]} — outcome distribution <span className="text-[10px] font-normal text-muted-foreground">(red = below its bear case, green = above its bull case)</span></div>
        <Distribution row={row} k={selected} target={target} />
        <div className="text-[11px] font-semibold mt-1">P/FFO {period} history <span className="text-[10px] font-normal text-muted-foreground">(shaded = blended bear → bull; grey lines = own-history p10 / p90, what Re-Rate's ↓Cheap / ↑Rich use)</span></div>
        <HistoryChart input={me} row={row} lookback={lookback} target={target} />
        <div className="text-[10px] text-muted-foreground max-w-[1100px]" data-testid="bb-footnote">
          Multiple only: the consensus estimate is held at today's value, so a price = multiple × today's estimate. Own-history and rates ranges use the constant-maturity (NTM) P/FFO, which has no February roll step.
          Validated 2026-11-13 (92 names, quarterly since 2010): a 20/80 blend held 54% of 12-month outcomes (target 60%), so treat the range as slightly too narrow, especially on the downside.
        </div>
      </>}
    </div>
  );
}
