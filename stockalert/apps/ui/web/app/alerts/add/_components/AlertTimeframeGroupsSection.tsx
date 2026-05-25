"use client";

import { useAtom, useAtomValue } from "jotai";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import {
  addAlertEnableMixedTimeframeAtom,
  timeframeGroupsAtom,
  interGroupLogicAtom,
} from "@/lib/store/add-alert";
import type { TimeframeGroup, ConditionEntry } from "./types";
import { ConditionBuilder } from "./ConditionBuilder";
import { ConditionRow } from "./ConditionRow";
import { TIMEFRAMES } from "./constants";

export function AlertTimeframeGroupsSection() {
  const enableMixedTimeframe = useAtomValue(addAlertEnableMixedTimeframeAtom);
  const [groups, setGroups] = useAtom(timeframeGroupsAtom);
  const [interGroupLogic, setInterGroupLogic] = useAtom(interGroupLogicAtom);

  if (!enableMixedTimeframe) return null;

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
    setGroups((prev) => prev.filter((g) => g.id !== id));
  }

  function updateGroupTimeframe(id: string, timeframe: string) {
    setGroups((prev) =>
      prev.map((g) => (g.id === id ? { ...g, timeframe } : g))
    );
  }

  function updateGroupLogic(id: string, combinationLogic: "AND" | "OR") {
    setGroups((prev) =>
      prev.map((g) => (g.id === id ? { ...g, combinationLogic } : g))
    );
  }

  function addCondition(groupId: string, entry: ConditionEntry) {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId
          ? { ...g, conditions: [...g.conditions, entry] }
          : g
      )
    );
  }

  function removeCondition(groupId: string, condId: string) {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId
          ? { ...g, conditions: g.conditions.filter((c) => c.id !== condId) }
          : g
      )
    );
  }

  return (
    <div className="space-y-4">
      {groups.length >= 2 && (
        <div className="flex items-center gap-3">
          <Label className="text-sm font-medium">Inter-group logic:</Label>
          <Select
            value={interGroupLogic}
            onValueChange={(v) => setInterGroupLogic(v as "AND" | "OR")}
          >
            <SelectTrigger className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AND">AND</SelectItem>
              <SelectItem value="OR">OR</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">
            (how groups are combined with each other)
          </span>
        </div>
      )}

      {groups.map((group: TimeframeGroup, idx: number) => (
        <Card key={group.id} className="border-dashed">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium">
                Group {idx + 1}
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeGroup(group.id)}
                className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon className="size-4" />
                <span className="sr-only">Remove group</span>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Label className="text-sm">Timeframe:</Label>
              <Select
                value={group.timeframe}
                onValueChange={(v) => updateGroupTimeframe(group.id, v)}
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEFRAMES.map((tf) => (
                    <SelectItem key={tf.value} value={tf.value}>
                      {tf.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Label className="text-sm">Within group:</Label>
              <Select
                value={group.combinationLogic}
                onValueChange={(v) =>
                  updateGroupLogic(group.id, v as "AND" | "OR")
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
        onClick={addGroup}
        className="flex items-center gap-2"
      >
        <PlusIcon className="size-4" />
        Add Timeframe Group
      </Button>

      {groups.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Add at least one timeframe group to use mixed-timeframe conditions.
        </p>
      )}
    </div>
  );
}
