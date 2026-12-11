// Ported from stockalert/apps/ui/web/app/alerts/add/_components/ConditionBuilder.tsx (the Next UI, deleted in P8 Step 5).
import { useMemo, useState } from "react";
import { Button } from "@/stock-alerts/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldContent,
  FieldLegend,
} from "@/stock-alerts/components/ui/field";
import { Input } from "@/stock-alerts/components/ui/input";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import {
  type ConditionEntry,
  type ConditionCategory,
  type ConditionParams,
  TRANSFORM_INDICATORS,
  transformNeedsPeriod,
  isConvergingSignal,
  convergePair,
} from "@/stock-alerts/app/alerts/add/_components/types";
import {
  MA_INPUT_SOURCES,
  MA_SOURCE_OVER_TYPES,
  type MaInputSource,
} from "@/stock-alerts/lib/indicator-library";
import { IndicatorTypePicker } from "@/stock-alerts/app/alerts/add/_components/IndicatorTypePicker";
import { ALL_CONDITIONS, type SearchableEntry } from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const INDICATOR_OPERATORS: { value: string; label: string }[] = [
  { value: ">", label: "> (greater than)" },
  { value: "<", label: "< (less than)" },
  { value: ">=", label: "≥ (at least)" },
  { value: "<=", label: "≤ (at most)" },
  { value: "==", label: "= (equals)" },
  { value: "!=", label: "≠ (not equals)" },
  { value: "between", label: "between (range)" },
];

// Arithmetic operators for the "arithmetic" (spread/ratio) category.
const ARITH_OPS: { value: string; label: string }[] = [
  { value: "-", label: "− (difference)" },
  { value: "+", label: "+ (sum)" },
  { value: "*", label: "× (product)" },
  { value: "/", label: "÷ (ratio)" },
];

// Right-hand-side mode for generic operand comparisons.
const OPERAND_RIGHT_MODES: { value: string; label: string }[] = [
  { value: "indicator", label: "Another indicator" },
  { value: "value", label: "A fixed value" },
];

/**
 * Reusable operand picker for the generic transform categories: an
 * indicator/column dropdown plus a period input (shown only when the chosen
 * operand takes a period). Reads/writes two ConditionParams keys.
 */
function OperandPicker({
  indKey,
  periodKey,
  params,
  setParams,
  label,
  defaultInd = "Close",
  defaultPeriod = 14,
}: {
  indKey: keyof ConditionParams;
  periodKey: keyof ConditionParams;
  params: ConditionParams;
  setParams: (p: ConditionParams) => void;
  label: string;
  defaultInd?: string;
  defaultPeriod?: number;
}) {
  const ind = (params[indKey] as string | undefined) ?? defaultInd;
  return (
    <>
      <Field>
        <FieldLabel>{label}</FieldLabel>
        <FieldContent>
          <Select
            value={ind}
            onValueChange={(v) => setParams({ ...params, [indKey]: v })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRANSFORM_INDICATORS.map((s) => (
                <SelectItem key={s} value={s}>{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
      {transformNeedsPeriod(ind) && (
        <Field>
          <FieldLabel>{label} period</FieldLabel>
          <FieldContent>
            <Input
              type="number"
              min={1}
              max={500}
              value={(params[periodKey] as number | undefined) ?? defaultPeriod}
              onChange={(e) =>
                setParams({
                  ...params,
                  [periodKey]: e.target.value ? Number(e.target.value) : undefined,
                } as ConditionParams)
              }
            />
          </FieldContent>
        </Field>
      )}
    </>
  );
}


// Full set of moving-average types supported by the backend maIndicator /
// fMa dispatchers (catalog + input= path). Used by every MA-type picker
// (moving_average price_above/below/cross/near, ma_slope_curve). KALMAN and
// VWAP have their own dedicated categories and are intentionally excluded here.
const MA_TYPE_OPTIONS: string[] = [
  "SMA", "EMA", "WMA", "RMA", "HMA", "DEMA", "TEMA", "TRIMA", "KAMA", "FRAMA",
  "LSMA", "T3", "VWMA", "ALMA", "ZLEMA", "VIDYA", "MCGINLEY",
];

// MA types offered by the ma_slope_curve category (matches the backend engine's
// supported set).
const MA_SLOPE_MA_TYPE_OPTIONS: string[] = [
  "SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "RMA",
];

// Warmup-free sources (price columns, Volume, OBV) — the only sources safe for
// outer wrappers that aren't NaN-hardened (RSI). See lib/indicator-library.ts.
const WARMUP_FREE_SOURCES = MA_INPUT_SOURCES.filter((s) => s.warmupFree);

/**
 * Reusable "compute this indicator over a source" control: a source dropdown
 * plus the selected source's parameter sub-fields. Reads/writes
 * `params.maInputSource` and the source's declared param keys. Used by the
 * outer-wrapper categories (RSI / ROC / Bollinger). The moving_average category
 * has its own inline variant (it also resets the MA type on source change).
 */
function SourceOverField({
  sources,
  params,
  setParams,
  label = "Compute over source",
  defaultSource = "Close",
}: {
  sources: readonly MaInputSource[];
  params: ConditionParams;
  setParams: (p: ConditionParams) => void;
  label?: string;
  defaultSource?: string;
}) {
  const selected = sources.find((s) => s.value === (params.maInputSource ?? defaultSource));
  return (
    <>
      <Field>
        <FieldLabel>{label}</FieldLabel>
        <FieldContent>
          <Select
            value={params.maInputSource ?? defaultSource}
            onValueChange={(v) => setParams({ ...params, maInputSource: v })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sources.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
      {selected?.params?.map((f) => (
        <Field key={f.key}>
          <FieldLabel>{f.label}</FieldLabel>
          <FieldContent>
            <Input
              type="number"
              min={f.min}
              max={f.max}
              value={
                (params as unknown as Record<string, number | undefined>)[f.key] ?? f.default
              }
              onChange={(e) =>
                setParams({
                  ...params,
                  [f.key]: e.target.value ? Number(e.target.value) : undefined,
                } as ConditionParams)
              }
            />
          </FieldContent>
        </Field>
      ))}
    </>
  );
}

/**
 * Reusable operator + level (+ optional between upper-bound) control. Reads and
 * writes three ConditionParams keys. Mirrors the inline pattern used by the
 * per-indicator "*_level" conditions.
 */
function LevelCompareField({
  operatorKey,
  levelKey,
  level2Key,
  params,
  setParams,
  step = "0.01",
  lowerLabel = "Value",
  defaultLevel = 0,
}: {
  operatorKey: keyof ConditionParams;
  levelKey: keyof ConditionParams;
  level2Key: keyof ConditionParams;
  params: ConditionParams;
  setParams: (p: ConditionParams) => void;
  step?: string;
  lowerLabel?: string;
  defaultLevel?: number;
}) {
  const op = (params[operatorKey] as string | undefined) ?? ">";
  return (
    <>
      <Field>
        <FieldLabel>Operator</FieldLabel>
        <FieldContent>
          <Select value={op} onValueChange={(v) => setParams({ ...params, [operatorKey]: v })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INDICATOR_OPERATORS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldContent>
      </Field>
      <Field>
        <FieldLabel>{op === "between" ? "Lower bound" : lowerLabel}</FieldLabel>
        <FieldContent>
          <Input
            type="number"
            step={step}
            value={(params[levelKey] as number | undefined) ?? defaultLevel}
            onChange={(e) =>
              setParams({
                ...params,
                [levelKey]: e.target.value ? Number(e.target.value) : undefined,
              } as ConditionParams)
            }
          />
        </FieldContent>
      </Field>
      {op === "between" && (
        <Field>
          <FieldLabel>Upper bound</FieldLabel>
          <FieldContent>
            <Input
              type="number"
              step={step}
              value={(params[level2Key] as number | undefined) ?? defaultLevel}
              onChange={(e) =>
                setParams({
                  ...params,
                  [level2Key]: e.target.value ? Number(e.target.value) : undefined,
                } as ConditionParams)
              }
            />
          </FieldContent>
        </Field>
      )}
    </>
  );
}

/** A single number field bound to one ConditionParams key. */
function NumberField({
  paramKey,
  label,
  params,
  setParams,
  min = 1,
  max = 500,
  step,
  defaultValue = 0,
}: {
  paramKey: keyof ConditionParams;
  label: string;
  params: ConditionParams;
  setParams: (p: ConditionParams) => void;
  min?: number;
  max?: number;
  step?: string;
  defaultValue?: number;
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <FieldContent>
        <Input
          type="number"
          min={min}
          max={max}
          step={step}
          value={(params[paramKey] as number | undefined) ?? defaultValue}
          onChange={(e) =>
            setParams({
              ...params,
              [paramKey]: e.target.value ? Number(e.target.value) : undefined,
            } as ConditionParams)
          }
        />
      </FieldContent>
    </Field>
  );
}

/** A dropdown bound to one ConditionParams key. */
function SelectField({
  paramKey,
  label,
  options,
  params,
  setParams,
  defaultValue,
}: {
  paramKey: keyof ConditionParams;
  label: string;
  options: { value: string; label: string }[];
  params: ConditionParams;
  setParams: (p: ConditionParams) => void;
  defaultValue: string;
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <FieldContent>
        <Select
          value={(params[paramKey] as string | undefined) ?? defaultValue}
          onValueChange={(v) => setParams({ ...params, [paramKey]: v })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldContent>
    </Field>
  );
}

function generateId(): string {
  return `cond_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Resolve params with the same defaults the UI displays, so "Add condition" saves what the user sees. */
function resolveParamsForAdd(
  category: ConditionCategory,
  type: string,
  params: ConditionParams
): ConditionParams {
  const p = { ...params };
  if (category === "rsi") {
    p.rsiPeriod = p.rsiPeriod ?? 14;
    if (type === "rsi_oversold") p.oversoldLevel = p.oversoldLevel ?? 30;
    if (type === "rsi_overbought") p.overboughtLevel = p.overboughtLevel ?? 70;
    if (type === "rsi_level") {
      p.rsiLevel = p.rsiLevel ?? 50;
      p.rsiLevelOperator = p.rsiLevelOperator ?? ">";
      if (p.rsiLevelOperator === "between") p.rsiLevel2 = p.rsiLevel2 ?? 70;
    }
  }
  if (category === "moving_average") {
    if (type === "price_above_ma" || type === "price_below_ma" || type === "price_cross_above_ma" || type === "price_cross_below_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
    }
    if (type === "price_near_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
      p.maTolerancePct = p.maTolerancePct ?? 2;
    }
    if (type === "ma_crossover") {
      p.fastPeriod = p.fastPeriod ?? 10;
      p.slowPeriod = p.slowPeriod ?? 20;
    }
  }
  if (category === "volume") {
    p.volumeMultiplier = p.volumeMultiplier ?? 1.5;
  }
  if (category === "bollinger") {
    p.bbPeriod = p.bbPeriod ?? 20;
    p.bbStd = p.bbStd ?? 2;
  }
  if (category === "ma_slope_curve") {
    p.maSlopeMaType = p.maSlopeMaType ?? "EMA";
    p.maSlopePeriod = p.maSlopePeriod ?? 50;
    p.maSlopeLookback = p.maSlopeLookback ?? 3;
    p.maSlopeMeasure = p.maSlopeMeasure ?? "diff";
    p.maSlopeNormalization = p.maSlopeNormalization ?? "ma";
    p.maSlopeThresholdMode = p.maSlopeThresholdMode ?? "mad";
    p.maSlopeThresholdK = p.maSlopeThresholdK ?? 0.3;
    p.maSlopeTCrit = p.maSlopeTCrit ?? 2;
    p.maSlopeConfirmBars = p.maSlopeConfirmBars ?? 1;
    p.maSlopeMinBarsBetween = p.maSlopeMinBarsBetween ?? 5;
    p.maSlopeDetectCurvature = p.maSlopeDetectCurvature ?? true;
    p.maSlopeTrendFilter = p.maSlopeTrendFilter ?? "off";
    if (type === "slope_level") {
      p.maSlopeOperator = p.maSlopeOperator ?? ">";
      p.maSlopeLevel = p.maSlopeLevel ?? 0;
      if (p.maSlopeOperator === "between") p.maSlopeLevel2 = p.maSlopeLevel2 ?? 0;
    }
  }
  if (category === "donchian") {
    p.donchianLength = p.donchianLength ?? 20;
    p.donchianOffset = p.donchianOffset ?? 0;
  }
  if (category === "zscore") {
    p.maInputSource = p.maInputSource ?? "RSI";
    p.zScoreLookback = p.zScoreLookback ?? 20;
    p.zsOperator = p.zsOperator ?? ">";
    p.zsLevel = p.zsLevel ?? 2;
    if (p.zsOperator === "between") p.zsLevel2 = p.zsLevel2 ?? -2;
  }
  if (category === "rolling_median") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.rmedLookback = p.rmedLookback ?? 20;
  }
  if (category === "mad") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.madLookback = p.madLookback ?? 20;
    if (type === "mad_compare") {
      p.madOperator = p.madOperator ?? ">";
      p.madLevel = p.madLevel ?? 0;
      if (p.madOperator === "between") p.madLevel2 = p.madLevel2 ?? 0;
    }
  }
  if (category === "robust_zscore") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.rzLookback = p.rzLookback ?? 20;
    if (type === "rz_compare") {
      p.rzOperator = p.rzOperator ?? ">";
      p.rzLevel = p.rzLevel ?? 2;
      if (p.rzOperator === "between") p.rzLevel2 = p.rzLevel2 ?? -2;
    } else {
      // Cross-below defaults to the downside band (−2σ); cross-above to +2σ.
      p.rzLevel = p.rzLevel ?? (type === "rz_cross_below" ? -2 : 2);
    }
  }
  if (category === "skew") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.skewLookback = p.skewLookback ?? 20;
    if (type === "skew_level") {
      p.skewOperator = p.skewOperator ?? ">";
      p.skewLevel = p.skewLevel ?? 0;
      if (p.skewOperator === "between") p.skewLevel2 = p.skewLevel2 ?? 0;
    }
  }
  if (category === "kurtosis") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.kurtLookback = p.kurtLookback ?? 20;
    if (type === "kurt_high") p.kurtLevel = p.kurtLevel ?? 1;
    if (type === "kurt_level") {
      p.kurtOperator = p.kurtOperator ?? ">";
      p.kurtLevel = p.kurtLevel ?? 1;
      if (p.kurtOperator === "between") p.kurtLevel2 = p.kurtLevel2 ?? 1;
    }
  }
  if (category === "winsor_zscore") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.wzLookback = p.wzLookback ?? 20;
    p.wzLimit = p.wzLimit ?? 0.05;
    if (type === "wz_compare") {
      p.wzOperator = p.wzOperator ?? ">";
      p.wzLevel = p.wzLevel ?? 2;
      if (p.wzOperator === "between") p.wzLevel2 = p.wzLevel2 ?? -2;
    } else {
      // Cross-below defaults to the downside band (−2σ); cross-above to +2σ.
      p.wzLevel = p.wzLevel ?? (type === "wz_cross_below" ? -2 : 2);
    }
  }
  if (category === "entropy") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.entLookback = p.entLookback ?? 20;
    p.entBins = p.entBins ?? 8;
    if (type === "ent_high") p.entLevel = p.entLevel ?? 0.8;
    if (type === "ent_low") p.entLevel = p.entLevel ?? 0.2;
    if (type === "ent_level") {
      p.entOperator = p.entOperator ?? ">";
      p.entLevel = p.entLevel ?? 0.8;
      if (p.entOperator === "between") p.entLevel2 = p.entLevel2 ?? 0.8;
    }
  }
  if (category === "ichimoku") {
    p.ichConversion = p.ichConversion ?? 9;
    p.ichBase = p.ichBase ?? 26;
    p.ichSpanB = p.ichSpanB ?? 52;
    p.ichDisplacement = p.ichDisplacement ?? 26;
  }
  if (category === "pivot_sr") {
    p.pivotLeftBars = p.pivotLeftBars ?? 5;
    p.pivotRightBars = p.pivotRightBars ?? 5;
    p.pivotProximity = p.pivotProximity ?? 1.0;
    p.pivotBuffer = p.pivotBuffer ?? 0.5;
  }
  if (category === "trend_magic") {
    p.tmCciPeriod = p.tmCciPeriod ?? 20;
    p.tmAtrMult = p.tmAtrMult ?? 1.0;
    p.tmAtrPeriod = p.tmAtrPeriod ?? 5;
  }
  if (category === "supertrend") {
    p.supertrendPeriod = p.supertrendPeriod ?? 10;
    p.supertrendMultiplier = p.supertrendMultiplier ?? 3;
    p.supertrendUseHl2 = p.supertrendUseHl2 ?? true;
    p.supertrendUseAtr = p.supertrendUseAtr ?? true;
  }
  if (category === "obv_macd") {
    p.obvWindowLen = p.obvWindowLen ?? 28;
    p.obvVLen = p.obvVLen ?? 14;
    p.obvLen = p.obvLen ?? 1;
    p.obvMaType = p.obvMaType ?? "DEMA";
    p.obvMaLen = p.obvMaLen ?? 9;
    p.obvSlowLen = p.obvSlowLen ?? 26;
    p.obvSlopeLen = p.obvSlopeLen ?? 2;
    p.obvP = p.obvP ?? 1.0;
  }
  if (category === "sar") {
    p.sarAcceleration = p.sarAcceleration ?? 0.02;
    p.sarMaxAcceleration = p.sarMaxAcceleration ?? 0.2;
  }
  if (category === "harsi_charts") {
    p.harsiChartsPeriod = p.harsiChartsPeriod ?? 14;
    p.harsiChartsSmoothing = p.harsiChartsSmoothing ?? 1;
    if (type === "harsi_charts_level") {
      p.harsiChartsOperator = p.harsiChartsOperator ?? "<";
      p.harsiChartsLevel = p.harsiChartsLevel ?? -20;
      p.harsiChartsLevel2 = p.harsiChartsLevel2 ?? 20;
    }
  }
  if (category === "harsi") {
    p.harsiPeriod = p.harsiPeriod ?? 14;
    p.harsiSmoothing = p.harsiSmoothing ?? 1;
    if (type === "harsi_ma_compare" || type === "harsi_above_ma" || type === "harsi_below_ma") {
      p.harsiMaType = p.harsiMaType ?? "EMA";
      p.harsiMaPeriod = p.harsiMaPeriod ?? 9;
    }
    if (type === "harsi_ma_compare") {
      p.harsiMaOperator = p.harsiMaOperator ?? ">";
      p.harsiMaValue = p.harsiMaValue ?? 0;
    }
    if (type === "harsi_rsi_level") {
      p.harsiRsiOperator = p.harsiRsiOperator ?? "between";
      p.harsiRsiLevel = p.harsiRsiLevel ?? -20;
      p.harsiRsiLevel2 = p.harsiRsiLevel2 ?? 20;
    }
  }
  if (category === "ma_zscore") {
    p.maZScoreThreshold = p.maZScoreThreshold ?? 2;
    p.maZScoreMaLength = p.maZScoreMaLength ?? 20;
    p.maZScoreMaType = p.maZScoreMaType ?? "SMA";
    p.maZScoreMeanWindow = p.maZScoreMeanWindow ?? (p.maZScoreMaLength ?? 20);
    p.maZScoreStdWindow = p.maZScoreStdWindow ?? (p.maZScoreMeanWindow ?? p.maZScoreMaLength ?? 20);
    p.maZScorePriceCol = p.maZScorePriceCol ?? "Close";
    p.maZScoreUsePercent = p.maZScoreUsePercent ?? true;
    p.maZScoreOperator = p.maZScoreOperator ?? ">";
    if (p.maZScoreOperator === "between") p.maZScoreThreshold2 = p.maZScoreThreshold2 ?? 2;
  }
  if (category === "ewo") {
    p.ewoSma1Length = p.ewoSma1Length ?? 5;
    p.ewoSma2Length = p.ewoSma2Length ?? 35;
    p.ewoSource = p.ewoSource ?? "Close";
    p.ewoUsePercent = p.ewoUsePercent ?? true;
    p.ewoOperator = p.ewoOperator ?? ">";
    p.ewoValue = p.ewoValue ?? 0;
    if (p.ewoOperator === "between") p.ewoValue2 = p.ewoValue2 ?? 0;
  }
  if (category === "roc") {
    p.rocPeriod = p.rocPeriod ?? 12;
    p.rocLevel = p.rocLevel ?? 0;
    p.rocOperator = p.rocOperator ?? ">";
    if (p.rocOperator === "between") p.rocLevel2 = p.rocLevel2 ?? 0;
  }
  if (category === "willr") p.willrPeriod = p.willrPeriod ?? 14;
  if (category === "cci") {
    p.cciPeriod = p.cciPeriod ?? 20;
    p.cciOperator = p.cciOperator ?? ">";
    p.cciLevel = p.cciLevel ?? 100;
    if (p.cciOperator === "between") p.cciLevel2 = p.cciLevel2 ?? 100;
  }
  if (category === "atr") {
    p.atrPeriod = p.atrPeriod ?? 14;
    p.atrValue = p.atrValue ?? 2;
    p.atrOperator = p.atrOperator ?? ">";
    if (p.atrOperator === "between") p.atrValue2 = p.atrValue2 ?? 2;
  }
  if (category === "slow_stoch") {
    p.slowStochSmoothK = p.slowStochSmoothK ?? 14;
    p.slowStochSmoothD = p.slowStochSmoothD ?? 3;
    if (type === "slow_stoch_k_compare" || type === "slow_stoch_d_compare") {
      p.slowStochOperator = p.slowStochOperator ?? "<";
      p.slowStochLevel = p.slowStochLevel ?? 20;
    }
    if (
      type.includes("cross_above_oversold") ||
      type.includes("cross_below_oversold")
    ) {
      p.slowStochOversoldLevel = p.slowStochOversoldLevel ?? 20;
    }
    if (
      type.includes("cross_above_overbought") ||
      type.includes("cross_below_overbought")
    ) {
      p.slowStochOverboughtLevel = p.slowStochOverboughtLevel ?? 80;
    }
  }
  if (category === "kalman_roc_stoch") {
    p.krsMaType = p.krsMaType ?? "TEMA";
    p.krsSmoothLen = p.krsSmoothLen ?? 12;
    p.krsLsmaOff = p.krsLsmaOff ?? 0;
    p.krsKalSrc = p.krsKalSrc ?? "Close";
    p.krsSharp = p.krsSharp ?? 25.0;
    p.krsKPeriod = p.krsKPeriod ?? 1.0;
    p.krsRocLen = p.krsRocLen ?? 9;
    p.krsStochLen = p.krsStochLen ?? 14;
    p.krsSmoothK = p.krsSmoothK ?? 1;
    p.krsSmoothD = p.krsSmoothD ?? 3;
  }
  if (category === "auto_trendline") {
    p.autoTrendlineLength = p.autoTrendlineLength ?? 8;
  }
  if (category === "macd_sr") {
    p.macdSrFast = p.macdSrFast ?? 12;
    p.macdSrSlow = p.macdSrSlow ?? 26;
    p.macdSrSignal = p.macdSrSignal ?? 9;
    p.macdSrLookback = p.macdSrLookback ?? 6;
    p.macdSrMaType = p.macdSrMaType ?? "EMA";
    p.macdSrSignalMaType = p.macdSrSignalMaType ?? "EMA";
    if (type === "near_support" || type === "near_resistance") {
      p.macdSrDistPct = p.macdSrDistPct ?? 1.0;
    }
    if (type === "has_support" || type === "has_resistance") {
      p.macdSrMinLevels = p.macdSrMinLevels ?? 1;
    }
  }
  if (category === "kalman") {
    p.kalmanSharp = p.kalmanSharp ?? 25;
    p.kalmanKPeriod = p.kalmanKPeriod ?? 1;
  }
  if (category === "vwap") {
    p.vwapPeriod = p.vwapPeriod ?? 20;
  }
  if (category === "keltner") {
    p.keltnerPeriod = p.keltnerPeriod ?? 20;
    p.keltnerMult = p.keltnerMult ?? 2;
    p.keltnerAtrPeriod = p.keltnerAtrPeriod ?? 10;
  }
  if (category === "trix") {
    p.trixPeriod = p.trixPeriod ?? 15;
    if (type === "trix_level") {
      p.trixOperator = p.trixOperator ?? ">";
      p.trixLevel = p.trixLevel ?? 0;
      if (p.trixOperator === "between") p.trixLevel2 = p.trixLevel2 ?? 0;
    }
  }
  if (category === "ppo") {
    p.ppoFast = p.ppoFast ?? 12;
    p.ppoSlow = p.ppoSlow ?? 26;
    if (type === "ppo_level") {
      p.ppoOperator = p.ppoOperator ?? ">";
      p.ppoLevel = p.ppoLevel ?? 0;
      if (p.ppoOperator === "between") p.ppoLevel2 = p.ppoLevel2 ?? 0;
    }
  }
  if (category === "ult_osc") {
    p.ultP1 = p.ultP1 ?? 7;
    p.ultP2 = p.ultP2 ?? 14;
    p.ultP3 = p.ultP3 ?? 28;
    if (type === "ult_level") {
      p.ultOperator = p.ultOperator ?? ">";
      p.ultLevel = p.ultLevel ?? 50;
      if (p.ultOperator === "between") p.ultLevel2 = p.ultLevel2 ?? 50;
    }
  }
  if (category === "cmf") {
    p.cmfPeriod = p.cmfPeriod ?? 20;
    if (type === "cmf_level") {
      p.cmfOperator = p.cmfOperator ?? ">";
      p.cmfLevel = p.cmfLevel ?? 0.1;
      if (p.cmfOperator === "between") p.cmfLevel2 = p.cmfLevel2 ?? 0.1;
    }
  }
  if (category === "chaikin_osc") {
    p.chaikinFast = p.chaikinFast ?? 3;
    p.chaikinSlow = p.chaikinSlow ?? 10;
  }
  if (category === "vortex") {
    p.vortexPeriod = p.vortexPeriod ?? 14;
  }
  if (category === "choppiness") {
    p.choppinessPeriod = p.choppinessPeriod ?? 14;
    if (type === "chop_level") {
      p.chopOperator = p.chopOperator ?? ">";
      p.chopLevel = p.chopLevel ?? 50;
      if (p.chopOperator === "between") p.chopLevel2 = p.chopLevel2 ?? 50;
    }
  }
  if (category === "fisher") {
    p.fisherPeriod = p.fisherPeriod ?? 9;
    if (type === "fisher_level") {
      p.fisherOperator = p.fisherOperator ?? ">";
      p.fisherLevel = p.fisherLevel ?? 0;
      if (p.fisherOperator === "between") p.fisherLevel2 = p.fisherLevel2 ?? 0;
    }
  }
  if (category === "connors_rsi") {
    p.connorsRsiP = p.connorsRsiP ?? 3;
    p.connorsStreakP = p.connorsStreakP ?? 2;
    p.connorsRankP = p.connorsRankP ?? 100;
    if (type === "connors_level") {
      p.connorsOperator = p.connorsOperator ?? ">";
      p.connorsLevel = p.connorsLevel ?? 50;
      if (p.connorsOperator === "between") p.connorsLevel2 = p.connorsLevel2 ?? 50;
    }
  }
  if (category === "adx") {
    p.adxPeriod = p.adxPeriod ?? 14;
    if (type === "adx_level") {
      p.adxOperator = p.adxOperator ?? ">";
      p.adxLevel = p.adxLevel ?? 25;
      if (p.adxOperator === "between") p.adxLevel2 = p.adxLevel2 ?? 25;
    }
  }
  if (category === "stochastic") {
    p.stochFastK = p.stochFastK ?? 5;
    p.stochSlowK = p.stochSlowK ?? 3;
    p.stochSlowD = p.stochSlowD ?? 3;
    if (type === "k_level") {
      p.stochOperator = p.stochOperator ?? ">";
      p.stochLevel = p.stochLevel ?? 80;
      if (p.stochOperator === "between") p.stochLevel2 = p.stochLevel2 ?? 80;
    }
  }
  if (category === "mfi") {
    p.mfiPeriod = p.mfiPeriod ?? 14;
    if (type === "mfi_level" || type === "cross_above_level" || type === "cross_below_level") {
      p.mfiLevel = p.mfiLevel ?? 80;
    }
    if (type === "mfi_level") {
      p.mfiOperator = p.mfiOperator ?? ">";
      if (p.mfiOperator === "between") p.mfiLevel2 = p.mfiLevel2 ?? 80;
    }
  }
  if (category === "cmo") {
    p.cmoPeriod = p.cmoPeriod ?? 14;
    if (type === "cmo_level") {
      p.cmoOperator = p.cmoOperator ?? ">";
      p.cmoLevel = p.cmoLevel ?? 50;
      if (p.cmoOperator === "between") p.cmoLevel2 = p.cmoLevel2 ?? 50;
    }
  }
  if (category === "momentum") {
    p.momPeriod = p.momPeriod ?? 10;
    if (type === "mom_level") {
      p.momOperator = p.momOperator ?? ">";
      p.momLevel = p.momLevel ?? 0;
      if (p.momOperator === "between") p.momLevel2 = p.momLevel2 ?? 0;
    }
  }
  if (category === "aroon") {
    p.aroonPeriod = p.aroonPeriod ?? 14;
    if (type === "aroon_level") {
      p.aroonOperator = p.aroonOperator ?? ">";
      p.aroonLevel = p.aroonLevel ?? 0;
      if (p.aroonOperator === "between") p.aroonLevel2 = p.aroonLevel2 ?? 0;
    }
  }
  if (category === "percent_rank") {
    p.prLookback = p.prLookback ?? 252;
    if (type === "pr_level") {
      p.prOperator = p.prOperator ?? ">";
      p.prLevel = p.prLevel ?? 80;
      if (p.prOperator === "between") p.prLevel2 = p.prLevel2 ?? 80;
    }
    if (type === "pr_cross_above_level") p.prLevel = p.prLevel ?? 80;
    if (type === "pr_cross_below_level") p.prLevel = p.prLevel ?? 20;
  }
  if (category === "percentile") {
    p.pctlLookback = p.pctlLookback ?? 252;
    p.pctlMethod = p.pctlMethod ?? "linear";
    const dflt =
      type === "pctl_value"
        ? 50
        : type === "pctl_price_below_lower" || type === "pctl_price_cross_below_lower"
          ? 20
          : 80;
    p.pctlPercentile = p.pctlPercentile ?? dflt;
  }
  if (category === "coppock") {
    p.coppockWma = p.coppockWma ?? 10;
    p.coppockRoc1 = p.coppockRoc1 ?? 14;
    p.coppockRoc2 = p.coppockRoc2 ?? 11;
  }
  if (category === "elder_ray") {
    p.elderPeriod = p.elderPeriod ?? 13;
  }
  if (category === "klinger") {
    p.klingerFast = p.klingerFast ?? 34;
    p.klingerSlow = p.klingerSlow ?? 55;
    p.klingerSignal = p.klingerSignal ?? 13;
  }
  if (category === "td_demarker") {
    p.demarkerPeriod = p.demarkerPeriod ?? 13;
    p.demarkerOverbought = p.demarkerOverbought ?? 0.7;
    p.demarkerOversold = p.demarkerOversold ?? 0.3;
  }
  if (category === "td_rei") {
    p.reiPeriod = p.reiPeriod ?? 5;
    p.reiOverbought = p.reiOverbought ?? 40;
    p.reiOversold = p.reiOversold ?? -40;
  }
  if (category === "td_sequential") {
    p.seqSetupCount = p.seqSetupCount ?? 8;
    p.seqCountdownCount = p.seqCountdownCount ?? 12;
  }
  if (category === "td_combo") {
    p.comboCount = p.comboCount ?? 12;
  }
  if (category === "hist_vol") {
    p.hvPeriod = p.hvPeriod ?? 20;
    p.hvAnnual = p.hvAnnual ?? 252;
    if (type === "hv_level") {
      p.hvOperator = p.hvOperator ?? ">";
      p.hvLevel = p.hvLevel ?? 30;
      if (p.hvOperator === "between") p.hvLevel2 = p.hvLevel2 ?? 60;
    }
  }
  if (category === "squeeze") {
    p.sqBbLength = p.sqBbLength ?? 20;
    p.sqBbMult = p.sqBbMult ?? 2;
    p.sqKcLength = p.sqKcLength ?? 20;
    p.sqKcMult = p.sqKcMult ?? 1.5;
  }
  if (category === "indicator_cross") {
    p.crossLeftInd = p.crossLeftInd ?? "RSI";
    p.crossLeftPeriod = p.crossLeftPeriod ?? 14;
    p.crossRightMode = p.crossRightMode ?? "value";
    p.crossRightValue = p.crossRightValue ?? 30;
    p.crossRightInd = p.crossRightInd ?? "SMA";
    p.crossRightPeriod = p.crossRightPeriod ?? 50;
  }
  if (category === "converging") {
    p.convLeftInd = p.convLeftInd ?? "Close";
    p.convLeftPeriod = p.convLeftPeriod ?? 14;
    p.convRightMode = p.convRightMode ?? "indicator";
    p.convRightInd = p.convRightInd ?? "SMA";
    p.convRightPeriod = p.convRightPeriod ?? 200;
    p.convRightValue = p.convRightValue ?? 0;
  }
  if (isConvergingSignal(category, type)) {
    p.convWindow = p.convWindow ?? 3;
    if (convergePair(category, type, p)?.relative) p.convMaxRelGap = p.convMaxRelGap ?? 0.2;
    else p.convWithinBars = p.convWithinBars ?? 5;
    if (category === "moving_average") {
      p.maType = p.maType ?? "SMA";
      p.maPeriod = p.maPeriod ?? 200;
    }
  }
  if (category === "rolling_extreme") {
    p.reInd = p.reInd ?? "Close";
    p.rePeriod = p.rePeriod ?? 14;
    p.reLookback = p.reLookback ?? 20;
  }
  if (category === "indicator_trend") {
    p.itInd = p.itInd ?? "RSI";
    p.itPeriod = p.itPeriod ?? 14;
    p.itLength = p.itLength ?? 3;
    if (type === "change_level") {
      p.itOperator = p.itOperator ?? ">";
      p.itLevel = p.itLevel ?? 0;
      if (p.itOperator === "between") p.itLevel2 = p.itLevel2 ?? 0;
    }
  }
  if (category === "arithmetic") {
    p.arithLeftInd = p.arithLeftInd ?? "Close";
    p.arithLeftPeriod = p.arithLeftPeriod ?? 20;
    p.arithOp = p.arithOp ?? "-";
    p.arithRightMode = p.arithRightMode ?? "indicator";
    p.arithRightInd = p.arithRightInd ?? "SMA";
    p.arithRightPeriod = p.arithRightPeriod ?? 20;
    p.arithRightValue = p.arithRightValue ?? 0;
    p.arithCmpOperator = p.arithCmpOperator ?? ">";
    p.arithLevel = p.arithLevel ?? 0;
    if (p.arithCmpOperator === "between") p.arithLevel2 = p.arithLevel2 ?? 0;
  }
  if (category === "indicator_response") {
    p.irInd = p.irInd ?? "HARSI RSI";
    p.irPeriod = p.irPeriod ?? 14;
    p.irHistory = p.irHistory ?? 500;
    p.irReversal = p.irReversal ?? 0;
    const dflt: Record<string, [string, number]> = {
      response_pctile: ["<", 20],
      response_ratio: ["<", 0.5],
      leg_price_pct: ["<", 0],
      leg_move: [">", 10],
      leg_analogs: [">=", 5],
    };
    const [op, level] = dflt[type] ?? ["<", 0];
    p.irOperator = p.irOperator ?? op;
    p.irLevel = p.irLevel ?? level;
    if (p.irOperator === "between") p.irLevel2 = p.irLevel2 ?? level;
  }
  if (category === "event_timing") {
    p.etLeftInd = p.etLeftInd ?? "RSI";
    p.etLeftPeriod = p.etLeftPeriod ?? 14;
    p.etRightMode = p.etRightMode ?? "value";
    p.etRightValue = p.etRightValue ?? (type === "bars_since_cross_below" ? 70 : 30);
    p.etRightInd = p.etRightInd ?? "SMA";
    p.etRightPeriod = p.etRightPeriod ?? 50;
    p.etTrendLength = p.etTrendLength ?? 1;
    p.etOperator = p.etOperator ?? "<";
    p.etCount = p.etCount ?? 5;
    if (p.etOperator === "between") p.etCount2 = p.etCount2 ?? 10;
  }
  return p;
}

// ─── Component ────────────────────────────────────────────────────────────────

export interface ConditionBuilderProps {
  onAdd: (entry: ConditionEntry) => void;
}

export function ConditionBuilder({ onAdd }: ConditionBuilderProps) {
  const [category, setCategory] = useState<ConditionCategory>("price");
  const [type, setType] = useState<string>("price_above");
  const [params, setParams] = useState<ConditionParams>({});
  const [selectedEntry, setSelectedEntry] = useState<SearchableEntry | null>(null);

  const isMaSlopeCurve = category === "ma_slope_curve";
  const signalsForCategory = useMemo(
    () => ALL_CONDITIONS.filter((e) => e.category === category),
    [category]
  );

  function selectCategory(newCategory: ConditionCategory) {
    setCategory(newCategory);
    setType("");
    setParams({});
    setSelectedEntry(null);
  }

  function selectSignal(newType: string) {
    const entry =
      ALL_CONDITIONS.find((e) => e.category === category && e.type === newType) ??
      null;
    setType(newType);
    setParams({});
    setSelectedEntry(entry);
  }

  const handleAdd = () => {
    const resolved = resolveParamsForAdd(category, type, params);
    const entry: ConditionEntry = {
      id: generateId(),
      category,
      type,
      params: resolved,
    };
    onAdd(entry);
    // Reset for next condition
    setParams({});
    setSelectedEntry(null);
    setCategory("price");
    setType("");
  };

  return (
    <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
      <FieldLegend>Add condition</FieldLegend>
      <FieldGroup>
        {/* ── Indicator type → Signal (stacked dropdowns) ── */}
        <Field>
          <FieldLabel>Indicator type</FieldLabel>
          <FieldContent>
            <IndicatorTypePicker value={category} onChange={selectCategory} />
          </FieldContent>
        </Field>

        <Field>
          <FieldLabel>Signal</FieldLabel>
          <FieldContent>
            <Select value={selectedEntry?.type ?? ""} onValueChange={selectSignal}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select a signal" />
              </SelectTrigger>
              <SelectContent>
                {signalsForCategory.map((e) => (
                  <SelectItem key={e.type} value={e.type}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldContent>
        </Field>

        {/* ── Parameter fields (unchanged logic, gated on selectedEntry) ── */}
        {selectedEntry && (
          <>
            {category === "price" && (
              <>
                <Field>
                  <FieldLabel>{type === "price_between" ? "Lower bound" : "Price value"}</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="e.g. 150"
                      value={params.priceValue ?? ""}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          priceValue: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "price_between" && (
                  <Field>
                    <FieldLabel>Upper bound</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="e.g. 200"
                        value={params.priceValue2 ?? ""}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            priceValue2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {(category === "moving_average" &&
              (type === "price_above_ma" || type === "price_below_ma" || type === "price_cross_above_ma" || type === "price_cross_below_ma" ||
                type === "converging_up" || type === "converging_down" || type === "converging_any")) && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {/* Over a non-Close source, only NaN-safe MA types work. */}
                        {(params.maInputSource && params.maInputSource !== "Close"
                          ? (MA_SOURCE_OVER_TYPES as readonly string[])
                          : MA_TYPE_OPTIONS
                        ).map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {params.maType === "FRAMA" && (
                  <>
                    <Field>
                      <FieldLabel>FC (fast constant)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={300}
                          value={params.framaFc ?? 1}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              framaFc: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>SC (slow constant)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={500}
                          value={params.framaSc ?? 198}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              framaSc: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {params.maType === "KAMA" && (
                  <>
                    <Field>
                      <FieldLabel>Fast end</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.001"
                          min={0.001}
                          max={1}
                          value={params.kamaFastEnd ?? 0.666}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              kamaFastEnd: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Slow end</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.0001"
                          min={0.001}
                          max={1}
                          value={params.kamaSlowEnd ?? 0.0645}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              kamaSlowEnd: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                <Field>
                  <FieldLabel>Input source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maInputSource ?? "Close"}
                      onValueChange={(v) =>
                        setParams({
                          ...params,
                          maInputSource: v,
                          // Switching to a non-price source: if the current MA
                          // type can't be computed over an indicator, reset it.
                          ...(v !== "Close" &&
                          params.maType &&
                          !(MA_SOURCE_OVER_TYPES as readonly string[]).includes(params.maType)
                            ? { maType: "EMA" }
                            : {}),
                        })
                      }
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MA_INPUT_SOURCES.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                {MA_INPUT_SOURCES.find(
                  (s) => s.value === (params.maInputSource ?? "Close"),
                )?.params?.map((f) => (
                  <Field key={f.key}>
                    <FieldLabel>{f.label}</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={f.min}
                        max={f.max}
                        value={
                          (params as unknown as Record<string, number | undefined>)[
                            f.key
                          ] ?? f.default
                        }
                        onChange={(e) =>
                          setParams({
                            ...params,
                            [f.key]: e.target.value ? Number(e.target.value) : undefined,
                          } as ConditionParams)
                        }
                      />
                    </FieldContent>
                  </Field>
                ))}
              </>
            )}

            {category === "moving_average" && type === "price_near_ma" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MA_TYPE_OPTIONS.map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Tolerance (± %)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      value={params.maTolerancePct ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maTolerancePct: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "moving_average" && type === "ma_crossover" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.fastPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          fastPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.slowPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "rsi" && (
              <>
                <Field>
                  <FieldLabel>RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.rsiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rsiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "rsi_oversold" || type === "rsi_overbought") && (
                  <Field>
                    <FieldLabel>{type === "rsi_oversold" ? "Oversold level" : "Overbought level"}</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={
                          type === "rsi_oversold"
                            ? (params.oversoldLevel ?? 30)
                            : (params.overboughtLevel ?? 70)
                        }
                        onChange={(e) => {
                          const n = e.target.value ? Number(e.target.value) : undefined;
                          if (type === "rsi_oversold")
                            setParams({ ...params, oversoldLevel: n });
                          else setParams({ ...params, overboughtLevel: n });
                        }}
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "rsi_level" && (
                  <>
                    <Field>
                      <FieldLabel>Comparison</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.rsiLevelOperator ?? ">"}
                          onValueChange={(v) =>
                            setParams({ ...params, rsiLevelOperator: v })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{"≥"} (at or above)</SelectItem>
                            <SelectItem value="<=">{"≤"} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.rsiLevelOperator ?? ">") === "between"
                          ? "Lower bound (0–100)"
                          : "RSI level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.rsiLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              rsiLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.rsiLevelOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.rsiLevel2 ?? 70}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                rsiLevel2: e.target.value
                                  ? Number(e.target.value)
                                  : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
                <SourceOverField
                  sources={WARMUP_FREE_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Compute RSI over source (optional)"
                />
              </>
            )}

            {category === "volume" && (
              <Field>
                <FieldLabel>Volume multiplier (e.g. 1.5 for 1.5x)</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    step="0.1"
                    min={0}
                    value={params.volumeMultiplier ?? 1.5}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        volumeMultiplier: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "zscore" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Z-score of source"
                  defaultSource="RSI"
                />
                <Field>
                  <FieldLabel>Lookback period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={500}
                      value={params.zScoreLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          zScoreLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "zscore_compare" && (
                  <Field>
                    <FieldLabel>Compare</FieldLabel>
                    <FieldContent>
                      <Select
                        value={params.zsOperator ?? ">"}
                        onValueChange={(v) => setParams({ ...params, zsOperator: v })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INDICATOR_OPERATORS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>
                    {type === "zscore_compare" && (params.zsOperator ?? ">") === "between"
                      ? "Lower bound (σ)"
                      : "Level (σ)"}
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.zsLevel ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          zsLevel: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "zscore_compare" && (params.zsOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound (σ)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.zsLevel2 ?? -2}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            zsLevel2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "bollinger" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.bbPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          bbPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Std dev</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.bbStd ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          bbStd: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Compute over source (optional)"
                />
              </>
            )}

            {category === "donchian" && (
              <>
                <Field>
                  <FieldLabel>Channel length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={200}
                      value={params.donchianLength ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          donchianLength: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Offset</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={-50}
                      max={50}
                      value={params.donchianOffset ?? 0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          donchianOffset: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "auto_trendline" && (
              <Field>
                <FieldLabel>Pivot length</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={2}
                    max={100}
                    value={params.autoTrendlineLength ?? 8}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        autoTrendlineLength: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "macd_sr" && (
              <>
                <Field>
                  <FieldLabel>MACD fast length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.macdSrFast ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          macdSrFast: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MACD slow length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={400}
                      value={params.macdSrSlow ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          macdSrSlow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Signal smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.macdSrSignal ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          macdSrSignal: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Level lookback (bars for the high/low stamp)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.macdSrLookback ?? 6}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          macdSrLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Oscillator MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.macdSrMaType ?? "EMA"}
                      onValueChange={(v) => setParams({ ...params, macdSrMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="SMA">SMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Signal line MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.macdSrSignalMaType ?? "EMA"}
                      onValueChange={(v) => setParams({ ...params, macdSrSignalMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="EMA">EMA</SelectItem>
                        <SelectItem value="SMA">SMA</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                {(type === "near_support" || type === "near_resistance") && (
                  <Field>
                    <FieldLabel>Max distance from level (%)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        min={0}
                        max={50}
                        value={params.macdSrDistPct ?? 1.0}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            macdSrDistPct: e.target.value !== "" ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {(type === "has_support" || type === "has_resistance") && (
                  <Field>
                    <FieldLabel>Minimum live levels</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={1}
                        max={20}
                        value={params.macdSrMinLevels ?? 1}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            macdSrMinLevels: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "ichimoku" && (
              <>
                <Field>
                  <FieldLabel>Conversion line period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichConversion ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichConversion: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Base line period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichBase ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichBase: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Span B period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ichSpanB ?? 52}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichSpanB: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Displacement</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ichDisplacement ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ichDisplacement: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "pivot_sr" && (
              <>
                <Field>
                  <FieldLabel>Left bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={120}
                      value={params.pivotLeftBars ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotLeftBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Right bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={120}
                      value={params.pivotRightBars ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotRightBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Proximity threshold (%)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.pivotProximity ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotProximity: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Buffer between levels (%)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.pivotBuffer ?? 0.5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pivotBuffer: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "trend_magic" && (
              <>
                <Field>
                  <FieldLabel>CCI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.tmCciPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmCciPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR multiplier</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={5}
                      value={params.tmAtrMult ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmAtrMult: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.tmAtrPeriod ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          tmAtrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "supertrend" && (
              <>
                <Field>
                  <FieldLabel>ATR period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.supertrendPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          supertrendPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR multiplier</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.supertrendMultiplier ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          supertrendMultiplier: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="st-use-hl2"
                        checked={params.supertrendUseHl2 ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, supertrendUseHl2: !!checked })
                        }
                      />
                      <Label htmlFor="st-use-hl2">Use (H+L)/2 as source</Label>
                    </div>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="st-use-atr"
                        checked={params.supertrendUseAtr ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, supertrendUseAtr: !!checked })
                        }
                      />
                      <Label htmlFor="st-use-atr">Use built-in ATR</Label>
                    </div>
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "obv_macd" && (
              <>
                <Field>
                  <FieldLabel>Window length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.obvWindowLen ?? 28}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvWindowLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Volume smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={50}
                      value={params.obvVLen ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvVLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>OBV EMA length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.obvLen ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.obvMaType ?? "DEMA"}
                      onValueChange={(v) => setParams({ ...params, obvMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["DEMA", "EMA", "TEMA", "TDEMA", "TTEMA", "AVG", "THMA", "ZLEMA", "ZLDEMA", "ZLTEMA", "DZLEMA", "TZLEMA", "LLEMA", "NMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.obvMaLen ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvMaLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MACD slow length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={10}
                      max={100}
                      value={params.obvSlowLen ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvSlowLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slope length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.obvSlopeLen ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          obvSlopeLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "obv_macd_signal_bullish" || type === "obv_macd_signal_bearish") && (
                  <Field>
                    <FieldLabel>Channel sensitivity (p)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={10}
                        value={params.obvP ?? 1.0}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            obvP: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "sar" && (
              <>
                <Field>
                  <FieldLabel>Acceleration</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      value={params.sarAcceleration ?? 0.02}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          sarAcceleration: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Max acceleration</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      value={params.sarMaxAcceleration ?? 0.2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          sarMaxAcceleration: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "harsi_charts" && (
              <>
                <Field>
                  <FieldLabel>RSI length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.harsiChartsPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiChartsPeriod: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Candle smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.harsiChartsSmoothing ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiChartsSmoothing: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "harsi_charts_level" && (
                  <>
                <Field>
                  <FieldLabel>Condition</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.harsiChartsOperator ?? "<"}
                      onValueChange={(v) => setParams({ ...params, harsiChartsOperator: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="between">between (range)</SelectItem>
                        <SelectItem value=">">{">"} (above)</SelectItem>
                        <SelectItem value=">=">{">="} (at or above)</SelectItem>
                        <SelectItem value="<">{"<"} (below)</SelectItem>
                        <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>{params.harsiChartsOperator === "between" ? "Lower bound" : "Level"}</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={-80}
                      max={80}
                      value={params.harsiChartsLevel ?? -20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiChartsLevel: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {params.harsiChartsOperator === "between" && (
                <Field>
                  <FieldLabel>Upper bound</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={-80}
                      max={80}
                      value={params.harsiChartsLevel2 ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiChartsLevel2: e.target.value !== "" ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                )}
                  </>
                )}
                <p className="text-xs text-muted-foreground">
                  The HARSI that Charts draws: RSI of the Heikin-Ashi close, scaled to ±80 (−20 ≈ RSI 37.5, +20 ≈ RSI 62.5). The plain &ldquo;HARSI&rdquo; type uses the RSI of the close, so the two give different readings.
                </p>
              </>
            )}

            {category === "harsi" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.harsiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smoothing</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.harsiSmoothing ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          harsiSmoothing: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "harsi_ma_compare" || type === "harsi_above_ma" || type === "harsi_below_ma") && (
                  <>
                    <Field>
                      <FieldLabel>MA type</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiMaType ?? "EMA"}
                          onValueChange={(v) => setParams({ ...params, harsiMaType: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {["SMA", "EMA", "HMA", "WMA", "RMA"].map((ma) => (
                              <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>MA period</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={1}
                          max={200}
                          value={params.harsiMaPeriod ?? 9}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiMaPeriod: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {type === "harsi_ma_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiMaOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, harsiMaOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.harsiMaOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.harsiMaValue ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiMaValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.harsiMaOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.harsiMaValue2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                harsiMaValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
                {type === "harsi_rsi_level" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.harsiRsiOperator ?? "between"}
                          onValueChange={(v) => setParams({ ...params, harsiRsiOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="between">between (range)</SelectItem>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.harsiRsiOperator ?? "between") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="1"
                          min={-50}
                          max={50}
                          value={params.harsiRsiLevel ?? -20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              harsiRsiLevel: e.target.value !== "" ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.harsiRsiOperator ?? "between") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="1"
                            min={-50}
                            max={50}
                            value={params.harsiRsiLevel2 ?? 20}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                harsiRsiLevel2: e.target.value !== "" ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Centered at zero: +20 ≈ RSI 70, −20 ≈ RSI 30.
                    </p>
                  </>
                )}
              </>
            )}

            {category === "ma_zscore" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maZScoreMaType ?? "SMA"}
                      onValueChange={(v) => setParams({ ...params, maZScoreMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["SMA", "EMA", "HMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>MA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreMaLength ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreMaLength: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Spread mean window</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreMeanWindow ?? (params.maZScoreMaLength ?? 20)}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreMeanWindow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Spread std dev window</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.maZScoreStdWindow ?? (params.maZScoreMeanWindow ?? params.maZScoreMaLength ?? 20)}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maZScoreStdWindow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Price column</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maZScorePriceCol ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, maZScorePriceCol: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low"].map((col) => (
                          <SelectItem key={col} value={col}>{col}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="zs-use-percent"
                        checked={params.maZScoreUsePercent ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, maZScoreUsePercent: !!checked })
                        }
                      />
                      <Label htmlFor="zs-use-percent">Use percent spread</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "ma_zscore_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Condition</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.maZScoreOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, maZScoreOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.maZScoreOperator ?? ">") === "between"
                          ? "Lower bound"
                          : "Z-Score threshold"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.maZScoreThreshold ?? 2}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maZScoreThreshold: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.maZScoreOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.maZScoreThreshold2 ?? 2}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                maZScoreThreshold2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "ewo" && (
              <>
                <Field>
                  <FieldLabel>Fast SMA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ewoSma1Length ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ewoSma1Length: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow SMA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ewoSma2Length ?? 35}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ewoSma2Length: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.ewoSource ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, ewoSource: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low"].map((src) => (
                          <SelectItem key={src} value={src}>{src}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="ewo-use-percent"
                        checked={params.ewoUsePercent ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, ewoUsePercent: !!checked })
                        }
                      />
                      <Label htmlFor="ewo-use-percent">Show as percentage of price</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "ewo_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ewoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ewoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="==">{"=="} (equal)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ewoOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.ewoValue ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ewoValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ewoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.ewoValue2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ewoValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "roc" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.rocPeriod ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rocPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "roc_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.rocOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, rocOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.rocOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.rocLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              rocLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.rocOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.rocLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                rocLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Compute ROC over source (optional)"
                />
              </>
            )}

            {category === "willr" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    value={params.willrPeriod ?? 14}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        willrPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "cci" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={100}
                      value={params.cciPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cciPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cci_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cciOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cciOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cciOperator ?? ">") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="1"
                          value={params.cciLevel ?? 100}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cciLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cciOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="1"
                            value={params.cciLevel2 ?? 100}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cciLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "atr" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.atrPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          atrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "atr_compare" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.atrOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, atrOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                            <SelectItem value="between">between (range)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.atrOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.atrValue ?? 2}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              atrValue: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.atrOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.atrValue2 ?? 2}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                atrValue2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "slow_stoch" && (
              <>
                <Field>
                  <FieldLabel>%K period (smoothK)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.slowStochSmoothK ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowStochSmoothK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D period (smoothD)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.slowStochSmoothD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          slowStochSmoothD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type.includes("cross_above_oversold") ||
                  type.includes("cross_below_oversold") ||
                  type.includes("cross_above_overbought") ||
                  type.includes("cross_below_overbought")) && (
                  <>
                    <Field>
                      <FieldLabel>Oversold level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochOversoldLevel ?? 20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochOversoldLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Overbought level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochOverboughtLevel ?? 80}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochOverboughtLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
                {(type === "slow_stoch_k_compare" || type === "slow_stoch_d_compare") && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.slowStochOperator ?? "<"}
                          onValueChange={(v) => setParams({ ...params, slowStochOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value=">">{">"} (above)</SelectItem>
                            <SelectItem value="<">{"<"} (below)</SelectItem>
                            <SelectItem value=">=">{">="} (at or above)</SelectItem>
                            <SelectItem value="<=">{"<="} (at or below)</SelectItem>
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>Level (0–100)</FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.slowStochLevel ?? 20}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              slowStochLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                  </>
                )}
              </>
            )}

            {category === "kalman_roc_stoch" && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.krsMaType ?? "TEMA"}
                      onValueChange={(v) => setParams({ ...params, krsMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["TEMA", "EMA", "DEMA", "WMA", "VWMA", "SMA", "SMMA", "HMA", "LSMA", "PEMA"].map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Smoothing length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsSmoothLen ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(params.krsMaType ?? "TEMA") === "LSMA" && (
                  <Field>
                    <FieldLabel>LSMA offset</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        value={params.krsLsmaOff ?? 0}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            krsLsmaOff: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>Kalman source</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.krsKalSrc ?? "Close"}
                      onValueChange={(v) => setParams({ ...params, krsKalSrc: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Close", "Open", "High", "Low", "HL2", "HLC3", "OHLC4"].map((src) => (
                          <SelectItem key={src} value={src}>{src}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Sharpness</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={1}
                      max={100}
                      value={params.krsSharp ?? 25.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSharp: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Filter period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.krsKPeriod ?? 1.0}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsKPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ROC length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsRocLen ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsRocLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Stoch %K length</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.krsStochLen ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsStochLen: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%K smooth</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.krsSmoothK ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D smooth</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={params.krsSmoothD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          krsSmoothD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {isMaSlopeCurve && (
              <>
                <Field>
                  <FieldLabel>MA type</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeMaType ?? "EMA"}
                      onValueChange={(v) => setParams({ ...params, maSlopeMaType: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MA_SLOPE_MA_TYPE_OPTIONS.map((ma) => (
                          <SelectItem key={ma} value={ma}>{ma}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maSlopePeriod ?? 50}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopePeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slope lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      value={params.maSlopeLookback ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Measure</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeMeasure ?? "diff"}
                      onValueChange={(v) => setParams({ ...params, maSlopeMeasure: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="diff">diff</SelectItem>
                        <SelectItem value="regress">regress</SelectItem>
                        <SelectItem value="kalman">kalman</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Normalization</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeNormalization ?? "ma"}
                      onValueChange={(v) => setParams({ ...params, maSlopeNormalization: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ma">ma</SelectItem>
                        <SelectItem value="atr">atr</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Threshold mode</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeThresholdMode ?? "mad"}
                      onValueChange={(v) => setParams({ ...params, maSlopeThresholdMode: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mad">mad</SelectItem>
                        <SelectItem value="tstat">tstat</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Threshold K</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.maSlopeThresholdK ?? 0.3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeThresholdK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(params.maSlopeThresholdMode ?? "mad") === "tstat" && (
                  <Field>
                    <FieldLabel>t-crit</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.maSlopeTCrit ?? 2}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            maSlopeTCrit: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>Confirm bars</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={0}
                      value={params.maSlopeConfirmBars ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeConfirmBars: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Min bars between</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={0}
                      value={params.maSlopeMinBarsBetween ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          maSlopeMinBarsBetween: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Trend filter</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.maSlopeTrendFilter ?? "off"}
                      onValueChange={(v) => setParams({ ...params, maSlopeTrendFilter: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">off</SelectItem>
                        <SelectItem value="counter">counter</SelectItem>
                        <SelectItem value="with">with</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <Field>
                  <FieldContent>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="ma-slope-detect-curvature"
                        checked={params.maSlopeDetectCurvature ?? true}
                        onCheckedChange={(checked) =>
                          setParams({ ...params, maSlopeDetectCurvature: !!checked })
                        }
                      />
                      <Label htmlFor="ma-slope-detect-curvature">Detect curvature</Label>
                    </div>
                  </FieldContent>
                </Field>
                {type === "slope_level" && (
                  <>
                    <Field>
                      <FieldLabel>Comparison</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.maSlopeOperator ?? ">"}
                          onValueChange={(v) =>
                            setParams({ ...params, maSlopeOperator: v })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((op) => (
                              <SelectItem key={op.value} value={op.value}>
                                {op.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.maSlopeOperator ?? ">") === "between"
                          ? "Lower bound (bps)"
                          : "Slope level (bps)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.maSlopeLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              maSlopeLevel: e.target.value
                                ? Number(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.maSlopeOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (bps)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.maSlopeLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                maSlopeLevel2: e.target.value
                                  ? Number(e.target.value)
                                  : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "kalman" && (
              <>
                <Field>
                  <FieldLabel>Sharpness</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={1}
                      max={100}
                      value={params.kalmanSharp ?? 25}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          kalmanSharp: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Filter period (K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.kalmanKPeriod ?? 1}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          kalmanKPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "vwap" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    value={params.vwapPeriod ?? 20}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        vwapPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "keltner" && (
              <>
                <Field>
                  <FieldLabel>MA period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.keltnerPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR multiplier</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      min={0.1}
                      max={10}
                      value={params.keltnerMult ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerMult: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>ATR period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.keltnerAtrPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          keltnerAtrPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "trix" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.trixPeriod ?? 15}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          trixPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "trix_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.trixOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, trixOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.trixOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.001"
                          value={params.trixLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              trixLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.trixOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.001"
                            value={params.trixLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                trixLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "ppo" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ppoFast ?? 12}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ppoFast: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ppoSlow ?? 26}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ppoSlow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "ppo_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ppoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ppoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ppoOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.ppoLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ppoLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ppoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.ppoLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ppoLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "ult_osc" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ultP1 ?? 7}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP1: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Medium period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.ultP2 ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP2: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.ultP3 ?? 28}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          ultP3: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "ult_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.ultOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, ultOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.ultOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.ultLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              ultLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.ultOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.ultLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                ultLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "cmf" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.cmfPeriod ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cmfPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cmf_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cmfOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cmfOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cmfOperator ?? ">") === "between" ? "Lower bound" : "Level"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.cmfLevel ?? 0.1}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cmfLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cmfOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.cmfLevel2 ?? 0.1}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cmfLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "chaikin_osc" && (
              <>
                <Field>
                  <FieldLabel>Fast period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.chaikinFast ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          chaikinFast: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Slow period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={params.chaikinSlow ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          chaikinSlow: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "vortex" && (
              <Field>
                <FieldLabel>Period</FieldLabel>
                <FieldContent>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={params.vortexPeriod ?? 14}
                    onChange={(e) =>
                      setParams({
                        ...params,
                        vortexPeriod: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </FieldContent>
              </Field>
            )}

            {category === "choppiness" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.choppinessPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          choppinessPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "chop_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.chopOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, chopOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.chopOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.chopLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              chopLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.chopOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.chopLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                chopLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "fisher" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.fisherPeriod ?? 9}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          fisherPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "fisher_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.fisherOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, fisherOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.fisherOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.1"
                          value={params.fisherLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              fisherLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.fisherOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.1"
                            value={params.fisherLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                fisherLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "connors_rsi" && (
              <>
                <Field>
                  <FieldLabel>RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.connorsRsiP ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsRsiP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Streak RSI period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.connorsStreakP ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsStreakP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Rank period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={500}
                      value={params.connorsRankP ?? 100}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          connorsRankP: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "connors_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.connorsOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, connorsOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.connorsOperator ?? ">") === "between" ? "Lower bound" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.connorsLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              connorsLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.connorsOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.connorsLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                connorsLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "adx" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.adxPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          adxPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "adx_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.adxOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, adxOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.adxOperator ?? ">") === "between" ? "Lower bound (0–100)" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.adxLevel ?? 25}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              adxLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.adxOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.adxLevel2 ?? 25}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                adxLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "stochastic" && (
              <>
                <Field>
                  <FieldLabel>%K period (fast K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.stochFastK ?? 5}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochFastK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%K smoothing (slow K)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.stochSlowK ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochSlowK: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>%D smoothing (slow D)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={params.stochSlowD ?? 3}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          stochSlowD: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "k_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.stochOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, stochOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.stochOperator ?? ">") === "between" ? "Lower bound (0–100)" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.stochLevel ?? 80}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              stochLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.stochOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.stochLevel2 ?? 80}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                stochLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "mfi" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.mfiPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          mfiPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "mfi_level" && (
                  <Field>
                    <FieldLabel>Operator</FieldLabel>
                    <FieldContent>
                      <Select
                        value={params.mfiOperator ?? ">"}
                        onValueChange={(v) => setParams({ ...params, mfiOperator: v })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INDICATOR_OPERATORS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldContent>
                  </Field>
                )}
                {(type === "mfi_level" || type === "cross_above_level" || type === "cross_below_level") && (
                  <Field>
                    <FieldLabel>
                      {type === "mfi_level" && (params.mfiOperator ?? ">") === "between"
                        ? "Lower bound (0–100)"
                        : "Level (0–100)"}
                    </FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={params.mfiLevel ?? 80}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            mfiLevel: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "mfi_level" && (params.mfiOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound (0–100)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={params.mfiLevel2 ?? 80}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            mfiLevel2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "cmo" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.cmoPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          cmoPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "cmo_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.cmoOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, cmoOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.cmoOperator ?? ">") === "between" ? "Lower bound (−100–100)" : "Level (−100–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={-100}
                          max={100}
                          value={params.cmoLevel ?? 50}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              cmoLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.cmoOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (−100–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={-100}
                            max={100}
                            value={params.cmoLevel2 ?? 50}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                cmoLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "momentum" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={params.momPeriod ?? 10}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          momPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "mom_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.momOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, momOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.momOperator ?? ">") === "between" ? "Lower bound" : "Value"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          step="0.01"
                          value={params.momLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              momLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.momOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            step="0.01"
                            value={params.momLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                momLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "aroon" && (
              <>
                <Field>
                  <FieldLabel>Period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={100}
                      value={params.aroonPeriod ?? 14}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          aroonPeriod: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "aroon_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.aroonOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, aroonOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.aroonOperator ?? ">") === "between" ? "Lower bound (−100–100)" : "Level (−100–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={-100}
                          max={100}
                          value={params.aroonLevel ?? 0}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              aroonLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.aroonOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (−100–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={-100}
                            max={100}
                            value={params.aroonLevel2 ?? 0}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                aroonLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}

            {category === "percent_rank" && (
              <>
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={5000}
                      value={params.prLookback ?? 252}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          prLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "pr_level" && (
                  <>
                    <Field>
                      <FieldLabel>Operator</FieldLabel>
                      <FieldContent>
                        <Select
                          value={params.prOperator ?? ">"}
                          onValueChange={(v) => setParams({ ...params, prOperator: v })}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INDICATOR_OPERATORS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldContent>
                    </Field>
                    <Field>
                      <FieldLabel>
                        {(params.prOperator ?? ">") === "between" ? "Lower bound (0–100)" : "Level (0–100)"}
                      </FieldLabel>
                      <FieldContent>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={params.prLevel ?? 80}
                          onChange={(e) =>
                            setParams({
                              ...params,
                              prLevel: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                        />
                      </FieldContent>
                    </Field>
                    {(params.prOperator ?? ">") === "between" && (
                      <Field>
                        <FieldLabel>Upper bound (0–100)</FieldLabel>
                        <FieldContent>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={params.prLevel2 ?? 80}
                            onChange={(e) =>
                              setParams({
                                ...params,
                                prLevel2: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </FieldContent>
                      </Field>
                    )}
                  </>
                )}
                {(type === "pr_cross_above_level" || type === "pr_cross_below_level") && (
                  <Field>
                    <FieldLabel>Level (0–100)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={params.prLevel ?? (type === "pr_cross_below_level" ? 20 : 80)}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            prLevel: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Rank source (optional)"
                />
              </>
            )}

            {category === "percentile" && (
              <>
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={5000}
                      value={params.pctlLookback ?? 252}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pctlLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Percentile (0–100)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={params.pctlPercentile ?? 80}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          pctlPercentile: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Method</FieldLabel>
                  <FieldContent>
                    <Select
                      value={params.pctlMethod ?? "linear"}
                      onValueChange={(v) => setParams({ ...params, pctlMethod: v })}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="linear">Linear interpolation</SelectItem>
                        <SelectItem value="nearest">Nearest rank</SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Compare source vs its band (optional)"
                />
              </>
            )}

            {category === "rolling_median" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Median of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={5000}
                      value={params.rmedLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rmedLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
              </>
            )}

            {category === "mad" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="MAD of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={5000}
                      value={params.madLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          madLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "mad_compare" && (
                  <LevelCompareField
                    operatorKey="madOperator"
                    levelKey="madLevel"
                    level2Key="madLevel2"
                    params={params}
                    setParams={setParams}
                    step="0.01"
                    lowerLabel="Level"
                    defaultLevel={0}
                  />
                )}
              </>
            )}

            {category === "robust_zscore" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Robust z-score of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={500}
                      value={params.rzLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rzLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "rz_compare" && (
                  <Field>
                    <FieldLabel>Compare</FieldLabel>
                    <FieldContent>
                      <Select
                        value={params.rzOperator ?? ">"}
                        onValueChange={(v) => setParams({ ...params, rzOperator: v })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INDICATOR_OPERATORS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>
                    {type === "rz_compare" && (params.rzOperator ?? ">") === "between"
                      ? "Lower bound (σ)"
                      : "Level (σ)"}
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.rzLevel ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          rzLevel: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "rz_compare" && (params.rzOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound (σ)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.rzLevel2 ?? -2}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            rzLevel2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "skew" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Skew of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={3}
                      max={5000}
                      value={params.skewLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          skewLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "skew_level" && (
                  <LevelCompareField
                    operatorKey="skewOperator"
                    levelKey="skewLevel"
                    level2Key="skewLevel2"
                    params={params}
                    setParams={setParams}
                    step="0.1"
                    lowerLabel="Level"
                    defaultLevel={0}
                  />
                )}
              </>
            )}

            {category === "kurtosis" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Kurtosis of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={4}
                      max={5000}
                      value={params.kurtLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          kurtLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "kurt_high" && (
                  <Field>
                    <FieldLabel>Threshold (excess)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.kurtLevel ?? 1}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            kurtLevel: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "kurt_level" && (
                  <LevelCompareField
                    operatorKey="kurtOperator"
                    levelKey="kurtLevel"
                    level2Key="kurtLevel2"
                    params={params}
                    setParams={setParams}
                    step="0.1"
                    lowerLabel="Level (excess)"
                    defaultLevel={1}
                  />
                )}
              </>
            )}

            {category === "winsor_zscore" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Winsorized z-score of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback period</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={5}
                      max={500}
                      value={params.wzLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          wzLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Clip each tail (fraction)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      max={0.49}
                      value={params.wzLimit ?? 0.05}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          wzLimit: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "wz_compare" && (
                  <Field>
                    <FieldLabel>Compare</FieldLabel>
                    <FieldContent>
                      <Select
                        value={params.wzOperator ?? ">"}
                        onValueChange={(v) => setParams({ ...params, wzOperator: v })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {INDICATOR_OPERATORS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldContent>
                  </Field>
                )}
                <Field>
                  <FieldLabel>
                    {type === "wz_compare" && (params.wzOperator ?? ">") === "between"
                      ? "Lower bound (σ)"
                      : "Level (σ)"}
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      step="0.1"
                      value={params.wzLevel ?? 2}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          wzLevel: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {type === "wz_compare" && (params.wzOperator ?? ">") === "between" && (
                  <Field>
                    <FieldLabel>Upper bound (σ)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.1"
                        value={params.wzLevel2 ?? -2}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            wzLevel2: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
              </>
            )}

            {category === "entropy" && (
              <>
                <SourceOverField
                  sources={MA_INPUT_SOURCES}
                  params={params}
                  setParams={setParams}
                  label="Entropy of source"
                  defaultSource="Close"
                />
                <Field>
                  <FieldLabel>Lookback (bars)</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={4}
                      max={5000}
                      value={params.entLookback ?? 20}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          entLookback: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel>Bins</FieldLabel>
                  <FieldContent>
                    <Input
                      type="number"
                      min={2}
                      max={64}
                      value={params.entBins ?? 8}
                      onChange={(e) =>
                        setParams({
                          ...params,
                          entBins: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </FieldContent>
                </Field>
                {(type === "ent_high" || type === "ent_low") && (
                  <Field>
                    <FieldLabel>Threshold (0–1)</FieldLabel>
                    <FieldContent>
                      <Input
                        type="number"
                        step="0.05"
                        min={0}
                        max={1}
                        value={params.entLevel ?? (type === "ent_low" ? 0.2 : 0.8)}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            entLevel: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </Field>
                )}
                {type === "ent_level" && (
                  <LevelCompareField
                    operatorKey="entOperator"
                    levelKey="entLevel"
                    level2Key="entLevel2"
                    params={params}
                    setParams={setParams}
                    step="0.05"
                    lowerLabel="Level (0–1)"
                    defaultLevel={0.8}
                  />
                )}
              </>
            )}

            {category === "coppock" && (
              <>
                <NumberField paramKey="coppockWma" label="WMA period" params={params} setParams={setParams} max={100} defaultValue={10} />
                <NumberField paramKey="coppockRoc1" label="ROC 1 period" params={params} setParams={setParams} max={100} defaultValue={14} />
                <NumberField paramKey="coppockRoc2" label="ROC 2 period" params={params} setParams={setParams} max={100} defaultValue={11} />
              </>
            )}

            {category === "elder_ray" && (
              <NumberField paramKey="elderPeriod" label="EMA period" params={params} setParams={setParams} max={200} defaultValue={13} />
            )}

            {category === "klinger" && (
              <>
                <NumberField paramKey="klingerFast" label="Fast EMA" params={params} setParams={setParams} max={200} defaultValue={34} />
                <NumberField paramKey="klingerSlow" label="Slow EMA" params={params} setParams={setParams} max={300} defaultValue={55} />
                {(type === "signal_bullish" || type === "signal_bearish") && (
                  <NumberField paramKey="klingerSignal" label="Signal EMA" params={params} setParams={setParams} max={100} defaultValue={13} />
                )}
              </>
            )}

            {category === "td_demarker" && (
              <>
                <NumberField paramKey="demarkerPeriod" label="Period" params={params} setParams={setParams} max={200} defaultValue={13} />
                {(type === "overbought" || type === "cross_down") && (
                  <NumberField paramKey="demarkerOverbought" label="Overbought level" params={params} setParams={setParams} min={0} max={1} step="0.05" defaultValue={0.7} />
                )}
                {(type === "oversold" || type === "cross_up") && (
                  <NumberField paramKey="demarkerOversold" label="Oversold level" params={params} setParams={setParams} min={0} max={1} step="0.05" defaultValue={0.3} />
                )}
              </>
            )}

            {category === "td_rei" && (
              <>
                <NumberField paramKey="reiPeriod" label="Period" params={params} setParams={setParams} max={100} defaultValue={5} />
                {type === "overbought" && (
                  <NumberField paramKey="reiOverbought" label="Overbought level" params={params} setParams={setParams} min={0} max={100} step="1" defaultValue={40} />
                )}
                {type === "oversold" && (
                  <NumberField paramKey="reiOversold" label="Oversold level" params={params} setParams={setParams} min={-100} max={0} step="1" defaultValue={-40} />
                )}
              </>
            )}

            {category === "td_sequential" && (
              <>
                {(type === "buy_setup_reaches" || type === "sell_setup_reaches") && (
                  <NumberField paramKey="seqSetupCount" label="Setup count (1–9)" params={params} setParams={setParams} min={1} max={9} defaultValue={8} />
                )}
                {(type === "buy_countdown_reaches" || type === "sell_countdown_reaches") && (
                  <NumberField paramKey="seqCountdownCount" label="Countdown count (1–13)" params={params} setParams={setParams} min={1} max={13} defaultValue={12} />
                )}
              </>
            )}

            {category === "td_combo" && (type === "buy_combo_reaches" || type === "sell_combo_reaches") && (
              <NumberField paramKey="comboCount" label="Combo count (1–13)" params={params} setParams={setParams} min={1} max={13} defaultValue={12} />
            )}

            {category === "hist_vol" && (
              <>
                <NumberField paramKey="hvPeriod" label="Lookback period" params={params} setParams={setParams} max={500} defaultValue={20} />
                <NumberField paramKey="hvAnnual" label="Annualization (bars/yr)" params={params} setParams={setParams} max={366} defaultValue={252} />
                {type === "hv_level" && (
                  <LevelCompareField operatorKey="hvOperator" levelKey="hvLevel" level2Key="hvLevel2" params={params} setParams={setParams} step="0.1" lowerLabel="HV %" defaultLevel={30} />
                )}
              </>
            )}

            {category === "squeeze" && (
              <>
                <NumberField paramKey="sqBbLength" label="BB length" params={params} setParams={setParams} max={200} defaultValue={20} />
                <NumberField paramKey="sqBbMult" label="BB mult" params={params} setParams={setParams} min={0} max={10} step="0.1" defaultValue={2} />
                <NumberField paramKey="sqKcLength" label="KC length" params={params} setParams={setParams} max={200} defaultValue={20} />
                <NumberField paramKey="sqKcMult" label="KC mult" params={params} setParams={setParams} min={0} max={10} step="0.1" defaultValue={1.5} />
              </>
            )}

            {category === "indicator_cross" && (
              <>
                <OperandPicker indKey="crossLeftInd" periodKey="crossLeftPeriod" params={params} setParams={setParams} label="Left indicator" defaultInd="RSI" defaultPeriod={14} />
                <SelectField paramKey="crossRightMode" label="Crosses" options={OPERAND_RIGHT_MODES} params={params} setParams={setParams} defaultValue="value" />
                {(params.crossRightMode ?? "value") === "value" ? (
                  <NumberField paramKey="crossRightValue" label="Value" params={params} setParams={setParams} min={-100000} max={100000} step="0.01" defaultValue={30} />
                ) : (
                  <OperandPicker indKey="crossRightInd" periodKey="crossRightPeriod" params={params} setParams={setParams} label="Right indicator" defaultInd="SMA" defaultPeriod={50} />
                )}
              </>
            )}

            {category === "rolling_extreme" && (
              <>
                <OperandPicker indKey="reInd" periodKey="rePeriod" params={params} setParams={setParams} label="Indicator" defaultInd="Close" defaultPeriod={14} />
                <NumberField paramKey="reLookback" label="Lookback bars" params={params} setParams={setParams} min={2} max={500} defaultValue={20} />
              </>
            )}

            {category === "indicator_trend" && (
              <>
                <OperandPicker indKey="itInd" periodKey="itPeriod" params={params} setParams={setParams} label="Indicator" defaultInd="RSI" defaultPeriod={14} />
                <NumberField
                  paramKey="itLength"
                  label={type === "rising" || type === "falling" ? "Consecutive bars" : "Window (bars)"}
                  params={params}
                  setParams={setParams}
                  min={1}
                  max={200}
                  defaultValue={3}
                />
                {type === "change_level" && (
                  <LevelCompareField operatorKey="itOperator" levelKey="itLevel" level2Key="itLevel2" params={params} setParams={setParams} step="0.01" lowerLabel="Change" defaultLevel={0} />
                )}
              </>
            )}

            {category === "arithmetic" && (
              <>
                <OperandPicker indKey="arithLeftInd" periodKey="arithLeftPeriod" params={params} setParams={setParams} label="Left indicator" defaultInd="Close" defaultPeriod={20} />
                <SelectField paramKey="arithOp" label="Operation" options={ARITH_OPS} params={params} setParams={setParams} defaultValue="-" />
                <SelectField paramKey="arithRightMode" label="Right side" options={OPERAND_RIGHT_MODES} params={params} setParams={setParams} defaultValue="indicator" />
                {(params.arithRightMode ?? "indicator") === "value" ? (
                  <NumberField paramKey="arithRightValue" label="Right value" params={params} setParams={setParams} min={-100000} max={100000} step="0.01" defaultValue={0} />
                ) : (
                  <OperandPicker indKey="arithRightInd" periodKey="arithRightPeriod" params={params} setParams={setParams} label="Right indicator" defaultInd="SMA" defaultPeriod={20} />
                )}
                <LevelCompareField operatorKey="arithCmpOperator" levelKey="arithLevel" level2Key="arithLevel2" params={params} setParams={setParams} step="0.01" lowerLabel="Compare to" defaultLevel={0} />
              </>
            )}

            {category === "indicator_response" && (
              <>
                <OperandPicker indKey="irInd" periodKey="irPeriod" params={params} setParams={setParams} label="Indicator" defaultInd="HARSI RSI" defaultPeriod={14} />
                <NumberField paramKey="irHistory" label="History (bars)" params={params} setParams={setParams} min={50} max={5000} defaultValue={500} />
                <NumberField paramKey="irReversal" label="Reversal (indicator units, 0 = auto)" params={params} setParams={setParams} min={0} max={100000} step="0.5" defaultValue={0} />
                {type === "response_pctile" && (
                  <LevelCompareField operatorKey="irOperator" levelKey="irLevel" level2Key="irLevel2" params={params} setParams={setParams} step="1" lowerLabel="Percentile (0–100)" defaultLevel={20} />
                )}
                {type === "response_ratio" && (
                  <LevelCompareField operatorKey="irOperator" levelKey="irLevel" level2Key="irLevel2" params={params} setParams={setParams} step="0.05" lowerLabel="Ratio (1 = usual)" defaultLevel={0.5} />
                )}
                {type === "leg_price_pct" && (
                  <LevelCompareField operatorKey="irOperator" levelKey="irLevel" level2Key="irLevel2" params={params} setParams={setParams} step="0.1" lowerLabel="Price move %" defaultLevel={0} />
                )}
                {type === "leg_move" && (
                  <LevelCompareField operatorKey="irOperator" levelKey="irLevel" level2Key="irLevel2" params={params} setParams={setParams} step="0.5" lowerLabel="Indicator move" defaultLevel={10} />
                )}
                {type === "leg_analogs" && (
                  <LevelCompareField operatorKey="irOperator" levelKey="irLevel" level2Key="irLevel2" params={params} setParams={setParams} step="1" lowerLabel="Analog count" defaultLevel={5} />
                )}
              </>
            )}

            {category === "event_timing" && (
              <>
                <OperandPicker indKey="etLeftInd" periodKey="etLeftPeriod" params={params} setParams={setParams} label="Indicator" defaultInd="RSI" defaultPeriod={14} />
                {(type === "bars_since_cross_above" || type === "bars_since_cross_below") && (
                  <>
                    <SelectField paramKey="etRightMode" label="Cross target" options={OPERAND_RIGHT_MODES} params={params} setParams={setParams} defaultValue="value" />
                    {(params.etRightMode ?? "value") === "value" ? (
                      <NumberField paramKey="etRightValue" label="Target value" params={params} setParams={setParams} min={-100000} max={100000} step="0.01" defaultValue={30} />
                    ) : (
                      <OperandPicker indKey="etRightInd" periodKey="etRightPeriod" params={params} setParams={setParams} label="Target indicator" defaultInd="SMA" defaultPeriod={50} />
                    )}
                  </>
                )}
                {(type === "streak_rising" || type === "streak_falling") && (
                  <NumberField paramKey="etTrendLength" label="Step length (bars)" params={params} setParams={setParams} min={1} max={20} defaultValue={1} />
                )}
                <LevelCompareField operatorKey="etOperator" levelKey="etCount" level2Key="etCount2" params={params} setParams={setParams} step="1" lowerLabel="Bars" defaultLevel={5} />
              </>
            )}

            {category === "converging" && (
              <>
                <OperandPicker indKey="convLeftInd" periodKey="convLeftPeriod" params={params} setParams={setParams} label="Approaching indicator (A)" defaultInd="Close" defaultPeriod={14} />
                <SelectField paramKey="convRightMode" label="Approaching" options={OPERAND_RIGHT_MODES} params={params} setParams={setParams} defaultValue="indicator" />
                {(params.convRightMode ?? "indicator") === "value" ? (
                  <NumberField paramKey="convRightValue" label="Target value (B)" params={params} setParams={setParams} min={-100000} max={100000} step="0.01" defaultValue={0} />
                ) : (
                  <OperandPicker indKey="convRightInd" periodKey="convRightPeriod" params={params} setParams={setParams} label="Target indicator (B)" defaultInd="SMA" defaultPeriod={200} />
                )}
              </>
            )}

            {/* Shared convergence inputs — every family's converging / approaching signal */}
            {isConvergingSignal(category, type) && (
              <>
                {convergePair(category, type, params)?.relative ? (
                  <>
                    <NumberField paramKey="convMaxRelGap" label="Max distance (x its usual gap, 0.2 = a fifth)" params={params} setParams={setParams} min={0.01} max={5} step="0.01" defaultValue={0.2} />
                    <NumberField paramKey="convWindow" label="No cross in the last (bars)" params={params} setParams={setParams} min={1} max={50} defaultValue={3} />
                  </>
                ) : (
                  <>
                    <NumberField paramKey="convWithinBars" label="Cross expected within (bars, read as at least)" params={params} setParams={setParams} min={1} max={100} defaultValue={5} />
                    <NumberField paramKey="convWindow" label="Closure-rate window (bars)" params={params} setParams={setParams} min={1} max={50} defaultValue={3} />
                  </>
                )}
                {convergePair(category, type, params)?.pct && (
                  <NumberField paramKey="convMaxGapPct" label="Max gap % (optional, 0 = off)" params={params} setParams={setParams} min={0} max={100} step="0.1" defaultValue={0} />
                )}
              </>
            )}

            {/* Z-Score transformation toggle */}
            {category !== "price" &&
              category !== "zscore" &&
              category !== "robust_zscore" &&
              category !== "winsor_zscore" && (
              <Field>
                <FieldContent>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="use-zscore"
                      checked={params.useZScore ?? false}
                      onCheckedChange={(checked) =>
                        setParams({ ...params, useZScore: !!checked })
                      }
                    />
                    <Label htmlFor="use-zscore">Transform to Z-score (rolling)</Label>
                  </div>
                </FieldContent>
                {params.useZScore && (
                  <>
                    <FieldContent className="mt-2">
                      <FieldLabel>Method</FieldLabel>
                      <Select
                        value={params.zScoreMode ?? "standard"}
                        onValueChange={(v) =>
                          setParams({ ...params, zScoreMode: v as "standard" | "robust" })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="standard">Standard (mean / σ)</SelectItem>
                          <SelectItem value="robust">Robust (median / MAD)</SelectItem>
                        </SelectContent>
                      </Select>
                    </FieldContent>
                    <FieldContent className="mt-2">
                      <FieldLabel>Lookback period</FieldLabel>
                      <Input
                        type="number"
                        min={5}
                        max={500}
                        value={params.zScoreLookback ?? 20}
                        onChange={(e) =>
                          setParams({
                            ...params,
                            zScoreLookback: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </FieldContent>
                  </>
                )}
              </Field>
            )}
          </>
        )}
      </FieldGroup>

      {selectedEntry && (
        <Button type="button" onClick={handleAdd} size="sm">
          Add condition
        </Button>
      )}
    </div>
  );
}
