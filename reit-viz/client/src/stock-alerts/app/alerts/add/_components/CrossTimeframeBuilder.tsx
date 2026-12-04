// Ported from stockalert/apps/ui/web/app/alerts/add/_components/CrossTimeframeBuilder.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState } from "react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import {
  conditionEntryToExpression,
  CROSS_TF_INDICATORS,
  CROSS_TF_TIMEFRAMES,
  crossTfNeedsPeriod,
  type ConditionEntry,
} from "@/stock-alerts/app/alerts/add/_components/types";

/**
 * Cross-timeframe comparison builder — compares two operands, each on its own
 * timeframe (e.g. daily price vs a weekly moving average), producing a single
 * `cross_timeframe` condition entry. Shared by the Add Alert form and the
 * Scanner; both evaluate cross-timeframe operands server-side. Props-driven
 * (no atoms): the caller decides where the built entry goes via `onAdd`.
 */
export function CrossTimeframeBuilder({
  onAdd,
}: {
  onAdd: (entry: ConditionEntry) => void;
}) {
  const [leftInd, setLeftInd] = useState("Close");
  const [leftPeriod, setLeftPeriod] = useState<number | undefined>(undefined);
  const [leftTf, setLeftTf] = useState("primary");
  const [op, setOp] = useState(">");
  const [rightInd, setRightInd] = useState("SMA");
  const [rightPeriod, setRightPeriod] = useState<number | undefined>(50);
  const [rightTf, setRightTf] = useState("weekly");

  const params = {
    ctfLeftIndicator: leftInd,
    ctfLeftPeriod: leftPeriod,
    ctfLeftTimeframe: leftTf,
    ctfOperator: op,
    ctfRightIndicator: rightInd,
    ctfRightPeriod: rightPeriod,
    ctfRightTimeframe: rightTf,
  };
  const preview = conditionEntryToExpression({
    id: "preview",
    category: "cross_timeframe",
    type: "cross_tf_compare",
    params,
  });

  const add = () =>
    onAdd({
      id: crypto.randomUUID(),
      category: "cross_timeframe",
      type: "cross_tf_compare",
      params: { ...params },
    });

  return (
    <div className="ml-5 space-y-2">
      <p className="text-xs text-muted-foreground">
        Compare two operands on different timeframes (e.g. daily price vs a weekly
        moving average). Each side&apos;s timeframe is independent; this adds a
        condition to the list.
      </p>
      <CrossTfOperand
        label="Left"
        indicator={leftInd}
        period={leftPeriod}
        timeframe={leftTf}
        onChange={(p) => {
          if (p.indicator !== undefined) setLeftInd(p.indicator);
          if ("period" in p) setLeftPeriod(p.period);
          if (p.timeframe !== undefined) setLeftTf(p.timeframe);
        }}
      />
      <Select value={op} onValueChange={setOp}>
        <SelectTrigger className="h-8 w-28 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[">", "<", ">=", "<=", "==", "!="].map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <CrossTfOperand
        label="Right"
        indicator={rightInd}
        period={rightPeriod}
        timeframe={rightTf}
        onChange={(p) => {
          if (p.indicator !== undefined) setRightInd(p.indicator);
          if ("period" in p) setRightPeriod(p.period);
          if (p.timeframe !== undefined) setRightTf(p.timeframe);
        }}
      />
      <p className="bg-muted break-all rounded p-1 font-mono text-xs">{preview}</p>
      <Button type="button" size="sm" onClick={add}>
        Add comparison condition
      </Button>
    </div>
  );
}

function CrossTfOperand({
  label,
  indicator,
  period,
  timeframe,
  onChange,
}: {
  label: string;
  indicator: string;
  period?: number;
  timeframe: string;
  onChange: (patch: {
    indicator?: string;
    period?: number | undefined;
    timeframe?: string;
  }) => void;
}) {
  return (
    <div className="space-y-1 rounded-md border p-2">
      <p className="text-xs font-medium">{label}</p>
      <div className="flex gap-2">
        <Select value={indicator} onValueChange={(v) => onChange({ indicator: v })}>
          <SelectTrigger className="h-8 flex-1 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CROSS_TF_INDICATORS.map((i) => (
              <SelectItem key={i} value={i}>{i}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {crossTfNeedsPeriod(indicator) && (
          <Input
            type="number"
            min={1}
            className="h-8 w-20 text-xs"
            placeholder="period"
            value={period ?? ""}
            onChange={(e) =>
              onChange({ period: e.target.value ? Number(e.target.value) : undefined })
            }
          />
        )}
      </div>
      <Select value={timeframe} onValueChange={(v) => onChange({ timeframe: v })}>
        <SelectTrigger className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CROSS_TF_TIMEFRAMES.map((tf) => (
            <SelectItem key={tf.value} value={tf.value}>{tf.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
