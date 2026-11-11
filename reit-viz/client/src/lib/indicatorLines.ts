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
import { getIndicatorDef } from "./indicatorRegistry";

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
