// Rank settings hand-off (docs/rank-matrix-plan.md P3): each ranking panel publishes the
// settings that shape its CURRENT ranking whenever they change; the Rank Matrix reads
// them in "page settings" mode. Small JSON in localStorage, one key per ranking; a
// panel that was never opened leaves the matrix on that ranking's defaults.
import { useEffect, useRef } from "react";
import type { CompKey } from "@/lib/strengthRank";
import type { EMKey } from "@/lib/earningsMomentum";
import type { SurpriseConfig } from "@/lib/earningsReaction";
import type { PRCfg } from "@/lib/pcaResidRank";
import type { LRCfg } from "@/lib/levelRank";
import type { SRCfg, SRRankBy } from "@/lib/signalRank";
import type { AnalogCondition } from "@/lib/analogEngine";
import type { RankBy } from "@/lib/analogRank";
import type { RegimeSpec } from "@shared/macroRegimes";

export interface RankSettingsMap {
  strength: { enabled: CompKey[] };
  earnings: { enabled: EMKey[]; surprise: SurpriseConfig };
  pca: { cfg: PRCfg; onlyFast: boolean };
  level: { cfg: LRCfg };
  signal: { cfg: SRCfg; by: SRRankBy; minRec: number; ids: string[] };
  seasonal: { horizon: string; peers: boolean; peerLevel: string; calendarOnly: boolean; lookback: number; minYears: number; shrinkK: number };
  analogs: { conditions?: AnalogCondition[]; h?: number; by?: RankBy; minN?: number };
  regime: { spec: RegimeSpec; spec2: RegimeSpec | null; basis: "rel" | "abs" };
}
export type RankSettingsKey = keyof RankSettingsMap;
export interface Published<T> { v: T; at: string; from: string }

const KEY = (k: RankSettingsKey) => `reit-viz:rank-settings:${k}`;
const today = () => new Date().toISOString().slice(0, 10);

export function readRankSettings<K extends RankSettingsKey>(k: K): Published<RankSettingsMap[K]> | null {
  try { const raw = localStorage.getItem(KEY(k)); return raw ? (JSON.parse(raw) as Published<RankSettingsMap[K]>) : null; } catch { return null; }
}

/** Shallow-merges into what's published (two panels can each publish part of one ranking). */
export function publishRankSettings<K extends RankSettingsKey>(k: K, v: Partial<RankSettingsMap[K]>, from: string): void {
  try {
    const prev = readRankSettings(k);
    const next: Published<RankSettingsMap[K]> = { v: { ...(prev?.v ?? {}), ...v } as RankSettingsMap[K], at: today(), from };
    localStorage.setItem(KEY(k), JSON.stringify(next));
  } catch { /* storage full or blocked — the matrix falls back to defaults */ }
}

/** Publish whenever the settings' JSON changes (not on every render). */
export function usePublishRankSettings<K extends RankSettingsKey>(k: K, v: Partial<RankSettingsMap[K]> | null, from: string): void {
  const json = v == null ? "" : JSON.stringify(v);
  const last = useRef("");
  useEffect(() => {
    if (!json || json === last.current) return;
    last.current = json;
    publishRankSettings(k, JSON.parse(json), from);
  }, [k, json, from]);
}
