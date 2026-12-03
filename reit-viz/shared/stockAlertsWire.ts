// Wire codec for the Stock Alerts bridge (POST /api/sa/:module/:fn).
//
// The alert UI was written against Next.js Server Actions, whose serializer
// keeps Date values, undefined arguments, NaN/Infinity and bigints. Plain JSON
// loses all of those, so both directions go through this codec: the ported
// action code and the hooks that call it then need no edits.
// (reit-viz/docs/stock-alerts-merge-plan.md §4.1)

const TAG = "__sa$";

type Tagged =
  | { [TAG]: "u" }
  | { [TAG]: "d"; v: string | null }
  | { [TAG]: "n"; v: string }
  | { [TAG]: "b"; v: string };

/** Encodes a value for JSON.stringify. */
export function toWire(value: unknown): unknown {
  if (value === undefined) return { [TAG]: "u" };
  if (value === null) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return { [TAG]: "d", v: Number.isNaN(t) ? null : value.toISOString() };
  }
  switch (typeof value) {
    case "number":
      return Number.isFinite(value) ? value : { [TAG]: "n", v: String(value) };
    case "bigint":
      return { [TAG]: "b", v: value.toString() };
    case "function":
    case "symbol":
      return { [TAG]: "u" };
    case "object": {
      if (Array.isArray(value)) return value.map(toWire);
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        // An undefined or function property is left out, as JSON would.
        if (v === undefined || typeof v === "function" || typeof v === "symbol") continue;
        out[k] = toWire(v);
      }
      return out;
    }
    default:
      return value;
  }
}

/** Decodes a value produced by toWire (after JSON.parse). */
export function fromWire(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(fromWire);
  const obj = value as Record<string, unknown>;
  if (typeof obj[TAG] === "string") {
    const t = obj as Tagged;
    switch (t[TAG]) {
      case "u":
        return undefined;
      case "d":
        return new Date(t.v === null ? NaN : t.v);
      case "n":
        return Number(t.v);
      case "b":
        return BigInt(t.v);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = fromWire(v);
  return out;
}
