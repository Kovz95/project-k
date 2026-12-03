// Ported from stockalert/apps/ui/web/lib/inbox-convert.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
// Proto -> plain JSON for in-app notifications, shared by the Server Actions
// (actions/inbox-actions.ts) and the live stream route
// (app/api/inbox/stream/route.ts). Server-side only.

import type { InboxNotification } from "../../../../server/stockAlerts/gen/inbox/v1/inbox";
import type { InboxNotificationData, InboxSystemLevel } from "@/stock-alerts/actions/inbox-actions";

const LEVELS: readonly string[] = ["info", "warning", "error"];

export function toInboxNotificationData(n: InboxNotification): InboxNotificationData {
  return {
    id: Number(n.id),
    createdAt: n.createdAt ? n.createdAt.toISOString() : null,
    source: n.source,
    alertId: n.alertId,
    alertName: n.alertName,
    ticker: n.ticker,
    pair: n.pair,
    stockName: n.stockName,
    timeframe: n.timeframe,
    exchange: n.exchange,
    economy: n.economy,
    isin: n.isin,
    conditions: (n.conditions ?? []).map((c) => ({
      text: c.text,
      timeframe: c.timeframe,
      met: c.met,
      valuesText: c.valuesText,
      readings: (c.readings ?? []).map((r) => ({
        op: r.op,
        left: r.left ?? null,
        right: r.right ?? null,
        leftLiteral: r.leftLiteral,
        rightLiteral: r.rightLiteral,
      })),
    })),
    channelIds: n.channelIds ?? [],
    starred: n.starred,
    system: n.system
      ? {
          kind: n.system.kind,
          level: (LEVELS.includes(n.system.level) ? n.system.level : "info") as InboxSystemLevel,
          title: n.system.title,
          lines: n.system.lines ?? [],
        }
      : null,
  };
}
