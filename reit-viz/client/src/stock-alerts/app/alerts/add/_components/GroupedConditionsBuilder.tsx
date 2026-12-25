// Ported from stockalert/apps/ui/web/app/alerts/add/_components/GroupedConditionsBuilder.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/stock-alerts/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Separator } from "@/stock-alerts/components/ui/separator";
import { ConditionBuilder } from "@/stock-alerts/app/alerts/add/_components/ConditionBuilder";
import { ConditionRow } from "@/stock-alerts/app/alerts/add/_components/ConditionRow";
import { CrossTimeframeBuilder } from "@/stock-alerts/app/alerts/add/_components/CrossTimeframeBuilder";
import { TIMEFRAMES } from "@/stock-alerts/app/alerts/add/_components/constants";
import type { ConditionEntry, TimeframeGroup } from "@/stock-alerts/app/alerts/add/_components/types";
import { ValuationTimeframe } from "@/stock-alerts/viz/valuation/valuation-offer";

/**
 * Shared grouped-conditions builder used by both the Scanner and the Add Alert
 * form. Each group has its own timeframe and within-group AND/OR; groups combine
 * via an inter-group AND/OR. Within a group you add either a standard condition
 * or a cross-timeframe comparison — both append a ConditionEntry to the group.
 * Props-driven (state lives in the caller's atoms).
 */
export function GroupedConditionsBuilder({
  groups,
  setGroups,
  interGroupLogic,
  setInterGroupLogic,
}: {
  groups: TimeframeGroup[];
  setGroups: (updater: (prev: TimeframeGroup[]) => TimeframeGroup[]) => void;
  interGroupLogic: "AND" | "OR";
  setInterGroupLogic: (logic: "AND" | "OR") => void;
}) {
  function addGroup() {
    setGroups((prev) => [
      ...prev,
      { id: crypto.randomUUID(), timeframe: "1d", combinationLogic: "AND", conditions: [] },
    ]);
  }

  function removeGroup(id: string) {
    setGroups((prev) => prev.filter((group) => group.id !== id));
  }

  function updateGroupTimeframe(id: string, timeframe: string) {
    setGroups((prev) => prev.map((group) => (group.id === id ? { ...group, timeframe } : group)));
  }

  function updateGroupLogic(id: string, combinationLogic: "AND" | "OR") {
    setGroups((prev) =>
      prev.map((group) => (group.id === id ? { ...group, combinationLogic } : group))
    );
  }

  function addCondition(groupId: string, entry: ConditionEntry) {
    setGroups((prev) =>
      prev.map((group) =>
        group.id === groupId ? { ...group, conditions: [...group.conditions, entry] } : group
      )
    );
  }

  function removeCondition(groupId: string, conditionId: string) {
    setGroups((prev) =>
      prev.map((group) =>
        group.id === groupId
          ? { ...group, conditions: group.conditions.filter((c) => c.id !== conditionId) }
          : group
      )
    );
  }

  return (
    <div className="space-y-4">
      {groups.length >= 2 && (
        <div className="flex items-center gap-3">
          <Label className="text-sm font-medium">Inter-group logic</Label>
          <Select value={interGroupLogic} onValueChange={(value) => setInterGroupLogic(value as "AND" | "OR")}>
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AND">AND</SelectItem>
              <SelectItem value="OR">OR</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">Controls how timeframe groups are combined.</span>
        </div>
      )}

      {groups.map((group, index) => (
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
              <Select value={group.timeframe} onValueChange={(value) => updateGroupTimeframe(group.id, value)}>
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
                onValueChange={(value) => updateGroupLogic(group.id, value as "AND" | "OR")}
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

            <GroupConditionAdder timeframe={group.timeframe} onAdd={(entry) => addCondition(group.id, entry)} />

            {group.conditions.length === 0 && (
              <p className="text-xs text-destructive">Add at least one condition to this group.</p>
            )}
          </CardContent>
        </Card>
      ))}

      <Button type="button" variant="outline" size="sm" className="flex items-center gap-2" onClick={addGroup}>
        <PlusIcon className="size-4" />
        Add Timeframe Group
      </Button>

      {groups.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Add at least one timeframe group to build grouped conditions.
        </p>
      )}
    </div>
  );
}

/** Per-group condition adder: defaults to a standard condition, with a toggle to
 * a cross-timeframe comparison. Both write a ConditionEntry into the group. */
function GroupConditionAdder({ timeframe, onAdd }: { timeframe: string; onAdd: (entry: ConditionEntry) => void }) {
  const [mode, setMode] = React.useState<"standard" | "crossTimeframe">("standard");

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Add condition:</span>
        <Button
          type="button"
          size="sm"
          variant={mode === "standard" ? "secondary" : "ghost"}
          onClick={() => setMode("standard")}
        >
          Standard
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "crossTimeframe" ? "secondary" : "ghost"}
          onClick={() => setMode("crossTimeframe")}
        >
          Cross-timeframe
        </Button>
      </div>
      {mode === "standard" ? (
        // A valuation reads the group's own timeframe (none hourly; its own history in the group's bars).
        <ValuationTimeframe timeframe={timeframe}>
          <ConditionBuilder onAdd={onAdd} />
        </ValuationTimeframe>
      ) : (
        <CrossTimeframeBuilder onAdd={onAdd} />
      )}
    </div>
  );
}
