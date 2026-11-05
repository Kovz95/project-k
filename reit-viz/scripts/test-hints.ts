// Control-hint coverage (docs/control-hints-plan.md §1.4). Run: npx tsx scripts/test-hints.ts
// For each registered page: every INTERACTIVE element with a data-testid under the
// page's prefix must have a catalog entry, and every catalog entry must still point
// at something in the page source (no dead hints). Templated testids
// (`prk-tab-${t}`) match either a per-value key (prk-tab-rank) or their base (prk-tab).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRK_HINTS, PRK_EXPLAINERS } from "../client/src/lib/hints/pairRank";
import { SIGMA_HINTS, SIGMA_EXPLAINERS } from "../client/src/lib/hints/sigma";

const __dirname = dirname(fileURLToPath(import.meta.url));

interface PageSpec { name: string; prefix: string | string[]; files: string[]; hints: Record<string, unknown>; explainers?: Record<string, unknown>; exempt?: string[] }

const PAGES: PageSpec[] = [
  {
    name: "Pair Rank", prefix: "prk", hints: PRK_HINTS, explainers: PRK_EXPLAINERS,
    files: ["client/src/pages/PairRank.tsx"],
    // Interactive testids that deliberately carry no hint (dynamic per-row content).
    exempt: ["prk-row", "prk-cycle", "prk-card"],
  },
  {
    // Only the Past-moves controls are catalogued so far; the rest of the Sigma tab is control-hints T4.
    name: "Sigma › Past moves", prefix: ["sigma-analog", "sigma-study"], hints: SIGMA_HINTS, explainers: SIGMA_EXPLAINERS,
    files: ["client/src/pages/eventlab/SigmaFamily.tsx", "client/src/components/eventlab/SigmaAnalogPanel.tsx"],
  },
];

const INTERACTIVE = /^(Button|button|select|input|Input|textarea|a|SortHeader|MetricPicker)$/;
// A testid attribute (static or templated) and the JSX tag that owns it: the nearest
// preceding `<Identifier` (a `<` directly followed by a tag name, so `a < 5` is skipped).
const TESTID_RE = /(?:data-testid|testId)=(?:"([a-z0-9-]+)"|\{`([a-z0-9-]+?)-?\$\{)/g;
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
  for (const m of src.matchAll(/<(Hinted|HintExplainer)\b[^<]*?\bid=(?:"([a-z0-9-]+)"|\{`([a-z0-9-]+?)-?\$\{)/g)) hintedIds.add(m[2] ?? m[3]);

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
  const dead = [...keys].filter((k) => !staticIds.has(k) && ![...templateBases].some((b) => k === b || k.startsWith(b + "-")));
  if (dead.length) fail(`${dead.length} dead hint key(s): ${dead.sort().join(", ")}`);
  else ok(`${keys.size} hint keys all live`);

  // 3. Every Hinted/HintExplainer id resolves to a catalog entry (an inline `hint=` is allowed for Hinted).
  const unresolved = [...hintedIds].filter((h) => !hasKeyFor(h) && !hasKeyForBase(h) && !(page.explainers && h in page.explainers));
  const inline = new Set([...src.matchAll(/<Hinted\b[^>]*\bid="([a-z0-9-]+)"[^>]*\bhint=/g)].map((m) => m[1]));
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

console.log(failures ? `\n${failures} failure(s)` : "\nall hint checks passed");
process.exit(failures ? 1 : 0);
