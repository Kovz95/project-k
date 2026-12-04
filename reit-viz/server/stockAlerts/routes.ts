// The Stock Alerts bridge: POST /api/sa/:module/:fn calls an exported function
// of one of the ported action modules (./actions, generated from the Next UI's
// Server Actions by scripts/stock-alerts-port.mjs) and returns its result.
//
// Only the modules listed in ./actions/index.ts (ported) and
// ./vizActions/index.ts (written in viz) are callable, and only their exported
// functions: the same surface the Server Actions exposed. Arguments
// and results go through shared/stockAlertsWire.ts. A thrown error comes back
// as { error } with status 500, and the client rethrows it with its message.
//
// Long calls (a price update runs for minutes): nginx drops an upstream that
// sends nothing for 60 s. So once a call has run for HEARTBEAT_AFTER_MS, the
// response starts as 200 and a space goes out every HEARTBEAT_EVERY_MS until
// the JSON follows (leading whitespace is valid JSON). An error after that
// point is still { error }, with status 200; the client checks the body.
// (reit-viz/docs/stock-alerts-merge-plan.md §4.1)
import type { Express, Request, Response } from "express";
import { fromWire, toWire } from "@shared/stockAlertsWire";
import { ACTION_MODULES } from "./actions";
import { VIZ_ACTION_MODULES } from "./vizActions";
import { GRPC_ENDPOINT } from "./channel";
import { registerInboxStream } from "./inboxStream";

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

type Modules = Record<string, Record<string, unknown>>;

const ALL_MODULES: Modules = { ...ACTION_MODULES, ...VIZ_ACTION_MODULES };

export function registerStockAlertsRoutes(
  app: Express,
  { modules = ALL_MODULES, heartbeatAfterMs = 20_000, heartbeatEveryMs = 15_000 } = {},
) {
  app.post("/api/sa/:module/:fn", async (req: Request, res: Response) => {
    const { module, fn } = req.params as { module: string; fn: string };
    const mod = own(modules, module) ? modules[module] : undefined;
    const action = mod && own(mod, fn) ? mod[fn] : undefined;
    if (typeof action !== "function") {
      return res.status(404).json({ error: `Unknown stock alerts action ${module}.${fn}` });
    }
    const args = fromWire(req.body?.args ?? []);
    if (!Array.isArray(args)) return res.status(400).json({ error: "args must be an array" });

    let streaming = false;
    let beat: ReturnType<typeof setInterval> | undefined;
    const pulse = () => {
      res.write(" ");
      (res as Response & { flush?: () => void }).flush?.(); // through compression()
    };
    const start = setTimeout(() => {
      streaming = true;
      res.status(200);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Accel-Buffering", "no");
      pulse();
      beat = setInterval(pulse, heartbeatEveryMs);
    }, heartbeatAfterMs);
    const send = (status: number, body: unknown) => {
      clearTimeout(start);
      if (beat) clearInterval(beat);
      if (streaming) res.end(JSON.stringify(body));
      else if (!res.headersSent) res.status(status).json(body);
    };

    try {
      const result = await (action as (...a: unknown[]) => unknown)(...args);
      send(200, { result: toWire(result) });
    } catch (e: any) {
      const message = e?.message ? String(e.message) : String(e);
      console.error(`[stock-alerts] ${module}.${fn} failed:`, message);
      send(500, { error: message });
    }
  });

  // Live inbox (Server-Sent Events), for the app-wide live provider.
  registerInboxStream(app);

  app.get("/api/sa/health", (_req, res) => res.json({ endpoint: GRPC_ENDPOINT, modules: Object.keys(modules) }));
}
