// Ported from stockalert/apps/ui/web/components/inbox/inbox-live-status.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useAtomValue } from "jotai";
import { cn } from "@/lib/utils";
import { inboxLiveStatusAtom } from "@/stock-alerts/lib/store/inbox-live";

const STATES = {
  connecting: { label: "Connecting…", dot: "bg-muted-foreground", hint: "Opening the live connection." },
  live: { label: "Live", dot: "bg-emerald-500", hint: "New alerts appear as soon as they're stored." },
  reconnecting: {
    label: "Reconnecting…",
    dot: "bg-amber-500",
    hint: "The live connection dropped. Checking every 30 s until it's back; nothing is lost.",
  },
} as const;

/** The live stream's state, for the Inbox header. */
export function InboxLiveStatus({ className }: { className?: string }) {
  const s = STATES[useAtomValue(inboxLiveStatusAtom)];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)} title={s.hint} role="status">
      <span className={cn("size-2 rounded-full", s.dot)} aria-hidden />
      {s.label}
    </span>
  );
}
