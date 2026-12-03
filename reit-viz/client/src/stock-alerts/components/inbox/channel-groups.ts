// Ported from stockalert/apps/ui/web/components/inbox/channel-groups.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import type { InboxChannelData } from "@/stock-alerts/actions/inbox-actions";

export const UNCATEGORIZED = "Uncategorized";

/** Channels grouped by category (alphabetical, uncategorized last), each
 *  group in position order. */
export function groupChannels(channels: InboxChannelData[]) {
  const groups = new Map<string, InboxChannelData[]>();
  for (const ch of channels) {
    const key = ch.category || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(ch);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([category, chs]) => ({
      category,
      label: category || UNCATEGORIZED,
      channels: [...chs].sort((x, y) => x.position - y.position || x.name.localeCompare(y.name)),
    }));
}
