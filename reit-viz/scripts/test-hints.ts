// Control-hint coverage (docs/control-hints-plan.md §1.4). Run: npx tsx scripts/test-hints.ts
// For each registered page: every INTERACTIVE element with a data-testid under the
// page's prefix must have a catalog entry, and every catalog entry must still point
// at something in the page source (no dead hints). Templated testids
// (`prk-tab-${t}`) match either a per-value key (prk-tab-rank) or their base (prk-tab).
// Catalogs are discovered: every client/src/lib/hints/*.ts (except types.ts) must
// export `HINT_PAGE` ({ name, prefix, files, exempt? }) plus its hints / explainers
// objects (any export whose name ends in _HINTS / _EXPLAINERS). Pass a name
// fragment as argv[2] to run one page only.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HintPageSpec } from "../client/src/lib/hints/types";

const __dirname = dirname(fileURLToPath(import.meta.url));

interface PageSpec extends HintPageSpec { hints: Record<string, unknown>; explainers?: Record<string, unknown> }

const HINTS_DIR = resolve(__dirname, "..", "client", "src", "lib", "hints");
const only = process.argv[2]?.toLowerCase();
const PAGES: PageSpec[] = [];
for (const f of readdirSync(HINTS_DIR).filter((x) => x.endsWith(".ts") && x !== "types.ts").sort()) {
  const mod: Record<string, any> = await import(pathToFileURL(resolve(HINTS_DIR, f)).href);
  const spec = mod.HINT_PAGE as HintPageSpec | undefined;
  if (!spec) { console.log(`  FAIL ${f}: no HINT_PAGE export`); process.exitCode = 1; continue; }
  const hints = Object.entries(mod).filter(([k]) => k.endsWith("_HINTS")).map(([, v]) => v as Record<string, unknown>);
  const explainers = Object.entries(mod).filter(([k]) => k.endsWith("_EXPLAINERS")).map(([, v]) => v as Record<string, unknown>);
  if (only && !spec.name.toLowerCase().includes(only) && !f.toLowerCase().includes(only)) continue;
  PAGES.push({ ...spec, hints: Object.assign({}, ...hints), explainers: explainers.length ? Object.assign({}, ...explainers) : undefined });
}

// Cross-catalog collisions: the runtime registry scopes a shared testid by the
// current hash route (HINT_PAGE.routes). Two catalogs may register the same key
// with different text only if both declare routes and the routes do not overlap.
let collisionFailures = 0;
{
  const seen = new Map<string, Array<{ page: string; text: string; routes?: string[] }>>();
  for (const p of PAGES) for (const [k, v] of Object.entries(p.hints)) {
    const arr = seen.get(k) ?? []; arr.push({ page: p.name, text: JSON.stringify(v), routes: p.routes }); seen.set(k, arr);
  }
  for (const [k, arr] of seen) {
    if (arr.length < 2 || new Set(arr.map((a) => a.text)).size < 2) continue;
    const unscoped = arr.filter((a) => !a.routes?.length).map((a) => a.page);
    const overlap: string[] = [];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      if (arr[i].text !== arr[j].text && arr[i].routes?.some((r) => arr[j].routes?.includes(r))) overlap.push(`${arr[i].page} ∩ ${arr[j].page}`);
    }
    if (unscoped.length || overlap.length) {
      collisionFailures++;
      console.log(`  FAIL ${k}: different text${unscoped.length ? ` with unscoped catalog(s) ${unscoped.join(", ")}` : ""}${overlap.length ? ` on a shared route (${overlap.join("; ")})` : ""}`);
    }
  }
}

const INTERACTIVE = /^(Button|button|select|input|Input|textarea|a|SortHeader|MetricPicker)$/;
// A testid attribute (static or templated) and the JSX tag that owns it: the nearest
// preceding `<Identifier` (a `<` directly followed by a tag name, so `a < 5` is skipped).
const TESTID_RE = /(?:data-testid|testId)=(?:"([A-Za-z0-9_-]+)"|\{`([A-Za-z0-9_-]+?)-?\$\{)/g;
const ownerTag = (src: string, at: number): string => {
  const head = src.slice(Math.max(0, at - 4000), at);
  const m = [...head.matchAll(/<([A-Za-z][\w.]*)\b/g)];
  return m.length ? m[m.length - 1][1] : "";
};

let failures = 0;
const fail = (msg: string) => { failures++; console.log("  FAIL " + msg); };
const ok = (msg: string) => console.log("  ok   " + msg);

for (const page of PAGES) {
  const prefixes = Array.isArray(page.prefix) ? page.prefix : [page.prefix];
  // A templated testid's base can equal the prefix itself (`sigma-study-${t}` → "sigma-study").
  const inScope = (id: string | null | undefined): id is string => !!id && prefixes.some((p) => id === p || id.startsWith(p + "-"));
  console.log(`\n${page.name} (${prefixes.map((p) => p + "-*").join(", ")})`);
  const src = page.files.map((f) => readFileSync(resolve(__dirname, "..", f), "utf8")).join("\n");
  const staticIds = new Set<string>();
  const templateBases = new Set<string>();
  const interactiveStatic = new Set<string>();
  const interactiveTemplate = new Set<string>();
  const hintedIds = new Set<string>();

  for (const m of src.matchAll(TESTID_RE)) {
    const tag = ownerTag(src, m.index!);
    const id = m[1] ?? null, base = m[2] ?? null;
    if (inScope(id)) { staticIds.add(id); if (INTERACTIVE.test(tag)) interactiveStatic.add(id); }
    if (inScope(base)) { templateBases.add(base); if (INTERACTIVE.test(tag)) interactiveTemplate.add(base); }
  }
  for (const m of src.matchAll(/<(Hinted|HintExplainer)\b[^<]*?\bid=(?:"([A-Za-z0-9_-]+)"|\{`([A-Za-z0-9_-]+?)-?\$\{)/g)) hintedIds.add(m[2] ?? m[3]);
  // Hook-rendered UIs wire hints without JSX: createElement(Hinted, { id: "…" }) / hintId="…" / hintId: "…".
  for (const m of src.matchAll(/createElement\((?:Hinted|HintExplainer)\s*,\s*\{[^}]*?\bid:\s*(?:"([A-Za-z0-9_-]+)"|`([A-Za-z0-9_-]+?)-?\$\{)/g)) hintedIds.add(m[1] ?? m[2]);
  for (const m of src.matchAll(/\bhintId(?:=|:\s*)"([A-Za-z0-9_-]+)"/g)) hintedIds.add(m[1]);

  const keys = new Set(Object.keys(page.hints));
  const hasKeyFor = (id: string) => keys.has(id) || [...keys].some((k) => id.startsWith(k + "-"));
  const hasKeyForBase = (base: string) => keys.has(base) || [...keys].some((k) => k.startsWith(base + "-"));
  const exempt = (id: string) => (page.exempt ?? []).some((e) => id === e || id.startsWith(e + "-"));

  // 1. Every interactive control has a catalog entry (or a Hinted wrapper with an inline hint).
  const missing: string[] = [];
  for (const id of interactiveStatic) if (!exempt(id) && !hasKeyFor(id) && !hintedIds.has(id)) missing.push(id);
  for (const b of interactiveTemplate) if (!exempt(b) && !hasKeyForBase(b) && !hintedIds.has(b)) missing.push(b + "-*");
  if (missing.length) fail(`${missing.length} interactive control(s) without a hint: ${missing.sort().join(", ")}`);
  else ok(`${interactiveStatic.size + interactiveTemplate.size} interactive testids covered`);

  // 2. Every catalog key still points at something in the source.
  // A key is live when some testid (static or templated base) uses it, or when a
  // `<Hinted id>` / `<HintExplainer id>` names it directly — shared components get their
  // testids from props (`${testIdPrefix}-save`), so their hints are keyed by constant ids.
  const dead = [...keys].filter((k) => !staticIds.has(k) && !hintedIds.has(k) && ![...templateBases].some((b) => k === b || k.startsWith(b + "-")) && ![...hintedIds].some((h) => k.startsWith(h + "-")));
  if (dead.length) fail(`${dead.length} dead hint key(s): ${dead.sort().join(", ")}`);
  else ok(`${keys.size} hint keys all live`);

  // 3. Every Hinted/HintExplainer id resolves to a catalog entry (an inline `hint=` is allowed for Hinted).
  const unresolved = [...hintedIds].filter((h) => !hasKeyFor(h) && !hasKeyForBase(h) && !(page.explainers && h in page.explainers));
  // Inline hints count for static ids and for templated ids (`id={`col-${k}`} hint={…}`,
  // the column-header pattern of docs/plain-english-headers-plan.md).
  const inline = new Set([...src.matchAll(/<(?:Hinted|HintExplainer)\b[^>]*\bid=(?:"([A-Za-z0-9_-]+)"|\{`([A-Za-z0-9_-]+?)-?\$\{[^`]*`\})[^>]*\b(?:hint|explainer)=/g)].map((m) => m[1] ?? m[2]));
  const reallyUnresolved = unresolved.filter((h) => !inline.has(h));
  if (reallyUnresolved.length) fail(`Hinted ids with no catalog entry: ${reallyUnresolved.join(", ")}`);
  else ok(`${hintedIds.size} Hinted / HintExplainer ids resolve`);

  // 4. Explainers are mounted.
  if (page.explainers) {
    const unmounted = Object.keys(page.explainers).filter((k) => !new RegExp(`<HintExplainer\\b[^>]*\\bid="${k}"`).test(src));
    if (unmounted.length) fail(`explainer(s) never mounted: ${unmounted.join(", ")}`);
    else ok(`${Object.keys(page.explainers).length} explainers mounted`);
  }

  // 5. Hint text rules: `does` present and not a bare label restatement; no markdown.
  for (const [k, v] of Object.entries(page.hints as Record<string, { does: string; read?: string; note?: string }>)) {
    if (!v.does || v.does.trim().length < 12) fail(`${k}: 'does' too short`);
    for (const part of [v.does, v.read, v.note]) if (part && /(\*\*|__|\[.*\]\(|^#)/.test(part)) fail(`${k}: markdown in hint text`);
  }
}

failures += collisionFailures;
console.log(failures ? `\n${failures} failure(s)` : "\nall hint checks passed");
process.exit(failures ? 1 : 0);
