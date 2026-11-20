// Hand-written from call-site inference (PairOptimizer.tsx)
// useFrequency: manages a "daily" | "weekly" | "monthly" frequency toggle
// with a rendered UI element.

import { useState, useMemo, useEffect, createElement } from "react";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts
// Hover hints come from lib/hints/sharedPickers (`shared-freq-<value>` + the `shared-freq`
// explainer), built with createElement below. scripts/test-hints.ts discovers live keys
// from JSX markers, so the equivalents are named here:
//   <Hinted id={`shared-freq-${value}`}>  <HintExplainer id="shared-freq" />

export type Frequency = "daily" | "weekly" | "monthly" | "weekly_on_daily" | "monthly_on_daily" | "hourly" | "daily_on_hourly";

export function isValidFrequency(v: unknown): v is Frequency {
  return v === "daily" || v === "weekly" || v === "monthly" || v === "weekly_on_daily" || v === "monthly_on_daily" || v === "hourly" || v === "daily_on_hourly";
}
/** Hourly options (the hourly pilot) are opt-in: a page must list them in `allowed`. */
const isHourlyFreq = (v: string) => v === "hourly" || v === "daily_on_hourly";

export interface UseFrequencyResult {
  frequency: Frequency;
  setFrequency: (f: Frequency) => void;
  /** A React element rendering frequency toggle buttons. */
  frequencyUI: React.ReactNode;
}

const FREQ_OPTIONS: Array<{ value: Frequency; label: string }> = [
  { value: "daily",            label: "D" },
  { value: "weekly",           label: "W" },
  { value: "monthly",          label: "M" },
  { value: "weekly_on_daily",  label: "W/D" },
  { value: "monthly_on_daily", label: "M/D" },
  { value: "hourly",           label: "H" },
  { value: "daily_on_hourly",  label: "D/H" },
];

/**
 * @param namespace   Unique namespace (unused in this stub but matches call sites).
 * @param initial     Initial frequency value.
 * @param disabled    When true, the UI buttons are disabled.
 * @param allowed     Frequencies the page's engine actually supports in its
 *                    current mode (default: all). Others aren't offered, and a
 *                    current/restored value outside the set falls back to daily
 *                    — so a run never silently differs from what the picker shows.
 */
export function useFrequency(
  namespace: string,
  initial: Frequency = "daily",
  disabled = false,
  allowed?: Frequency[]
): UseFrequencyResult {
  const [frequency, setFrequency] = useState<Frequency>(initial);
  const allowedKey = allowed ? allowed.join(",") : "";
  const options = useMemo(
    () => (allowedKey ? FREQ_OPTIONS.filter((o) => allowedKey.split(",").includes(o.value)) : FREQ_OPTIONS.filter((o) => !isHourlyFreq(o.value))),
    [allowedKey],
  );
  useEffect(() => {
    // A page that does not opt into the hourly pilot never runs on an hourly value.
    if (!allowedKey) { if (isHourlyFreq(frequency)) setFrequency("daily"); return; }
    const ok = allowedKey.split(",");
    if (ok.includes(frequency)) return;
    // A W/D or M/D value on a page that only offers W / M keeps its bar size (those pages
    // scored W/D exactly like W); anything else falls back to daily.
    const base = frequency.replace("_on_daily", "");
    setFrequency(base !== frequency && ok.includes(base) ? (base as Frequency) : "daily");
  }, [allowedKey, frequency]);

  const frequencyUI = useMemo(
    () =>
      createElement(
        "div",
        { className: "flex flex-col gap-0.5" },
        createElement(
          "div",
          { className: "flex items-center gap-1" },
          createElement(
            "label",
            { className: "text-[9px] font-mono text-muted-foreground uppercase tracking-wider" },
            "Freq"
          ),
          createElement(HintExplainer, { id: "shared-freq" })
        ),
        createElement(
          "div",
          { className: "flex gap-px" },
          ...options.map((opt) =>
            createElement(Hinted, {
              key: opt.value,
              id: `shared-freq-${opt.value}`,
              children: createElement(
                "button",
                {
                  disabled,
                  "data-testid": `${namespace}-freq-${opt.value}`,
                  onClick: () => setFrequency(opt.value),
                  className: [
                    "text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors",
                    frequency === opt.value
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:text-foreground border border-border",
                    disabled ? "opacity-50 cursor-not-allowed" : "",
                  ]
                    .filter(Boolean)
                    .join(" "),
                },
                opt.label
              ),
            })
          )
        )
      ),
    [frequency, disabled, options]
  );

  return { frequency, setFrequency, frequencyUI };
}
