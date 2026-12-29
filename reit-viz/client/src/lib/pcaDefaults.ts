// The PCA page's own settings, choices and small rules (pages/PCA.tsx): the page's state reads them, and so does
// a run started elsewhere (the connector's research_optimize), so a default changed here changes both. No imports:
// the server reads this on its own thread.

export const PCA_MODE_VALUES = ["factors", "clustering", "residual", "fundamentals"] as const;
export const PCA_RET_FREQS = ["daily", "weekly"] as const;
export const PCA_STANDARDIZE = ["correlation", "covariance"] as const;

/** The limits the page's inputs clamp to. */
export const PCA_MIN_OBS_FLOOR = 20;
export const PCA_COMPONENTS = { min: 1, max: 10 };
export const PCA_CLUSTERS = { min: 2, max: 12 };

export const PCA_DEFAULTS = {
  mode: "factors" as (typeof PCA_MODE_VALUES)[number],
  minObs: 120,
  retFreq: "daily" as (typeof PCA_RET_FREQS)[number],
  numComponents: 3,
  standardizeMode: "correlation" as (typeof PCA_STANDARDIZE)[number],
  kClusters: 4,
  /** The residual table opens on the s-score's size, largest first. */
  residSortKey: "z",
  residSortDir: "desc" as "asc" | "desc",
};

/** Above this many names the page's own eigensolve gets slow, so its group run (a worker) takes over; names outside the
 *  workbook always go there (pages/PCA.tsx `groupRun`, and the connector's run). */
export const PCA_GROUP_RUN_NAMES = 150;

/** Min obs is entered in trading days; weekly counts weeks (floor 26). */
export const pcaMinObsEff = (minObs: number, weeklyRet: boolean): number => (weeklyRet ? Math.max(26, Math.round(minObs / 5)) : minObs);

// Candidate fundamentals for mode 4 — filtered on mount to those the workbook
// actually carries.
export const DEFAULT_FUNDAMENTAL_METRICS = [
  "P/E FY2",
  "P/FFO FY2",
  "P/AFFO FY2",
  "EV/EBITDA FY2",
  "Dividend Yield",
  "FFO Yield FY2",
  "AFFO Yield FY2",
  "1Y Price Chg%",
  "% off 52wk High",
  // Beyond the first six defaults: more multiples, growth and positioning.
  "P/E LTM",
  "P/FFO LTM",
  "P/AFFO LTM",
  "EV/EBITDA LTM",
  "P/FFO (FY1)",
  "P/AFFO (FY1)",
  "P/S FY2",
  "FY2 FFO Growth",
  "FY2 AFFO Growth",
  "FY2 EPS Growth",
  "Short Interest%",
];

/** The metrics Fundamentals opens with: the first six of the candidates the workbook carries. */
export const pcaDefaultMetrics = (present: string[]): string[] => present.slice(0, 6);
