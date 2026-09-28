// Chart Wall launcher (docs/chart-wall-plan.md §5): open every page of a wall
// as a chrome-less pop-up, place pages across monitors (Window Management
// API when available), remember where the user leaves each window (per
// machine, per screen layout), dedupe windows that are already open, and
// close them all — all without window handles (`noopener`, §10.3).
import { useEffect, useRef, useState } from "react";
import { onWall, postWall, type WallGeom } from "@/lib/wallChannel";
import { wallPageUrl } from "@/lib/walls";

export interface ScreenInfo {
  label: string;
  left: number; top: number; width: number; height: number;
  availLeft: number; availTop: number; availWidth: number; availHeight: number;
  isPrimary: boolean;
}

export const hasWindowManagement = (): boolean => typeof window !== "undefined" && "getScreenDetails" in window;

/** Screens via the Window Management API (Chromium). Prompts for the
 *  `window-management` permission on first use — call from a click handler.
 *  Returns null when unsupported/denied (→ single current screen). */
export async function getScreens(): Promise<ScreenInfo[] | null> {
  if (!hasWindowManagement()) return null;
  try {
    const details: any = await (window as any).getScreenDetails();
    const screens: any[] = details?.screens ?? [];
    if (!screens.length) return null;
    return screens.map((s) => ({
      label: String(s.label ?? ""),
      left: s.left, top: s.top, width: s.width, height: s.height,
      availLeft: s.availLeft, availTop: s.availTop, availWidth: s.availWidth, availHeight: s.availHeight,
      isPrimary: !!s.isPrimary,
    }));
  } catch {
    return null;
  }
}

export function currentScreen(): ScreenInfo {
  const s: any = window.screen;
  return {
    label: "current",
    left: s.left ?? 0, top: s.top ?? 0, width: s.width, height: s.height,
    availLeft: s.availLeft ?? 0, availTop: s.availTop ?? 0, availWidth: s.availWidth, availHeight: s.availHeight,
    isPrimary: true,
  };
}

/** Identifies a monitor layout so remembered positions only apply on the
 *  same desk. */
export function screensFingerprint(screens: ScreenInfo[]): string {
  return screens.map((s) => `${s.left},${s.top},${s.width}x${s.height}`).sort().join("|");
}

// ── per-machine memory (localStorage) ──
const memKey = (wallId: string) => `reit-viz:wall-windows:${wallId}`;
const assignKey = (wallId: string) => `reit-viz:wall-screens:${wallId}`;

export interface WindowMemory { fingerprint: string; pages: Record<string, WallGeom> }

export function loadWindowMemory(wallId: string): WindowMemory | null {
  try { const raw = localStorage.getItem(memKey(wallId)); return raw ? (JSON.parse(raw) as WindowMemory) : null; } catch { return null; }
}
export function rememberWindowGeom(wallId: string, page: number, geom: WallGeom, fingerprint: string): void {
  try {
    const cur = loadWindowMemory(wallId);
    const next: WindowMemory = cur && cur.fingerprint === fingerprint ? cur : { fingerprint, pages: {} };
    const prev = next.pages[String(page)];
    if (prev && prev.left === geom.left && prev.top === geom.top && prev.width === geom.width && prev.height === geom.height) return;
    next.pages[String(page)] = { left: geom.left, top: geom.top, width: geom.width, height: geom.height, screen: geom.screen };
    localStorage.setItem(memKey(wallId), JSON.stringify(next));
  } catch {}
}
export function forgetWindowMemory(wallId: string): void {
  try { localStorage.removeItem(memKey(wallId)); } catch {}
}
export function loadScreenAssignment(wallId: string): Record<string, number> {
  try { const raw = localStorage.getItem(assignKey(wallId)); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
export function saveScreenAssignment(wallId: string, a: Record<string, number>): void {
  try { localStorage.setItem(assignKey(wallId), JSON.stringify(a)); } catch {}
}

/** Where each page goes: assignment (or round-robin) over screens, tiling
 *  within a screen when it holds more than one page. */
export function computePlacement(pages: number, screens: ScreenInfo[], assignment: Record<string, number> = {}): Record<string, WallGeom> {
  const S = Math.max(1, screens.length);
  const perScreen: number[][] = Array.from({ length: S }, () => []);
  for (let k = 0; k < pages; k++) {
    const a = assignment[String(k)];
    const idx = a != null && a >= 0 && a < S ? a : k % S;
    perScreen[idx].push(k);
  }
  const out: Record<string, WallGeom> = {};
  perScreen.forEach((list, si) => {
    const s = screens[si];
    const n = list.length;
    if (!n) return;
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const w = Math.floor(s.availWidth / cols), h = Math.floor(s.availHeight / rows);
    list.forEach((k, i) => {
      out[String(k)] = { left: s.availLeft + (i % cols) * w, top: s.availTop + Math.floor(i / cols) * h, width: w, height: h, screen: s.label };
    });
  });
  return out;
}

/** Open one page as a chrome-less pop-up. `noopener` → returns nothing. */
export function openWallPage(wallId: string, page: number, geom?: WallGeom | null): void {
  const url = wallPageUrl(wallId, page, true);
  const name = `reit-viz-wall-${wallId}-${page}`;
  const feats = ["popup=1", "noopener"];
  if (geom) feats.push(`left=${Math.round(geom.left)}`, `top=${Math.round(geom.top)}`, `width=${Math.round(geom.width)}`, `height=${Math.round(geom.height)}`);
  else feats.push("width=1280", "height=760");
  window.open(url, name, feats.join(","));
}

/** Open every page not already live. Positioned when screens are known:
 *  remembered geometry (same monitor layout) beats computed placement. */
export async function openWall(
  wallId: string,
  pages: number,
  live: Set<number>,
  opts: { positioned: boolean } = { positioned: true },
): Promise<{ opened: number[]; skipped: number[]; screens: number; positioned: boolean }> {
  let screens: ScreenInfo[] | null = null;
  if (opts.positioned) screens = (await getScreens()) ?? [currentScreen()];
  const fp = screens ? screensFingerprint(screens) : "";
  const mem = screens ? loadWindowMemory(wallId) : null;
  const remembered = mem && mem.fingerprint === fp ? mem.pages : {};
  const placed = screens ? computePlacement(pages, screens, loadScreenAssignment(wallId)) : {};
  const opened: number[] = [], skipped: number[] = [];
  for (let k = 0; k < pages; k++) {
    if (live.has(k)) { skipped.push(k); continue; }
    openWallPage(wallId, k, screens ? remembered[String(k)] ?? placed[String(k)] ?? null : null);
    opened.push(k);
  }
  return { opened, skipped, screens: screens?.length ?? 0, positioned: !!screens };
}

export function closeWall(wallId: string): void {
  postWall({ type: "closeAll", wallId });
}

// ── live presence of a wall's windows (controller side) ──
export interface LiveWindow { win: string; page: number; geom: WallGeom; lastSeen: number }
const STALE_MS = 4000;

export function useWallWindows(wallId: string, fingerprint?: string | null): Map<number, LiveWindow> {
  const [live, setLive] = useState<Map<number, LiveWindow>>(new Map());
  const ref = useRef<Map<number, LiveWindow>>(new Map());
  useEffect(() => {
    const emit = () => setLive(new Map(ref.current));
    const off = onWall((m) => {
      if (m.type === "hello" && m.wallId === wallId) {
        ref.current.set(m.page, { win: m.win, page: m.page, geom: m.geom, lastSeen: Date.now() });
        if (fingerprint) rememberWindowGeom(wallId, m.page, m.geom, fingerprint);
        emit();
      } else if (m.type === "bye" && m.wallId === wallId) {
        if (ref.current.get(m.page)?.win === m.win) { ref.current.delete(m.page); emit(); }
      }
    });
    postWall({ type: "ping", wallId });
    const prune = setInterval(() => {
      const now = Date.now();
      let changed = false;
      ref.current.forEach((v, k) => { if (now - v.lastSeen > STALE_MS) { ref.current.delete(k); changed = true; } });
      if (changed) emit();
    }, 1500);
    return () => { off(); clearInterval(prune); };
  }, [wallId, fingerprint]);
  return live;
}
