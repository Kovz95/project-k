"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_PULLBACK_SETUP,
  PULLBACK_PAIRS,
  PULLBACK_RULES,
  PULLBACK_TREND_RULES,
  applySetupTemplate,
  defaultSetupName,
  isCustomSetup,
  mirrorSetup,
  pairTimeframeLabels,
  pullbackAlertName,
  pullbackExpressions,
  pullbackRuleInfo,
  readsHigherTimeframe,
  renameForPair,
  validateSetup,
  type PullbackDirection,
  type PullbackPair,
  type PullbackRule,
  type PullbackSetup,
  type PullbackTrendRule,
} from "./pullbackPreset";
import {
  SETUP_TEMPLATES,
  builtinTrendRules,
  builtinTriggerRules,
  type SetupRule,
} from "./setupRules";
import { SetupRuleList } from "./SetupRuleRow";

/**
 * "Pullback in trend" preset builder: pick the timeframe pair and direction,
 * a trend rule and a trigger (pullback) rule, preview the conditions, then
 * hand the setup to the caller (Add Alert or Scanner) via `onApply`.
 * Props-driven like CrossTimeframeBuilder; the caller decides what applying
 * does.
 *
 * Either list can be "Custom rules", user-defined rows
 * (docs/CUSTOM_TREND_SETUP_PLAN.md). Choosing Custom starts from the built-in
 * that was selected, so the built-ins double as starting points; the
 * templates fill both lists at once.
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
  const tfLabels = pairTimeframeLabels(setup.pair);
  const custom = isCustomSetup(setup);
  const long = setup.direction === "long";
  const builtinTrigger = setup.pullbackRule === "custom" ? null : pullbackRuleInfo(setup.pullbackRule);
  const error = validateSetup(setup);

  // A new direction or built-in pullback rule resets that rule's threshold to
  // its default for the direction (RSI 40 long / 60 short, etc.). A new pair
  // renames a template's setup ("Weak weekly, …" → "Weak daily, …").
  const update = (patch: Partial<PullbackSetup>) =>
    setSetup((prev) => {
      const next = { ...prev, ...patch };
      if ((patch.direction !== undefined || patch.pullbackRule !== undefined) && next.pullbackRule !== "custom") {
        next.level = pullbackRuleInfo(next.pullbackRule).defaultLevel[next.direction];
      }
      if (patch.pair !== undefined && patch.pair !== prev.pair) {
        next.name = renameForPair(prev.name, prev.pair, patch.pair);
      }
      return next;
    });

  const chooseTrend = (value: string) =>
    setSetup((prev) =>
      value === "custom"
        ? {
            ...prev,
            trendRule: "custom",
            trendRows: prev.trendRule === "custom" ? prev.trendRows : builtinTrendRules(prev.trendRule, prev.direction),
          }
        : { ...prev, trendRule: value as PullbackTrendRule }
    );

  const chooseTrigger = (value: string) => {
    if (value !== "custom") {
      update({ pullbackRule: value as PullbackRule });
      return;
    }
    setSetup((prev) => {
      if (prev.pullbackRule === "custom") return prev;
      const info = pullbackRuleInfo(prev.pullbackRule);
      const level = Number.isFinite(prev.level) ? prev.level : info.defaultLevel[prev.direction];
      return {
        ...prev,
        pullbackRule: "custom",
        triggerRows: builtinTriggerRules(prev.pullbackRule, prev.direction, level),
      };
    });
  };

  const newTrendRow = (): SetupRule => ({
    left: { kind: "rsi", tf: "higher" },
    op: long ? ">" : "<",
    right: { kind: "number", value: 50 },
  });
  const newTriggerRow = (): SetupRule => ({
    left: { kind: "rsi", tf: "lower" },
    op: long ? "<" : ">",
    right: { kind: "number", value: long ? 40 : 60 },
  });

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">
        The higher timeframe sets the trend and the lower timeframe the trigger. Pick a
        built-in rule or &ldquo;Custom rules&rdquo; to define your own. Higher-timeframe
        values are computed on that timeframe&apos;s own bars.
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
                {custom
                  ? d === "long" ? "Long" : "Short"
                  : d === "long" ? "Long (pullback in uptrend)" : "Short (bounce in downtrend)"}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">Templates:</span>
        {SETUP_TEMPLATES.map((t) => (
          <Button
            key={t.id}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => setSetup((prev) => applySetupTemplate(prev, t))}
          >
            {t.name(tfLabels.higher.toLowerCase(), tfLabels.lower.toLowerCase())}
            <span className="text-muted-foreground">({t.direction})</span>
          </Button>
        ))}
      </div>

      <div className="space-y-1">
        <Label className="text-xs">{tfLabels.higher} trend still intact</Label>
        <Select value={setup.trendRule} onValueChange={chooseTrend}>
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PULLBACK_TREND_RULES.map((r) => (
              <SelectItem key={r.value} value={r.value}>{r.label[setup.direction]}</SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value="custom">Custom rules…</SelectItem>
          </SelectContent>
        </Select>
        {setup.trendRule === "custom" && (
          <SetupRuleList
            rules={setup.trendRows}
            onChange={(trendRows) => setSetup((prev) => ({ ...prev, trendRows }))}
            newRule={newTrendRow}
            tfLabels={tfLabels}
          />
        )}
      </div>

      <div className="space-y-1">
        <Label className="text-xs">
          {tfLabels.lower} {setup.pullbackRule === "custom" ? "trigger" : long ? "pullback" : "bounce"}
        </Label>
        <div className="flex gap-2">
          <Select value={setup.pullbackRule} onValueChange={chooseTrigger}>
            <SelectTrigger className="h-8 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PULLBACK_RULES.map((r) => (
                <SelectItem key={r.value} value={r.value}>{r.label[setup.direction]}</SelectItem>
              ))}
              <SelectSeparator />
              <SelectItem value="custom">Custom rules…</SelectItem>
            </SelectContent>
          </Select>
          {builtinTrigger?.levelLabel && (
            <Input
              type="number"
              min={0}
              step="any"
              aria-label={builtinTrigger.levelLabel}
              title={builtinTrigger.levelLabel}
              className="h-8 w-20 text-xs"
              value={Number.isFinite(setup.level) ? setup.level : ""}
              onChange={(e) =>
                setSetup((prev) => ({ ...prev, level: e.target.value === "" ? NaN : Number(e.target.value) }))
              }
            />
          )}
        </div>
        {setup.pullbackRule === "custom" && (
          <SetupRuleList
            rules={setup.triggerRows}
            onChange={(triggerRows) => setSetup((prev) => ({ ...prev, triggerRows }))}
            newRule={newTriggerRow}
            tfLabels={tfLabels}
          />
        )}
      </div>

      {custom && (
        <div className="space-y-1">
          <Label className="text-xs" htmlFor="pullback-setup-name">Setup name</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="pullback-setup-name"
              className="h-8 min-w-48 flex-1 text-xs"
              placeholder={defaultSetupName(setup.direction)}
              value={setup.name}
              onChange={(e) => setSetup((prev) => ({ ...prev, name: e.target.value }))}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              title="Flip every rule to the other direction (RSI 30 → 70, below → above)"
              onClick={() => setSetup(mirrorSetup)}
            >
              Mirror to {long ? "short" : "long"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Alerts are named &ldquo;{pullbackAlertName(setup)}&rdquo;. With custom rules the
            direction only labels the setup; Mirror flips the rules themselves.
          </p>
        </div>
      )}

      {!readsHigherTimeframe(setup) && (
        <p className="text-xs text-muted-foreground">
          No rule reads the {tfLabels.higher.toLowerCase()} timeframe, so this is a
          single-timeframe alert and won&apos;t reach a &ldquo;multi-timeframe&rdquo; Discord channel.
        </p>
      )}

      <div className="space-y-1">
        <Label className="text-xs">
          Conditions (all must hold, on the {tfLabels.lower.toLowerCase()} timeframe)
        </Label>
        <ul className="space-y-1">
          {pullbackExpressions(setup).map((expr, i) => (
            <li key={i} className="bg-muted break-all rounded px-2 py-1 font-mono text-xs">
              {expr}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={error !== null} onClick={() => onApply(setup)}>
          {applyLabel}
        </Button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
      {footnote && <p className="text-xs text-muted-foreground">{footnote}</p>}
    </div>
  );
}
