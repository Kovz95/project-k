// Hooks for viz's Inbox pop-out window (reit-viz/docs/inbox-popout-plan.md).
// The alert app has no pop-out, so these are the plain defaults: the inbox is
// in view while its page is visible, and nothing else changes. Viz's port
// points every import of this file at its own version
// (reit-viz/scripts/stock-alerts-port.mjs, VIZ_OWN), where a pop-out counts
// as in view only while it has focus, other windows go quiet while one is
// open, and the Inbox header gets its Pop out buttons.
import * as React from "react";

/** This window is an Inbox pop-out. */
export const isInboxPopout = false;

/** Is the inbox in front of the user? Alerts it shows then count as seen:
 *  they're marked read, and don't ping. */
export function inboxInView(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "visible";
}

/** inboxInView(), as state that follows it. */
export function useInboxInView(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
    inboxInView,
    () => true
  );
}

/** Should this window stay quiet about new alerts, because an Inbox pop-out
 *  elsewhere shows them? */
export function inboxPingsElsewhere(): boolean {
  return false;
}

/** The pop-out buttons in the Inbox header. */
export function InboxWindowControls(): React.ReactNode {
  return null;
}

/** The pop-out setting in the Notifications menu. */
export function InboxWindowSettings(): React.ReactNode {
  return null;
}
