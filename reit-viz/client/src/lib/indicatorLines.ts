/**
 * Named output lines for sub-pane indicators — the plumbing behind
 * indicator-on-indicator (docs/indicator-on-indicator-plan.md).
 *
 * A sub-pane can draw several lines (ADX draws +DI, −DI and ADX). Every pane
 * publishes ALL of its lines; an IndicatorOverlay picks one with `sourceLine`.
 *
 *  - Lines are identified by a key. Registry defs tag lines through
 *    `ctx.register(series, key)`; built-ins tag via tagLine. Untagged titled
 *    series get a positional key `l<n>`.
 *  - Later instances in a merged pane prefix their keys with `<iid>:`.
 *  - `sourceLine` ABSENT = legacy behaviour: the pane's FIRST plotted series.
 *    Saved overlays from before this change keep rendering exactly as before.
 *    New overlays store the def's primary line explicitly.
 */
import { getIndicatorDef, resolveParams, PANE_INDICATORS, type IndicatorDef } from "./indicatorRegistry";
import type { OhlcBar } from "./indicators";

export type LineData = { time: any; value: number }[];
export type PublishedLine = { key: string; label: string; data: LineData };
/** What a source sub-pane publishes: its first series (legacy) + every line. */
export type PublishedSource = { first: LineData; lines: PublishedLine[] };
export type LineSpec = { key: string; label: string };

const TAGS = new WeakMap<object, LineSpec>();

/** Attach a line key (+ optional label) to a drawn series. */
export function tagLine(series: object, key: string, label?: string): void {
  TAGS.set(series, { key, label: label ?? "" });
}

export function lineTagOf(series: object): LineSpec | undefined {
  return TAGS.get(series);
}

/** Key prefix for a later instance in a merged pane ("" for the first). */
export function instLinePrefix(instIdx: number, iid: string): string {
  return instIdx > 0 ? `${iid}:` : "";
}

/** Read a drawn series' points as {time,value} (candles → close). */
export function seriesPoints(series: { data: () => readonly any[] }): LineData {
  try {
    return (series.data() as any[])
      .map((p) => ({ time: p.time, value: typeof p.value === "number" ? p.value : p.close }))
      .filter((p) => typeof p.value === "number" && Number.isFinite(p.value));
  } catch {
    return [];
  }
}

/** Collect a pane's publishable lines from its drawn series, in draw order.
 *  Tagged series always count; untagged ones only when they carry a title
 *  (untitled = ref lines / guides / fills). */
export function collectLines(
  series: readonly { data: () => readonly any[]; options: () => any }[],
): PublishedLine[] {
  const out: PublishedLine[] = [];
  const seen = new Set<string>();
  let pos = 0;
  for (const s of series) {
    const tag = TAGS.get(s);
    let title = "";
    try { title = String(s.options()?.title ?? ""); } catch {}
    if (!tag && !title) continue;
    const key = tag?.key ?? `l${pos}`;
    pos++;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: tag?.label || title || key, data: seriesPoints(s) });
  }
  return out;
}

/** Static output lines per base indicator (for pickers and labels without
 *  render data). Only multi-line indicators are listed. */
const BUILTIN_OUTPUTS: Record<string, { outputs: LineSpec[]; primary: string }> = {
  macd: {
    outputs: [{ key: "macd", label: "MACD" }, { key: "signal", label: "Signal" }, { key: "hist", label: "Histogram" }],
    primary: "macd",
  },
  stochastic: { outputs: [{ key: "k", label: "%K" }, { key: "d", label: "%D" }], primary: "k" },
};

export function indicatorOutputs(baseId: string): LineSpec[] {
  return BUILTIN_OUTPUTS[baseId]?.outputs ?? getIndicatorDef(baseId)?.outputs ?? [];
}

/** The line a NEW overlay on this indicator should use (undefined = the
 *  indicator has a single line, so the first series is right). */
export function primaryLineKey(baseId: string): string | undefined {
  const b = BUILTIN_OUTPUTS[baseId];
  if (b) return b.primary;
  const def = getIndicatorDef(baseId);
  return def?.primaryOutput ?? def?.outputs?.[0]?.key;
}

/** Static label for a line key (strips an instance prefix). */
export function lineLabel(baseId: string, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const bare = key.includes(":") ? key.slice(key.indexOf(":") + 1) : key;
  return indicatorOutputs(baseId).find((o) => o.key === bare)?.label;
}

/** The FIRST-drawn output when it differs from the primary — i.e. what a
 *  legacy overlay (no sourceLine) silently computes on. ADX → "+DI". */
export function legacyLineMismatch(baseId: string): { legacy: LineSpec; primary: LineSpec } | null {
  const outs = indicatorOutputs(baseId);
  const pk = primaryLineKey(baseId);
  if (!outs.length || !pk || outs[0].key === pk) return null;
  const primary = outs.find((o) => o.key === pk);
  return primary ? { legacy: outs[0], primary } : null;
}

/** Resolve an overlay's source series from what the source pane published. */
export function pickSourceLine(
  src: PublishedSource | undefined,
  sourceLine: string | undefined,
): { data: LineData; label?: string } | undefined {
  if (!src) return undefined;
  if (sourceLine) {
    const hit = src.lines.find((l) => l.key === sourceLine);
    if (hit) return { data: hit.data, label: hit.label };
  }
  return { data: src.first, label: src.lines[0]?.label };
}

// ── Registry indicators as overlay targets (type "reg:<defId>") ────────────
// Any sub-pane registry indicator can run ON another indicator's line: the
// line becomes bars with open = high = low = close, then def.renderPane draws
// into the overlay's own pane. Indicators that read real highs/lows (ADX,
// Stoch, HARSI, …) still run, tagged "(1-line input)" so they aren't mistaken
// for the price-based version.

export const REG_OVERLAY_PREFIX = "reg:";
/** Defs that need the PRICE series itself, not any line: response analogs
 *  (price legs), the Minervini template (price vs MAs), HARSI MTF (resamples
 *  daily price bars into weekly), the Alert indicator (the stock's own candles, and an expression an overlay doesn't
 *  carry). */
const REG_OVERLAY_EXCLUDE = new Set(["indresp", "trendtemplate", "harsimtf", "alertexpr"]);

export function isRegOverlayType(type: string): boolean {
  return type.startsWith(REG_OVERLAY_PREFIX);
}

export function regOverlayDef(type: string): IndicatorDef | undefined {
  if (!isRegOverlayType(type)) return undefined;
  const def = getIndicatorDef(type.slice(REG_OVERLAY_PREFIX.length));
  return def && def.renderTarget === "pane" && def.renderPane && !REG_OVERLAY_EXCLUDE.has(def.id) ? def : undefined;
}

/** Registry defs offered as overlay targets, in panel order. */
export function regOverlayTargets(): IndicatorDef[] {
  return PANE_INDICATORS.filter((d) => d.renderPane && !REG_OVERLAY_EXCLUDE.has(d.id));
}

/** Title suffix for an indicator that expects real high/low data. */
export function regOverlayTag(def: IndicatorDef): string {
  return def.worksOnCloseOnly ? "" : " (1-line input)";
}

/** A source line as bars (open = high = low = close). */
export function lineBars(src: LineData): OhlcBar[] {
  return src
    .filter((d) => typeof d.value === "number" && Number.isFinite(d.value))
    .map((d) => ({ time: d.time, open: d.value, high: d.value, low: d.value, close: d.value }));
}

/** Effective params of a reg overlay (stored overrides, else def defaults). */
export function regOverlayParams(def: IndicatorDef, params: Record<string, number> | undefined): Record<string, number> {
  return resolveParams(def, { enabled: true, params: params ?? {} });
}

// ── Chaining (P4): an overlay pane ("ovl:<id>") can itself be a source ─────
// RSI on a Z-score of ADX = overlay B { source: "ovl:<A.id>" } on overlay A
// { source: "adx" }. Depth 1 = on a plain indicator; capped at MAX_OVERLAY_DEPTH.

export const MAX_OVERLAY_DEPTH = 3;
type OvlLike = { id: string; source: string; type: string };

export function isOverlaySource(source: string): boolean {
  return source.startsWith("ovl:");
}

function findOverlay<T extends OvlLike>(source: string, overlays: readonly T[]): T | undefined {
  const id = source.slice("ovl:".length);
  return overlays.find((o) => o.id === id);
}

/** Chain depth of an overlay (1 = on an indicator). A broken/cyclic chain
 *  returns Infinity so callers treat it as unusable. */
export function overlayDepth(o: OvlLike, overlays: readonly OvlLike[]): number {
  let d = 1;
  let cur: OvlLike | undefined = o;
  const seen = new Set<string>();
  while (cur && isOverlaySource(cur.source)) {
    if (seen.has(cur.id)) return Infinity;
    seen.add(cur.id);
    cur = findOverlay(cur.source, overlays);
    if (!cur) return Infinity;
    d++;
  }
  return d;
}

/** Ids of every overlay built (directly or transitively) on overlay `id`. */
export function overlayDescendants(id: string, overlays: readonly OvlLike[]): Set<string> {
  const out = new Set<string>();
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const o of overlays) {
      if (out.has(o.id) || !isOverlaySource(o.source)) continue;
      if (frontier.includes(o.source.slice("ovl:".length))) { out.add(o.id); next.push(o.id); }
    }
    frontier = next;
  }
  return out;
}

/** Remove an overlay AND everything chained on it (a dependent would have
 *  no source left). */
export function withoutOverlay<T extends OvlLike>(overlays: readonly T[], id: string): T[] {
  const drop = overlayDescendants(id, overlays);
  drop.add(id);
  return overlays.filter((o) => !drop.has(o.id));
}

/** Base indicator id whose output lines a source key carries: a sub-pane
 *  key → its base ("adx#i2" → "adx"); an overlay pane → the overlay's
 *  indicator (reg:harsi → "harsi", macd → "macd", rsi → "rsi"). */
export function sourceBaseId(source: string, overlays: readonly OvlLike[]): string {
  if (isOverlaySource(source)) {
    const o = findOverlay(source, overlays);
    if (!o) return "";
    return isRegOverlayType(o.type) ? o.type.slice(REG_OVERLAY_PREFIX.length) : o.type;
  }
  const h = source.indexOf("#");
  return h < 0 ? source : source.slice(0, h);
}

// ── "Apply indicator to this…" handoff ─────────────────────────────────────
// A sub-pane header asks the Indicators panel to open its overlay form with
// this pane preselected as the source. The panel may not be mounted yet (the
// host opens it in the same click), so the request is parked here AND
// announced; IndicatorOverlays consumes it on mount or on the event.

export const OVERLAY_SOURCE_EVENT = "reit-viz:overlay-source-request";
export type OverlaySourceRequest = { source: string; at: number };
let pendingRequest: OverlaySourceRequest | null = null;

export function requestOverlaySource(source: string): void {
  pendingRequest = { source, at: Date.now() };
  try { window.dispatchEvent(new CustomEvent(OVERLAY_SOURCE_EVENT, { detail: pendingRequest })); } catch { /* SSR */ }
}

/** Take a parked request (stale after 10 s — a later panel open ignores it). */
export function takeOverlaySourceRequest(): OverlaySourceRequest | null {
  const r = pendingRequest;
  pendingRequest = null;
  return r && Date.now() - r.at < 10_000 ? r : null;
}

/** Change signature for the publish de-dupe (stops re-render ping-pong). */
export function publishedSig(p: PublishedSource): string {
  const one = (d: LineData) =>
    d.length ? `${d.length}:${String(d[0].time)}:${String(d[d.length - 1].time)}:${d[d.length - 1].value}` : "0";
  return `${one(p.first)}|${p.lines.map((l) => `${l.key}=${one(l.data)}`).join(",")}`;
}
