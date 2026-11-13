// Shared Bull / Bear controls, formatters and settings mapping (docs/bull-bear-multiple-plan.md):
// the Workbench lens (BullBearLens) and the Valuation Screener tab (BullBearScreenerTab)
// use the same option lists, so a hand-off between them carries the same settings.
import type { PeerGroupKey } from "@/lib/classTaxonomy";
import { PEER_GROUP_KEYS } from "@/lib/classTaxonomy";
import { DEFAULT_BB_SETTINGS, type BBSettings } from "@/lib/bullBearMultiple";
import { BB_PERIODS, type BBPeriod } from "@/lib/bullBearData";
import { Hinted } from "@/components/Hinted";

/** Server pref (mode-scoped): { "TICKER|FY1": 18.5, … } — your P/FFO per name and basis. */
export const TARGETS_KEY = "reit-viz:bullbear:targets";

export const BANDS = [{ k: 10, label: "10/90" }, { k: 20, label: "20/80" }, { k: 25, label: "25/75" }] as const;
export const HORIZONS = [{ k: 63, label: "3M" }, { k: 126, label: "6M" }, { k: 252, label: "12M" }] as const;
export const LOOKBACKS = [{ k: 1260, label: "5Y" }, { k: 2520, label: "10Y" }, { k: 100000, label: "Max" }] as const;
export const PEER_LABELS: Record<PeerGroupKey, string> = { subindustry: "Sub-ind.", industry: "Industry", industryGroup: "Ind. group", sector: "Sector" };
export const SHOCKS: { k: "hist" | number; label: string }[] = [{ k: "hist", label: "Hist" }, { k: 50, label: "±50bp" }, { k: 100, label: "±100bp" }];
/** Bear-case widening (log space): B3 found the blend's bear too mild (26.9% fell below vs 20%);
 *  the walk-forward fit on prod was ×1.49, so ×1.5 is the default (2026-11-13). */
export const BEAR_WIDENS = [{ k: 1, label: "Off" }, { k: 1.25, label: "×1.25" }, { k: 1.5, label: "×1.5" }] as const;

export const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export const fx = (x: number | undefined, d = 1) => (fin(x) ? x.toFixed(d) : "—");
export const fpct = (x: number | undefined, d = 1) => (fin(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(d)}%` : "—");
export const fusd = (x: number | undefined) => (fin(x) ? (x >= 1000 ? x.toFixed(0) : x.toFixed(2)) : "—");
export const move = (m0: number, m: number) => (fin(m0) && fin(m) && m0 > 0 ? (m / m0 - 1) * 100 : NaN);
/** Share of an anchor's outcome samples below `x` (0–100). */
export const quantileOf = (samples: number[] | undefined, x: number) => {
  if (!samples?.length || !fin(x)) return NaN;
  return (samples.filter((v) => v < x).length / samples.length) * 100;
};

/** The user-facing settings both views share (and hand off). */
export interface BBUiSettings {
  period: BBPeriod;
  band: number;
  horizon: number;
  lookback: number;
  peerLevel: PeerGroupKey;
  shock: "hist" | number;
  bearWiden: number;
}
export const DEFAULT_UI: BBUiSettings = { period: "FY1", band: 20, horizon: 252, lookback: 2520, peerLevel: "subindustry", shock: "hist", bearWiden: 1.5 };

/** Validated subset of `c` (workspace restore, presets, hand-offs). */
export function readUiSettings(c: any): Partial<BBUiSettings> {
  const out: Partial<BBUiSettings> = {};
  if (!c || typeof c !== "object") return out;
  if (BB_PERIODS.some((p) => p.key === c.period)) out.period = c.period;
  if (BANDS.some((b) => b.k === c.band)) out.band = c.band;
  if (HORIZONS.some((h) => h.k === c.horizon)) out.horizon = c.horizon;
  if (LOOKBACKS.some((l) => l.k === c.lookback)) out.lookback = c.lookback;
  if ((PEER_GROUP_KEYS as readonly string[]).includes(c.peerLevel)) out.peerLevel = c.peerLevel;
  if (SHOCKS.some((s) => s.k === c.shock)) out.shock = c.shock;
  if (BEAR_WIDENS.some((b) => b.k === c.bearWiden)) out.bearWiden = c.bearWiden;
  return out;
}

/** Engine settings for the UI choices. */
export function settingsFrom(u: Omit<BBUiSettings, "period">): BBSettings {
  return { ...DEFAULT_BB_SETTINGS, qLo: u.band / 100, qHi: 1 - u.band / 100, horizon: u.horizon, lookback: u.lookback, peerLevel: u.peerLevel, rateShock: u.shock, bearWiden: u.bearWiden ?? 1 };
}

/** Peer pool for `subjects`: for each, the narrowest taxonomy rung at or above
 *  max(peer level, industry) with ≥ 12 names in `all` — enough for the premium and
 *  the growth cross-section (which steps up inside it). Union, subjects included. */
export function peerPool(subjects: string[], all: { ticker: string; [k: string]: any }[], peerLevel: PeerGroupKey): string[] {
  const byT = new Map(all.map((m) => [m.ticker, m]));
  const out = new Set<string>(subjects);
  const startK = Math.max(PEER_GROUP_KEYS.indexOf(peerLevel), PEER_GROUP_KEYS.indexOf("industry"));
  const seen = new Set<string>();
  for (const t of subjects) {
    const me = byT.get(t);
    if (!me) continue;
    for (let k = startK; k < PEER_GROUP_KEYS.length; k++) {
      const key = PEER_GROUP_KEYS[k], cls = me[key];
      if (!cls) continue;
      const tag = `${key}:${cls}`;
      const members = all.filter((m) => m[key] === cls);
      if (!seen.has(tag)) { seen.add(tag); for (const m of members) out.add(m.ticker); }
      if (members.length - 1 >= 12) break;
    }
  }
  return [...out];
}

export function Seg<T extends string | number>({ testId, options, value, onChange }: { testId: string; options: readonly { k: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-0.5 border border-border rounded">
      {options.map((o) => (
        <Hinted key={String(o.k)} id={testId}>
          <button onClick={() => onChange(o.k)} data-testid={`${testId}-${o.k}`} data-active={value === o.k ? "true" : undefined}
            className={`px-1.5 py-0.5 text-[10px] ${value === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button>
        </Hinted>
      ))}
    </div>
  );
}
