// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/rules-shared.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { toast } from "sonner";
import { XIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { useInboxChannels, useInboxRules, useSetChannelRules } from "@/stock-alerts/lib/hooks/useInbox";
import type { ChannelRuleData, InboxChannelData, InboxRuleKind } from "@/stock-alerts/actions/inbox-actions";
import { ChannelDot, EmptyState, groupChannels, timeframesLabel } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";

export type NewRule = { kind: InboxRuleKind; value: string; timeframes: string[] };

const sameRule = (a: NewRule, b: NewRule) =>
  a.kind === b.kind && a.value === b.value && a.timeframes.join(",") === b.timeframes.join(",");

/**
 * Edits the rules of some kinds. The API replaces a channel's rules of the
 * given kinds in one call, so adding or removing one rule sends the channel's
 * whole list of those kinds.
 */
export function useRuleEditor(kinds: InboxRuleKind[]) {
  const channelsQ = useInboxChannels();
  const rulesQ = useInboxRules();
  const setRules = useSetChannelRules();
  const kindSet = new Set(kinds);
  const rules = (rulesQ.data ?? []).filter((r) => kindSet.has(r.kind));

  function channelRules(channelId: string): NewRule[] {
    return rules
      .filter((r) => r.channelId === channelId)
      .map(({ kind, value, timeframes }) => ({ kind, value, timeframes }));
  }

  async function save(channelId: string, next: NewRule[], success: string) {
    const res = await setRules.mutateAsync({ channelId, rules: next, replaceKinds: kinds });
    if (res.ok) toast.success(success);
    else toast.error(res.error);
    return res.ok;
  }

  return {
    channels: channelsQ.data?.channels ?? [],
    rules,
    isLoading: channelsQ.isLoading || rulesQ.isLoading,
    error: channelsQ.error ?? rulesQ.error,
    isSaving: setRules.isPending,
    /** Adds rules to a channel; ones it already has are left alone. */
    add(channelId: string, added: NewRule[], success = "Rule added.") {
      return save(channelId, [...channelRules(channelId), ...added], success);
    },
    remove(rule: ChannelRuleData, success = "Rule removed.") {
      const target: NewRule = { kind: rule.kind, value: rule.value, timeframes: rule.timeframes };
      return save(
        rule.channelId,
        channelRules(rule.channelId).filter((r) => !sameRule(r, target)),
        success
      );
    },
  };
}

/** Rules grouped under their channels, in channel-list order. */
export function RulesByChannel({
  channels,
  rules,
  renderValue,
  onRemove,
  disabled,
  empty,
}: {
  channels: InboxChannelData[];
  rules: ChannelRuleData[];
  renderValue: (rule: ChannelRuleData) => React.ReactNode;
  onRemove: (rule: ChannelRuleData) => void;
  disabled?: boolean;
  empty: React.ReactNode;
}) {
  if (rules.length === 0) return <EmptyState>{empty}</EmptyState>;
  const ordered = groupChannels(channels).flatMap((g) => g.channels);
  return (
    <div className="space-y-3">
      {ordered
        .map((ch) => ({ ch, list: rules.filter((r) => r.channelId === ch.id) }))
        .filter(({ list }) => list.length > 0)
        .map(({ ch, list }) => (
          <div key={ch.id} className="rounded-lg border border-border">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <ChannelDot color={ch.color} />
              <span className="font-medium">{ch.name}</span>
              {!ch.enabled && <Badge variant="secondary">disabled</Badge>}
              <span className="ml-auto text-xs text-muted-foreground">
                {list.length} rule{list.length === 1 ? "" : "s"}
              </span>
            </div>
            <ul className="divide-y divide-border">
              {list.map((r) => (
                <li key={`${r.kind}\u0000${r.value}\u0000${r.timeframes.join(",")}`} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">{renderValue(r)}</div>
                  {/* A nightly screen's result has no timeframe. */}
                  {r.kind !== "screen" && <span className="shrink-0 text-xs text-muted-foreground">{timeframesLabel(r.timeframes)}</span>}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Remove rule"
                    onClick={() => onRemove(r)}
                    disabled={disabled}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  );
}
