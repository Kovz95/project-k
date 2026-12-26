// Event Lab's Guidance walk (/guidance-walk): its guided metric families, moved from pages/eventlab/GuidanceFamily.tsx
// as they stood, so the page and the connector's run (server/alerts/pageRuns.ts, `guidance_walk`) read one list. Pure.

export interface Family { key: string; label: string; actual: string; mid: string; low: string; high: string; fy1: string }
/** The guidance families (same ids as shared/derivedMetrics REPORTED_GUIDANCE) + the workbook's FY1 consensus series. */
export const FAMILIES: Family[] = [
  { key: "FFO/share", label: "FFO / share", actual: "ffo_ps", mid: "guidance_ffo_ps_mid", low: "guidance_ffo_ps_low", high: "guidance_ffo_ps_high", fy1: "FFO FY1" },
  { key: "AFFO/share", label: "AFFO / share", actual: "affo_ps", mid: "guidance_affo_ps_mid", low: "guidance_affo_ps_low", high: "guidance_affo_ps_high", fy1: "AFFO FY1" },
  { key: "EPS", label: "EPS", actual: "eps", mid: "guidance_eps_mid", low: "guidance_eps_low", high: "guidance_eps_high", fy1: "EPS FY1" },
  { key: "Revenue", label: "Revenue", actual: "revenue", mid: "guidance_revenue_mid", low: "guidance_revenue_low", high: "guidance_revenue_high", fy1: "Sales FY1" },
  { key: "EBITDA", label: "EBITDA", actual: "ebitda", mid: "guidance_ebitda_mid", low: "guidance_ebitda_low", high: "guidance_ebitda_high", fy1: "EBITDA FY1" },
];
