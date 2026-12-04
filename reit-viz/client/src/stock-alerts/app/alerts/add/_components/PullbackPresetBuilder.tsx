// Ported from stockalert/apps/ui/web/app/alerts/add/_components/PullbackPresetBuilder.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/stock-alerts/components/ui/alert-dialog";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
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
  pullbackPair,
  pullbackRuleInfo,
  readsHigherTimeframe,
  renameForPair,
  validateSetup,
  type PullbackDirection,
  type PullbackPair,
  type PullbackRule,
  type PullbackSetup,
  type PullbackTrendRule,
} from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import {
  PAIR_HISTORY_BARS,
  SETUP_TEMPLATES,
  builtinTrendRules,
  builtinTriggerRules,
  type SetupRule,
} from "@/stock-alerts/app/alerts/add/_components/setupRules";
import { SetupRuleList } from "@/stock-alerts/app/alerts/add/_components/SetupRuleRow";
import { useDeleteMtfSetup, useMtfSetups, useSaveMtfSetup } from "@/stock-alerts/lib/hooks/useMtfSetups";
import { loadSavedMtfSetup, toSavedMtfSetup } from "@/stock-alerts/lib/mtf-setup-types";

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
 * templates fill both lists at once. Setups with custom rows can be saved by
 * name and loaded again here or in the other tab (lib/mtf-setup-types.ts).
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
  const historyLimits = PAIR_HISTORY_BARS[pullbackPair(setup.pair).higher];
  const custom = isCustomSetup(setup);
  const long = setup.direction === "long";
  const builtinTrigger = setup.pullbackRule === "custom" ? null : pullbackRuleInfo(setup.pullbackRule);
  const error = validateSetup(setup);

  // Saved setups (shared with the other tab). Loading keeps the pair: rows
  // are relative, so a setup fits Weekly→Daily and Daily→Hourly alike.
  const saved = useMtfSetups();
  const saveSetup = useSaveMtfSetup();
  const deleteSetup = useDeleteMtfSetup();
  const [savedPick, setSavedPick] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const savedList = saved.data ?? [];
  const trimmedName = setup.name.trim();
  const nameIsSaved = savedList.some((x) => x.name === trimmedName);
  const loadSaved = (name: string) => {
    const found = savedList.find((x) => x.name === name);
    if (found) {
      setSetup((prev) =>
        loadSavedMtfSetup(prev, found, (rule, direction) => pullbackRuleInfo(rule).defaultLevel[direction])
      );
    }
    setSavedPick("");
  };
  const handleSave = () => {
    const payload = toSavedMtfSetup(setup);
    saveSetup.mutate(payload, {
      onSuccess: () => toast.success(`${nameIsSaved ? "Updated" : "Saved"} setup "${payload.name}".`),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to save the setup."),
    });
  };
  const handleDelete = () => {
    const name = trimmedName;
    deleteSetup.mutate(name, {
      onSuccess: () => toast.success(`Deleted saved setup "${name}".`),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to delete the setup."),
    });
    setConfirmDelete(false);
  };

  // A new direction or built-in pullback rule resets that rule's threshold to
  // its default for the direction (RSI 40 long / 60 short, etc.). A new pair
  // renames a template's setup ("Strong weekly, …" → "Strong daily, …").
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
        {savedList.length > 0 && (
          <Select value={savedPick} onValueChange={loadSaved}>
            <SelectTrigger className="h-7 w-48 text-xs" aria-label="Load a saved setup">
              <SelectValue placeholder="Saved setups…" />
            </SelectTrigger>
            <SelectContent>
              {savedList.map((x) => (
                <SelectItem key={x.name} value={x.name}>
                  {x.name} <span className="text-muted-foreground">({x.direction})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {saved.isError && (
          <span className="text-xs text-muted-foreground" title={String(saved.error)}>
            (saved setups couldn&apos;t load)
          </span>
        )}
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
            historyLimits={historyLimits}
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
            historyLimits={historyLimits}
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
              variant="secondary"
              className="h-8 text-xs"
              disabled={!trimmedName || error !== null || saveSetup.isPending}
              title={
                !trimmedName
                  ? "Name the setup to save it"
                  : nameIsSaved
                    ? `Overwrite the saved setup "${trimmedName}"`
                    : "Save these rules to load them again here or in the other tab"
              }
              onClick={handleSave}
            >
              {saveSetup.isPending ? "Saving…" : nameIsSaved ? "Update saved setup" : "Save setup"}
            </Button>
            {nameIsSaved && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs text-destructive"
                disabled={deleteSetup.isPending}
                onClick={() => setConfirmDelete(true)}
              >
                Delete saved
              </Button>
            )}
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

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete saved setup?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes &ldquo;{trimmedName}&rdquo; from your saved setups. Alerts already created
              from it keep their conditions.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete}>
              Delete setup
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
