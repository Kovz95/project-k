// Pair Rank — custom Judge Builder (docs/pair-rank-judge-builder-plan.md B3).
// Source → up to 3 indicator steps (any Charts indicator, every param, any
// output line — indicator on indicator) → how it votes, with a direction
// badge (directional / strength-only) and a live preview on a sample pair.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import MetricPicker from "@/components/MetricPicker";
import { Hinted } from "@/components/Hinted";
import { X, Plus, Trash2, Loader2, AlertTriangle, Check } from "lucide-react";
import { computeCatalog, computeIndicator, indicatorParams, type ComputeIndicator } from "@/lib/indicatorCompute";
import {
  defaultRuleFor, detectPipeParity, normalizePipe, pipeLabel, previewPipe, sourceLabel, stepsLabel,
  MAX_PIPE_STEPS, RULE_HINTS, RULE_LABELS, STARTER_JUDGES, DEFAULT_STRENGTH,
  type IndicatorPipe, type PipeRule, type PipeRuleKind, type PipeStep, type PipeSourceMode, type PipeDirection,
} from "@/lib/pairRankPipe";

export interface SavedJudge { id: string; name: string; pipe: IndicatorPipe; sign: 1 | -1; savedAt: string }

export interface PreviewData {
  /** The pair series the judge scores (log ratio, spread, or per-leg difference). */
  x: Float64Array;
  dates: string[];
  /** Per-leg pipes: each leg's own final line (aligned to dates). */
  legA?: Float64Array;
  legB?: Float64Array;
}

interface Props {
  open: boolean;
  /** Pipe being edited (null = a new judge). */
  initial: { pipe: IndicatorPipe; sign: 1 | -1 } | null;
  /** Editing an existing composite member (vs adding a new one). */
  editing?: boolean;
  /** The run's basis metric (a null source reads it). */
  basis: string;
  basisLabel: string;
  legs: string[];
  defaultPair: [string, string] | null;
  loadPreview: (a: string, b: string, pipe: IndicatorPipe) => Promise<PreviewData | null>;
  library: SavedJudge[];
  onSaveLibrary: (j: SavedJudge) => void;
  onDeleteLibrary: (name: string) => void;
  onSave: (pipe: IndicatorPipe, sign: 1 | -1) => void;
  onClose: () => void;
  metricLabel: (m: string) => string;
}

const NEW_PIPE: IndicatorPipe = { source: { metric: null, mode: "ratio" }, steps: [{ ind: "rsi" }], use: "vote", rule: { kind: "level", mid: 50, scale: 50 } };

function ruleDefaults(kind: PipeRuleKind, ind: string | undefined, mode: PipeSourceMode): PipeRule {
  const d = defaultRuleFor(ind, mode);
  if (d.kind === kind) return d;
  switch (kind) {
    case "level": return { kind, mid: mode === "legs" ? 0 : 50, scale: mode === "legs" ? 20 : 50 };
    case "zone": return mode === "legs" ? { kind, lo: -20, hi: 20 } : { kind, lo: 20, hi: 80 };
    case "cross": return mode === "legs" ? { kind, lo: -20, hi: 20, tau: 5 } : { kind, lo: 30, hi: 70, tau: 5 };
    case "pctile": return { kind, win: 252, lo: 0, hi: 100 };
    case "z": return { kind, win: 252, zMax: 2 };
    case "slope": return { kind, len: 10 };
    case "lines": { const ci = ind ? computeIndicator(ind) : undefined; return { kind, a: ci?.outputs[0]?.key ?? "src", b: ci?.outputs[1]?.key ?? "src", win: 126 }; }
  }
}

/** Threshold lines drawn on the last step's chart. */
function refsOf(p: IndicatorPipe): number[] {
  if (p.use !== "vote") return p.strength ? [p.strength.at] : [];
  const r = p.rule;
  return r.kind === "level" ? [r.mid] : r.kind === "zone" || r.kind === "cross" ? [r.lo, r.hi] : [];
}

function Spark({ data, refs = [], height = 46, domain, color = "#60a5fa", testId }: { data: Float64Array; refs?: number[]; height?: number; domain?: [number, number]; color?: string; testId?: string }) {
  const W = 640, N = Math.min(data.length, 500), off = data.length - N;
  let lo = Infinity, hi = -Infinity;
  if (domain) [lo, hi] = domain;
  else { for (let i = off; i < data.length; i++) { const v = data[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } } for (const r of refs) { if (r < lo) lo = r; if (r > hi) hi = r; } }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return <div className="text-[10px] text-muted-foreground h-[46px] flex items-center" data-testid={testId}>no values (warming up / too short)</div>;
  if (hi - lo < 1e-12) { hi += 1; lo -= 1; }
  const y = (v: number) => height - 2 - ((v - lo) / (hi - lo)) * (height - 4);
  let d = ""; let pen = false;
  for (let i = 0; i < N; i++) { const v = data[off + i]; if (!Number.isFinite(v)) { pen = false; continue; } const X = (i / Math.max(1, N - 1)) * W; d += `${pen ? "L" : "M"}${X.toFixed(1)},${y(v).toFixed(1)}`; pen = true; }
  const last = [...data].reverse().find((v) => Number.isFinite(v));
  return (
    <div className="relative" data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {refs.map((r, k) => <line key={k} x1={0} x2={W} y1={y(r)} y2={y(r)} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="4 3" />)}
        <path d={d} fill="none" stroke={color} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute right-1 top-0 text-[10px] font-mono text-muted-foreground">{last !== undefined ? (Math.abs(last) >= 100 ? last.toFixed(0) : last.toFixed(2)) : ""}</span>
    </div>
  );
}

function NumIn({ value, onChange, step, testId, w = "w-16", min, max }: { value: number; onChange: (v: number) => void; step?: number; testId?: string; w?: string; min?: number; max?: number }) {
  return <Input type="number" step={step ?? "any"} min={min} max={max} value={Number.isFinite(value) ? value : ""} onChange={(e) => { const v = +e.target.value; if (Number.isFinite(v)) onChange(v); }} className={`h-6 ${w} text-[11px]`} data-testid={testId} />;
}

export function JudgeBuilder(props: Props) {
  const { open, initial, editing, basis, basisLabel, legs, defaultPair, loadPreview, library, onSaveLibrary, onDeleteLibrary, onSave, onClose, metricLabel } = props;
  const [pipe, setPipe] = useState<IndicatorPipe>(initial?.pipe ?? NEW_PIPE);
  const [sign, setSign] = useState<1 | -1>(initial?.sign ?? 1);
  const [name, setName] = useState(initial?.pipe.name ?? "");
  const [pairA, setPairA] = useState(defaultPair?.[0] ?? legs[0] ?? "");
  const [pairB, setPairB] = useState(defaultPair?.[1] ?? legs[1] ?? "");
  const [pv, setPv] = useState<PreviewData | null>(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [pvErr, setPvErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setPipe(initial?.pipe ?? NEW_PIPE); setSign(initial?.sign ?? 1); setName(initial?.pipe.name ?? "");
    setPairA(defaultPair?.[0] ?? legs[0] ?? ""); setPairB(defaultPair?.[1] ?? legs[1] ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  const catalog = useMemo(() => computeCatalog(), []);
  const byCategory = useMemo(() => {
    const m = new Map<string, ComputeIndicator[]>();
    for (const c of catalog) { const arr = m.get(c.category) ?? []; arr.push(c); m.set(c.category, arr); }
    return [...m.entries()];
  }, [catalog]);

  const mode = pipe.source.mode;
  const lastInd = pipe.steps[pipe.steps.length - 1]?.ind;
  const lastCi = lastInd ? computeIndicator(lastInd) : undefined;
  const parity = useMemo(() => { try { return detectPipeParity(pipe); } catch { return null; } }, [pipe]);
  const priceSource = (pipe.source.metric ?? basis) === "close";

  const set = (p: Partial<IndicatorPipe>) => setPipe((cur) => ({ ...cur, ...p }));
  const setStep = (k: number, st: Partial<PipeStep>) => setPipe((cur) => ({ ...cur, steps: cur.steps.map((s, i) => (i === k ? { ...s, ...st } : s)) }));
  const changeInd = (k: number, ind: string) => setPipe((cur) => {
    const steps = cur.steps.map((s, i) => (i === k ? { ind, params: undefined, line: computeIndicator(ind)?.primary } : s));
    const isLast = k === steps.length - 1;
    return { ...cur, steps, ...(isLast && cur.use === "vote" ? { rule: defaultRuleFor(ind, cur.source.mode) } : {}) };
  });
  const addStep = () => setPipe((cur) => (cur.steps.length >= MAX_PIPE_STEPS ? cur : { ...cur, steps: [...cur.steps, { ind: "rsi" }], ...(cur.use === "vote" ? { rule: defaultRuleFor("rsi", cur.source.mode) } : {}) }));
  const removeStep = (k: number) => setPipe((cur) => ({ ...cur, steps: cur.steps.filter((_, i) => i !== k) }));
  const setMode = (m: PipeSourceMode) => setPipe((cur) => ({ ...cur, source: { ...cur.source, mode: m, ohlc: m === "legs" ? cur.source.ohlc : undefined }, steps: cur.steps.map((s) => (m === "legs" ? s : { ...s, freq: undefined })), rule: defaultRuleFor(cur.steps[cur.steps.length - 1]?.ind, m) }));

  // Preview: load the sample pair for this source, recompute the chart on any change.
  const previewKey = JSON.stringify({ a: pairA, b: pairB, src: pipe.source, steps: mode === "legs" ? pipe.steps : null });
  useEffect(() => {
    if (!open || !pairA || !pairB || pairA === pairB) { setPv(null); return; }
    let cancelled = false;
    setPvBusy(true); setPvErr(null);
    loadPreview(pairA, pairB, pipe).then((d) => { if (!cancelled) { setPv(d); if (!d) setPvErr("No overlapping data for this pair."); } })
      .catch((e) => { if (!cancelled) setPvErr(String(e?.message ?? e)); })
      .finally(() => { if (!cancelled) setPvBusy(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, previewKey]);
  const preview = useMemo(() => {
    if (!pv || pv.x.length < 30) return null;
    try { return previewPipe(pv.x, pipe); } catch { return null; }
  }, [pv, pipe]);

  if (!open) return null;
  const normalized = normalizePipe(pipe);
  const lean = parity?.lean;
  const saveLib = () => { const nm = name.trim(); if (!nm) return; onSaveLibrary({ id: `jdg-${Date.now().toString(36)}`, name: nm, pipe: { ...pipe, name: nm }, sign, savedAt: new Date().toISOString() }); };
  const loadFrom = (p: IndicatorPipe, sg: 1 | -1, nm?: string) => { setPipe(p); setSign(sg); setName(nm ?? p.name ?? ""); };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto py-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card border border-border rounded-lg shadow-xl w-[min(980px,calc(100vw-32px))] text-xs" data-testid="prk-jb">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
          <span className="font-semibold text-sm">{editing ? "Edit custom judge" : "Build a custom judge"}</span>
          <span className="text-muted-foreground truncate" data-testid="prk-jb-label">{pipeLabel({ ...pipe, name }, basisLabel)}</span>
          <div className="ml-auto flex items-center gap-1">
            <Hinted id="prk-jb-start"><select value="" onChange={(e) => {
              const v = e.target.value; if (!v) return;
              const st = STARTER_JUDGES.find((s) => `st:${s.id}` === v); if (st) { loadFrom(st.pipe, st.sign, st.label); return; }
              const lb = library.find((j) => `lb:${j.id}` === v); if (lb) loadFrom(lb.pipe, lb.sign, lb.name);
            }} className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[220px]" data-testid="prk-jb-start">
              <option value="">start from…</option>
              <optgroup label="Starters">{STARTER_JUDGES.map((s) => <option key={s.id} value={`st:${s.id}`}>{s.label}</option>)}</optgroup>
              {library.length > 0 && <optgroup label="My judges">{library.map((j) => <option key={j.id} value={`lb:${j.id}`}>{j.name}</option>)}</optgroup>}
            </select></Hinted>
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground p-1" data-testid="prk-jb-close"><X className="w-4 h-4" /></button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-3 p-3">
          <div className="space-y-3">
            {/* 1. Source */}
            <section className="space-y-1">
              <div className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">1 · Source</div>
              <div className="flex items-center gap-1 flex-wrap">
                <MetricPicker value={pipe.source.metric ?? ""} onChange={(m) => set({ source: { ...pipe.source, metric: m || null } })} allowEmpty={`run basis (${basisLabel})`}
                  labelOf={(m) => (m ? metricLabel(m) : `run basis (${basisLabel})`)} testId="prk-jb-metric" placeholder={`run basis (${basisLabel})`} triggerClassName="h-6 text-[11px] max-w-[220px]" panelClassName="w-[320px]" />
                <Hinted id="prk-jb-mode"><select value={mode} onChange={(e) => setMode(e.target.value as PipeSourceMode)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-mode">
                  <option value="ratio">A/B ratio</option>
                  <option value="spread">A − B spread</option>
                  <option value="legs">Per leg: f(A) − f(B)</option>
                </select></Hinted>
                {mode === "legs" && (
                  <Hinted id="prk-jb-ohlc"><label className={`flex items-center gap-1 text-[11px] ${priceSource ? "" : "opacity-50"}`}>
                    <input type="checkbox" checked={!!pipe.source.ohlc} disabled={!priceSource} onChange={(e) => set({ source: { ...pipe.source, ohlc: e.target.checked || undefined } })} data-testid="prk-jb-ohlc" /> real OHLC bars
                  </label></Hinted>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground">{mode === "legs"
                ? "The steps run on each name's own series; the judge scores the gap between the two names' final lines. Exactly antisymmetric, and the only mode where ADX / ATR / HARSI read real highs and lows."
                : mode === "spread" ? "The steps run on the A − B difference of the metric (for additive metrics like yields and growth rates)."
                : "The steps run on the A/B ratio line — the same line a Charts ratio pane draws."}</div>
            </section>

            {/* 2. Steps */}
            <section className="space-y-1">
              <div className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">2 · Indicators (each runs on the line above it)</div>
              {pipe.steps.length === 0 && <div className="text-[10px] text-muted-foreground">No indicator: the rule reads the source line itself.</div>}
              {pipe.steps.map((st, k) => {
                const ci = computeIndicator(st.ind);
                const p = indicatorParams(st.ind, st.params);
                const onLine = k > 0 || mode !== "legs" || !pipe.source.ohlc;
                return (
                  <div key={k} className="border border-border/60 rounded p-1.5 space-y-1" data-testid={`prk-jb-step-${k}`}>
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-muted-foreground">{k === 0 ? "on source" : `on step ${k}`}</span>
                      <Hinted id="prk-jb-ind"><select value={st.ind} onChange={(e) => changeInd(k, e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px] max-w-[220px]" data-testid={`prk-jb-ind-${k}`}>
                        {byCategory.map(([cat, list]) => (
                          <optgroup key={cat} label={cat}>
                            {list.filter((c) => !c.priceOnly || (k === 0 && mode === "legs" && priceSource) || c.id === st.ind).map((c) => <option key={c.id} value={c.id}>{c.label}{c.overlay ? " (price overlay)" : ""}</option>)}
                          </optgroup>
                        ))}
                      </select></Hinted>
                      {ci && ci.outputs.length > 1 && (
                        <Hinted id="prk-jb-line"><select value={st.line ?? ci.primary} onChange={(e) => setStep(k, { line: e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-jb-line-${k}`}>
                          {ci.outputs.map((o) => <option key={o.key} value={o.key}>line: {o.label}</option>)}
                        </select></Hinted>
                      )}
                      {mode === "legs" && (
                        <Hinted id="prk-jb-freq"><select value={st.freq ?? "chart"} onChange={(e) => setStep(k, { freq: e.target.value as PipeStep["freq"] })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-jb-freq-${k}`}>
                          <option value="chart">run freq</option><option value="weekly">weekly</option><option value="monthly">monthly</option>
                        </select></Hinted>
                      )}
                      {ci && !ci.closeOnly && onLine && <span className="text-[10px] text-amber-400" title="This indicator reads highs and lows; on a single line it sees high = low = close, like Charts' '(1-line input)'. Use Per leg + real OHLC for the exact version.">1-line input</span>}
                      <button onClick={() => removeStep(k)} className="ml-auto text-muted-foreground hover:text-destructive" data-testid={`prk-jb-step-remove-${k}`}><Trash2 className="w-3 h-3" /></button>
                    </div>
                    {ci && ci.params.length > 0 && (
                      <div className="flex gap-2 flex-wrap">
                        {ci.params.map((pr) => (
                          <label key={pr.key} className="flex items-center gap-0.5 text-muted-foreground">{pr.label}
                            {pr.options
                              ? <select value={p[pr.key]} onChange={(e) => setStep(k, { params: { ...(st.params ?? {}), [pr.key]: +e.target.value } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid={`prk-jb-param-${k}-${pr.key}`}>{pr.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                              : <NumIn value={p[pr.key]} step={pr.step} min={pr.min} max={pr.max} onChange={(v) => setStep(k, { params: { ...(st.params ?? {}), [pr.key]: v } })} testId={`prk-jb-param-${k}-${pr.key}`} />}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {pipe.steps.length < MAX_PIPE_STEPS && (
                <Hinted id="prk-jb-step-add"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={addStep} data-testid="prk-jb-step-add"><Plus className="w-3 h-3 mr-1" />{pipe.steps.length ? "Apply an indicator to this line" : "Add an indicator"}</Button></Hinted>
              )}
            </section>

            {/* 3. Use */}
            <section className="space-y-1">
              <div className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">3 · How it judges</div>
              <div className="flex items-center gap-1">
                {(["vote", "gate", "direction"] as const).map((u) => (
                  <Hinted key={u} id={`prk-jb-use-${u}`}><button onClick={() => set({ use: u, ...(u !== "vote" && !pipe.strength ? { strength: { ...DEFAULT_STRENGTH, at: refsOf(pipe)[0] ?? DEFAULT_STRENGTH.at } } : {}), ...(u === "direction" && !pipe.direction ? { direction: { kind: "mom", len: 63 } as PipeDirection } : {}) })}
                    className={`h-6 px-2 rounded border text-[11px] ${pipe.use === u ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground"}`} data-testid={`prk-jb-use-${u}`}>
                    {u === "vote" ? "Vote" : u === "gate" ? "Gate (confidence)" : "Strength × direction"}
                  </button></Hinted>
                ))}
              </div>
              {pipe.use === "vote" && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1 flex-wrap">
                    <Hinted id="prk-jb-rule"><select value={pipe.rule.kind} onChange={(e) => set({ rule: ruleDefaults(e.target.value as PipeRuleKind, lastInd, mode) })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-rule">
                      {(Object.keys(RULE_LABELS) as PipeRuleKind[]).map((k) => <option key={k} value={k}>{RULE_LABELS[k]}</option>)}
                    </select></Hinted>
                    <RuleParams rule={pipe.rule} onChange={(r) => set({ rule: r })} lines={lastCi?.outputs ?? []} />
                    <Hinted id="prk-jb-sign"><button onClick={() => setSign(sign === 1 ? -1 : 1)} className={`h-6 px-2 rounded border border-border ${sign === 1 ? "text-emerald-400" : "text-rose-400"}`} data-testid="prk-jb-sign">{sign === 1 ? "+ ride (high → prefer A)" : "− fade (high → prefer B)"}</button></Hinted>
                  </div>
                  <div className="text-[10px] text-muted-foreground">{RULE_HINTS[pipe.rule.kind]}</div>
                </div>
              )}
              {pipe.use !== "vote" && (
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-muted-foreground">{pipe.use === "gate" ? "trust the other voters when the line is" : "strength is on when the line is"}</span>
                  <select value={pipe.strength?.when ?? "above"} onChange={(e) => set({ strength: { ...(pipe.strength ?? DEFAULT_STRENGTH), when: e.target.value as "above" | "below" } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-when">
                    <option value="above">above</option><option value="below">below</option>
                  </select>
                  <NumIn value={pipe.strength?.at ?? 50} onChange={(v) => set({ strength: { ...(pipe.strength ?? DEFAULT_STRENGTH), at: v } })} testId="prk-jb-at" />
                  <span className="text-muted-foreground">± soft</span>
                  <NumIn value={pipe.strength?.soft ?? 10} min={0} onChange={(v) => set({ strength: { ...(pipe.strength ?? DEFAULT_STRENGTH), soft: Math.max(0, v) } })} testId="prk-jb-soft" w="w-14" />
                </div>
              )}
              {pipe.use === "direction" && (
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-muted-foreground">× the side favoured by</span>
                  <select value={pipe.direction?.kind ?? "mom"} onChange={(e) => set({ direction: e.target.value === "mom" ? { kind: "mom", len: 63 } : { kind: "line", step: 0, a: computeIndicator(pipe.steps[0]?.ind ?? "")?.outputs[0]?.key ?? "src", b: computeIndicator(pipe.steps[0]?.ind ?? "")?.outputs[1]?.key } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-dir">
                    <option value="mom">ratio momentum</option>
                    {mode !== "legs" && pipe.steps.length > 0 && <option value="line">a step's lines</option>}
                  </select>
                  {pipe.direction?.kind === "mom" && <><span className="text-muted-foreground">over</span><NumIn value={pipe.direction.len} min={1} onChange={(v) => set({ direction: { kind: "mom", len: Math.max(1, Math.round(v)) } })} testId="prk-jb-dir-len" w="w-14" /><span className="text-muted-foreground">bars</span></>}
                  {pipe.direction?.kind === "line" && (() => {
                    const dir = pipe.direction;
                    const outs = [{ key: "src", label: "its input" }, ...(computeIndicator(pipe.steps[dir.step]?.ind ?? "")?.outputs ?? [])];
                    return (
                      <>
                        <select value={dir.step} onChange={(e) => set({ direction: { ...dir, step: +e.target.value } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-dir-step">
                          {pipe.steps.map((s, i) => <option key={i} value={i}>step {i + 1}: {computeIndicator(s.ind)?.label ?? s.ind}</option>)}
                        </select>
                        <select value={dir.a} onChange={(e) => set({ direction: { ...dir, a: e.target.value } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-dir-a">{outs.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
                        <span className="text-muted-foreground">above</span>
                        <select value={dir.b ?? ""} onChange={(e) => set({ direction: { ...dir, b: e.target.value || undefined } })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-dir-b">
                          <option value="">a level…</option>
                          {outs.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                        </select>
                        {!dir.b && <NumIn value={dir.mid ?? 0} onChange={(v) => set({ direction: { ...dir, mid: v } })} testId="prk-jb-dir-mid" w="w-14" />}
                        <span className="text-muted-foreground">→ prefer A</span>
                      </>
                    );
                  })()}
                </div>
              )}
              {pipe.use === "gate" && <div className="text-[10px] text-muted-foreground">A gate never votes. It scales the confidence of the voters it targets (set on the judge row): g = 1 when on, 0 when off, ramping across ± soft.</div>}
            </section>

            {/* Direction badge */}
            {parity && (
              <div className={`rounded border px-2 py-1 text-[11px] ${lean === "strength" && pipe.use === "vote" ? "border-amber-500/60 bg-amber-500/10" : "border-border"}`} data-testid="prk-jb-parity" data-lean={lean}>
                {lean === "directional" && <span className="flex items-start gap-1"><Check className="w-3 h-3 mt-0.5 shrink-0 text-emerald-400" /><span><b>Directional</b>: the reading flips when A/B becomes B/A, so it can pick a leg.</span></span>}
                {lean === "strength" && (
                  <span>
                    <span className="flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-400" /><span><b>Strength-only</b>: {stepsLabel(normalized.steps)} reads the same for A/B and B/A (like ADX), so on its own it can't say which leg to prefer.</span></span>
                    {pipe.use === "vote" && (
                      <span className="flex items-center gap-1 mt-1">
                        Use it as
                        <Button size="sm" variant="outline" className="h-5 px-1.5 text-[10px]" onClick={() => set({ use: "gate", strength: pipe.strength ?? { ...DEFAULT_STRENGTH, at: refsOf(pipe)[0] ?? 50 } })} data-testid="prk-jb-make-gate">a gate</Button>
                        or
                        <Button size="sm" variant="outline" className="h-5 px-1.5 text-[10px]" onClick={() => set({ use: "direction", strength: pipe.strength ?? { ...DEFAULT_STRENGTH, at: refsOf(pipe)[0] ?? 50 }, direction: pipe.direction ?? { kind: "mom", len: 63 } })} data-testid="prk-jb-make-dir">strength × direction</Button>
                        , or switch the source to Per leg.
                      </span>
                    )}
                  </span>
                )}
                {lean === "mixed" && <span><b>Partly directional</b>: the judge keeps only the part that flips with the pair (½·(f(A/B) − f(B/A))), so A/B and B/A can never disagree.</span>}
              </div>
            )}
          </div>

          {/* Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">Preview</span>
              <Hinted id="prk-jb-pair"><select value={pairA} onChange={(e) => setPairA(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-pair-a">{legs.map((l) => <option key={l} value={l}>{l}</option>)}</select></Hinted>
              <span className="text-muted-foreground">vs</span>
              <select value={pairB} onChange={(e) => setPairB(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-pair-b">{legs.map((l) => <option key={l} value={l}>{l}</option>)}</select>
              {pvBusy && <Loader2 className="w-3 h-3 animate-spin" />}
              <span className="text-[10px] text-muted-foreground ml-auto">last 500 bars</span>
            </div>
            {pvErr && <div className="text-[11px] text-rose-400">{pvErr}</div>}
            {pv && mode === "legs" && pv.legA && pv.legB && (
              <>
                <div className="text-[10px] text-muted-foreground">{pairA}: {stepsLabel(normalized.steps)}</div><Spark data={pv.legA} testId="prk-jb-pv-a" />
                <div className="text-[10px] text-muted-foreground">{pairB}: {stepsLabel(normalized.steps)}</div><Spark data={pv.legB} color="#f472b6" testId="prk-jb-pv-b" />
              </>
            )}
            {preview && (
              <>
                <div className="text-[10px] text-muted-foreground">{mode === "legs" ? `${pairA} − ${pairB}` : sourceLabel(pipe, basisLabel).replace("A/B", `${pairA}/${pairB}`).replace("A − B", `${pairA} − ${pairB}`)}</div>
                <Spark data={preview.base} color="#94a3b8" refs={mode === "legs" && pipe.use === "vote" ? refsOf(pipe) : []} testId="prk-jb-pv-base" />
                {preview.steps.map((st, k) => (
                  <div key={k}>
                    <div className="text-[10px] text-muted-foreground">step {k + 1}: {st.label}</div>
                    <Spark data={st.line} refs={k === preview.steps.length - 1 ? refsOf(pipe) : []} color={k === preview.steps.length - 1 ? "#60a5fa" : "#a78bfa"} testId={`prk-jb-pv-step-${k}`} />
                  </div>
                ))}
                <div className="text-[10px] text-muted-foreground">{pipe.use === "gate" ? "gate g (0 = off … 1 = on)" : `vote for ${pairA} (+) vs ${pairB} (−)${sign < 0 ? " — before the fade flip" : ""}`}</div>
                <Spark data={preview.reading} domain={pipe.use === "gate" ? [0, 1] : [-1, 1]} refs={pipe.use === "gate" ? [0.5] : [0]} color="#34d399" height={40} testId="prk-jb-pv-reading" />
                <div className="font-mono text-[11px] whitespace-pre-wrap" data-testid="prk-jb-pv-why">today: {preview.last.why}{pipe.use !== "gate" && sign < 0 ? ` · fade → ${(-preview.last.s).toFixed(2)}` : ""}</div>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 px-3 py-2 border-t border-border">
          <Hinted id="prk-jb-name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="name (optional)…" className="h-6 w-48 text-[11px]" data-testid="prk-jb-name" /></Hinted>
          <Hinted id="prk-jb-lib-save"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!name.trim()} onClick={saveLib} data-testid="prk-jb-lib-save">Save to My judges</Button></Hinted>
          {library.some((j) => j.name === name.trim()) && <Hinted id="prk-jb-lib-delete"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] text-destructive" onClick={() => onDeleteLibrary(name.trim())} data-testid="prk-jb-lib-delete">Delete from My judges</Button></Hinted>}
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onClose}>Cancel</Button>
            <Hinted id="prk-jb-save"><Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => onSave({ ...pipe, name: name.trim() || undefined }, sign)} data-testid="prk-jb-save">{editing ? "Update judge" : "Add to composite"}</Button></Hinted>
          </div>
        </div>
      </div>
    </div>
  );
}

function RuleParams({ rule, onChange, lines }: { rule: PipeRule; onChange: (r: PipeRule) => void; lines: Array<{ key: string; label: string }> }) {
  const lbl = "text-muted-foreground";
  switch (rule.kind) {
    case "level": return <><span className={lbl}>mid</span><NumIn value={rule.mid} onChange={(v) => onChange({ ...rule, mid: v })} testId="prk-jb-r-mid" /><span className={lbl}>scale</span><NumIn value={rule.scale} onChange={(v) => onChange({ ...rule, scale: v || 1 })} testId="prk-jb-r-scale" /></>;
    case "zone": return <><span className={lbl}>lo</span><NumIn value={rule.lo} onChange={(v) => onChange({ ...rule, lo: v })} testId="prk-jb-r-lo" /><span className={lbl}>hi</span><NumIn value={rule.hi} onChange={(v) => onChange({ ...rule, hi: v })} testId="prk-jb-r-hi" /></>;
    case "cross": return <><span className={lbl}>lo</span><NumIn value={rule.lo} onChange={(v) => onChange({ ...rule, lo: v })} testId="prk-jb-r-lo" /><span className={lbl}>hi</span><NumIn value={rule.hi} onChange={(v) => onChange({ ...rule, hi: v })} testId="prk-jb-r-hi" /><span className={lbl}>τ</span><NumIn value={rule.tau} onChange={(v) => onChange({ ...rule, tau: Math.max(0.5, v) })} testId="prk-jb-r-tau" w="w-14" /></>;
    case "pctile": return <><span className={lbl}>window</span><NumIn value={rule.win} onChange={(v) => onChange({ ...rule, win: Math.max(5, Math.round(v)) })} testId="prk-jb-r-win" /><span className={lbl}>lo</span><NumIn value={rule.lo} onChange={(v) => onChange({ ...rule, lo: v })} testId="prk-jb-r-lo" w="w-14" /><span className={lbl}>hi</span><NumIn value={rule.hi} onChange={(v) => onChange({ ...rule, hi: v })} testId="prk-jb-r-hi" w="w-14" /></>;
    case "z": return <><span className={lbl}>window</span><NumIn value={rule.win} onChange={(v) => onChange({ ...rule, win: Math.max(5, Math.round(v)) })} testId="prk-jb-r-win" /><span className={lbl}>z max</span><NumIn value={rule.zMax} onChange={(v) => onChange({ ...rule, zMax: v || 2 })} testId="prk-jb-r-zmax" w="w-14" /></>;
    case "slope": return <><span className={lbl}>over</span><NumIn value={rule.len} onChange={(v) => onChange({ ...rule, len: Math.max(1, Math.round(v)) })} testId="prk-jb-r-len" w="w-14" /><span className={lbl}>bars</span></>;
    case "lines": {
      const outs = [{ key: "src", label: "its input" }, ...lines];
      return <>
        <select value={rule.a} onChange={(e) => onChange({ ...rule, a: e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-r-a">{outs.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
        <span className={lbl}>vs</span>
        <select value={rule.b} onChange={(e) => onChange({ ...rule, b: e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="prk-jb-r-b">{outs.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
        <span className={lbl}>σ window</span><NumIn value={rule.win} onChange={(v) => onChange({ ...rule, win: Math.max(10, Math.round(v)) })} testId="prk-jb-r-win" w="w-14" />
      </>;
    }
  }
}
