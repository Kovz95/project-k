// Viz's side of the Inbox pop-out (docs/inbox-popout-plan.md). The ported
// Inbox code imports this (the Next UI had a lib/inbox-window.ts of plain
// defaults in its place), so it gets:
//
// - "in view" (marks alerts read, and silences their ping): in a pop-out only
//   while it has focus. A pop-out is meant to stay on screen while you work in
//   another window, so being visible doesn't mean its alerts were seen.
// - quiet main windows: while a pop-out is open (it says so over a
//   BroadcastChannel), other viz windows skip toasts, sound and desktop
//   notifications for new alerts; the pop-out chimes and notifies instead.
//   Their badge and title count still update. A setting, on by default.
// - shared state: any Stock Alerts change in one window (read, star, mute)
//   makes the others refetch their inbox queries.
// - the Inbox header's Pop out and Keep on top buttons.
import * as React from "react";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowUpLeftIcon, PictureInPicture2Icon, SquareArrowOutUpRightIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { navigateToSection } from "@/stock-alerts/lib/nav";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { INBOX_POPOUT_NAME, isInboxKeptOnTop, isInboxPopout } from "@/lib/popout";
import { isPhoneApp } from "@/lib/phoneApp";
import { isMainWindowMessage, sendToMainWindow } from "./main-window";
import { openScreen } from "./open-screen";
import { openSetup } from "./setup-handoff";

export { isInboxPopout };

// ── in view ──

export function inboxInView(): boolean {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return false;
  return !isInboxPopout || document.hasFocus();
}

export function useInboxInView(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      window.addEventListener("focus", onChange);
      window.addEventListener("blur", onChange);
      return () => {
        document.removeEventListener("visibilitychange", onChange);
        window.removeEventListener("focus", onChange);
        window.removeEventListener("blur", onChange);
      };
    },
    inboxInView,
    () => true,
  );
}

// ── between windows ──

const BUS_NAME = "stock-alerts-inbox";
/** A pop-out says it's alive this often; one silent for ALIVE_MS is gone. */
const HEARTBEAT_MS = 4_000;
const ALIVE_MS = 10_000;

type BusMessage = { type: "hello" | "alive" | "bye" | "who" | "changed"; id?: string };

const popoutId = isInboxPopout ? Math.random().toString(36).slice(2) : "";
/** Open pop-outs (id → last heard from), as seen by a main window. */
const popouts = new Map<string, number>();
const popoutListeners = new Set<() => void>();

function notifyPopouts() {
  for (const l of popoutListeners) l();
}

/** Is an Inbox pop-out open (in this browser)? */
export function popoutOpen(): boolean {
  const now = Date.now();
  for (const [id, at] of popouts) if (now - at > ALIVE_MS) popouts.delete(id);
  return popouts.size > 0;
}

export function usePopoutOpen(): boolean {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    popoutListeners.add(bump);
    const t = setInterval(bump, ALIVE_MS / 2); // notice one that went silent
    return () => {
      popoutListeners.delete(bump);
      clearInterval(t);
    };
  }, []);
  return popoutOpen();
}

/**
 * Joins this window to the others: presence (a pop-out announces itself; a
 * main window asks who's there), and "changed" after any successful Stock
 * Alerts mutation here, on which the others refetch their inbox queries.
 * Returns the cleanup.
 */
export function connectInboxBus(queryClient: QueryClient): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const bus = new BroadcastChannel(BUS_NAME);
  const post = (m: BusMessage) => {
    try {
      bus.postMessage(m);
    } catch {
      // closed
    }
  };
  bus.onmessage = (e: MessageEvent<BusMessage>) => {
    const m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.type === "changed") {
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      return;
    }
    if (isInboxPopout) {
      if (m.type === "who") post({ type: "alive", id: popoutId });
      return;
    }
    if ((m.type === "hello" || m.type === "alive") && m.id) {
      const known = popouts.has(m.id);
      popouts.set(m.id, Date.now());
      if (!known) notifyPopouts();
    } else if (m.type === "bye" && m.id) {
      popouts.delete(m.id);
      notifyPopouts();
    }
  };
  const unsubscribe = queryClient.getMutationCache().subscribe((ev) => {
    if (ev.type === "updated" && ev.action.type === "success") post({ type: "changed" });
  });

  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const bye = () => post({ type: "bye", id: popoutId });
  if (isInboxPopout) {
    post({ type: "hello", id: popoutId });
    heartbeat = setInterval(() => post({ type: "alive", id: popoutId }), HEARTBEAT_MS);
    window.addEventListener("pagehide", bye);
  } else {
    post({ type: "who" });
  }
  return () => {
    clearInterval(heartbeat);
    if (isInboxPopout) {
      window.removeEventListener("pagehide", bye);
      bye();
    }
    unsubscribe();
    bus.close();
  };
}

// ── quiet while popped out ──

const QUIET_KEY = "reit-viz:inbox-quiet-while-popped-out";
const QUIET_EVENT = "reit-viz:inbox-quiet-changed";

function quietWhilePoppedOut(): boolean {
  try {
    return localStorage.getItem(QUIET_KEY) !== "0";
  } catch {
    return true;
  }
}

function setQuietWhilePoppedOut(on: boolean) {
  try {
    localStorage.setItem(QUIET_KEY, on ? "1" : "0");
  } catch {
    // private mode: stays on
  }
  window.dispatchEvent(new Event(QUIET_EVENT));
}

function useQuietWhilePoppedOut(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      window.addEventListener(QUIET_EVENT, onChange);
      window.addEventListener("storage", onChange);
      return () => {
        window.removeEventListener(QUIET_EVENT, onChange);
        window.removeEventListener("storage", onChange);
      };
    },
    quietWhilePoppedOut,
    () => true,
  );
}

export function inboxPingsElsewhere(): boolean {
  return !isInboxPopout && quietWhilePoppedOut() && popoutOpen();
}

// ── messages from a pop-out (in a main window) ──

/** Handles a pop-out's link (./main-window.ts) in this viz window. */
export function onMainWindowMessage(e: MessageEvent): void {
  if (e.origin !== window.location.origin || !isMainWindowMessage(e.data)) return;
  const m = e.data;
  if (m.type === "stock-alerts:navigate") navigateToSection(m.href);
  else if (m.type === "stock-alerts:charts") sendConfigToCharts(m.payload);
  else if (m.type === "stock-alerts:setup") openSetup(m.handoff);
  else if (m.type === "stock-alerts:screen") void openScreen(m.open);
  window.focus();
}

/** Listens for pop-out links in a main window. Returns the cleanup. */
export function connectMainWindow(): () => void {
  window.addEventListener("message", onMainWindowMessage);
  return () => window.removeEventListener("message", onMainWindowMessage);
}

// ── opening it ──

const POPOUT_GEOMETRY_KEY = "reit-viz:inbox-popout-window";
const KEEP_ON_TOP_GEOMETRY_KEY = "reit-viz:inbox-keep-on-top-window";

type Geometry = { width: number; height: number; left?: number; top?: number };

function readGeometry(key: string): Geometry | null {
  try {
    const g = JSON.parse(localStorage.getItem(key) ?? "null") as Geometry | null;
    return g && g.width >= 200 && g.height >= 200 ? g : null;
  } catch {
    return null;
  }
}

function writeGeometry(key: string, g: Geometry) {
  try {
    localStorage.setItem(key, JSON.stringify(g));
  } catch {
    // not remembered
  }
}

/** The pop-out's URL, on the view this window shows (channel or Starred). */
function popoutUrl(): string {
  const current = new URLSearchParams(window.location.search);
  const q = new URLSearchParams({ popout: "inbox" });
  const channel = current.get("channel");
  if (channel) q.set("channel", channel);
  else if (current.get("view") === "starred") q.set("view", "starred");
  return `${window.location.origin}/?${q.toString()}#/stock-alerts/inbox`;
}

/** Opens the pop-out, or brings the open one forward (it's a named window). */
export function openInboxPopout(): void {
  const saved = readGeometry(POPOUT_GEOMETRY_KEY);
  const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
  const width = saved?.width ?? 460;
  const height = saved?.height ?? Math.max(400, Math.min(scr.availHeight - 80, 900));
  const left = saved?.left ?? (scr.availLeft ?? 0) + scr.availWidth - width - 24;
  const top = saved?.top ?? (scr.availTop ?? 0) + 24;
  // An empty URL finds the open window without reloading it.
  const win = window.open("", INBOX_POPOUT_NAME, `popup,width=${width},height=${height},left=${left},top=${top}`);
  if (!win) {
    toast.error("The browser blocked the pop-out window", { description: "Allow pop-ups for this site, then try again." });
    return;
  }
  let blank = true;
  try {
    blank = win.location.href === "about:blank";
  } catch {
    // not readable: treat as new
  }
  if (blank) win.location.href = popoutUrl();
  win.focus();
}

/** Saves the pop-out's size and position as it changes (a real pop-out
 *  window only), so the next one opens where this one was. */
export function rememberPopoutGeometry(): () => void {
  if (window.name !== INBOX_POPOUT_NAME) return () => {};
  let last = "";
  const save = () => {
    const g = { width: window.innerWidth, height: window.innerHeight, left: window.screenX, top: window.screenY };
    const k = JSON.stringify(g);
    if (k === last) return;
    last = k;
    writeGeometry(POPOUT_GEOMETRY_KEY, g);
  };
  // Moving a window fires no event: look every couple of seconds.
  const t = setInterval(save, 2_000);
  window.addEventListener("pagehide", save);
  return () => {
    clearInterval(t);
    window.removeEventListener("pagehide", save);
  };
}

type DocumentPip = { window: Window | null; requestWindow(opts: { width: number; height: number }): Promise<Window> };

function documentPip(): DocumentPip | null {
  const d = (window as Window & { documentPictureInPicture?: DocumentPip }).documentPictureInPicture;
  return d ?? null;
}

/** Keep on top needs Document Picture-in-Picture (Chrome / Edge desktop). */
export const keepOnTopSupported: boolean = typeof window !== "undefined" && !isInboxPopout && documentPip() !== null;

/**
 * Opens the pop-out in a floating window that stays above every other app:
 * an iframe of the pop-out's URL in a Document Picture-in-Picture window. It
 * closes with this viz tab (moving between viz pages is fine).
 */
export async function openInboxKeepOnTop(): Promise<void> {
  const dpip = documentPip();
  if (!dpip) return;
  if (dpip.window) {
    dpip.window.focus();
    return;
  }
  const saved = readGeometry(KEEP_ON_TOP_GEOMETRY_KEY);
  let pip: Window;
  try {
    pip = await dpip.requestWindow({ width: saved?.width ?? 420, height: saved?.height ?? 640 });
  } catch (err) {
    toast.error("Couldn't open the floating window", { description: err instanceof Error ? err.message : String(err) });
    return;
  }
  const doc = pip.document;
  doc.title = "Inbox · Stock Alerts";
  doc.body.style.cssText = `margin:0;height:100vh;overflow:hidden;background:${getComputedStyle(document.body).backgroundColor}`;
  const frame = doc.createElement("iframe");
  frame.name = `${INBOX_POPOUT_NAME}-pip`;
  frame.title = "Stock Alerts inbox";
  frame.src = popoutUrl();
  frame.style.cssText = "display:block;width:100%;height:100%;border:0";
  doc.body.append(frame);
  // The iframe's links (./main-window.ts) post to this floating window.
  pip.addEventListener("message", onMainWindowMessage);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => writeGeometry(KEEP_ON_TOP_GEOMETRY_KEY, { width: pip.innerWidth, height: pip.innerHeight });
  pip.addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  });
  pip.addEventListener("pagehide", save);
}

// ── the Inbox header and the Notifications menu ──
// data-viz-only: the checker (scripts/verify-stock-alerts.mjs) leaves these out
// when it compares the Inbox with the old site, which has no pop-out.

export function InboxWindowControls(): React.ReactNode {
  // The phone app (docs/phone-app-plan.md) has no windows to pop out into.
  if (isPhoneApp) return null;
  if (isInboxPopout) {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => sendToMainWindow({ type: "stock-alerts:focus" })}
        title="Bring the viz window forward (links from here open there too)"
        data-testid="inbox-popout-return"
        data-viz-only
      >
        <ArrowUpLeftIcon />
        Viz
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3" data-viz-only>
      <Button
        size="sm"
        variant="outline"
        onClick={openInboxPopout}
        title="Open the inbox in a window of its own, to keep in view while you use viz"
        data-testid="inbox-popout"
      >
        <SquareArrowOutUpRightIcon />
        Pop out
      </Button>
      {keepOnTopSupported && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void openInboxKeepOnTop()}
          title="A floating inbox that stays above every other window (closes with this tab)"
          data-testid="inbox-keep-on-top"
        >
          <PictureInPicture2Icon />
          Keep on top
        </Button>
      )}
    </div>
  );
}

export function InboxWindowSettings(): React.ReactNode {
  const quiet = useQuietWhilePoppedOut();
  const open = usePopoutOpen();
  const id = React.useId();
  if (isPhoneApp) return null;
  if (isInboxPopout) {
    return (
      <p className="border-t border-border pt-3 text-xs text-muted-foreground" data-testid="inbox-popout-note">
        {isInboxKeptOnTop ? "This floating inbox" : "This pop-out"} shows new alerts in its feed, so it has no pop-ups.
        Sound and desktop notifications follow the settings above, and an alert counts as read once this window has
        focus.
      </p>
    );
  }
  return (
    <div className="flex items-start gap-2.5 border-t border-border pt-3">
      <Checkbox
        id={`${id}-quiet`}
        checked={quiet}
        onCheckedChange={(v) => setQuietWhilePoppedOut(v === true)}
        className="mt-0.5"
        data-testid="inbox-quiet-while-popped-out"
      />
      <div className="space-y-0.5">
        <Label htmlFor={`${id}-quiet`} className="text-sm font-medium">
          Quiet here while popped out
        </Label>
        <p className="text-xs text-muted-foreground">
          While the inbox is popped out or kept on top, only that window chimes and notifies.
          {open ? " It's open now." : ""}
        </p>
      </div>
    </div>
  );
}
