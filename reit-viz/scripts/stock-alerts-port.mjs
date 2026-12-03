#!/usr/bin/env node
// Ports pages of the stock alert app's Next.js UI (stockalert/apps/ui/web) into
// viz's Stock Alerts section. Plan: reit-viz/docs/stock-alerts-merge-plan.md §4.
//
//   node scripts/stock-alerts-port.mjs           write the ported files
//   node scripts/stock-alerts-port.mjs --check   exit 1 if any copy is stale
//
// The entry files are listed in scripts/stock-alerts-port.json (each phase adds
// its pages). The script follows their imports and, for every file reached:
//
// - actions/*.ts (Server Actions) → server/stockAlerts/actions/, minus "use
//   server", plus a generated client stub in client/src/stock-alerts/actions/
//   that calls it through POST /api/sa/:module/:fn, and the module registry
//   server/stockAlerts/actions/index.ts;
// - every other file → client/src/stock-alerts/<same path>, with next/link and
//   next/navigation swapped for lib/nav, the "@/" imports re-pointed, and the
//   Tailwind v4 classes rewritten for viz's Tailwind v3.
//
// Not ported, because viz provides its own: components/ui/* (adapters in
// client/src/stock-alerts/components/ui/, written by hand), lib/utils (viz's
// cn), hooks/use-mobile (viz's), lib/grpc/channel (server/stockAlerts/channel),
// and gen/ts (the buf output in server/stockAlerts/gen).
//
// The copies are generated: fix the original, a rule here, or an adapter, then
// re-run. Never edit a copy by hand. After changing a ported file in the Next
// app, re-run this (until the Next UI is deleted in P8); --check lists stale
// copies and missing adapters.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.resolve(VIZ, "../stockalert/apps/ui/web");
const GEN_TS = path.resolve(VIZ, "../stockalert/gen/ts");
const SERVER_ACTIONS = path.join(VIZ, "server/stockAlerts/actions");
const SERVER_GEN = path.join(VIZ, "server/stockAlerts/gen");
const CLIENT = path.join(VIZ, "client/src/stock-alerts");
const CHECK = process.argv.includes("--check");

const manifest = JSON.parse(fs.readFileSync(path.join(VIZ, "scripts/stock-alerts-port.json"), "utf8"));

// ── import closure ──────────────────────────────────────────────────────────
const EXTS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;

function resolveSpec(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(WEB, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const e of EXTS) {
    const f = base + e;
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  throw new Error(`${rel(from)}: cannot resolve "${spec}"`);
}
const rel = (f) => path.relative(WEB, f).replaceAll("\\", "/");
const isGen = (f) => !path.relative(GEN_TS, f).startsWith("..");

/** Where a file of the Next app goes, or null when viz supplies its own. */
function kindOf(f) {
  if (isGen(f)) return "gen";
  const r = rel(f);
  if (r.startsWith("components/ui/")) return "ui";
  if (r === "lib/utils.ts" || r === "hooks/use-mobile.ts" || r === "lib/grpc/channel.ts") return "viz";
  if (/^actions\/[^/]+\.ts$/.test(r)) return "action";
  return "client";
}

const seen = new Set();
function walk(f) {
  if (seen.has(f)) return;
  seen.add(f);
  if (kindOf(f) !== "client" && kindOf(f) !== "action") return;
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(IMPORT_RE)) {
    const r = resolveSpec(f, m[1] || m[2] || m[3]);
    if (r) walk(r);
  }
}
for (const e of manifest.entries) walk(path.join(WEB, e));

// ── rewrites ────────────────────────────────────────────────────────────────
const toPosix = (p) => p.replaceAll("\\", "/");
function relImport(fromFile, target) {
  let r = toPosix(path.relative(path.dirname(fromFile), target)).replace(/\.tsx?$/, "");
  return r.startsWith(".") ? r : "./" + r;
}

// viz theme tokens hold bare HSL triplets ("201 92% 28%"); the alert app's hold
// whole colours. A bare var(--token) used as a colour becomes hsl(var(--token)).
const css = fs.readFileSync(path.join(VIZ, "client/src/index.css"), "utf8");
const rootBlock = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
const HSL_TOKENS = [...rootBlock.matchAll(/(--[a-z0-9-]+):\s*[\d.]+ [\d.]+% [\d.]+%;/g)].map((m) => m[1]);
const HSL_RE = new RegExp(`(?<!hsl\\()var\\((${HSL_TOKENS.map((t) => t.replace(/-/g, "\\-")).join("|")})\\)`, "g");

const warnings = [];

/** Splits "a:[&_b]:c" into ["a", "[&_b]", "c"] (colons inside [] don't split). */
function splitVariants(t) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "[") depth++;
    else if (t[i] === "]") depth--;
    else if (t[i] === ":" && depth === 0) {
      out.push(t.slice(start, i));
      start = i + 1;
    }
  }
  out.push(t.slice(start));
  return out;
}

/** Tailwind v4 → v3 inside one class-name token. */
function twToken(tok) {
  let t = tok;
  // `**:data-[slot=x]:util` (all descendants) → `[&_[data-slot=x]]:util`
  t = t.replace(/^\*\*:data-\[([^\]]+)\]:/, "[&_[data-$1]]:");
  // `has-data-[slot=x]:` → `has-[[data-slot=x]]:`
  t = t.replace(/has-data-\[([^\]]+)\]:/g, "has-[[data-$1]]:");
  // `[.border-b]:util` (v4 bare selector variant) → `[&.border-b]:util`
  t = t.replace(/(^|:)\[(\.[\w-]+)\]:/g, "$1[&$2]:");
  // CSS-variable shorthand `bg-(--x)` → `bg-[var(--x)]`
  t = t.replace(/-\((--[\w-]+)\)/g, "-[var($1)]");
  const parts = splitVariants(t);
  let u = parts.pop();
  // important suffix `util!` → v3 prefix `!util`
  if (/[^!]!$/.test(u)) u = "!" + u.slice(0, -1);
  // v4 applies stacked variants left to right, v3 right to left: reverse them
  // (`*:data-[slot=card]:x` → `data-[slot=card]:*:x`), as the v4 upgrade guide
  // says for order-sensitive stacks; for the others the order doesn't matter.
  parts.reverse();
  // renamed utilities
  const neg = u.startsWith("!") ? "!" : "";
  u = u.slice(neg.length);
  const RENAMES = {
    "outline-hidden": "outline-none",
    "shadow-xs": "shadow-sm",
    "shadow-sm": "shadow",
    "rounded-xs": "rounded-sm",
    "ring-3": "ring",
  };
  if (RENAMES[u]) u = RENAMES[u];
  u = u.replace(/^bg-linear-to-/, "bg-gradient-to-");
  parts.push(neg + u);
  t = parts.join(":");
  if (/(^|:)(not-|in-|\*\*:)|starting:|field-sizing|inset-shadow|text-shadow/.test(t)) warnings.push(`unsupported Tailwind v4 class "${tok}"`);
  return t;
}

/** Rewrites class tokens inside string literals that look like class lists. */
function rewriteClasses(src) {
  return src.replace(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g, (whole, q, body) => {
    if (q === "`" && body.includes("${")) {
      return q + body.replace(/(^|\})([^$]*?)(\$\{|$)/g, (m, a, txt, b) => a + txt.split(/(\s+)/).map((x) => (/\s/.test(x) || !x ? x : twToken(x))).join("") + b) + q;
    }
    // Only strings made of class-like tokens (no imports, URLs, sentences).
    if (!/^[\w\-:/[\]()=.!*@&>%#,'_~+ ]*$/.test(body) || !/[a-z]-|^[a-z]+$/.test(body) || body.includes("//")) return whole;
    return q + body.split(/(\s+)/).map((x) => (/\s/.test(x) || !x ? x : twToken(x))).join("") + q;
  });
}

function rewriteImports(src, fromFile, destFile, isServer) {
  return src.replace(IMPORT_RE, (whole, a, b, c) => {
    const spec = a || b || c;
    let next = null;
    if (spec === "next/link" || spec === "next/navigation") {
      if (isServer) throw new Error(`${rel(fromFile)}: ${spec} in a server action`);
      next = "@/stock-alerts/lib/nav";
    } else if (spec.startsWith("next/")) {
      throw new Error(`${rel(fromFile)}: no port for "${spec}" yet`);
    } else if (spec.startsWith("@/") || spec.startsWith(".")) {
      const target = resolveSpec(fromFile, spec);
      const k = kindOf(target);
      if (k === "gen") next = relImport(destFile, path.join(SERVER_GEN, path.relative(GEN_TS, target)));
      else if (k === "viz") {
        const r = rel(target);
        if (r === "lib/grpc/channel.ts") next = isServer ? "../channel" : null;
        else next = r === "lib/utils.ts" ? "@/lib/utils" : "@/hooks/use-mobile";
        if (!next) throw new Error(`${rel(fromFile)}: the gRPC channel is server-only`);
      } else if (k === "action") {
        next = isServer ? "./" + path.basename(target, ".ts") : "@/stock-alerts/" + rel(target).replace(/\.ts$/, "");
      } else {
        next = "@/stock-alerts/" + rel(target).replace(/\.tsx?$/, "").replace(/\/index$/, "");
      }
    }
    return next ? whole.replace(spec, next) : whole;
  });
}

const header = (r) => `// Ported from stockalert/apps/ui/web/${r} by scripts/stock-alerts-port.mjs.\n// Generated: edit the original (or the script), not this copy.\n`;

function checkReact19(src, r) {
  if (/\buse(ActionState|Optimistic|FormStatus)\b|\buse\(/.test(src)) warnings.push(`${r}: React 19-only hook`);
  if (/<\w+Context\s+value=/.test(src)) warnings.push(`${r}: React 19 <Context value> provider`);
  if (/from ["']zod["']/.test(src)) warnings.push(`${r}: zod (v4 in the alert app, v3 in viz) — check`);
}

// ── generate ────────────────────────────────────────────────────────────────
// Line endings do not count: git may check files out with CRLF on Windows.
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const outputs = new Map(); // abs path → content
const actionModules = [];

for (const f of [...seen].sort()) {
  const r = rel(f);
  const k = kindOf(f);
  if (k === "action") {
    const name = path.basename(f, ".ts");
    const dest = path.join(SERVER_ACTIONS, name + ".ts");
    let src = read(f).replace(/^\s*["']use server["'];?\s*\n/, "");
    src = rewriteImports(src, f, dest, true);
    outputs.set(dest, header(r) + src);
    const fns = [...src.matchAll(/^export\s+async\s+function\s*\*?\s*(\w+)/gm)].map((m) => m[1]);
    const other = [...src.matchAll(/^export\s+(?:const|let|var|function|class)\s+(\w+)/gm)].map((m) => m[1]).filter((n) => !fns.includes(n));
    if (other.length) warnings.push(`${r}: non-async exports ${other.join(", ")} are not callable from the client`);
    actionModules.push(name);
    const stub = path.join(CLIENT, "actions", name + ".ts");
    const target = relImport(stub, dest);
    outputs.set(
      stub,
      `// Client stub for server/stockAlerts/actions/${name}.ts, generated by\n// scripts/stock-alerts-port.mjs: each function is a call to POST /api/sa/${name}/<fn>.\n` +
        `import type * as M from "${target}";\nimport { remote } from "@/stock-alerts/lib/remote";\n\nexport type * from "${target}";\n\n` +
        `export const {\n${fns.map((n) => `  ${n},`).join("\n")}\n} = remote<typeof M>("${name}");\n`,
    );
  } else if (k === "client") {
    const dest = path.join(CLIENT, r);
    let src = read(f).replace(/^\s*["']use client["'];?\s*\n/, "");
    checkReact19(src, r);
    src = rewriteImports(src, f, dest, false);
    src = rewriteClasses(src);
    src = src.replace(HSL_RE, "hsl(var($1))");
    outputs.set(dest, header(r) + src);
  }
}

outputs.set(
  path.join(SERVER_ACTIONS, "index.ts"),
  `// The action modules callable through POST /api/sa/:module/:fn (routes.ts).\n// Generated by scripts/stock-alerts-port.mjs.\n` +
    actionModules.map((n) => `import * as ${camel(n)} from "./${n}";`).join("\n") +
    `\n\nexport const ACTION_MODULES = {\n${actionModules.map((n) => `  "${n}": ${camel(n)},`).join("\n")}\n} as const;\n`,
);
function camel(n) {
  return n.replace(/-(\w)/g, (_, c) => c.toUpperCase());
}

// Adapters the ported code needs but that don't exist yet.
const uiNeeded = [...seen].filter((f) => kindOf(f) === "ui").map((f) => path.basename(f).replace(/\.tsx?$/, ""));
const uiMissing = uiNeeded.filter((n) => !fs.existsSync(path.join(CLIENT, "components/ui", n + ".tsx")) && !fs.existsSync(path.join(CLIENT, "components/ui", n + ".ts")));

let stale = 0;
for (const [dest, content] of outputs) {
  const cur = fs.existsSync(dest) ? read(dest) : null;
  if (cur === content) continue;
  stale++;
  if (CHECK) console.log(`stale: ${toPosix(path.relative(VIZ, dest))}`);
  else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}
for (const w of [...new Set(warnings)]) console.warn("warning:", w);
if (uiMissing.length) console.warn(`missing ui adapters in client/src/stock-alerts/components/ui/: ${uiMissing.join(", ")}`);
console.log(`${outputs.size} files (${actionModules.length} action modules), ${stale} ${CHECK ? "stale" : "written"}`);
if (CHECK && (stale || uiMissing.length)) process.exit(1);
