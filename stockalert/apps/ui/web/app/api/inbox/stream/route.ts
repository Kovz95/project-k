// Live in-app alerts as Server-Sent Events (docs/IN_APP_ALERT_CHANNELS_PLAN.md
// §8). Each browser tab holds one EventSource here; this handler holds one
// InboxService StreamNotifications call and re-sends its events:
//
//   id: <id>  event: notification  data: InboxNotificationData
//   id: <id>  event: heartbeat     data: {"latestId", "resync"}
//
// Every event carries an id, so the browser's Last-Event-ID is always the
// stream's position and a dropped connection resumes without gaps.

import { inboxClient } from "@/lib/grpc/channel";
import { toInboxNotificationData } from "@/lib/inbox-convert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SSE comment lines keep proxies (Cloudflare closes at 100 s) from timing out. */
const PING_MS = 15_000;
/** How long the browser waits before reconnecting after the stream ends. */
const RETRY_MS = 3_000;

function parseId(v: string | null): number {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function GET(request: Request) {
  // EventSource sends Last-Event-ID itself when it reconnects; ?after= lets a
  // new EventSource (opened after a failure) resume from the id it last saw.
  const afterId = Math.max(
    parseId(request.headers.get("last-event-id")),
    parseId(new URL(request.url).searchParams.get("after"))
  );
  const abort = new AbortController();
  const encoder = new TextEncoder();
  let open = true;
  let ping: ReturnType<typeof setInterval> | undefined;
  let finish = () => {};

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (s: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(s));
        } catch {
          open = false;
        }
      };
      finish = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        abort.abort();
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      request.signal.addEventListener("abort", finish);

      write(`retry: ${RETRY_MS}\n\n`); // sends the headers right away
      ping = setInterval(() => write(": ping\n\n"), PING_MS);
      try {
        for await (const ev of inboxClient.streamNotifications({ afterId }, { signal: abort.signal })) {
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
        if (!abort.signal.aborted) console.error("inbox stream:", err instanceof Error ? err.message : err);
      } finally {
        finish();
      }
    },
    cancel() {
      finish(); // the client went away: end the gRPC stream too
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform keeps Next's gzip (and other proxies) from buffering it.
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
