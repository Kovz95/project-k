// Control hints (docs/control-hints-plan.md §1). One catalog per page, keyed by the
// control's data-testid; `Hinted` renders the hover tooltip, `HintExplainer` the "?"
// comparison popover. Text only — no markdown.

export interface Hint {
  /** One line: what the control DOES (the effect, not the label). Mandatory. */
  does: string;
  /** How to read the result / what changes when you move it. */
  read?: string;
  /** Caveat, gotcha, or the latest validation finding ("Validated 2026-11-04: …"). */
  note?: string;
}

export interface ExplainerRow { label: string; does: string; reads?: string }
export interface Explainer {
  title: string;
  intro?: string;
  rows: ExplainerRow[];
  /** Latest empirical finding, with its date. */
  finding?: string;
  /** Where to read more (a docs path, shown as plain text). */
  more?: string;
}

export type HintCatalog = Record<string, Hint>;
export type ExplainerCatalog = Record<string, Explainer>;

/** What scripts/test-hints.ts needs to check a catalog against its page source.
 *  Every catalog module exports one as `HINT_PAGE`. */
export interface HintPageSpec {
  name: string;
  /** testid prefix(es) the page's controls use (`prk` → `prk-*`). */
  prefix: string | string[];
  /** Source files (repo-relative to reit-viz/) whose testids must be covered. */
  files: string[];
  /** Interactive testids (or bases) that deliberately carry no hint, e.g. per-row buttons whose text says it all. */
  exempt?: string[];
  /** Hash routes this page renders under ("ma-crossover"); scopes shared testids (see registry). */
  routes?: string[];
}

/** Hover text: the three parts stacked with blank lines (rendered whitespace-pre-line). */
export function hintText(h: Hint | undefined): string {
  if (!h) return "";
  return [h.does, h.read, h.note].filter((s): s is string => !!s && s.trim().length > 0).join("\n\n");
}

// ── Registry ────────────────────────────────────────────────────────────────
// Pages import their catalog module for its side effect (registerHints) so
// `<Hinted id="prk-run">` needs no catalog prop. Probes read data-hint-id.
//
// Some testids are reused verbatim across pages (the optimizer family shares
// `export-csv`, `optimizer-mode-*`, `eval-firing-filter` …) and routes are
// lazy-loaded, so several catalogs can register one key. Each registration
// remembers its page's routes; lookup prefers the entry whose routes include
// the current hash route, then falls back to the last registration.
interface Reg<T> { value: T; routes?: string[] }
const HINTS = new Map<string, Reg<Hint>[]>();
const EXPLAINERS = new Map<string, Reg<Explainer>[]>();

export function registerHints(catalog: HintCatalog, explainers?: ExplainerCatalog, page?: Pick<HintPageSpec, "routes">): void {
  const routes = page?.routes;
  for (const [k, v] of Object.entries(catalog)) { const arr = HINTS.get(k) ?? []; arr.push({ value: v, routes }); HINTS.set(k, arr); }
  if (explainers) for (const [k, v] of Object.entries(explainers)) { const arr = EXPLAINERS.get(k) ?? []; arr.push({ value: v, routes }); EXPLAINERS.set(k, arr); }
}

/** The current hash route without "#/" and without query / sub-path ("ma-crossover"). */
export function currentHintRoute(): string {
  if (typeof window === "undefined") return "";
  return window.location.hash.replace(/^#\/?/, "").split(/[?/]/)[0] ?? "";
}
function pick<T>(arr: Reg<T>[] | undefined): T | undefined {
  if (!arr?.length) return undefined;
  if (arr.length === 1) return arr[0].value;
  const route = currentHintRoute();
  const scoped = arr.filter((r) => r.routes?.includes(route));
  return (scoped.length ? scoped[scoped.length - 1] : arr[arr.length - 1]).value;
}
/** Exact key first; otherwise the longest registered key that is a dash-prefix of
 *  the id, so a templated `<Hinted id={`combo-horizon-${h}`}>` resolves to the
 *  catalog's base entry `combo-horizon` (the convention test-hints.ts accepts). */
function lookup<T>(map: Map<string, Reg<T>[]>, id: string): T | undefined {
  const exact = pick(map.get(id));
  if (exact) return exact;
  let best: string | null = null;
  for (let i = id.lastIndexOf("-"); i > 0; i = id.lastIndexOf("-", i - 1)) {
    const base = id.slice(0, i);
    if (map.has(base)) { best = base; break; }
  }
  return best ? pick(map.get(best)) : undefined;
}
export const getHint = (id: string): Hint | undefined => lookup(HINTS, id);
export const getExplainer = (id: string): Explainer | undefined => lookup(EXPLAINERS, id);
/** Dev aid / probe hook: every registered id. */
export const registeredHintIds = (): string[] => [...HINTS.keys()];
