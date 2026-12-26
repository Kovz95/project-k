// Pair Rank's judge presets ("what are you actually looking for?"), moved out of lib/pairRank as they stood, so that
// the connector's pair_rank (server/mcp/pageTools.ts) reads the page's own list without loading the kernel.
import type { JudgeSpec } from "@/lib/pairRank";

export interface JudgePreset {
  id: string;
  label: string;
  question: string;
  specs: JudgeSpec[];
  /** Suggested basis: "close" (price) or a valuation multiple. */
  basis: "close" | "multiple";
  /** Suggested neutral band / conf floor. */
  tau: number;
  confMin: number;
}

export const JUDGE_PRESETS: JudgePreset[] = [
  {
    id: "trend", label: "Ride relative strength", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B is trending up — above rising MAs, positive 3/6/12M ratio momentum, higher highs. Prefer the outperformer.",
    specs: [
      { id: "mom", weight: 1, sign: 1 },
      { id: "maTrend", weight: 1, sign: 1 },
      { id: "hh", weight: 0.5, sign: 1 },
      { id: "donch", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "reversion", label: "Fade the extreme", basis: "close", tau: 0.1, confMin: 0.3,
    question: "A/B is stretched vs its own history — ratio z / percentile at an extreme, with a mean-reverting spread. Prefer the cheap leg.",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "pctRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "rsi", weight: 0.5, sign: -1 },
    ],
  },
  {
    id: "breakout", label: "Catch the break", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B just cleared a 6M range high (or low) — recent, not extended. Prefer the leg breaking out.",
    specs: [
      { id: "donch", weight: 1, sign: 1, params: { win: 126, tau: 5 } },
      { id: "mom", weight: 0.5, sign: 1, params: { l1: 21, l2: 63, l3: 0 } },
      { id: "macdH", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "relval", label: "Relative value", basis: "multiple", tau: 0.1, confMin: 0.5,
    question: "A's multiple ÷ B's multiple sits low vs its own history. Prefer the cheap leg. Needs workbook valuation series (pick the multiple in Basis).",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 0 } },
      { id: "pctRev", weight: 1, sign: 1 },
    ],
  },
];

export function getPreset(id: string): JudgePreset | undefined {
  return JUDGE_PRESETS.find((p) => p.id === id);
}

