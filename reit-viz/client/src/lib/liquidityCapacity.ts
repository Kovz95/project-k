// Liquidity-capacity math: back into the required $ ADV for a position size
// given book AUM (GMV), build window, and participation rate — and invert it
// to the max position each name's ADV can support.
//
//   required ADV = (AUM × pct) ÷ (days × participation)
//   max pos %    = ADV × days × participation ÷ AUM
//
// When "size for the exit" is on, a tier must ALSO be exitable in `exitDays` at
// `exitParticipationPct`, so the binding requirement is the max of the two.
// The stress haircut shrinks each name's ADV (deleveraging tape) before any
// comparison — equivalent to raising every threshold.

export type AdvBasis = "median" | "mean" | "p25";

export interface SizingTier {
  label: string;
  /** Position size as % of AUM/GMV (5 = 5%). */
  pct: number;
}

export interface CapacityConfig {
  /** Gross book size in $ millions. */
  aumMM: number;
  tiers: SizingTier[];
  buildDays: number;
  /** Entry participation as % of a day's volume (15 = 15%). */
  participationPct: number;
  /** Also require the position to be exitable in exitDays at exitParticipationPct. */
  sizeForExit: boolean;
  exitDays: number;
  exitParticipationPct: number;
  /** ADV haircut for a stressed tape, % (35 = ADV × 0.65). 0 = off. */
  stressHaircutPct: number;
  advBasis: AdvBasis;
}

export const DEFAULT_CAPACITY_CONFIG: CapacityConfig = {
  aumMM: 3000,
  tiers: [
    { label: "Core", pct: 5 },
    { label: "Standard", pct: 2.5 },
    { label: "Starter", pct: 1.5 },
  ],
  buildDays: 5,
  participationPct: 15,
  sizeForExit: true,
  exitDays: 2,
  exitParticipationPct: 20,
  stressHaircutPct: 0,
  advBasis: "median",
};

/** Where the Liquidity Capacity page keeps its settings in this browser. */
export const CAPACITY_CONFIG_KEY = "reit-viz:liquidity-capacity:config-v1";

/** The $MM a day the chosen basis reads off an ADV entry. */
export function basisValue(entry: { advUsdMM: number | null; medianUsdMM?: number | null; p25UsdMM?: number | null } | undefined, basis: AdvBasis): number | null {
  if (!entry) return null;
  const v = basis === "mean" ? entry.advUsdMM
    : basis === "p25" ? entry.p25UsdMM
    : entry.medianUsdMM;
  return v == null || !Number.isFinite(v) ? null : v;
}

/** Merge a stored (possibly partial / stale-shaped) config over the defaults. */
export function sanitizeConfig(raw: any): CapacityConfig {
  const d = DEFAULT_CAPACITY_CONFIG;
  if (!raw || typeof raw !== "object") return d;
  const num = (v: any, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  const tiers = Array.isArray(raw.tiers)
    ? raw.tiers
        .filter((t: any) => t && typeof t.label === "string" && Number.isFinite(t.pct) && t.pct > 0)
        .slice(0, 6)
        .map((t: any) => ({ label: t.label.slice(0, 20), pct: t.pct }))
    : d.tiers;
  return {
    aumMM: num(raw.aumMM, d.aumMM),
    tiers: tiers.length > 0 ? tiers : d.tiers,
    buildDays: num(raw.buildDays, d.buildDays) || d.buildDays,
    participationPct: num(raw.participationPct, d.participationPct) || d.participationPct,
    sizeForExit: typeof raw.sizeForExit === "boolean" ? raw.sizeForExit : d.sizeForExit,
    exitDays: num(raw.exitDays, d.exitDays) || d.exitDays,
    exitParticipationPct: num(raw.exitParticipationPct, d.exitParticipationPct) || d.exitParticipationPct,
    stressHaircutPct: Math.min(num(raw.stressHaircutPct, d.stressHaircutPct), 90),
    advBasis: raw.advBasis === "mean" || raw.advBasis === "p25" || raw.advBasis === "median" ? raw.advBasis : d.advBasis,
  };
}

/** $MM ADV needed to run a `pct`% position at the config's build/exit settings. */
export function requiredAdvMM(cfg: CapacityConfig, pct: number): number | null {
  if (!(cfg.aumMM > 0) || !(pct > 0)) return null;
  const posMM = (cfg.aumMM * pct) / 100;
  const entryDenom = cfg.buildDays * (cfg.participationPct / 100);
  const entry = entryDenom > 0 ? posMM / entryDenom : null;
  if (!cfg.sizeForExit) return entry;
  const exitDenom = cfg.exitDays * (cfg.exitParticipationPct / 100);
  const exit = exitDenom > 0 ? posMM / exitDenom : null;
  if (entry == null) return exit;
  if (exit == null) return entry;
  return Math.max(entry, exit);
}

/** Ticker ADV after the stress haircut. */
export function effectiveAdvMM(cfg: CapacityConfig, advMM: number | null | undefined): number | null {
  if (advMM == null || !Number.isFinite(advMM)) return null;
  const h = Math.min(Math.max(cfg.stressHaircutPct, 0), 99) / 100;
  return advMM * (1 - h);
}

/** Largest position (% of AUM) an ADV supports at the config's settings. */
export function maxPositionPct(cfg: CapacityConfig, effAdvMM: number | null): number | null {
  if (effAdvMM == null || !(cfg.aumMM > 0)) return null;
  const entry = effAdvMM * cfg.buildDays * (cfg.participationPct / 100);
  let capMM = entry;
  if (cfg.sizeForExit) {
    const exit = effAdvMM * cfg.exitDays * (cfg.exitParticipationPct / 100);
    capMM = Math.min(entry, exit);
  }
  // A single position can't exceed the whole book: liquidity beyond 100% of
  // AUM (MU/NVDA-scale ADV) caps at 100% (and Max pos $ at AUM).
  return Math.min(100, (capMM / cfg.aumMM) * 100);
}

export interface TierThreshold {
  tier: SizingTier;
  requiredAdvMM: number;
}

/** Tiers sorted largest-position first, each with its binding required ADV. */
export function tierThresholds(cfg: CapacityConfig): TierThreshold[] {
  return cfg.tiers
    .filter((t) => t.pct > 0)
    .slice()
    .sort((a, b) => b.pct - a.pct)
    .map((tier) => ({ tier, requiredAdvMM: requiredAdvMM(cfg, tier.pct) ?? Infinity }))
    .filter((t) => Number.isFinite(t.requiredAdvMM));
}

/**
 * Index of the best (largest-pct) tier this ADV clears, or thresholds.length
 * when it's below the smallest tier's floor. null ADV → -1 (no data).
 */
export function bucketIndex(thresholds: TierThreshold[], effAdvMM: number | null): number {
  if (effAdvMM == null) return -1;
  for (let i = 0; i < thresholds.length; i++) {
    if (effAdvMM >= thresholds[i].requiredAdvMM) return i;
  }
  return thresholds.length;
}

/** Trading days to fully exit a `pct`% position at the exit participation rate. */
export function exitDaysFor(cfg: CapacityConfig, pct: number, effAdvMM: number | null): number | null {
  if (effAdvMM == null || effAdvMM <= 0 || !(cfg.aumMM > 0) || !(pct > 0)) return null;
  const posMM = (cfg.aumMM * pct) / 100;
  const perDay = effAdvMM * (cfg.exitParticipationPct / 100);
  return perDay > 0 ? posMM / perDay : null;
}

// ── The page's table (moved from pages/LiquidityCapacity.tsx as it stood) ──

export const ADV_WINDOW = 63; // trading days ≈ 3 months (pair stats; the default $ ADV window)
/** $ ADV windows (frequency plan F3 low). Global mode reads the nightly 63-day job, so it stays on 3M. */
export const ADV_WINDOWS: { d: number; label: string }[] = [{ d: 21, label: "1M" }, { d: 63, label: "3M" }, { d: 126, label: "6M" }];

/** One name's row on the page: the ADV on the chosen basis (else the snapshot), after the stress haircut; the tier it
 *  clears (`bucket`, as bucketIndex); the largest position; and the days to exit a position of the tier it clears. */
export function capacityOf(
  cfg: CapacityConfig,
  thresholds: TierThreshold[],
  entry: { advUsdMM: number | null; medianUsdMM?: number | null; p25UsdMM?: number | null } | undefined,
  snapshotMM: number | null,
  effBasis: AdvBasis,
): { liveMM: number | null; basisMM: number | null; eff: number | null; bucket: number; tierPct: number | null; maxPct: number | null; maxPosMM: number | null; exitDays: number | null } {
  const liveMM = entry ? basisValue(entry, effBasis) : null;
  const basisMM = liveMM ?? snapshotMM;
  const eff = effectiveAdvMM(cfg, basisMM);
  const bucket = bucketIndex(thresholds, eff);
  const tierPct = bucket >= 0 && bucket < thresholds.length ? thresholds[bucket].tier.pct : null;
  const maxPct = maxPositionPct(cfg, eff);
  const maxPosMM = maxPct == null ? null : (maxPct / 100) * cfg.aumMM;
  const exitDays = tierPct == null ? null : exitDaysFor(cfg, tierPct, eff);
  return { liveMM, basisMM, eff, bucket, tierPct, maxPct, maxPosMM, exitDays };
}

type ClassOf = { economy?: string; sector?: string; subsector?: string; industryGroup?: string; industry?: string; subindustry?: string };
/** A row's classification, "—" where it has none. */
export function capacityRowClass(t: ClassOf, subsectorVisible: boolean): Required<ClassOf> {
  return {
    economy: t.economy || "—",
    sector: t.sector || "—",
    // Bloomberg BICS: subsector only repeats the industry group — show the sub-industry.
    subsector: (subsectorVisible ? t.subsector : t.subindustry) || "—",
    industryGroup: t.industryGroup || "—",
    industry: t.industry || "—",
    subindustry: t.subindustry || "—",
  };
}
