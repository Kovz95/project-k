"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_PULLBACK_SETUP,
  PULLBACK_PAIRS,
  PULLBACK_RULES,
  PULLBACK_TREND_RULES,
  pullbackExpressions,
  pullbackPair,
  pullbackRuleInfo,
  type PullbackDirection,
  type PullbackPair,
  type PullbackRule,
  type PullbackSetup,
  type PullbackTrendRule,
} from "./pullbackPreset";

/**
 * "Pullback in trend" preset builder: pick the timeframe pair, direction,
 * trend rule and pullback rule, preview the conditions, then hand the setup to
 * the caller (Add Alert or Scanner) via `onApply`. Props-driven like
 * CrossTimeframeBuilder; the caller decides what applying does.
 */
export function PullbackPresetBuilder({
  onApply,
  applyLabel,
  footnote,
}: {
  onApply: (setup: PullbackSetup) => void;
  applyLabel: string;
  footnote?: ReactNode;
}) {
  const [setup, setSetup] = useState<PullbackSetup>(DEFAULT_PULLBACK_SETUP);
  const pair = pullbackPair(setup.pair);
  const rule = pullbackRuleInfo(setup.pullbackRule);
  const higherLabel = pair.higher === "weekly" ? "Weekly" : "Daily";
  const lowerLabel = pair.timeframe === "1d" ? "Daily" : "Hourly";

  // A new direction or pullback rule resets the threshold to that rule's
  // default for the direction (RSI 40 long / 60 short, etc.).
  const update = (patch: Partial<PullbackSetup>) =>
    setSetup((prev) => {
      const next = { ...prev, ...patch };
      if (patch.direction !== undefined || patch.pullbackRule !== undefined) {
        next.level = pullbackRuleInfo(next.pullbackRule).defaultLevel[next.direction];
      }
      return next;
    });

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">
        The higher timeframe is still trending and the lower timeframe has pulled
        back against it. The trend legs are computed on the higher timeframe&apos;s
        bars; the pullback runs on the lower timeframe.
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">Timeframes</Label>
          <Select value={setup.pair} onValueChange={(v) => update({ pair: v as PullbackPair })}>
            <SelectTrigger className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PULLBACK_PAIRS.map((p) => (
                <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Direction</Label>
          <div className="flex gap-1">
            {(["long", "short"] as PullbackDirection[]).map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={setup.direction === d ? "secondary" : "ghost"}
                className="h-8 flex-1 text-xs"
                aria-pressed={setup.direction === d}
                onClick={() => update({ direction: d })}
              >
                {d === "long" ? "Long (pullback in uptrend)" : "Short (bounce in downtrend)"}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">{higherLabel} trend still intact</Label>
        <Select
          value={setup.trendRule}
          onValueChange={(v) => update({ trendRule: v as PullbackTrendRule })}
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PULLBACK_TREND_RULES.map((r) => (
              <SelectItem key={r.value} value={r.value}>{r.label[setup.direction]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">{lowerLabel} {setup.direction === "long" ? "pullback" : "bounce"}</Label>
        <div className="flex gap-2">
          <Select
            value={setup.pullbackRule}
            onValueChange={(v) => update({ pullbackRule: v as PullbackRule })}
          >
            <SelectTrigger className="h-8 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PULLBACK_RULES.map((r) => (
                <SelectItem key={r.value} value={r.value}>{r.label[setup.direction]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {rule.levelLabel && (
            <Input
              type="number"
              min={0}
              step="any"
              aria-label={rule.levelLabel}
              title={rule.levelLabel}
              className="h-8 w-20 text-xs"
              value={Number.isFinite(setup.level) ? setup.level : ""}
              onChange={(e) =>
                setSetup((prev) => ({ ...prev, level: e.target.value === "" ? NaN : Number(e.target.value) }))
              }
            />
          )}
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">
          Conditions (all must hold, on the {lowerLabel.toLowerCase()} timeframe)
        </Label>
        <ul className="space-y-1">
          {pullbackExpressions(setup).map((expr) => (
            <li key={expr} className="bg-muted break-all rounded px-2 py-1 font-mono text-xs">
              {expr}
            </li>
          ))}
        </ul>
      </div>

      <Button
        type="button"
        size="sm"
        disabled={rule.levelLabel !== null && !Number.isFinite(setup.level)}
        onClick={() => onApply(setup)}
      >
        {applyLabel}
      </Button>
      {footnote && <p className="text-xs text-muted-foreground">{footnote}</p>}
    </div>
  );
}
