// Which new alerts get your attention, and what the ping says. The Inbox's
// live provider pings by these rules (toast, sound, desktop notification), and
// so do the phone app's push notifications (server/stockAlerts/push/), so the
// two never disagree. Plain code: the server imports it.
// (docs/phone-app-plan.md §5)
import type { InboxChannelsData, InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { alertTitle, displayAlertName, parseTimeframe, screenNames } from "@/stock-alerts/lib/inbox-format";
import { localizeJobLine, type TimeView } from "@/lib/timeFormat";
import { sharedTimeframe, TIMEFRAME_COLORS, type TimeframeKey } from "@/stock-alerts/lib/timeframe-colors";

/** Only in muted channels: stored and counted, but no ping. */
export function onlyMuted(n: InboxNotificationData, channels: InboxChannelsData | undefined): boolean {
  if (!channels || n.channelIds.length === 0) return false;
  const muted = new Map(channels.channels.map((c) => [c.id, c.muted]));
  return n.channelIds.every((id) => muted.get(id) === true);
}

/**
 * Does n ping at all? Routine worker status (started, complete, online) is
 * stored and counted but never pings; skipped and failed jobs do. Alerts only
 * in muted channels don't.
 */
export function pingWorthy(n: InboxNotificationData, channels: InboxChannelsData | undefined): boolean {
  return n.system?.level !== "info" && !onlyMuted(n, channels);
}

/** One line about n: the alert's name, else its first condition; a status event's first line. */
export function pingSummary(n: InboxNotificationData): string {
  if (n.system) return n.system.lines[0] ?? "";
  if (n.screen) return screenNames(n.screen, 6);
  return displayAlertName(n.alertName, n.ticker, n.stockName) || n.conditions.find((c) => c.text.trim())?.text || "";
}

/** The Inbox view (a section href) that shows n: its channel when it went to one. */
export function pingLink(n: InboxNotificationData): string {
  return n.channelIds.length === 1 ? `/inbox?channel=${n.channelIds[0]}` : "/inbox";
}

export type PingText = { title: string; body: string; href: string };

/** One ping for alerts that arrived together: one alert's title and summary, or "3 new alerts". */
export function batchPing(batch: InboxNotificationData[]): PingText {
  if (batch.length === 1) {
    const n = batch[0];
    return { title: alertTitle(n), body: pingSummary(n), href: pingLink(n) };
  }
  const more = batch.length > 3 ? `, +${batch.length - 3} more` : "";
  // All in the same one channel: open it.
  const channel = batch[0]?.channelIds.length === 1 ? batch[0].channelIds[0] : "";
  const sameChannel = channel !== "" && batch.every((n) => n.channelIds.length === 1 && n.channelIds[0] === channel);
  return {
    title: `${batch.length} new alerts`,
    body: batch.slice(0, 3).map(alertTitle).join(", ") + more,
    href: sameChannel ? `/inbox?channel=${channel}` : "/inbox",
  };
}

/**
 * The timeframe a ping is coloured by (docs/inbox-timeframe-colors-plan.md):
 * alerts that all share one. A status event or a nightly screen in the batch
 * gives none, as does a mix of timeframes.
 */
export function pingTimeframe(batch: InboxNotificationData[]): TimeframeKey | "" {
  if (batch.some((n) => n.system || n.screen)) return "";
  return sharedTimeframe(batch.map((n) => n.timeframe));
}

/**
 * The title with the timeframe's emoji circle in front ("🔵 Apple Inc. — AAPL"),
 * for notifications the phone or the desktop draws, which can't be coloured.
 * The in-app toast shows a coloured dot instead.
 */
export function withTimeframeEmoji(ping: PingText, batch: InboxNotificationData[]): PingText {
  const tf = pingTimeframe(batch);
  return tf ? { ...ping, title: `${TIMEFRAME_COLORS[tf].emoji} ${ping.title}` } : ping;
}

const MAX_CONDITIONS = 2;

/**
 * A push notification's text. One alert gets more than a toast's one line,
 * since the lock screen shows it alone: its name, the conditions that held with
 * their values (as on the card), then timeframe and exchange. A job's lines hold
 * the one time in a notification; it is written in `view`'s zone and clock when
 * that's known (shared/timeZonePref.ts viewForDevice). The title starts with
 * the timeframe's emoji when the alerts share one (withTimeframeEmoji).
 */
export function pushText(batch: InboxNotificationData[], view?: TimeView): PingText {
  const ping = withTimeframeEmoji(batchPing(batch), batch);
  if (batch.length !== 1) return ping;
  const n = batch[0];
  if (n.system) return { ...ping, body: n.system.lines.slice(0, 3).map((l) => (view ? localizeJobLine(l, view) : l)).join("\n") };
  if (n.screen) return { ...ping, body: `${screenNames(n.screen, 12)}\n${n.screen.kind}` };
  const lines: string[] = [];
  const name = displayAlertName(n.alertName, n.ticker, n.stockName);
  if (name) lines.push(name);
  const conditions = n.conditions.filter((c) => c.text.trim() && c.met);
  for (const c of conditions.slice(0, MAX_CONDITIONS)) {
    const values = c.valuesText.replaceAll("**", "").trim();
    lines.push(values ? `${c.text.trim()} → ${values}` : c.text.trim());
  }
  if (conditions.length > MAX_CONDITIONS) lines.push(`+${conditions.length - MAX_CONDITIONS} more conditions`);
  const where = [n.timeframe ? parseTimeframe(n.timeframe).label || n.timeframe : "", n.exchange].filter(Boolean).join(" · ");
  if (where) lines.push(where);
  return { ...ping, body: lines.join("\n") };
}
