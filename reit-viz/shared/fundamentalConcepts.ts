/**
 * Cross-company fundamental CONCEPTS (docs/fundamentals-integration-plan.md,
 * Phase A / P1).
 *
 * Parsed fundamentals are per company: "DLR · Core FFO per share ex promote (Q)"
 * and "ADC · AFFO per share (Q)" are two unrelated series as far as the app
 * knows. A concept names what a row IS ("ffo_ps" = per-share FFO-like earnings)
 * so one metric name can stand for the right row of every company:
 *
 *     "Reported · FFO per share (Q)"          ← virtual, resolves per ticker to
 *     "DLR · Core FFO per share ex promote (Q)" / "ADC · AFFO per share (Q)" …
 *
 * and the transform grammar composes on top:
 *     "Reported · FFO per share (Q) YoY %"
 *
 * A row gets its concept from, in priority order: a manual override saved in
 * Data Management, a `Concept` column in the sheet, or the name heuristics
 * below (first-match rules with a preference score when several rows of one
 * company match the same concept). The server resolves the map when the
 * catalog is rebuilt (server/fundamentals/concepts.ts) and ships it inside
 * /api/metric-catalog; the client and the server both resolve the virtual
 * names through that map — this module only knows names and rules.
 */
import { parseTransformName, type Cadence } from "./fundamentalTransforms";

export type ConceptUnit = "usd_m" | "usd" | "pct" | "mult" | "count" | "shares_m" | "bps" | "duration" | "area" | "raw";
export type ConceptKind = "level" | "growth" | "guidance";

export interface ConceptDef {
  id: string;
  /** shown in the virtual metric name: "Reported · <label> (Q)" */
  label: string;
  group: string;
  /** the stored unit a mapped row must have (so "Occupancy (MW)" in MW never maps to a pct concept) */
  units: ConceptUnit[];
  kind: ConceptKind;
  hint?: string;
}

export const CONCEPT_PREFIX = "Reported · ";

/** v1 vocabulary — REIT-first, generic enough for any operating company. Ids are the API (saved screens, overrides). */
export const CONCEPTS: ConceptDef[] = [
  // Income statement
  { id: "revenue", label: "Revenue", group: "Income statement", units: ["usd_m"], kind: "level", hint: "Total revenue / net sales" },
  { id: "rental_revenue", label: "Rental revenue", group: "Income statement", units: ["usd_m"], kind: "level" },
  { id: "noi", label: "NOI", group: "Income statement", units: ["usd_m"], kind: "level", hint: "Net operating income (GAAP)" },
  { id: "cash_noi", label: "Cash NOI", group: "Income statement", units: ["usd_m"], kind: "level" },
  { id: "ss_noi_growth", label: "Same-store NOI growth", group: "Income statement", units: ["pct"], kind: "growth", hint: "Same-store / same-capital NOI growth Y/Y" },
  { id: "ebitda", label: "EBITDA", group: "Income statement", units: ["usd_m"], kind: "level", hint: "Adjusted EBITDA / EBITDAre" },
  { id: "net_income", label: "Net income", group: "Income statement", units: ["usd_m"], kind: "level" },
  { id: "noi_margin", label: "NOI margin", group: "Margins", units: ["pct"], kind: "level" },
  { id: "ebitda_margin", label: "EBITDA margin", group: "Margins", units: ["pct"], kind: "level" },
  { id: "ga_pct_revenue", label: "G&A % of revenue", group: "Margins", units: ["pct"], kind: "level" },
  // Cash earnings
  { id: "ffo", label: "FFO", group: "Cash earnings", units: ["usd_m"], kind: "level", hint: "FFO / Core FFO / Normalized FFO (total)" },
  { id: "affo", label: "AFFO", group: "Cash earnings", units: ["usd_m"], kind: "level", hint: "AFFO / FAD / CAD (total)" },
  { id: "ffo_ps", label: "FFO per share", group: "Per share", units: ["usd"], kind: "level", hint: "FFO / Core FFO per share" },
  { id: "affo_ps", label: "AFFO per share", group: "Per share", units: ["usd"], kind: "level", hint: "AFFO / FAD per share" },
  { id: "eps", label: "EPS", group: "Per share", units: ["usd"], kind: "level", hint: "Diluted EPS (before special items when reported)" },
  { id: "dps", label: "Dividend per share", group: "Per share", units: ["usd"], kind: "level", hint: "Regular dividend declared / paid per share" },
  { id: "payout", label: "Payout ratio", group: "Per share", units: ["pct"], kind: "level", hint: "Dividend ÷ AFFO (or FFO / EPS)" },
  { id: "shares_diluted", label: "Diluted shares", group: "Per share", units: ["shares_m"], kind: "level", hint: "Weighted average diluted shares (and units)" },
  { id: "shares_outstanding", label: "Shares outstanding", group: "Per share", units: ["shares_m"], kind: "level", hint: "Period-end shares (and units)" },
  // Balance sheet
  { id: "net_debt", label: "Net debt", group: "Balance sheet", units: ["usd_m"], kind: "level" },
  { id: "total_debt", label: "Total debt", group: "Balance sheet", units: ["usd_m"], kind: "level" },
  { id: "cash", label: "Cash", group: "Balance sheet", units: ["usd_m"], kind: "level" },
  { id: "net_debt_ebitda", label: "Net debt / EBITDA", group: "Balance sheet", units: ["mult"], kind: "level" },
  { id: "interest_coverage", label: "Interest coverage", group: "Balance sheet", units: ["mult"], kind: "level", hint: "Interest or fixed-charge coverage" },
  { id: "wtd_interest_rate", label: "Weighted avg interest rate", group: "Balance sheet", units: ["pct"], kind: "level" },
  // Operating
  { id: "occupancy", label: "Occupancy", group: "Operating", units: ["pct"], kind: "level" },
  { id: "walt", label: "WALT", group: "Operating", units: ["duration", "raw"], kind: "level", hint: "Weighted average remaining lease term" },
  { id: "leasing_spread_cash", label: "Cash leasing spread", group: "Operating", units: ["pct"], kind: "level", hint: "Cash re-leasing / renewal spread" },
  { id: "leasing_spread_gaap", label: "GAAP leasing spread", group: "Operating", units: ["pct"], kind: "level" },
  { id: "retention", label: "Retention", group: "Operating", units: ["pct"], kind: "level", hint: "Tenant retention / renewal rate" },
  { id: "churn", label: "Churn", group: "Operating", units: ["pct"], kind: "level" },
  { id: "backlog", label: "Backlog", group: "Operating", units: ["usd_m"], kind: "level" },
  // Capital
  { id: "capex_recurring", label: "Recurring capex", group: "Capital", units: ["usd_m"], kind: "level" },
  { id: "capex_development", label: "Development capex", group: "Capital", units: ["usd_m"], kind: "level" },
  { id: "capex_total", label: "Capital expenditures", group: "Capital", units: ["usd_m"], kind: "level" },
  { id: "acquisitions", label: "Acquisitions", group: "Capital", units: ["usd_m"], kind: "level" },
  { id: "dispositions", label: "Dispositions", group: "Capital", units: ["usd_m"], kind: "level", hint: "Disposition volume / sale proceeds" },
  // Guidance as issued (full year, stamped on the issuing print)
  { id: "guidance_ffo_ps_low", label: "FFO/share guidance low", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_ffo_ps_high", label: "FFO/share guidance high", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_ffo_ps_mid", label: "FFO/share guidance midpoint", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_eps_low", label: "EPS guidance low", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_eps_high", label: "EPS guidance high", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_eps_mid", label: "EPS guidance midpoint", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_affo_ps_low", label: "AFFO/share guidance low", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_affo_ps_high", label: "AFFO/share guidance high", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_affo_ps_mid", label: "AFFO/share guidance midpoint", group: "Guidance", units: ["usd"], kind: "guidance" },
  { id: "guidance_revenue_low", label: "Revenue guidance low", group: "Guidance", units: ["usd_m"], kind: "guidance" },
  { id: "guidance_revenue_high", label: "Revenue guidance high", group: "Guidance", units: ["usd_m"], kind: "guidance" },
  { id: "guidance_revenue_mid", label: "Revenue guidance midpoint", group: "Guidance", units: ["usd_m"], kind: "guidance" },
  { id: "guidance_ebitda_low", label: "EBITDA guidance low", group: "Guidance", units: ["usd_m"], kind: "guidance" },
  { id: "guidance_ebitda_high", label: "EBITDA guidance high", group: "Guidance", units: ["usd_m"], kind: "guidance" },
  { id: "guidance_ebitda_mid", label: "EBITDA guidance midpoint", group: "Guidance", units: ["usd_m"], kind: "guidance" },
];

export const CONCEPT_BY_ID: Record<string, ConceptDef> = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));

/** Concepts that are FLOWS over the period (summable into a trailing twelve months); levels, ratios and
 *  percentages are not. Drives which rows get the TTM operator in pickers. */
export const FLOW_CONCEPTS = new Set<string>([
  "revenue", "rental_revenue", "noi", "cash_noi", "ebitda", "net_income", "ffo", "affo", "ffo_ps", "affo_ps", "eps", "dps",
  "capex_recurring", "capex_development", "capex_total", "acquisitions", "dispositions",
]);
export const isFlowConcept = (id: string | null | undefined): boolean => !!id && FLOW_CONCEPTS.has(id);
const CONCEPT_BY_LABEL: Record<string, ConceptDef> = Object.fromEntries(CONCEPTS.map((c) => [c.label, c]));
export const CONCEPT_GROUPS: string[] = [...new Set(CONCEPTS.map((c) => c.group))];

export const isConceptId = (id: string | null | undefined): id is string => !!id && id in CONCEPT_BY_ID;

/** "ffo_ps" + "Q" → "Reported · FFO per share (Q)" */
export function conceptMetricName(id: string, cadence: Cadence): string {
  const c = CONCEPT_BY_ID[id];
  return `${CONCEPT_PREFIX}${c ? c.label : id} (${cadence})`;
}

export interface ParsedConceptMetric {
  concept: ConceptDef;
  cadence: Cadence;
  /** the virtual base, "Reported · FFO per share (Q)" */
  base: string;
  /** the transform suffix (" YoY %") when `name` is a transform of the virtual base, else "" */
  transformSuffix: string;
}

const CONCEPT_RE = /^Reported · (.+) \((Q|FY)\)$/;

/** Parse a virtual concept metric or a transform of one; null for anything else. */
export function parseConceptMetric(name: string): ParsedConceptMetric | null {
  if (!name.startsWith(CONCEPT_PREFIX)) return null;
  const t = parseTransformName(name);
  const base = t ? t.base : name;
  const m = CONCEPT_RE.exec(base);
  if (!m) return null;
  const concept = CONCEPT_BY_LABEL[m[1]];
  if (!concept) return null;
  return { concept, cadence: m[2] as Cadence, base, transformSuffix: t ? name.slice(base.length) : "" };
}

export const isConceptMetricName = (name: string): boolean => parseConceptMetric(name) !== null;

/** Resolve a virtual name for one company given its concept → row map:
 *  "Reported · FFO per share (Q) YoY %" → "DLR · Core FFO per share ex promote (Q) YoY %"; null when unmapped. */
export function resolveConceptMetricName(name: string, ticker: string, rowOf: (concept: string) => string | null | undefined): string | null {
  const p = parseConceptMetric(name);
  if (!p) return null;
  const row = rowOf(p.concept.id);
  if (!row) return null;
  return `${ticker} · ${row} (${p.cadence})${p.transformSuffix}`;
}

// ── heuristics ──────────────────────────────────────────────────────────────
// Each rule: concept id, test over the lower-cased row name, and an optional
// preference adjustment. A row matches at most one concept (first rule wins).
// Level concepts never match growth / change / guidance / ratio rows; the
// growth and guidance rules run first so they can claim those rows.

interface Rule {
  id: string;
  test: RegExp;
  not?: RegExp;
  /** +2 when it matches (the headline / cleanest row of several candidates) */
  prefer?: RegExp;
  /** −1 when it matches (a variant, a segment, a sub-range) */
  avoid?: RegExp;
  /** guidance rules only: the subject and the bound must match too */
  what?: RegExp;
  bound?: RegExp;
}

const PER_SHARE = /per share|per diluted share|\/ ?share|\/ ?sh\b|\bps\b|per unit/;
const NOT_LEVEL = /growth|y\/y|yoy|q\/q|qoq|change|\bchg\b|\bvs\b|versus|guidance|guide|spread|\bpayout\b|\byield\b|margin|%|percent|\bpct\b|per acre|per kw|per sq|per unit|coverage|\bratio\b|basis points|\bbps\b|incremental|annualized|run[- ]rate/;
/** "clean earnings" qualifiers: +1 so "Diluted EPS before special items" beats "Diluted EPS". */
const CLEAN = /before special|ex promote|excluding( net)? promote|normalized|ex[- ]items|excluding special/;
const GUIDANCE_AVOID = /constant[- ]currency|\bcc\b|prior|previous|initial|original|updated|revised/;

const guidance = (what: RegExp, notWhat: RegExp | undefined, id: string, bound: RegExp): Rule => ({
  id, test: /guidance|guide\b|outlook/, not: notWhat, avoid: GUIDANCE_AVOID, what, bound,
});
const FFO_PS = /\b(core |normalized |nareit )?ffo\b.*(per share|\/ ?share|\/ ?sh\b|\bps\b)|(per share|\/ ?share).*\bffo\b|\bffops\b/;
const EPS_RE = /\beps\b|earnings per share|net income per share|net earnings per share/;
const AFFO_PS = /\b(affo|fad|cad)\b.*(per share|\/ ?share|\/ ?sh\b|\bps\b)|(per share|\/ ?share).*\b(affo|fad)\b/;

const RULES: Rule[] = [
  // guidance as issued (three conditions: guidance + subject + bound)
  guidance(FFO_PS, /\baffo\b/, "guidance_ffo_ps_low", /\blow\b|\bbottom\b|\bmin/),
  guidance(FFO_PS, /\baffo\b/, "guidance_ffo_ps_high", /\bhigh\b|\btop\b|\bmax/),
  guidance(FFO_PS, /\baffo\b/, "guidance_ffo_ps_mid", /mid|midpoint|\bmid-?point\b/),
  guidance(EPS_RE, undefined, "guidance_eps_low", /\blow\b|\bbottom\b|\bmin/),
  guidance(EPS_RE, undefined, "guidance_eps_high", /\bhigh\b|\btop\b|\bmax/),
  guidance(EPS_RE, undefined, "guidance_eps_mid", /mid|midpoint/),
  guidance(AFFO_PS, undefined, "guidance_affo_ps_low", /\blow\b|\bbottom\b|\bmin/),
  guidance(AFFO_PS, undefined, "guidance_affo_ps_high", /\bhigh\b|\btop\b|\bmax/),
  guidance(AFFO_PS, undefined, "guidance_affo_ps_mid", /mid|midpoint/),
  guidance(/revenue|net sales|\bsales\b/, /rental|per /, "guidance_revenue_low", /\blow\b|\bbottom\b|\bmin/),
  guidance(/revenue|net sales|\bsales\b/, /rental|per /, "guidance_revenue_high", /\bhigh\b|\btop\b|\bmax/),
  guidance(/revenue|net sales|\bsales\b/, /rental|per /, "guidance_revenue_mid", /mid|midpoint/),
  guidance(/\bebitda(re)?\b/, /margin|net debt|per /, "guidance_ebitda_low", /\blow\b|\bbottom\b|\bmin/),
  guidance(/\bebitda(re)?\b/, /margin|net debt|per /, "guidance_ebitda_high", /\bhigh\b|\btop\b|\bmax/),
  guidance(/\bebitda(re)?\b/, /margin|net debt|per /, "guidance_ebitda_mid", /mid|midpoint/),
  // growth concepts (claim their rows before the level exclusions apply)
  { id: "ss_noi_growth", test: /(same[- ]?(store|capital|property|center|community|site)|\bss\b|\bsp\b).*(noi|net operating income).*(growth|y\/y|yoy|change)|(noi|net operating income).*(same[- ]?(store|capital|property)).*(growth|y\/y|yoy)/,
    not: /guidance|guide\b|outlook/, avoid: /constant[- ]currency|\bcc\b|pool|ex |excluding|gaap/, prefer: /cash/ },
  // level concepts — per share first (the totals' tests exclude per-share rows)
  { id: "affo_ps", test: /\b(affo|fad|cad)\b.*(per share|\/ ?share|\/ ?sh\b|\bps\b)|(per share|\/ ?share).*\b(affo|fad)\b/, not: NOT_LEVEL, prefer: /ex promote|excluding|normalized|adjusted|before special/, avoid: /incl|including|constant[- ]currency/ },
  { id: "ffo_ps", test: FFO_PS, not: NOT_LEVEL, prefer: /ex promote|excluding|normalized|core|before special/, avoid: /incl|including|constant[- ]currency|nareit/ },
  { id: "eps", test: EPS_RE, not: NOT_LEVEL, prefer: /before special|adjusted|normalized|diluted/, avoid: /\bbasic\b|gaap|reported/ },
  { id: "dps", test: /dividends? (declared |paid |per )?(per share|\/ ?share|\/ ?sh\b)|^dps\b|dividend per share|distributions? per (share|unit)/, not: NOT_LEVEL, avoid: /supplemental|special|extra|variable/, prefer: /regular|declared/ },
  { id: "payout", test: /payout/, not: /guidance|growth|y\/y|yoy|\bvs\b|change/, prefer: /affo|fad/, avoid: /as reported|gaap|core ffo|incl/ },
  // totals
  { id: "affo", test: /\b(affo|fad|cad)\b/, not: new RegExp(`${PER_SHARE.source}|${NOT_LEVEL.source}`), prefer: /ex promote|excluding|adjusted|normalized/, avoid: /incl|including|promote in|inside/ },
  { id: "ffo", test: /\bffo\b/, not: new RegExp(`${PER_SHARE.source}|${NOT_LEVEL.source}|promote in|inside|\\bin core\\b`), prefer: /ex promote|excluding|normalized|core/, avoid: /incl|including|nareit/ },
  { id: "cash_noi", test: /cash (noi|net operating income)/, not: NOT_LEVEL, avoid: /same|pool|pro ?rata|share|jv/ },
  { id: "noi", test: /\b(noi|net operating income)\b/, not: new RegExp(`${NOT_LEVEL.source}|cash|same[- ]?(store|capital|property)`), prefer: /consolidated|total/, avoid: /pro ?rata|share|jv|segment/ },
  { id: "rental_revenue", test: /rental (revenue|income)s?|rental revenues/, not: NOT_LEVEL, prefer: /^rental|total/, avoid: /per |straight|segment/ },
  { id: "revenue", test: /\b(revenues?|net sales|total sales)\b/,
    not: new RegExp(`${NOT_LEVEL.source}|rental|interconnection|\\bfee\\b|\\bother\\b|property|reimbursement|tenant|management|service|segment|intersegment|third[- ]party|timberland|wood|lumber|osb|real estate|\\bper\\b|excluding|\\bex\\b|promote|basis|energy|natural|climate|engineered|plywood|fiberboard|strategic|complementary|products? net sales|recurring|non-?recurring|hotel|resident|parking|license|royalt`),
    prefer: /^(total (operating )?revenues?( \(.*\))?|net sales|total net sales|revenues?|total revenues?)$/, avoid: /\(/ },
  { id: "ebitda", test: /\bebitda(re)?\b/, not: new RegExp(`${NOT_LEVEL.source}|net debt|debt|per acre|unallocated|segment|timberland|wood|north|south|west|east|real estate|strategic|\\benr\\b|\\bper\\b`), prefer: /^adjusted ebitda(re)?( \(.*\))?$|^ebitda(re)?$/, avoid: /\(|pro ?rata|jv|share/ },
  { id: "net_income", test: /^net (income|earnings)( attributable to [a-z .&]+)?( before special items| from continuing operations)?$|^net (income|earnings) (attributable|available) to common/, not: /per share|\/ ?share|\bps\b|margin|growth|y\/y|yoy|change|\bvs\b/, prefer: /before special|adjusted|normalized/, avoid: /noncontrolling|minority/ },
  { id: "noi_margin", test: /\bnoi margin\b|net operating income margin|noi \/ revenue/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|incremental/, avoid: /\bex\b|excluding|pass-?through|cash/ },
  { id: "ebitda_margin", test: /\bebitda(re)? margin\b/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|incremental/, avoid: /\bex\b|excluding/ },
  { id: "ga_pct_revenue", test: /g&a.*(%|percent|pct|as a share|\/).*(revenue|sales)|(general (&|and) administrative).*(%|percent).*(revenue|sales)/, not: /growth|guidance/, avoid: /\bex\b|excluding/ },
  { id: "net_debt_ebitda", test: /net debt.*(\/|to|÷).*ebitda|net debt\/ebitda|net leverage.*ebitda|debt.*\/.*ebitda/, not: /guidance|growth|change|\bvs\b/, prefer: /^net debt/, avoid: /gross|total debt|pro ?forma|annualized run/ },
  { id: "interest_coverage", test: /interest coverage|fixed[- ]charge coverage|ebitda\s*\/\s*interest/, not: /guidance|growth|change/, prefer: /fixed/ },
  { id: "wtd_interest_rate", test: /weighted[- ]average (interest|coupon|cost)|wtd\.? avg\.? (interest|rate|cost)|average interest rate|cost of debt|effective interest rate/, not: /guidance|growth|change|\bvs\b/, avoid: /secured|unsecured|variable|floating|fixed[- ]rate/ },
  { id: "net_debt", test: /^net debt\b|^net (total )?debt\b|^net (debt|borrowings)/, not: /ebitda|\/|\bto\b|guidance|growth|change|\bvs\b|per share|ratio/, prefer: /^net debt( \(.*\))?$/, avoid: /pro ?rata|preferred|jv/ },
  { id: "total_debt", test: /^total debt\b|^gross debt\b|^debt, total|^total (borrowings|indebtedness)|^consolidated debt/, not: /ebitda|\/|\bto\b|guidance|growth|change|\bvs\b|per share|ratio|net/, prefer: /^total debt( \(.*\))?$/ },
  { id: "cash", test: /^cash( and cash equivalents| & cash equivalents| and equivalents| & equivalents)?$|^cash,? cash equivalents/, not: /flow|noi|from|used|per share|interest|dividend|rent|spread|yield|return/ },
  { id: "occupancy", test: /\boccupancy\b|\boccupied\b %|\bleased\b %|percent leased|% leased|lease[- ]up rate/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|same[- ]?(store|capital)|\bmw\b growth/, prefer: /^(portfolio |total |consolidated |physical |economic |in[- ]place )?occupancy( \(.*\))?$|^occupancy/, avoid: /emea|apac|americas|north|south|west|east|europe|asia|basis change|same|development|stabilized|non-?stabilized|senior|\bshop\b|\bmob\b|office|retail|residential|industrial|segment|\bsf\b|square/ },
  { id: "walt", test: /\bwalt\b|\bwale\b|weighted[- ]average (remaining )?lease (term|expiry|life)|remaining lease term|average (remaining )?lease term/, not: /guidance|growth|change|\bvs\b/, avoid: /new|renew|signed|office|retail/ },
  { id: "leasing_spread_cash", test: /cash (re-?leasing|releasing|renewal|rent|leasing|lease) spread|cash spread|(re-?leasing|renewal|leasing) spreads?,? cash|cash rent change|cash re-?leasing/, not: /guidance|y\/y|yoy|\bvs\b|^\d|mw\b|segment/, prefer: /^cash (re-?leasing|renewal|leasing|rent) spread/, avoid: /\d|mw|new leas|renewal only|office|retail|industrial|segment|blended/ },
  { id: "leasing_spread_gaap", test: /gaap (re-?leasing|releasing|renewal|rent|leasing|lease) spread|straight[- ]line (rent|re-?leasing|renewal) spread|gaap spread|gaap rent change/, not: /guidance|y\/y|yoy|\bvs\b|^\d|mw\b/, prefer: /^gaap (re-?leasing|renewal|leasing|rent) spread/, avoid: /\d|mw|new leas|office|retail|industrial|blended/ },
  { id: "retention", test: /\bretention\b|renewal rate|tenant renewal %|renewal probability|renewed %/, not: /guidance|growth|y\/y|yoy|\bvs\b|change/, prefer: /^(tenant |lease )?retention( rate| ratio)?( \(.*\))?$/, avoid: /\d|mw|segment|office|retail|industrial/ },
  { id: "churn", test: /\bchurn\b|move-?outs? %|attrition/, not: /guidance|growth|y\/y|yoy|\bvs\b|change/, prefer: /^churn( \(.*\))?$/, avoid: /\d|mw|segment|interconnection/ },
  { id: "backlog", test: /^backlog\b|\bbacklog\b/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|signed into|commenced|out of|lag|count|#/, prefer: /^backlog/, avoid: /share|jv|pro ?rata/ },
  { id: "capex_recurring", test: /recurring (capex|capital expenditure)|maintenance (capex|capital)|(capex|capital expenditures?)[, ]+(recurring|maintenance)|re-?leasing costs|second[- ]generation/, not: /guidance|growth|\bvs\b|per /, prefer: /^recurring/ },
  { id: "capex_development", test: /development (capex|capital|spend|expenditure)|(capex|capital expenditures?)[, ]+development|development and redevelopment|redevelopment (capex|spend)/, not: /guidance|growth|\bvs\b|per |pre-?leased|%|under construction/, prefer: /^development capex/ },
  { id: "capex_total", test: /^(total )?(capex|capital expenditures?)( - total| \(total\))?$|^capital expenditures\b/, not: /guidance|growth|\bvs\b|per |recurring|maintenance|development|reforestation|property and equipment|timberland/, prefer: /^capital expenditures$|^capex$|^total capex/ },
  { id: "acquisitions", test: /^acquisitions?( volume| of [a-z ]+| closed| completed)?$|^acquisition (volume|spend|investment)|acquisition of (timberlands?|properties|real estate|assets)|^investments? \(acquisitions\)/, not: /guidance|growth|\bvs\b|count|#|number|cap rate|yield|per /, prefer: /^acquisitions?$|volume/ },
  { id: "dispositions", test: /^dispositions?( volume| of [a-z ]+| closed| completed)?$|^disposition (volume|proceeds)|proceeds from (the )?(sale|dispositions?|disposal)s? of|^asset sales$|^sales? of (properties|timberlands?|real estate)/, not: /guidance|growth|\bvs\b|count|#|number|cap rate|yield|per |real estate net sales/, prefer: /^dispositions?$|proceeds/ },
  { id: "shares_diluted", test: /(weighted|wtd)[- .]*(average|avg)[- .]*(diluted|dilutive).*(shares|units)|diluted (weighted|wtd)[- .]*(average|avg).*(shares|units)|^diluted (shares|share count|weighted)|shares.*diluted.*(weighted|average)|^weighted average diluted/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|per share|eps|ffo|dilution ahead/ },
  { id: "shares_outstanding", test: /(shares|units)( and units)? outstanding|outstanding (shares|common shares|units)|period[- ]end (shares|share count)|^common shares( outstanding)?$|^share count/, not: /growth|y\/y|yoy|change|\bvs\b|guidance|diluted|weighted|per share|dilution ahead/ },
];

/** Score a candidate row for a concept: the concept it matches (first rule)
 *  and a preference (higher = better pick when several rows of one company
 *  match). null when no rule matches. */
export function guessConcept(row: string, unit: string): { id: string; score: number } | null {
  const low = row.toLowerCase().trim();
  for (const r of RULES) {
    if (!r.test.test(low)) continue;
    // guidance rules: the subject and the bound must match as well
    if (r.what && (!r.what.test(low) || !r.bound!.test(low))) continue;
    if (r.not && r.not.test(low)) continue;
    const def = CONCEPT_BY_ID[r.id];
    if (!def) continue;
    // Stored unit must fit the concept ("raw" = unknown, accepted when the concept allows it).
    if (unit && !def.units.includes(unit as ConceptUnit) && !(unit === "raw" && def.units.includes("raw"))) continue;
    let score = 1;
    if (r.prefer && r.prefer.test(low)) score += 2;
    if (r.avoid && r.avoid.test(low)) score -= 1;
    if (CLEAN.test(low)) score += 1;
    // shorter names are usually the headline row ("Adjusted EBITDA" over "Adjusted EBITDA (incl. pro rata JV)")
    score -= Math.min(0.5, low.length / 200);
    return { id: r.id, score };
  }
  return null;
}

export interface ConceptRowSource { row: string; source: "override" | "sheet" | "auto" }
/** per company: concept id → the mapped row */
export type ConceptMap = Record<string, Record<string, ConceptRowSource>>;

/**
 * Resolve every company's concept → row map.
 *  rows[T]      = the company's rows in sheet order with their stored unit and
 *                 an optional sheet-tagged concept (the `Concept` column)
 *  overrides    = "<T> · <row>" → concept id (claim) or null (never map this row)
 * Priority per concept: an override row > a sheet-tagged row > the best
 * heuristic match (preference score, then sheet order). A row maps to at most
 * one concept.
 */
export function resolveConceptMap(
  rows: Record<string, { row: string; unit: string; concept?: string | null }[]>,
  overrides: Record<string, string | null>,
): ConceptMap {
  const out: ConceptMap = {};
  for (const [ticker, list] of Object.entries(rows)) {
    const map: Record<string, ConceptRowSource> = {};
    const claimed = new Set<string>();
    const ov = (row: string) => overrides[`${ticker} · ${row}`];
    // 1. overrides
    for (const r of list) {
      const o = ov(r.row);
      if (o === undefined) continue;
      claimed.add(r.row); // null = excluded from every concept
      if (o && isConceptId(o) && !map[o]) map[o] = { row: r.row, source: "override" };
    }
    // 2. sheet column
    for (const r of list) {
      if (claimed.has(r.row) || !r.concept) continue;
      const id = r.concept.trim().toLowerCase().replace(/[\s-]+/g, "_");
      if (isConceptId(id) && !map[id]) { map[id] = { row: r.row, source: "sheet" }; claimed.add(r.row); }
    }
    // 3. heuristics (best score per concept)
    const best: Record<string, { row: string; score: number }> = {};
    for (const r of list) {
      if (claimed.has(r.row)) continue;
      const g = guessConcept(r.row, r.unit);
      if (!g || map[g.id]) continue;
      if (!best[g.id] || g.score > best[g.id].score) best[g.id] = { row: r.row, score: g.score };
    }
    for (const [id, b] of Object.entries(best)) map[id] = { row: b.row, source: "auto" };
    if (Object.keys(map).length) out[ticker] = map;
  }
  return out;
}

/** Fingerprint of the vocabulary + heuristics. The server stamps the catalog with it and rebuilds the concept map
 *  at boot when it changes (a new concept or rule must map existing uploads without a re-apply). */
export const CONCEPT_VOCABULARY_STAMP = `${CONCEPTS.map((c) => c.id).join(",")}|rules:${RULES.map((r) => `${r.id}:${r.test.source.length}${r.what ? "+" + r.what.source.length : ""}${r.bound ? "+" + r.bound.source.length : ""}`).join(";")}`;
