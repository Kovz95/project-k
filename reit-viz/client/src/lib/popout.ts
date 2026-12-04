// The Stock Alerts Inbox pop-out (docs/inbox-popout-plan.md): a viz window
// that shows only the Inbox. Its Pop out button opens it as
// `/?popout=inbox#/stock-alerts/inbox` in a window named INBOX_POPOUT_NAME;
// Keep on top loads the same URL in an iframe named `<name>-pip`. The name
// keeps the mode when the window reloads, even if the query string has lost
// the flag. Read once at boot: it never changes for a window.
//
// Like kiosk windows (lib/kiosk.ts), a pop-out never mounts AutoSaveManager:
// its autosave would write that window's state over the shared
// `__autosave__` workspace.
export const INBOX_POPOUT_NAME = "stock-alerts-inbox";

export const isInboxPopout: boolean = (() => {
  try {
    return new URLSearchParams(window.location.search).get("popout") === "inbox" || window.name.startsWith(INBOX_POPOUT_NAME);
  } catch {
    return false;
  }
})();

/** The pop-out inside the Keep-on-top window (an iframe there). */
export const isInboxKeptOnTop: boolean = (() => {
  try {
    return isInboxPopout && window.self !== window.top;
  } catch {
    return isInboxPopout; // a cross-origin top would throw; ours never is
  }
})();
