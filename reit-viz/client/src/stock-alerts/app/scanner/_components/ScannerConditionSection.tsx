// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerConditionSection.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Button } from "@/stock-alerts/components/ui/button";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { ConditionBuilder } from "@/stock-alerts/app/alerts/add/_components/ConditionBuilder";
import { GroupedConditionsBuilder } from "@/stock-alerts/app/alerts/add/_components/GroupedConditionsBuilder";
import { PullbackPresetBuilder } from "@/stock-alerts/app/alerts/add/_components/PullbackPresetBuilder";
import {
  pullbackExpressions,
  pullbackPair,
  type PullbackSetup,
} from "@/stock-alerts/app/alerts/add/_components/pullbackPreset";
import { conditionEntryToExpression } from "@/stock-alerts/app/alerts/add/_components/types";
import type { ConditionEntry } from "@/stock-alerts/app/alerts/add/_components/types";
import {
  scannerCombinationLogicAtom,
  scannerConditionsAtom,
  scannerEnableMixedTimeframeAtom,
  scannerInterGroupLogicAtom,
  scannerPairModeAtom,
  scannerTimeframeAtom,
  scannerTimeframeGroupsAtom,
} from "@/stock-alerts/lib/store/scanner";
import { ValuationOfferProvider, useWorkbookValuationOffer } from "@/stock-alerts/viz/valuation/valuation-offer";

function ScannerMixedTimeframeSection() {
  const [groups, setGroups] = useAtom(scannerTimeframeGroupsAtom);
  const [interGroupLogic, setInterGroupLogic] = useAtom(scannerInterGroupLogicAtom);

  return (
    <GroupedConditionsBuilder
      groups={groups}
      setGroups={setGroups}
      interGroupLogic={interGroupLogic}
      setInterGroupLogic={setInterGroupLogic}
    />
  );
}

function ScannerSingleTimeframeSection() {
  const conditions = useAtomValue(scannerConditionsAtom);
  const setConditions = useSetAtom(scannerConditionsAtom);
  const combinationLogic = useAtomValue(scannerCombinationLogicAtom);
  const setCombinationLogic = useSetAtom(scannerCombinationLogicAtom);
  const setTimeframe = useSetAtom(scannerTimeframeAtom);
  const [mode, setMode] = React.useState<"standard" | "pullback">("standard");

  const handleAddEntry = React.useCallback((entry: ConditionEntry) => {
    const expression = conditionEntryToExpression(entry);
    if (expression) {
      setConditions((prev) => [...prev, expression]);
    }
  }, [setConditions]);

  // The scanner keeps plain strings, so the preset can't pick its own legs out
  // of a mixed list: applying it replaces the conditions.
  function applyPullback(setup: PullbackSetup) {
    setConditions(pullbackExpressions(setup));
    setCombinationLogic("AND");
    setTimeframe(pullbackPair(setup.pair).timeframe);
  }

  function removeAt(index: number) {
    setConditions((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Add:</span>
        <Button
          type="button"
          size="sm"
          variant={mode === "standard" ? "secondary" : "ghost"}
          aria-pressed={mode === "standard"}
          onClick={() => setMode("standard")}
        >
          Condition
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "pullback" ? "secondary" : "ghost"}
          aria-pressed={mode === "pullback"}
          onClick={() => setMode("pullback")}
        >
          Pullback in trend
        </Button>
      </div>
      {mode === "standard" ? (
        <ConditionBuilder onAdd={handleAddEntry} />
      ) : (
        <PullbackPresetBuilder
          onApply={applyPullback}
          applyLabel="Use this setup (replaces conditions)"
          footnote="Also sets the scan timeframe and combines with AND. A latest-bar scan lists symbols in a pullback right now; the alert fires only on the bar a pullback starts."
        />
      )}
      {conditions.length > 0 && (
        <>
          <div className="space-y-2">
            <Label className="text-xs">Current conditions</Label>
            <ul className="space-y-1">
              {conditions.map((condition, index) => (
                <li key={index} className="flex items-center gap-2 text-sm">
                  <code className="flex-1 rounded bg-muted px-2 py-1 text-xs">
                    {index + 1}. {condition}
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0"
                    onClick={() => removeAt(index)}
                  >
                    x
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          {conditions.length > 1 && (
            <div className="space-y-2">
              <Label className="text-xs">Combine with</Label>
              <Select
                value={
                  combinationLogic === "AND"
                    ? "AND"
                    : combinationLogic === "OR"
                    ? "OR"
                    : "custom"
                }
                onValueChange={(value) => {
                  if (value === "AND") setCombinationLogic("AND");
                  else if (value === "OR") setCombinationLogic("OR");
                  else {
                    // Switching to "custom": if the current value is a preset
                    // (AND/OR) or empty, seed an editable starter expression that
                    // references every condition by index (e.g. "1 AND 2"). Without
                    // this seed the value would stay "AND"/"OR", the select would
                    // snap back to the preset, and the custom input never appeared.
                    const isPreset =
                      combinationLogic === "AND" || combinationLogic === "OR";
                    setCombinationLogic(
                      isPreset || !combinationLogic
                        ? conditions.map((_, index) => index + 1).join(" AND ")
                        : combinationLogic
                    );
                  }
                }}
              >
                <SelectTrigger className="h-8 w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AND">All (AND)</SelectItem>
                  <SelectItem value="OR">Any (OR)</SelectItem>
                  <SelectItem value="custom">Custom expression</SelectItem>
                </SelectContent>
              </Select>
              {combinationLogic !== "AND" && combinationLogic !== "OR" && (
                <Input
                  className="h-8 w-full max-w-md font-mono text-xs"
                  placeholder="e.g. 1 AND (2 OR 3)"
                  value={combinationLogic}
                  onChange={(event) => setCombinationLogic(event.target.value)}
                />
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}

export function ScannerConditionSection() {
  const enableMixedTimeframe = useAtomValue(scannerEnableMixedTimeframeAtom);
  const setEnableMixedTimeframe = useSetAtom(scannerEnableMixedTimeframeAtom);
  // The Valuation category (valuation-alerts-and-lists-plan.md V3): every workbook name's series; a name without the
  // one picked is listed as not checked. Pairs have none.
  const pairMode = useAtomValue(scannerPairModeAtom);
  const timeframe = useAtomValue(scannerTimeframeAtom);
  const valuationOffer = useWorkbookValuationOffer({ pairs: pairMode, timeframe });

  return (
    <ValuationOfferProvider offer={valuationOffer}>
      <div className="space-y-4 rounded-lg border bg-card p-4">
        <div className="space-y-3">
          <h3 className="font-semibold">Build conditions</h3>
          <div className="flex items-center gap-2">
            <Checkbox
              id="scanner-mixed-timeframe"
              checked={enableMixedTimeframe}
              onCheckedChange={(checked) => setEnableMixedTimeframe(!!checked)}
            />
            <Label htmlFor="scanner-mixed-timeframe" className="text-sm">
              Grouped / Multi-Timeframe Conditions
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            Off: a flat list of conditions on the page timeframe. On: build timeframe
            groups (each with its own timeframe and AND/OR), combined across groups —
            and add cross-timeframe comparisons within any group.
          </p>
        </div>

        {enableMixedTimeframe ? <ScannerMixedTimeframeSection /> : <ScannerSingleTimeframeSection />}
      </div>
    </ValuationOfferProvider>
  );
}
