// Ported from stockalert/apps/ui/web/components/inbox/alert-card.tsx (the Next UI, deleted in P8 Step 5).
import Link from "@/stock-alerts/lib/nav";
import { useAtomValue } from "jotai";
import { toast } from "sonner";
import {
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  HistoryIcon,
  PencilIcon,
  PlayIcon,
  PowerIcon,
  PowerOffIcon,
  StarIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Button } from "@/stock-alerts/components/ui/button";
import { ChartLink } from "@/stock-alerts/viz/chart-link";
import { ResearchMenu } from "@/stock-alerts/viz/research-menu";
import { ScreenCardActions, ScreenCardBody, ScreenCardHeader } from "@/stock-alerts/viz/screen-card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/stock-alerts/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  alertPlainText,
  alertTitle,
  boldRuns,
  displayAlertName,
  formatRelative,
  groupConditions,
} from "@/stock-alerts/lib/inbox-format";
import { formatCalendarDay, formatEventTime, formatFull, localizeJobLine } from "@/lib/timeFormat";
import { futureOf, recentRoll } from "@shared/futures";
import { currentTimeView, useTimeView } from "@/lib/timeZone";
import type { InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelDot, channelColorFill } from "@/stock-alerts/components/inbox/channel-color";
import { TimeframeDot, TimeframeTag } from "@/stock-alerts/components/inbox/timeframe-color";
import { timeframeColor } from "@/stock-alerts/lib/timeframe-colors";
import { inboxCardColorAtom, type InboxCardColor } from "@/stock-alerts/lib/store/inbox-live";

export type CardChannel = { id: string; name: string; color: string };

const SOURCE_LABELS: Record<string, string> = {
  test: "Test",
  manual_eval: "Manual run",
};

/** A system event's icon, by kind. */
const SYSTEM_ICONS: Record<string, { Icon: typeof PlayIcon; className: string }> = {
  job_started: { Icon: PlayIcon, className: "text-muted-foreground" },
  job_complete: { Icon: CircleCheckIcon, className: "text-emerald-600 dark:text-emerald-400" },
  job_skipped: { Icon: TriangleAlertIcon, className: "text-amber-600 dark:text-amber-400" },
  job_error: { Icon: CircleXIcon, className: "text-destructive" },
  worker_online: { Icon: PowerIcon, className: "text-muted-foreground" },
  worker_stopped: { Icon: PowerOffIcon, className: "text-muted-foreground" },
};

/** The accent bar of a warning or error, whatever channel it's in. */
const LEVEL_FILL: Record<string, string> = {
  warning: "bg-amber-500",
  error: "bg-destructive",
};

type CardProps = {
  notification: InboxNotificationData;
  /** Channel id -> name/color, for the accent bar and channel chips. */
  channels: Map<string, CardChannel>;
  /** The channel whose color the accent bar takes (the one being viewed). */
  accentChannelId?: string;
  /** List the channels it was delivered to (the All alerts and Starred views). */
  showChannels?: boolean;
  /** Stars or unstars it; no star button without this. */
  onToggleStar?: () => void;
  /** Picked with the keyboard (j/k). */
  selected?: boolean;
};

function CardTime({ createdAt }: { createdAt: string | null }) {
  const tv = useTimeView();
  if (!createdAt) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time dateTime={createdAt} className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatEventTime(createdAt, tv)}
        </time>
      </TooltipTrigger>
      <TooltipContent>
        {formatRelative(createdAt)} · {formatFull(createdAt, tv)}
      </TooltipContent>
    </Tooltip>
  );
}

function StarButton({ starred, onToggle }: { starred: boolean; onToggle: () => void }) {
  const label = starred ? "Unstar" : "Star";
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={starred}
      title={`${label} (s)`}
      className={cn(starred && "text-amber-500 hover:text-amber-600")}
    >
      <StarIcon className={cn(starred && "fill-current")} />
    </Button>
  );
}

function DeliveredChips({ channels }: { channels: CardChannel[] }) {
  return channels.map((ch) => (
    <span key={ch.id} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <ChannelDot color={ch.color} />
      {ch.name}
    </span>
  ));
}

async function copyText(n: InboxNotificationData) {
  try {
    await navigator.clipboard.writeText(alertPlainText(n, currentTimeView()));
    toast.success(n.system ? "Status message copied." : "Alert copied.");
  } catch {
    toast.error("Couldn't copy to the clipboard.");
  }
}

/** Copies a card's text, as its Copy button does (the c shortcut). */
export const copyNotification = copyText;

type Fill = { className: string; style?: React.CSSProperties };

/** The channel colour a card takes: the one being viewed, else the first it went to. */
function channelFill(n: InboxNotificationData, channels: Map<string, CardChannel>, accentChannelId?: string): Fill {
  const accent = channels.get(accentChannelId ?? "") ?? n.channelIds.map((id) => channels.get(id)).find(Boolean);
  return accent ? channelColorFill(accent.color) : { className: "bg-border", style: undefined };
}

/**
 * The left stripe (docs/inbox-timeframe-colors-plan.md): the alert's timeframe
 * colour (grey without one), or its channel's, as the Inbox setting says.
 */
function Stripe({ fill, by }: { fill: Fill; by: InboxCardColor | "level" }) {
  return (
    <span
      aria-hidden
      className={cn("absolute inset-y-0 left-0 w-1", fill.className)}
      style={fill.style}
      data-testid="inbox-card-stripe"
      data-stripe={by}
    />
  );
}

function stripeFill(
  n: InboxNotificationData,
  by: InboxCardColor,
  channels: Map<string, CardChannel>,
  accentChannelId?: string
): Fill {
  return by === "timeframe" ? { className: timeframeColor(n.timeframe).fill } : channelFill(n, channels, accentChannelId);
}

const cardClass = (selected?: boolean) =>
  cn(
    "relative scroll-mt-24 overflow-hidden rounded-lg border border-border bg-card py-3 pr-4 pl-5 outline-none",
    selected && "ring-2 ring-ring ring-offset-2 ring-offset-background"
  );

/** A worker status event: its title, details, timeframe and exchange. */
function SystemCard({ notification: n, channels, accentChannelId, showChannels, onToggleStar, selected }: CardProps) {
  const ev = n.system!;
  const tv = useTimeView();
  const by = useAtomValue(inboxCardColorAtom);
  // A worker event without a timeframe (online, stopped) keeps its channel's colour.
  const stripeBy: InboxCardColor = n.timeframe ? by : "channel";
  const levelFill = LEVEL_FILL[ev.level];
  const { Icon, className: iconClass } = SYSTEM_ICONS[ev.kind] ?? SYSTEM_ICONS.job_started;
  const delivered = n.channelIds.map((id) => channels.get(id)).filter(Boolean) as CardChannel[];

  return (
    <article className={cardClass(selected)} data-inbox-card={n.id} tabIndex={-1} aria-current={selected || undefined}>
      {levelFill ? (
        <Stripe fill={{ className: levelFill }} by="level" />
      ) : (
        <Stripe fill={stripeFill(n, stripeBy, channels, accentChannelId)} by={stripeBy} />
      )}
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Icon className={cn("size-4 shrink-0", iconClass)} aria-hidden />
          <TimeframeTag timeframe={n.timeframe} />
          <h3 className="font-semibold">{ev.title}</h3>
          <Badge variant="outline">System</Badge>
          {ev.level !== "info" && (
            <Badge variant={ev.level === "error" ? "destructive" : "secondary"} className="capitalize">
              {ev.level}
            </Badge>
          )}
        </div>
        <CardTime createdAt={n.createdAt} />
      </header>
      {ev.lines.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm">
          {ev.lines.map((line, i) => (
            <li key={i} className={cn("break-words", i > 0 || ev.level === "info" ? "text-muted-foreground" : "")}>
              {localizeJobLine(line, tv)}
            </li>
          ))}
        </ul>
      )}
      <footer className="mt-3 flex flex-wrap items-center gap-1.5">
        {n.exchange && <Badge variant="outline">{n.exchange}</Badge>}
        {showChannels && <DeliveredChips channels={delivered} />}
        <div className="ml-auto flex items-center gap-0.5">
          {onToggleStar && <StarButton starred={n.starred} onToggle={onToggleStar} />}
          <Button size="icon-sm" variant="ghost" onClick={() => copyText(n)} aria-label="Copy" title="Copy (c)">
            <CopyIcon />
          </Button>
        </div>
      </footer>
    </article>
  );
}

/** What one of viz's nightly screens newly found (source "screen"). */
function ScreenCard({ notification: n, channels, accentChannelId, showChannels, onToggleStar, selected }: CardProps) {
  // No timeframe: a screen card keeps its channel's colour whatever the setting.
  const fill = channelFill(n, channels, accentChannelId);
  const delivered = n.channelIds.map((id) => channels.get(id)).filter(Boolean) as CardChannel[];
  return (
    <article className={cardClass(selected)} data-inbox-card={n.id} tabIndex={-1} aria-current={selected || undefined}>
      <Stripe fill={fill} by="channel" />
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <ScreenCardHeader notification={n} />
        <CardTime createdAt={n.createdAt} />
      </header>
      <ScreenCardBody notification={n} />
      <footer className="mt-3 flex flex-wrap items-center gap-1.5">
        {showChannels && <DeliveredChips channels={delivered} />}
        <div className="ml-auto flex items-center gap-0.5">
          {onToggleStar && <StarButton starred={n.starred} onToggle={onToggleStar} />}
          <ScreenCardActions notification={n} />
          <Button size="icon-sm" variant="ghost" onClick={() => copyText(n)} aria-label="Copy" title="Copy (c)">
            <CopyIcon />
          </Button>
        </div>
      </footer>
    </article>
  );
}

/**
 * One triggered alert, with the content of its Discord embed: title, the
 * alert's name when it adds something, conditions grouped by timeframe with
 * their values on the triggering bar, and the timeframe/exchange/economy/ISIN.
 * A worker status event (source "system") and a nightly screen's result
 * (source "screen") get cards of their own.
 */
export function AlertCard(props: CardProps) {
  if (props.notification.system) return <SystemCard {...props} />;
  if (props.notification.screen) return <ScreenCard {...props} />;
  return <TriggerCard {...props} />;
}

/** The line under an alert on a future that had just rolled (either leg of a ratio), as its Discord message carries
 *  (stockalert/calendar RollNote). Worked out from the card's own time, so nothing is stored. */
function rollNote(symbol: string, createdAt: string | null): string | null {
  const at = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(at)) return null;
  for (const leg of symbol.split("/")) {
    const day = recentRoll(leg, at);
    if (day) return `Contract roll: ${futureOf(leg)!.name} moved to its next contract around ${formatCalendarDay(day)} (estimated), so part of a recent move may be the change of contract.`;
  }
  return null;
}

function TriggerCard({ notification: n, channels, accentChannelId, showChannels, onToggleStar, selected }: CardProps) {
  const by = useAtomValue(inboxCardColorAtom);
  const name = displayAlertName(n.alertName, n.ticker, n.stockName);
  const groups = groupConditions(n);
  const symbol = n.pair || n.ticker;
  const delivered = n.channelIds.map((id) => channels.get(id)).filter(Boolean) as CardChannel[];
  const roll = rollNote(symbol, n.createdAt);

  return (
    <article className={cardClass(selected)} data-inbox-card={n.id} tabIndex={-1} aria-current={selected || undefined}>
      <Stripe fill={stripeFill(n, by, channels, accentChannelId)} by={by} />

      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <TimeframeTag timeframe={n.timeframe} />
          <h3 className="font-semibold">{alertTitle(n)}</h3>
          {SOURCE_LABELS[n.source] && <Badge variant="outline">{SOURCE_LABELS[n.source]}</Badge>}
        </div>
        <CardTime createdAt={n.createdAt} />
      </header>

      {name && <p className="mt-0.5 text-sm font-medium">{name}</p>}

      <div className="mt-2 space-y-2">
        {groups.map((g, gi) => (
          <div key={gi} className="space-y-1">
            {g.label && (
              <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {g.timeframe && <TimeframeDot timeframe={g.timeframe} />}
                {g.label}
              </p>
            )}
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

      {roll && <p className="mt-2 text-xs text-muted-foreground" data-viz-only>{roll}</p>}

      <footer className="mt-3 flex flex-wrap items-center gap-1.5">
        {n.exchange && <Badge variant="outline">{n.exchange}</Badge>}
        {n.economy && <Badge variant="outline">{n.economy}</Badge>}
        {n.isin && (
          <Badge variant="outline" className="font-mono">
            {n.isin}
          </Badge>
        )}
        {showChannels && <DeliveredChips channels={delivered} />}
        <div className="ml-auto flex items-center gap-0.5">
          {onToggleStar && <StarButton starred={n.starred} onToggle={onToggleStar} />}
          {n.alertId && (
            <Button size="icon-sm" variant="ghost" asChild>
              <Link href={`/alerts/${n.alertId}/edit`} aria-label="Edit alert" title="Edit alert (e)">
                <PencilIcon />
              </Link>
            </Button>
          )}
          {symbol && n.source !== "test" && (
            <ChartLink
              ticker={n.pair ? n.pair.split("/")[0] : n.ticker}
              ticker2={n.pair ? n.pair.split("/")[1] : undefined}
              exchange={n.exchange}
              isin={n.isin}
              timeframe={n.timeframe}
              conditions={n.conditions.map((c) => c.text)}
              triggeredAt={n.createdAt}
              source="Inbox"
            />
          )}
          {symbol && n.source !== "test" && (
            <ResearchMenu
              ticker={n.pair ? n.pair.split("/")[0] : n.ticker}
              ticker2={n.pair ? n.pair.split("/")[1] : undefined}
              exchange={n.exchange}
              isin={n.isin}
              timeframe={n.timeframe}
            />
          )}
          {symbol && n.source !== "test" && (
            <Button size="icon-sm" variant="ghost" asChild>
              <Link
                href={`/alerts/history?ticker=${encodeURIComponent(n.ticker)}`}
                aria-label={`Trigger history for ${n.ticker}`}
                title={`Trigger history for ${n.ticker} (h)`}
              >
                <HistoryIcon />
              </Link>
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" onClick={() => copyText(n)} aria-label="Copy alert" title="Copy alert (c)">
            <CopyIcon />
          </Button>
        </div>
      </footer>
    </article>
  );
}
