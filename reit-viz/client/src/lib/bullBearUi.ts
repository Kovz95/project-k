// Bull / Bear's formatters, the settings a choice gives and the peer pool, shared by the Workbench lens, the Valuation
// Screener tab and the connector's run. Moved out of components/valuation/bullBearControls.tsx as they stood.
import { PEER_GROUP_KEYS } from "@/lib/classTaxonomy";
import { DEFAULT_BB_SETTINGS, type BBSettings } from "@/lib/bullBearMultiple";
import { BB_PERIODS, BANDS, HORIZONS, LOOKBACKS, SHOCKS, BEAR_WIDENS, type BBPeerLevel, type BBUiSettings } from "@/lib/bullBearDefaults";
type PeerGroupKey = BBPeerLevel;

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
