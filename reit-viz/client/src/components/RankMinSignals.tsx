// "Min signals" box next to the optimizers' Rank by. Under Hit Rate / Avg Return / Profit Factor
// a config with fewer signals than this ranks below every config that has enough (still ordered
// among the thin ones, so a name keeps its row). Composite ignores it. Each
// optimizer page keeps its own value: in its workspace and in this browser (localStorage).
import * as React from "react";
import { Hinted } from "@/components/Hinted";
import { RANK_MIN_SIGNALS } from "@/lib/forwardReturns";

/** The shared Rank by values (lib/forwardReturns RANK_BY_OPTIONS). */
export const OPTIMIZER_RANK_BY_VALUES = ["composite", "hitRate", "avgReturn", "profitFactor"] as const;

/** Before per-page values there was one shared key; a page with nothing of its own starts from it. */
const LEGACY_KEY = "optimizer-rank-min-signals";
const keyFor = (page: string) => `${LEGACY_KEY}:${page}`;
const clamp = (n: number) => Math.max(0, Math.min(999, Math.round(n)));

function readNum(key: string): number | null {
  try {
    const v = localStorage.getItem(key);
    if (v != null && v !== "" && Number.isFinite(+v)) return clamp(+v);
  } catch { /* storage blocked */ }
  return null;
}
const readStored = (page: string): number => readNum(keyFor(page)) ?? readNum(LEGACY_KEY) ?? RANK_MIN_SIGNALS;

/** [minSignals, setMinSignals] for one optimizer page, remembered in this browser per page. */
export function useRankMinSignals(page: string): [number, (n: number) => void] {
  const [n, setN] = React.useState<number>(() => readStored(page));
  const set = React.useCallback((v: number) => {
    const c = clamp(Number.isFinite(v) ? v : 0);
    setN(c);
    try { localStorage.setItem(keyFor(page), String(c)); } catch { /* storage blocked */ }
  }, [page]);
  return [n, set];
}

/**
 * Wrap a page's workspace save/restore pair so Rank by (and Min signals, where the page has it)
 * ride along with the workspace. Restore only applies values that are present and valid, so
 * workspaces saved before this keep the page's current choice.
 */
export function useRankWorkspace(
  save: () => any,
  load: (s: any) => void,
  rankBy: string,
  setRankBy: (v: string) => void,
  allowed: readonly string[],
  minSignals?: number,
  setMinSignals?: (n: number) => void,
): [() => any, (s: any) => void] {
  const allowedKey = allowed.join("|");
  const wsSave = React.useCallback(() => {
    const base = save() ?? {};
    return minSignals === undefined ? { ...base, rankBy } : { ...base, rankBy, rankMinSignals: minSignals };
  }, [save, rankBy, minSignals]);
  const wsLoad = React.useCallback((s: any) => {
    load(s);
    if (!s || typeof s !== "object") return;
    if (typeof s.rankBy === "string" && allowedKey.split("|").includes(s.rankBy)) setRankBy(s.rankBy);
    if (setMinSignals && typeof s.rankMinSignals === "number" && Number.isFinite(s.rankMinSignals)) setMinSignals(s.rankMinSignals);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, allowedKey]);
  return [wsSave, wsLoad];
}

/** PresetBar props that also save / apply Rank by (and Min signals where the page has it). */
export function rankPresetProps(
  capture: () => any,
  apply: (s: any) => void,
  rankBy: string,
  setRankBy: (v: string) => void,
  allowed: readonly string[],
  minSignals?: number,
  setMinSignals?: (n: number) => void,
): { captureInputs: () => Record<string, unknown>; applyInputs: (s: Record<string, unknown>) => void } {
  return {
    captureInputs: () => {
      const base = capture() ?? {};
      return minSignals === undefined ? { ...base, rankBy } : { ...base, rankBy, rankMinSignals: minSignals };
    },
    applyInputs: (s: any) => {
      apply(s);
      if (!s || typeof s !== "object") return;
      if (typeof s.rankBy === "string" && allowed.includes(s.rankBy)) setRankBy(s.rankBy);
      if (setMinSignals && typeof s.rankMinSignals === "number" && Number.isFinite(s.rankMinSignals)) setMinSignals(s.rankMinSignals);
    },
  };
}

const HINT = {
  does: "Under Hit Rate, Avg Return or Profit Factor, a config with fewer signals than this ranks below every config that has at least this many.",
  note: "If none of a name's configs has enough, the best of the thin ones is still shown. Composite ignores it. 0 switches the rule off. Each optimizer page keeps its own value, saved with the workspace.",
};

export function RankMinSignals({ value, onChange, rankBy, testId }: {
  value: number; onChange: (n: number) => void; rankBy: string; testId: string;
}) {
  const off = rankBy === "composite";
  const [text, setText] = React.useState(String(value));
  React.useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = parseInt(text, 10); onChange(Number.isFinite(v) ? v : 0); };
  return (
    <Hinted id={testId} hint={HINT} span>
      <label className={`inline-flex items-center gap-1 text-[10px] text-muted-foreground ${off ? "opacity-50" : ""}`}>
        Min signals
        <input
          data-testid={testId}
          type="number"
          min={0}
          max={999}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
          className="w-12 text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
        />
      </label>
    </Hinted>
  );
}
