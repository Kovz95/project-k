// Stored numbers for the door's calls (docs/one-indicator-library-plan.md step 8 part 1). Until step 8 the door's tests
// compared each call with Charts' TypeScript; with the TypeScript deleted they hold each call to the numbers it gave
// when the two last agreed, written from the engine on 2026-12-21. A change to a call's numbers fails here: if it is
// meant, write them again and say why in the PR.
//   GOLDEN_WRITE=1 npx tsx --tsconfig tsconfig.json --test scripts/engine-charts.test.ts scripts/engine-research.test.ts
// A digest keeps, for each array of numbers, its length, how many readings it has, the largest reading's size and the
// readings at nine places along it (first, last and seven between), enough to catch a changed setting, warm-up or line
// without storing every bar. Anything else is kept as it is. Numbers match to 1e-9 of the array's largest.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const WRITE = process.env.GOLDEN_WRITE === "1";

type Digest = null | boolean | number | string | Digest[] | { [k: string]: Digest };
interface ArrayDigest { n: number; read: number; top: number; at: (number | null)[] }

const isNumArray = (x: unknown): x is ArrayLike<number | null | undefined> =>
  (Array.isArray(x) && x.length > 0 && x.every((v) => v == null || typeof v === "number")) || ArrayBuffer.isView(x);

const round = (v: number): number => Number(v.toPrecision(12));

function arrayDigest(a: ArrayLike<number | null | undefined>): ArrayDigest {
  const n = a.length;
  let read = 0, top = 0;
  for (let i = 0; i < n; i++) {
    const v = a[i];
    if (v != null && Number.isFinite(v)) { read++; top = Math.max(top, Math.abs(v)); }
  }
  const at: (number | null)[] = [];
  for (let k = 0; k < 9 && n > 0; k++) {
    const v = a[Math.round((k * (n - 1)) / 8)];
    at.push(v != null && Number.isFinite(v) ? round(v) : null);
  }
  return { n, read, top: round(top), at };
}

/** A value's digest: arrays of numbers shortened as above, points ({ time, value }[]) by their values and first time. */
export function digest(x: unknown): Digest {
  if (x == null) return null;
  if (typeof x === "number") return Number.isFinite(x) ? round(x) : null;
  if (typeof x === "boolean" || typeof x === "string") return x;
  if (isNumArray(x)) return { _a: arrayDigest(x) as unknown as Digest };
  if (Array.isArray(x)) {
    if (x.length > 0 && x.every((p) => p && typeof p === "object" && "time" in p && "value" in p && Object.keys(p).length === 2)) {
      return { _p: { first: String((x[0] as { time: unknown }).time), last: String((x.at(-1) as { time: unknown }).time), ...arrayDigest(x.map((p) => (p as { value: number }).value)) } as unknown as Digest };
    }
    if (x.length > 40) return { _n: x.length, head: x.slice(0, 20).map(digest), tail: x.slice(-20).map(digest) };
    return x.map(digest);
  }
  if (x instanceof Map) return digest(Object.fromEntries(x));
  if (typeof x === "object") {
    const out: Record<string, Digest> = {};
    for (const k of Object.keys(x as object).sort()) {
      const v = (x as Record<string, unknown>)[k];
      if (typeof v !== "function") out[k] = digest(v);
    }
    return out;
  }
  return String(x);
}

/** Differences between a stored digest and a new one, as paths; numbers to 1e-9 of their array's largest. */
function compare(want: Digest, have: Digest, at: string, out: string[], top = 0): void {
  if (out.length > 20) return;
  if (typeof want === "number" && typeof have === "number") {
    if (Math.abs(want - have) > 1e-9 * Math.max(top, Math.abs(want), Math.abs(have), 1e-300)) out.push(`${at}: ${want} → ${have}`);
    return;
  }
  if (want === null || have === null || typeof want !== "object" || typeof have !== "object") {
    if (want !== have) out.push(`${at}: ${JSON.stringify(want)} → ${JSON.stringify(have)}`);
    return;
  }
  if (Array.isArray(want) !== Array.isArray(have)) { out.push(`${at}: its shape changed`); return; }
  const w = want as Record<string, Digest>, h = have as Record<string, Digest>;
  const keys = new Set([...Object.keys(w), ...Object.keys(h)]);
  const t = typeof w.top === "number" ? Math.max(top, w.top) : top;
  for (const k of keys) {
    if (!(k in w)) { out.push(`${at}.${k}: new`); continue; }
    if (!(k in h)) { out.push(`${at}.${k}: gone`); continue; }
    compare(w[k], h[k], `${at}.${k}`, out, k === "top" || k === "n" || k === "read" ? 0 : t);
  }
}

/** One test file's stored numbers: `hold(label, value)` each call, then `done()` checks them all (or writes them). */
export function golden(file: string) {
  const at = path.resolve(import.meta.dirname, "fixtures", file);
  const seen = new Map<string, Digest>();
  return {
    hold(label: string, value: unknown): void {
      assert.ok(!seen.has(label), `${label} is held twice`);
      seen.set(label, digest(value));
    },
    /** Checks what this test held against the file (writes it with GOLDEN_WRITE=1). Labels are per test: `prefix`. */
    done(prefix: string): void {
      const mine = [...seen].filter(([k]) => k.startsWith(prefix));
      assert.ok(mine.length > 0, `${prefix}: nothing held`);
      const stored: Record<string, Digest> = fs.existsSync(at) ? JSON.parse(fs.readFileSync(at, "utf8")) : {};
      if (WRITE) {
        for (const k of Object.keys(stored)) if (k.startsWith(prefix)) delete stored[k];
        for (const [k, v] of mine) stored[k] = v;
        // One label a line, so a change shows as the labels it touches.
        const lines = Object.keys(stored).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(stored[k])}`);
        fs.writeFileSync(at, `{\n${lines.join(",\n")}\n}\n`);
        return;
      }
      const diffs: string[] = [];
      for (const [k, v] of mine) {
        if (!(k in stored)) { diffs.push(`${k}: not stored (GOLDEN_WRITE=1 writes it)`); continue; }
        compare(stored[k], v, k, diffs);
      }
      const gone = Object.keys(stored).filter((k) => k.startsWith(prefix) && !seen.has(k));
      for (const k of gone) diffs.push(`${k}: stored but no longer computed`);
      assert.deepEqual(diffs.slice(0, 20), [], `${diffs.length} differences from scripts/fixtures/${file}`);
    },
  };
}
