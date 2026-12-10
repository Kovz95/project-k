// Daily Ranks — what the server (server/dailyRanks) and the page say to each other.
import type { DailyDetail, DailyRun, DailySetupSpec, Dropped } from "@/lib/dailyRank";
import type { DailyRecord, DailyTest } from "@/lib/dailyRankRecord";

export interface DailyRanksState {
  /** Setup running now, and the ones waiting. */
  running: number | null;
  queued: number[];
  nextScheduledAt: string | null;
}

export interface DailySetupInfo {
  id: number;
  name: string;
  spec: DailySetupSpec;
  /** Runs every trading night. */
  enabled: boolean;
  hash: string;
  createdAt: string;
  updatedAt: string;
  /** How the last run of this stretch went, in this data mode. */
  last: { at: string; ok: boolean; status: string; ms: number } | null;
  /** The newest list's closes, and how many lists (live ones) this stretch holds. */
  date: string | null;
  lists: number;
  live: number;
}

export interface DailyRanksList { setups: DailySetupInfo[]; state: DailyRanksState; mode: string }

/** Places on an earlier list. */
export interface PlacesOn { date: string; places: Record<string, number> }

export interface DailyLatest {
  setup: DailySetupInfo;
  run: DailyRun | null;
  /** The session before; null when the list before this one is older than that. */
  prev: PlacesOn | null;
  week: PlacesOn | null;
  detail: DailyDetail | null;
  dropped: Dropped[];
  labels: Record<string, string>;
  /** The finest classification each name has ("Healthcare REITs"). */
  kinds: Record<string, string>;
  test: DailyTest | null;
  record: DailyRecord | null;
}

export interface DailyHistory {
  dates: string[];
  kinds: Array<"live" | "rebuilt">;
  counts: number[];
  /** Pair place and absolute score by name, one entry per date. */
  r: Record<string, Array<number | null>>;
  a: Record<string, Array<number | null>>;
}
