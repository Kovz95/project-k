// Hand-written from call-site inference (AutoTrendlineBacktest.tsx)
// InputSeriesSelector: dropdown for picking which price series to feed into an optimizer.

import { createElement } from "react";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts

export type InputSeriesKind = "ohlcv" | "workbook" | "close";

export interface InputSelection {
  kind: InputSeriesKind;
  series?: "close" | "hl2" | "ohlc4" | "heikin" | "log";
  metric?: string;
}

const OHLCV_SERIES = ["close", "hl2", "ohlc4", "heikin", "log"] as const;

/** Validate a saved input selection (workspace / preset restore). Accepts the
 *  shapes {kind:"ohlcv"|"close", series} and {kind:"workbook", metric}. Restores used to accept ONLY the legacy shapes,
 *  so a saved HL/2 / OHLC4 / Heikin / Log choice was silently dropped. */
export function parseInputSelection(raw: unknown): InputSelection | null {
  if (!raw || typeof raw !== "object") return null;
  const sel = raw as Partial<InputSelection>;
  if (sel.kind === "ohlcv") {
    const series = OHLCV_SERIES.includes(sel.series as any) ? sel.series : "close";
    return { kind: "ohlcv", series };
  }
  if (sel.kind === "workbook" && typeof sel.metric === "string" && sel.metric) return { kind: "workbook", metric: sel.metric };
  // Optimizers store price choices as {kind:"close", series} (series may be HL/2 etc.).
  if (sel.kind === "close") return OHLCV_SERIES.includes(sel.series as any) ? { kind: "close", series: sel.series } : { kind: "close" };
  return null;
}

export const DEFAULT_INPUT_SELECTION: InputSelection = {
  kind: "ohlcv",
  series: "close",
};

const OHLCV_OPTIONS: Array<{ label: string; value: InputSelection }> = [
  { label: "Close",       value: { kind: "ohlcv", series: "close" }  },
  { label: "HL/2",        value: { kind: "ohlcv", series: "hl2" }    },
  { label: "OHLC/4",      value: { kind: "ohlcv", series: "ohlc4" }  },
  { label: "Heikin Ashi", value: { kind: "ohlcv", series: "heikin" } },
  { label: "Log Close",   value: { kind: "ohlcv", series: "log" }    },
];

/** Per-option native titles (Radix cannot attach to <option>). */
const SERIES_TITLES: Record<NonNullable<InputSelection["series"]>, string> = {
  close:  "The bar's closing price.",
  hl2:    "(High + Low) / 2 — the bar's mid-range.",
  ohlc4:  "(Open + High + Low + Close) / 4 — the bar's mean price.",
  heikin: "Heikin Ashi close: (O + H + L + C) / 4 of smoothed synthetic candles, each opening at the prior candle's midpoint.",
  log:    "Natural log of the close, so equal % moves are equal distances.",
};

export interface InputSeriesSelectorProps {
  value: InputSelection;
  onChange: (next: InputSelection) => void;
  options?: Array<{ label: string; value: InputSelection }>;
  family?: string;
  label?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Dropdown component for selecting the input price series for optimizers.
 */
export function InputSeriesSelector({
  value,
  onChange,
  options = OHLCV_OPTIONS,
  className,
}: InputSeriesSelectorProps): JSX.Element {
  const serialized = JSON.stringify(value);

  const select = createElement(
    "select",
    {
      className: [
        "text-xs font-mono bg-background border border-border rounded px-2 py-1",
        className,
      ]
        .filter(Boolean)
        .join(" "),
      value: serialized,
      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
        try {
          onChange(JSON.parse(e.target.value));
        } catch {
          // ignore parse failure
        }
      },
    },
    ...options.map((opt) =>
      createElement(
        "option",
        {
          key: JSON.stringify(opt.value),
          value: JSON.stringify(opt.value),
          title: opt.value.kind === "workbook" && opt.value.metric
            ? `Workbook metric ${opt.value.metric} as the input series.`
            : opt.value.series ? SERIES_TITLES[opt.value.series] : undefined,
        },
        opt.label
      )
    )
  );
  return <Hinted id="shared-input-series">{select}</Hinted>;
}

/** Alias for DEFAULT_INPUT_SELECTION */
export const defaultInputSelection = DEFAULT_INPUT_SELECTION;
