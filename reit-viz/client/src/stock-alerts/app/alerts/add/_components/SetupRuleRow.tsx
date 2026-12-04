// Ported from stockalert/apps/ui/web/app/alerts/add/_components/SetupRuleRow.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import {
  OPERANDS,
  RULE_OPERATORS,
  operandInfo,
  validateRule,
  ruleHistoryError,
  type OperandKind,
  type RuleCompare,
  type RuleOperator,
  type RuleTimeframe,
  type SetupOperand,
  type SetupRule,
} from "@/stock-alerts/app/alerts/add/_components/setupRules";

/**
 * Editor for one list of user-defined setup rows (trend or trigger) in the
 * "Pullback in trend" preset. Each row reads
 * `[timeframe] [indicator (period)] [operator] [number | indicator | N bars ago]`;
 * the rule model and its condition strings live in setupRules.ts.
 */

type TfLabels = Record<RuleTimeframe, string>;

const OPERAND_GROUPS = [
  "Price",
  "Moving averages",
  "Oscillators",
  "Trend",
] as const;

/** Whole-number / decimal input that holds NaN while empty (validation flags it). */
function NumberField({
  value,
  onChange,
  label,
  className,
  step = "any",
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  className: string;
  step?: string;
}) {
  return (
    <Input
      type="number"
      step={step}
      aria-label={label}
      title={label}
      className={`h-8 text-xs ${className}`}
      value={Number.isFinite(value) ? value : ""}
      onChange={(e) =>
        onChange(e.target.value === "" ? NaN : Number(e.target.value))
      }
    />
  );
}

function TimeframeSelect({
  value,
  onChange,
  tfLabels,
}: {
  value: RuleTimeframe;
  onChange: (tf: RuleTimeframe) => void;
  tfLabels: TfLabels;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as RuleTimeframe)}>
      <SelectTrigger className="h-8 w-[5.5rem] text-xs" aria-label="Timeframe">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="higher">{tfLabels.higher}</SelectItem>
        <SelectItem value="lower">{tfLabels.lower}</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** Timeframe + indicator + period (when the indicator takes one). */
function OperandFields({
  operand,
  onChange,
  tfLabels,
  label,
}: {
  operand: SetupOperand;
  onChange: (o: SetupOperand) => void;
  tfLabels: TfLabels;
  label: string;
}) {
  const info = operandInfo(operand.kind);
  return (
    <>
      <TimeframeSelect
        value={operand.tf}
        onChange={(tf) => onChange({ ...operand, tf })}
        tfLabels={tfLabels}
      />
      <Select
        value={operand.kind}
        onValueChange={(v) =>
          onChange({ kind: v as OperandKind, tf: operand.tf })
        }
      >
        <SelectTrigger className="h-8 w-36 text-xs" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPERAND_GROUPS.map((group) => (
            <SelectGroup key={group}>
              <SelectLabel>{group}</SelectLabel>
              {OPERANDS.filter((o) => o.group === group).map((o) => (
                <SelectItem key={o.kind} value={o.kind}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {info.defaultPeriod !== null && (
        <NumberField
          label={info.periodLabel ?? "Period"}
          step="1"
          className="w-16"
          value={operand.period ?? info.defaultPeriod}
          onChange={(period) => onChange({ ...operand, period })}
        />
      )}
    </>
  );
}

/** A sensible right side when the user switches what the row compares to. */
function defaultCompare(
  kind: RuleCompare["kind"],
  left: SetupOperand,
): RuleCompare {
  switch (kind) {
    case "number":
      return { kind: "number", value: operandInfo(left.kind).defaultLevel };
    case "operand": {
      const ema: SetupOperand = { kind: "ema", period: 20, tf: left.tf };
      const isEma20 = left.kind === "ema" && (left.period ?? 20) === 20;
      return {
        kind: "operand",
        operand: isEma20 ? { kind: "sma", period: 50, tf: left.tf } : ema,
      };
    }
    case "ago":
      return { kind: "ago", bars: 1 };
  }
}

export function SetupRuleRow({
  rule,
  onChange,
  onRemove,
  tfLabels,
  historyLimits,
  index,
}: {
  rule: SetupRule;
  onChange: (rule: SetupRule) => void;
  onRemove: () => void;
  tfLabels: TfLabels;
  /** Bars alerts load per timeframe on this pair (PAIR_HISTORY_BARS). */
  historyLimits: Record<RuleTimeframe, number>;
  index: number;
}) {
  const error = validateRule(rule) ?? ruleHistoryError(rule, historyLimits, tfLabels);
  const setLeft = (left: SetupOperand) => {
    // A new indicator starts from its own typical level ("RSI < 50", not "RSI < 100").
    const right =
      left.kind !== rule.left.kind && rule.right.kind === "number"
        ? defaultCompare("number", left)
        : rule.right;
    onChange({ ...rule, left, right });
  };
  // Two groups that wrap as units (the indicator side, then what it's compared
  // to), with the remove button pinned to the right of the first line.
  return (
    <li className="space-y-1">
      <div className="flex items-start gap-1.5">
        <span className="w-4 flex-none pt-2 text-xs text-muted-foreground">
          {index + 1}.
        </span>
        <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <OperandFields
              operand={rule.left}
              onChange={setLeft}
              tfLabels={tfLabels}
              label="Indicator"
            />
            <Select
              value={rule.op}
              onValueChange={(v) =>
                onChange({ ...rule, op: v as RuleOperator })
              }
            >
              <SelectTrigger className="h-8 w-14 text-xs" aria-label="Operator">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RULE_OPERATORS.map((op) => (
                  <SelectItem key={op} value={op}>
                    {op}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={rule.right.kind}
              onValueChange={(v) =>
                onChange({
                  ...rule,
                  right: defaultCompare(v as RuleCompare["kind"], rule.left),
                })
              }
            >
              <SelectTrigger
                className="h-8 w-[7.5rem] text-xs"
                aria-label="Compare to"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="number">a number</SelectItem>
                <SelectItem value="operand">an indicator</SelectItem>
                <SelectItem value="ago">its earlier value</SelectItem>
              </SelectContent>
            </Select>
            {rule.right.kind === "number" && (
              <NumberField
                label="Level"
                className="w-16"
                value={rule.right.value}
                onChange={(value) =>
                  onChange({ ...rule, right: { kind: "number", value } })
                }
              />
            )}
            {rule.right.kind === "operand" && (
              <OperandFields
                operand={rule.right.operand}
                onChange={(operand) =>
                  onChange({ ...rule, right: { kind: "operand", operand } })
                }
                tfLabels={tfLabels}
                label="Compared indicator"
              />
            )}
            {rule.right.kind === "ago" && (
              <>
                <NumberField
                  label="Bars ago"
                  step="1"
                  className="w-16"
                  value={rule.right.bars}
                  onChange={(bars) =>
                    onChange({ ...rule, right: { kind: "ago", bars } })
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {tfLabels[rule.left.tf].toLowerCase()} bars ago
                </span>
              </>
            )}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 w-8 flex-none p-0"
          aria-label={`Remove rule ${index + 1}`}
          onClick={onRemove}
        >
          <Trash2Icon className="size-4" />
        </Button>
      </div>
      {error && <p className="pl-5 text-xs text-destructive">{error}</p>}
    </li>
  );
}

/** A trend or trigger list: the rows plus "Add rule". */
export function SetupRuleList({
  rules,
  onChange,
  newRule,
  tfLabels,
  historyLimits,
}: {
  rules: SetupRule[];
  onChange: (rules: SetupRule[]) => void;
  /** The row "Add rule" appends. */
  newRule: () => SetupRule;
  tfLabels: TfLabels;
  historyLimits: Record<RuleTimeframe, number>;
}) {
  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-2">
      {rules.length > 0 ? (
        <ul className="space-y-2">
          {rules.map((rule, i) => (
            <SetupRuleRow
              // Rows have no ids; they're fully controlled, so index keys are safe.
              key={i}
              index={i}
              rule={rule}
              tfLabels={tfLabels}
              historyLimits={historyLimits}
              onChange={(r) => onChange(rules.map((x, j) => (j === i ? r : x)))}
              onRemove={() => onChange(rules.filter((_, j) => j !== i))}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No rules yet.</p>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 text-xs"
        onClick={() => onChange([...rules, newRule()])}
      >
        <PlusIcon className="size-3.5" />
        Add rule
      </Button>
    </div>
  );
}
