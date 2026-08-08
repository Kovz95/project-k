"use client";

import * as React from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ConditionBuilder } from "@/app/alerts/add/_components/ConditionBuilder";
import { ConditionRow } from "@/app/alerts/add/_components/ConditionRow";
import { TIMEFRAMES } from "@/app/alerts/add/_components/constants";
import { conditionEntryToExpression } from "@/app/alerts/add/_components/types";
import type { ConditionEntry, TimeframeGroup } from "@/app/alerts/add/_components/types";
import {
  scannerCombinationLogicAtom,
  scannerConditionsAtom,
  scannerEnableMixedTimeframeAtom,
  scannerInterGroupLogicAtom,
  scannerTimeframeGroupsAtom,
} from "@/lib/store/scanner";

function ScannerMixedTimeframeSection() {
  const [groups, setGroups] = useAtom(scannerTimeframeGroupsAtom);
  const [interGroupLogic, setInterGroupLogic] = useAtom(scannerInterGroupLogicAtom);

  function addGroup() {
    setGroups((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        timeframe: "1d",
        combinationLogic: "AND",
        conditions: [],
      },
    ]);
  }

  function removeGroup(id: string) {
    setGroups((prev) => prev.filter((group) => group.id !== id));
  }

  function updateGroupTimeframe(id: string, timeframe: string) {
    setGroups((prev) =>
      prev.map((group) => (group.id === id ? { ...group, timeframe } : group))
    );
  }

  function updateGroupLogic(id: string, combinationLogic: "AND" | "OR") {
    setGroups((prev) =>
      prev.map((group) => (group.id === id ? { ...group, combinationLogic } : group))
    );
  }

  function addCondition(groupId: string, entry: ConditionEntry) {
    setGroups((prev) =>
      prev.map((group) =>
        group.id === groupId
          ? { ...group, conditions: [...group.conditions, entry] }
          : group
      )
    );
  }

  function removeCondition(groupId: string, conditionId: string) {
    setGroups((prev) =>
      prev.map((group) =>
        group.id === groupId
          ? {
              ...group,
              conditions: group.conditions.filter((condition) => condition.id !== conditionId),
            }
          : group
      )
    );
  }

  return (
    <div className="space-y-4">
      {groups.length >= 2 && (
        <div className="flex items-center gap-3">
          <Label className="text-sm font-medium">Inter-group logic</Label>
          <Select
            value={interGroupLogic}
            onValueChange={(value) => setInterGroupLogic(value as "AND" | "OR")}
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AND">AND</SelectItem>
              <SelectItem value="OR">OR</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">
            Controls how timeframe groups are combined.
          </span>
        </div>
      )}

      {groups.map((group: TimeframeGroup, index: number) => (
        <Card key={group.id} className="border-dashed">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium">Group {index + 1}</CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                onClick={() => removeGroup(group.id)}
              >
                <Trash2Icon className="size-4" />
                <span className="sr-only">Remove group</span>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Label className="text-sm">Timeframe</Label>
              <Select
                value={group.timeframe}
                onValueChange={(value) => updateGroupTimeframe(group.id, value)}
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEFRAMES.map((timeframe) => (
                    <SelectItem key={timeframe.value} value={timeframe.value}>
                      {timeframe.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Label className="text-sm">Within group</Label>
              <Select
                value={group.combinationLogic}
                onValueChange={(value) =>
                  updateGroupLogic(group.id, value as "AND" | "OR")
                }
              >
                <SelectTrigger className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AND">AND</SelectItem>
                  <SelectItem value="OR">OR</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Separator />

            {group.conditions.length > 0 && (
              <div className="space-y-2">
                {group.conditions.map((entry) => (
                  <ConditionRow
                    key={entry.id}
                    entry={entry}
                    onRemove={() => removeCondition(group.id, entry.id)}
                  />
                ))}
              </div>
            )}

            <ConditionBuilder onAdd={(entry) => addCondition(group.id, entry)} />

            {group.conditions.length === 0 && (
              <p className="text-xs text-destructive">
                Add at least one condition to this group.
              </p>
            )}
          </CardContent>
        </Card>
      ))}

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="flex items-center gap-2"
        onClick={addGroup}
      >
        <PlusIcon className="size-4" />
        Add Timeframe Group
      </Button>

      {groups.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Add at least one timeframe group to scan across multiple timeframes.
        </p>
      )}
    </div>
  );
}

function ScannerSingleTimeframeSection() {
  const conditions = useAtomValue(scannerConditionsAtom);
  const setConditions = useSetAtom(scannerConditionsAtom);
  const combinationLogic = useAtomValue(scannerCombinationLogicAtom);
  const setCombinationLogic = useSetAtom(scannerCombinationLogicAtom);

  const handleAddEntry = React.useCallback((entry: ConditionEntry) => {
    const expression = conditionEntryToExpression(entry);
    if (expression) {
      setConditions((prev) => [...prev, expression]);
    }
  }, [setConditions]);

  function removeAt(index: number) {
    setConditions((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
  }

  return (
    <>
      <ConditionBuilder onAdd={handleAddEntry} />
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

  return (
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
            Mixed Timeframe Conditions
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          Keep the page timeframe as the primary anchor, then add grouped conditions for
          other timeframes when needed.
        </p>
      </div>

      {enableMixedTimeframe ? <ScannerMixedTimeframeSection /> : <ScannerSingleTimeframeSection />}
    </div>
  );
}
