// Hand-written from call-site inference (PairOptimizer.tsx)
// useFrequency: manages a "daily" | "weekly" | "monthly" frequency toggle
// with a rendered UI element.

import { useState, useMemo, useEffect, createElement } from "react";

export type Frequency = "daily" | "weekly" | "monthly" | "weekly_on_daily" | "monthly_on_daily";

export function isValidFrequency(v: unknown): v is Frequency {
  return v === "daily" || v === "weekly" || v === "monthly" || v === "weekly_on_daily" || v === "monthly_on_daily";
}

export interface UseFrequencyResult {
  frequency: Frequency;
  setFrequency: (f: Frequency) => void;
  /** A React element rendering frequency toggle buttons. */
  frequencyUI: React.ReactNode;
}

const FREQ_OPTIONS: Array<{ value: Frequency; label: string; title?: string }> = [
  { value: "daily",            label: "D",   title: "Daily bars" },
  { value: "weekly",           label: "W",   title: "Weekly bars" },
  { value: "monthly",          label: "M",   title: "Monthly bars" },
  { value: "weekly_on_daily",  label: "W/D", title: "Weekly signals evaluated on daily bars" },
  { value: "monthly_on_daily", label: "M/D", title: "Monthly signals evaluated on daily bars" },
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
    () => (allowedKey ? FREQ_OPTIONS.filter((o) => allowedKey.split(",").includes(o.value)) : FREQ_OPTIONS),
    [allowedKey],
  );
  useEffect(() => {
    if (allowedKey && !allowedKey.split(",").includes(frequency)) setFrequency("daily");
  }, [allowedKey, frequency]);

  const frequencyUI = useMemo(
    () =>
      createElement(
        "div",
        { className: "flex flex-col gap-0.5" },
        createElement(
          "label",
          { className: "text-[9px] font-mono text-muted-foreground uppercase tracking-wider" },
          "Freq"
        ),
        createElement(
          "div",
          { className: "flex gap-px" },
          ...options.map((opt) =>
            createElement(
              "button",
              {
                key: opt.value,
                disabled,
                title: opt.title,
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
            )
          )
        )
      ),
    [frequency, disabled, options]
  );

  return { frequency, setFrequency, frequencyUI };
}
