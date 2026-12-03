// The Stock Alerts bridge: POST /api/sa/:module/:fn calls an exported function
// of one of the ported action modules (./actions, generated from the Next UI's
// Server Actions by scripts/stock-alerts-port.mjs) and returns its result.
//
// Only the modules listed in ./actions/index.ts are callable, and only their
// exported functions: the same surface the Server Actions exposed. Arguments
// and results go through shared/stockAlertsWire.ts. A thrown error comes back
// as { error } with status 500, and the client rethrows it with its message.
// (reit-viz/docs/stock-alerts-merge-plan.md §4.1)
import type { Express, Request, Response } from "express";
import { fromWire, toWire } from "@shared/stockAlertsWire";
import { ACTION_MODULES } from "./actions";
import { GRPC_ENDPOINT } from "./channel";

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function registerStockAlertsRoutes(app: Express) {
  app.post("/api/sa/:module/:fn", async (req: Request, res: Response) => {
    const { module, fn } = req.params as { module: string; fn: string };
    const mod = own(ACTION_MODULES, module) ? (ACTION_MODULES as Record<string, Record<string, unknown>>)[module] : undefined;
    const action = mod && own(mod, fn) ? mod[fn] : undefined;
    if (typeof action !== "function") {
      return res.status(404).json({ error: `Unknown stock alerts action ${module}.${fn}` });
    }
    const args = fromWire(req.body?.args ?? []);
    if (!Array.isArray(args)) return res.status(400).json({ error: "args must be an array" });
    try {
      const result = await (action as (...a: unknown[]) => unknown)(...args);
      res.json({ result: toWire(result) });
    } catch (e: any) {
      const message = e?.message ? String(e.message) : String(e);
      console.error(`[stock-alerts] ${module}.${fn} failed:`, message);
      if (!res.headersSent) res.status(500).json({ error: message });
    }
  });

  app.get("/api/sa/health", (_req, res) => res.json({ endpoint: GRPC_ENDPOINT, modules: Object.keys(ACTION_MODULES) }));
}
