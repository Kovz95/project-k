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

/** Hover text: the three parts stacked with blank lines (rendered whitespace-pre-line). */
export function hintText(h: Hint | undefined): string {
  if (!h) return "";
  return [h.does, h.read, h.note].filter((s): s is string => !!s && s.trim().length > 0).join("\n\n");
}

// ── Registry ────────────────────────────────────────────────────────────────
// Pages import their catalog module for its side effect (registerHints) so
// `<Hinted id="prk-run">` needs no catalog prop. Probes read data-hint-id.
const HINTS = new Map<string, Hint>();
const EXPLAINERS = new Map<string, Explainer>();

export function registerHints(catalog: HintCatalog, explainers?: ExplainerCatalog): void {
  for (const [k, v] of Object.entries(catalog)) HINTS.set(k, v);
  if (explainers) for (const [k, v] of Object.entries(explainers)) EXPLAINERS.set(k, v);
}
export const getHint = (id: string): Hint | undefined => HINTS.get(id);
export const getExplainer = (id: string): Explainer | undefined => EXPLAINERS.get(id);
/** Dev aid / probe hook: every registered id. */
export const registeredHintIds = (): string[] => [...HINTS.keys()];
