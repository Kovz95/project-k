// Ported from stockalert/apps/ui/web/lib/inbox-keys.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
// Keyboard shortcuts on /inbox (docs/IN_APP_ALERT_CHANNELS_PLAN.md, P6).
// InboxFeed handles the ones about alerts (j/k, s, c, e, h, Esc) and
// InboxContainer the ones about the page ([ ], /, r, ?).

/** The shortcuts, for the help dialog. */
export const INBOX_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["j", "k"], label: "Next / previous alert (j at the bottom loads older ones)" },
  { keys: ["s"], label: "Star or unstar the selected alert" },
  { keys: ["c"], label: "Copy the selected alert" },
  { keys: ["e"], label: "Edit the selected alert" },
  { keys: ["h"], label: "Trigger history for its ticker" },
  { keys: ["Esc"], label: "Clear the selection" },
  { keys: ["[", "]"], label: "Previous / next channel" },
  { keys: ["/"], label: "Search by ticker" },
  { keys: ["r"], label: "Mark this view read" },
  { keys: ["?"], label: "Show these shortcuts" },
];

/**
 * Whether a key press may run an inbox shortcut: not while typing in a field,
 * not with Ctrl/Cmd/Alt held (browser shortcuts), and not while a dialog,
 * menu or list box is open on top of the page.
 */
export function shortcutAllowed(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
  const t = e.target instanceof HTMLElement ? e.target : null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return false;
  return true;
}
