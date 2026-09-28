// Cross-window bus for Chart Walls (docs/chart-wall-plan.md §5). Same origin,
// every tab / pop-up, no server round-trip. Pop-ups are opened with
// `noopener` (each gets its own renderer process — §10.3), so there is no
// window handle: everything — presence, geometry, close, live edits — goes
// over this channel.
import type { Wall } from "@/lib/walls";

export const WALL_CHANNEL = "reit-viz:wall";

/** Stable id for this realm (window/tab) for the life of the document. */
export const WIN_ID: string = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export interface WallGeom { left: number; top: number; width: number; height: number; screen?: string }

export type WallMsg =
  | { type: "ping"; wallId?: string }                                        // controller → windows: announce yourselves
  | { type: "hello"; wallId: string; page: number; win: string; geom: WallGeom; t: number } // window presence + geometry (heartbeat)
  | { type: "bye"; wallId: string; page: number; win: string }
  | { type: "walls"; walls: Wall[] }                                         // any writer → everyone: definitions changed
  | { type: "closeAll"; wallId?: string }
  | { type: "refresh"; wallId?: string }                                     // re-fetch tile data
  | { type: "focusTicker"; ticker: string | null }                           // highlight a tile everywhere
  | { type: "goto"; wallId: string; page: number }                           // ask the window showing this page to focus itself
  | { type: "crosshair"; wallId: string; win: string; time: string | number | null }; // hovered date → every tile in every window (opt-in)

let chan: BroadcastChannel | null = null;
function channel(): BroadcastChannel | null {
  if (chan) return chan;
  try {
    if (typeof BroadcastChannel === "undefined") return null;
    chan = new BroadcastChannel(WALL_CHANNEL);
    return chan;
  } catch {
    return null;
  }
}

export function postWall(msg: WallMsg): void {
  try { channel()?.postMessage(msg); } catch { /* structured-clone failure → ignore */ }
}

/** Subscribe; returns an unsubscribe. Messages from THIS realm are never
 *  delivered back to it (BroadcastChannel semantics). */
export function onWall(handler: (msg: WallMsg) => void): () => void {
  const c = channel();
  if (!c) return () => {};
  const h = (e: MessageEvent) => { const m = e.data as WallMsg; if (m && typeof m.type === "string") handler(m); };
  c.addEventListener("message", h);
  return () => c.removeEventListener("message", h);
}

export function currentGeom(): WallGeom {
  let screen: string | undefined;
  try { screen = (window.screen as any).label || undefined; } catch {}
  return { left: window.screenX, top: window.screenY, width: window.outerWidth, height: window.outerHeight, screen };
}
