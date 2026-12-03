// Live in-app alerts as Server-Sent Events: GET /api/sa/inbox/stream, a port
// of the Next UI's app/api/inbox/stream/route.ts (stockalert/apps/ui/web).
// Each browser tab holds one EventSource here (the Stock Alerts live
// provider); this handler holds one InboxService StreamNotifications call and
// re-sends its events:
//
//   id: <id>  event: notification  data: InboxNotificationData
//   id: <id>  event: heartbeat     data: {"latestId", "resync"}
//
// Every event carries an id, so the browser's Last-Event-ID is always the
// stream's position and a dropped connection resumes without gaps.
//
// Buffering: `Cache-Control: no-transform` makes viz's global compression()
// leave the response alone, and `X-Accel-Buffering: no` does the same for
// nginx; the ": ping" comments every 15 s keep nginx's 60 s read timeout from
// closing an idle stream. (reit-viz/docs/stock-alerts-merge-plan.md §4.1)
import type { Express, Request, Response } from "express";
import type { StreamNotificationsRequest, StreamNotificationsResponse } from "./gen/inbox/v1/inbox";
import { inboxClient } from "./channel";
import { toInboxNotificationData } from "@/stock-alerts/lib/inbox-convert";

/** How long the browser waits before reconnecting after the stream ends. */
const RETRY_MS = 3_000;

export type InboxStreamFn = (
  req: StreamNotificationsRequest,
  opts: { signal: AbortSignal },
) => AsyncIterable<StreamNotificationsResponse>;

const defaultStream: InboxStreamFn = (req, opts) => inboxClient.streamNotifications(req, opts);

function parseId(v: unknown): number {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function registerInboxStream(app: Express, { stream = defaultStream, pingMs = 15_000 } = {}) {
  app.get("/api/sa/inbox/stream", async (req: Request, res: Response) => {
    // EventSource sends Last-Event-ID itself when it reconnects; ?after= lets a
    // new EventSource (opened after a failure) resume from the id it last saw.
    const afterId = Math.max(parseId(req.get("last-event-id")), parseId(req.query.after));
    const abort = new AbortController();
    let open = true;
    let ping: ReturnType<typeof setInterval> | undefined;

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const write = (s: string) => {
      if (!open) return;
      res.write(s);
      (res as Response & { flush?: () => void }).flush?.();
    };
    const finish = () => {
      if (!open) return;
      open = false;
      clearInterval(ping);
      abort.abort();
      res.end();
    };
    // The client went away: end the gRPC stream too. (The response's close, not
    // the request's: a GET's request can close as soon as it has been read.)
    res.on("close", finish);

    write(`retry: ${RETRY_MS}\n\n`); // sends the headers right away
    ping = setInterval(() => write(": ping\n\n"), pingMs);
    try {
      for await (const ev of stream({ afterId }, { signal: abort.signal })) {
        if (ev.notification) {
          const n = toInboxNotificationData(ev.notification);
          write(`id: ${n.id}\nevent: notification\ndata: ${JSON.stringify(n)}\n\n`);
        } else if (ev.heartbeat) {
          const latestId = Number(ev.heartbeat.latestId);
          write(`id: ${latestId}\nevent: heartbeat\ndata: ${JSON.stringify({ latestId, resync: ev.heartbeat.resync })}\n\n`);
        }
      }
    } catch (err) {
      // The browser reconnects after RETRY_MS and resumes from its last id.
      if (!abort.signal.aborted) console.error("[stock-alerts] inbox stream:", err instanceof Error ? err.message : err);
    } finally {
      finish();
    }
  });
}
