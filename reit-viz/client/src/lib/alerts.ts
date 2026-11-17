// Client side of nightly screen alerts (docs/screen-alerts-plan.md):
// /api/alerts calls, the unread-count hook behind the nav bell, and the
// "open this screen with the alert's settings" hand-off that PagePresets
// consumes on mount.
import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/queryClient";
import type { AlertDefinition, AlertInboxHit } from "@shared/alerts";
import { alertSpecMetricHint } from "@/lib/alertApplyMetric";

export type { AlertDefinition, AlertInboxHit };
export interface AlertRunState { running: boolean; startedAt: string | null; done: number; total: number; lastSummary: string | null; lastFinishedAt: string | null; nextScheduledAt?: string | null }
export type AlertWithUnread = AlertDefinition & { unread: number };

export const ALERTS_CHANGED_EVENT = "reit-viz:alerts:changed";
const notifyChanged = () => window.dispatchEvent(new CustomEvent(ALERTS_CHANGED_EVENT));

async function call<T = any>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!(r.headers.get("content-type") || "").includes("application/json")) throw new Error("This server doesn't support alerts yet");
  const j = await r.json();
  if (!r.ok || j?.error) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j as T;
}

export const listAlerts = () => call<{ alerts: AlertWithUnread[]; run: AlertRunState }>("GET", "/api/alerts");
export async function createAlert(a: { name: string; screenId: string; route: string; presetKey?: string | null; config: unknown; spec: unknown; mode?: "new" | "every" }) {
  const r = await call<{ alert: AlertDefinition }>("POST", "/api/alerts", a);
  notifyChanged();
  return r.alert;
}
export async function updateAlert(id: number, patch: Partial<Pick<AlertDefinition, "name" | "enabled" | "mode" | "cooldownDays">>) {
  const r = await call<{ alert: AlertDefinition }>("POST", `/api/alerts/${id}/update`, patch);
  notifyChanged();
  return r.alert;
}
export async function deleteAlert(id: number) { await call("POST", `/api/alerts/${id}/delete`); notifyChanged(); }
export const runAlertsNow = (ids?: number[]) => call<{ started: boolean; run: AlertRunState; message?: string }>("POST", "/api/alerts/run", ids ? { ids } : {});
/** Inbox filter, applied server-side (listing AND "mark these read"). */
export interface HitFilter { alertId?: number; unread?: boolean; screenId?: string; dir?: "long" | "short"; q?: string }
export const listHits = (q: HitFilter & { limit?: number } = {}) => {
  const p = new URLSearchParams();
  if (q.alertId) p.set("alertId", String(q.alertId));
  if (q.unread) p.set("unread", "1");
  if (q.screenId) p.set("screenId", q.screenId);
  if (q.dir) p.set("dir", q.dir);
  if (q.q?.trim()) p.set("q", q.q.trim());
  if (q.limit) p.set("limit", String(q.limit));
  return call<{ hits: AlertInboxHit[]; total?: number }>("GET", `/api/alerts/hits?${p}`);
};
export const listRuns = (id: number) => call<{ runs: { id: number; ran_at: string; data_date: string | null; hit_count: number; new_count: number; ms: number; error: string | null }[] }>("GET", `/api/alerts/runs/${id}`);
export async function markRead(q: { ids?: number[]; all?: boolean; alertId?: number; filter?: HitFilter }) { await call("POST", "/api/alerts/hits/read", q); notifyChanged(); }

/** Unread hit count for the nav bell: polled every 5 min, on focus, and on local changes. */
export function useUnreadAlerts(): { unread: number; latest: string | null } {
  const [v, setV] = useState<{ unread: number; latest: string | null }>({ unread: 0, latest: null });
  useEffect(() => {
    let alive = true;
    const load = () => call<{ unread: number; latest: string | null }>("GET", "/api/alerts/unread-count")
      .then((r) => { if (alive) setV({ unread: r.unread ?? 0, latest: r.latest ?? null }); })
      .catch(() => {});
    load();
    const t = setInterval(load, 5 * 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("hashchange", load); // page changes (e.g. opening /alerts after a run)
    window.addEventListener(ALERTS_CHANGED_EVENT, load);
    return () => { alive = false; clearInterval(t); window.removeEventListener("focus", load); window.removeEventListener("hashchange", load); window.removeEventListener(ALERTS_CHANGED_EVENT, load); };
  }, []);
  return v;
}

// ── open a screen with an alert's settings ──
const APPLY_KEY = "reit-viz:alert-apply";
interface PendingApply { presetKey: string; config: unknown; highlight?: string; at: number; specMetric?: { metric: string; change?: string } }

/** Stash the alert's config for the screen's PagePresets to apply on mount. `spec` (optional,
 *  the alert's nightly spec) contributes only its metric / change (lib/alertApplyMetric), so a
 *  metric alert whose config predates config.metric still reopens on its metric. */
export function stashAlertApply(presetKey: string | null | undefined, config: unknown, highlight?: string, spec?: unknown): void {
  if (!presetKey) return;
  const specMetric = alertSpecMetricHint(spec);
  try { sessionStorage.setItem(APPLY_KEY, JSON.stringify({ presetKey, config, highlight, at: Date.now(), ...(specMetric ? { specMetric } : {}) } satisfies PendingApply)); } catch {}
}

/** presetKey of an optimizer page (PresetBar kind) — PresetBar applies it on open. */
export const alertPresetKey = (kind: string) => `optimizer:${kind}`;

/** Read-and-clear the pending config for `presetKey` (2-minute shelf life). */
export function takeAlertApply(presetKey: string): PendingApply | null {
  try {
    const raw = sessionStorage.getItem(APPLY_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingApply;
    if (p.presetKey !== presetKey) return null;
    sessionStorage.removeItem(APPLY_KEY);
    return Date.now() - p.at < 120_000 ? p : null;
  } catch { return null; }
}

/** Is a config pending for `presetKey` (without consuming it)? For pages that
 *  must first switch to the tab whose panel applies it. */
export function peekAlertApply(presetKey: string): boolean {
  try {
    const raw = sessionStorage.getItem(APPLY_KEY);
    if (!raw) return false;
    const p = JSON.parse(raw) as PendingApply;
    return p.presetKey === presetKey && Date.now() - p.at < 120_000;
  } catch { return false; }
}

/** For pages without PagePresets / PresetBar: when opened from an alert hit
 *  stashed under `presetKey`, call `apply(config)` once after mount (after the
 *  page's own restore). The alert must store the same presetKey. */
export function useAlertApply(presetKey: string, apply: (config: any) => void): void {
  // Exactly one argument: some pages pass handlers with their own optional 2nd parameter.
  useAlertApplyWithSpec(presetKey, (config) => apply(config));
}

/** useAlertApply that also hands over the alert spec's metric hint, for pages that run on a
 *  metric: alertMetricOf(config, specMetric) (lib/alertApplyMetric) picks the run's metric. */
export function useAlertApplyWithSpec(presetKey: string, apply: (config: any, specMetric: { metric: string; change?: string } | undefined) => void): void {
  useEffect(() => {
    const pending = takeAlertApply(presetKey);
    if (!pending) return;
    const t = setTimeout(() => { try { apply(pending.config, pending.specMetric); } catch { /* page rejected it */ } }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetKey]);
}

// ── Date range an alert re-screens with ─────────────────────────────────────
// Pages keep a preset chip AND the actual range, and they can disagree (a
// fresh page often starts on a default range while the chip says 10Y). Store
// the preset only when the range really is that preset (→ it rolls forward
// nightly); otherwise store the range itself, with an end that rolls to the
// run day when it was "today" at creation.
const dayOf = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "string" ? v.slice(0, 10)
    : v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null;
export interface AlertRange { datePreset: string; rollingEnd: boolean }
/** Spread into an alert spec in place of `datePreset` (resolved by rangeOf in server/alerts/adapters.ts). */
export function alertRange(dateRange: any, datePreset: string, presetRange: (p: string) => any): AlertRange {
  const today = new Date().toISOString().slice(0, 10);
  const p = datePreset && datePreset !== "custom" ? presetRange(datePreset) : null;
  const same = !!p && dayOf(p.start) === dayOf(dateRange?.start) && dayOf(p.end) === dayOf(dateRange?.end);
  const end = dayOf(dateRange?.end);
  return { datePreset: same ? datePreset : "custom", rollingEnd: !same && end != null && end >= today };
}
