"use client";

import Link from "next/link";
import { toast } from "sonner";
import { CopyIcon, HistoryIcon, PencilIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  alertPlainText,
  alertTitle,
  boldRuns,
  displayAlertName,
  formatEtFull,
  formatEtTime,
  formatRelative,
  groupConditions,
} from "@/lib/inbox-format";
import type { InboxNotificationData } from "@/actions/inbox-actions";
import { ChannelDot, channelColorFill } from "./channel-color";

export type CardChannel = { id: string; name: string; color: string };

const SOURCE_LABELS: Record<string, string> = {
  test: "Test",
  manual_eval: "Manual run",
};

/**
 * One triggered alert, with the content of its Discord embed: title, the
 * alert's name when it adds something, conditions grouped by timeframe with
 * their values on the triggering bar, and the timeframe/exchange/economy/ISIN.
 */
export function AlertCard({
  notification: n,
  channels,
  accentChannelId,
  showChannels,
}: {
  notification: InboxNotificationData;
  /** Channel id -> name/color, for the accent bar and channel chips. */
  channels: Map<string, CardChannel>;
  /** The channel whose color the accent bar takes (the one being viewed). */
  accentChannelId?: string;
  /** List the channels it was delivered to (the All alerts view). */
  showChannels?: boolean;
}) {
  const accent = channels.get(accentChannelId ?? "") ?? n.channelIds.map((id) => channels.get(id)).find(Boolean);
  const fill = accent ? channelColorFill(accent.color) : { className: "bg-border", style: undefined };
  const name = displayAlertName(n.alertName, n.ticker, n.stockName);
  const groups = groupConditions(n);
  const symbol = n.pair || n.ticker;
  const delivered = n.channelIds.map((id) => channels.get(id)).filter(Boolean) as CardChannel[];

  async function copy() {
    try {
      await navigator.clipboard.writeText(alertPlainText(n));
      toast.success("Alert copied.");
    } catch {
      toast.error("Couldn't copy to the clipboard.");
    }
  }

  return (
    <article className="relative overflow-hidden rounded-lg border border-border bg-card py-3 pr-4 pl-5">
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", fill.className)} style={fill.style} />

      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="font-semibold">{alertTitle(n)}</h3>
          {SOURCE_LABELS[n.source] && <Badge variant="outline">{SOURCE_LABELS[n.source]}</Badge>}
        </div>
        {n.createdAt && (
          <Tooltip>
            <TooltipTrigger asChild>
              <time dateTime={n.createdAt} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatEtTime(n.createdAt)}
              </time>
            </TooltipTrigger>
            <TooltipContent>
              {formatRelative(n.createdAt)} · {formatEtFull(n.createdAt)}
            </TooltipContent>
          </Tooltip>
        )}
      </header>

      {name && <p className="mt-0.5 text-sm font-medium">{name}</p>}

      <div className="mt-2 space-y-2">
        {groups.map((g, gi) => (
          <div key={gi} className="space-y-1">
            {g.label && <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.label}</p>}
            <ul className="space-y-1">
              {g.items.map((c, ci) => (
                <li
                  key={ci}
                  className={cn("flex flex-wrap items-baseline gap-x-2 text-sm", !c.met && c.readings.length > 0 && "text-muted-foreground")}
                >
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">{c.text}</code>
                  {c.valuesText && (
                    <span className="tabular-nums">
                      <span className="text-muted-foreground">→ </span>
                      {boldRuns(c.valuesText).map((r, ri) =>
                        r.bold ? (
                          <strong key={ri} className="font-semibold">
                            {r.text}
                          </strong>
                        ) : (
                          <span key={ri}>{r.text}</span>
                        )
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <footer className="mt-3 flex flex-wrap items-center gap-1.5">
        {n.timeframe && <Badge variant="secondary" className="capitalize">{n.timeframe}</Badge>}
        {n.exchange && <Badge variant="outline">{n.exchange}</Badge>}
        {n.economy && <Badge variant="outline">{n.economy}</Badge>}
        {n.isin && (
          <Badge variant="outline" className="font-mono">
            {n.isin}
          </Badge>
        )}
        {showChannels &&
          delivered.map((ch) => (
            <span key={ch.id} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <ChannelDot color={ch.color} />
              {ch.name}
            </span>
          ))}
        <div className="ml-auto flex items-center gap-0.5">
          {n.alertId && (
            <Button size="icon-sm" variant="ghost" asChild>
              <Link href={`/alerts/${n.alertId}/edit`} aria-label="Edit alert" title="Edit alert">
                <PencilIcon />
              </Link>
            </Button>
          )}
          {symbol && n.source !== "test" && (
            <Button size="icon-sm" variant="ghost" asChild>
              <Link
                href={`/alerts/history?ticker=${encodeURIComponent(n.ticker)}`}
                aria-label={`Trigger history for ${n.ticker}`}
                title={`Trigger history for ${n.ticker}`}
              >
                <HistoryIcon />
              </Link>
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" onClick={copy} aria-label="Copy alert" title="Copy alert">
            <CopyIcon />
          </Button>
        </div>
      </footer>
    </article>
  );
}
