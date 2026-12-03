// Client side of the Stock Alerts bridge. The generated stubs in ../actions/
// call `remote<typeof Module>("module-name")`, so every ported hook keeps
// calling e.g. getDashboardStats() as it did with Next's Server Actions; each
// call becomes POST /api/sa/<module>/<fn> (server/stockAlerts/routes.ts).
import { fromWire, toWire } from "@shared/stockAlertsWire";

type Remote<M> = {
  [K in keyof M as M[K] extends (...args: any[]) => any ? K : never]: M[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never;
};

async function call(module: string, fn: string, args: unknown[]): Promise<unknown> {
  const res = await fetch(`/api/sa/${module}/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ args: toWire(args) }),
  });
  let body: { result?: unknown; error?: string } | null = null;
  try {
    body = await res.json();
  } catch {
    // An HTML page (proxy error, unmatched route) instead of JSON.
  }
  if (!res.ok || !body || body.error !== undefined) {
    throw new Error(body?.error || `${module}.${fn} failed (HTTP ${res.status})`);
  }
  return fromWire(body.result);
}

export function remote<M>(module: string): Remote<M> {
  return new Proxy({} as Remote<M>, {
    get: (_target, fn) =>
      typeof fn === "string" ? (...args: unknown[]) => call(module, fn, args) : undefined,
  });
}
