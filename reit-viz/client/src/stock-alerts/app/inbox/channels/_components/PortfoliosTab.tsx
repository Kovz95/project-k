// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/PortfoliosTab.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { XIcon } from "lucide-react";
import { isAutoListId } from "@shared/lists";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Input } from "@/stock-alerts/components/ui/input";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/stock-alerts/components/ui/table";
import { usePortfoliosList } from "@/stock-alerts/lib/hooks/usePortfolios";
import type { ChannelRuleData, InboxChannelData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelDot, ChannelSelect, EmptyState, ErrorState, timeframesLabel } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { useRuleEditor } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";
import { RULE_TAB_KINDS, orphanedRules } from "@/stock-alerts/app/inbox/channels/_components/channelText";

export function PortfoliosTab() {
  const editor = useRuleEditor(RULE_TAB_KINDS.portfolios);
  const portfoliosQ = usePortfoliosList();
  const [showAuto, setShowAuto] = React.useState(false);
  const [autoQ, setAutoQ] = React.useState("");

  if (editor.isLoading || portfoliosQ.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;
  if (portfoliosQ.error) return <ErrorState error={portfoliosQ.error} />;
  if (editor.channels.length === 0) {
    return <EmptyState>Create a channel first (Channels tab), or import your Discord setup.</EmptyState>;
  }

  const portfolios = [...(portfoliosQ.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(editor.channels.map((c) => [c.id, c]));
  const orphaned = orphanedRules(editor.rules, portfolios.map((p) => p.portfolioId));

  const rulesFor = (portfolioId: string) => editor.rules.filter((r) => r.value === portfolioId);

  // The auto baskets (one list each per classification value, country, exchange and tag value, ids `auto:…`) are many:
  // folded below the lists, but an auto basket with a rule stays in the table.
  const ruled = new Set(editor.rules.map((r) => r.value));
  const main = portfolios.filter((p) => !isAutoListId(p.portfolioId) || ruled.has(p.portfolioId));
  const autoRest = portfolios.filter((p) => isAutoListId(p.portfolioId) && !ruled.has(p.portfolioId));
  const aq = autoQ.trim().toLowerCase();
  const autoShown = (aq ? autoRest.filter((p) => p.name.toLowerCase().includes(aq)) : autoRest).slice(0, 300);

  const row = (p: (typeof portfolios)[number]) => {
    const rules = rulesFor(p.portfolioId);
    const used = new Set(rules.map((r) => r.channelId));
    return (
      <TableRow key={p.portfolioId}>
        <TableCell className="font-medium">{p.name}</TableCell>
        <TableCell className="text-muted-foreground">{p.tickers.length}</TableCell>
        <TableCell>
          <AssignedChannels
            rules={rules}
            byId={byId}
            onRemove={(r) => editor.remove(r, `Removed from ${p.name}.`)}
            disabled={editor.isSaving}
          />
        </TableCell>
        <TableCell>
          <ChannelSelect
            channels={editor.channels.filter((c) => !used.has(c.id))}
            value=""
            placeholder="Add channel…"
            size="sm"
            disabled={editor.isSaving}
            onChange={(channelId) =>
              editor.add(
                channelId,
                [{ kind: "portfolio", value: p.portfolioId, timeframes: [] }],
                `${p.name} now goes to ${byId.get(channelId)?.name ?? "the channel"}.`
              )
            }
          />
        </TableCell>
      </TableRow>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Portfolio channels</CardTitle>
        <CardDescription>
          Alerts on a portfolio&apos;s tickers are copied to the channels chosen here, on top of their economy
          route. A portfolio here is one of your lists, the Book&apos;s or an auto basket: its names are edited on the Lists page (an auto basket&apos;s follow the universe).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {portfolios.length === 0 ? (
          <EmptyState>No lists yet. Make one on the Lists page.</EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Portfolio</TableHead>
                  <TableHead>Tickers</TableHead>
                  <TableHead>Channels</TableHead>
                  <TableHead className="w-56">Add channel</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {main.map(row)}
                {autoRest.length > 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="py-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setShowAuto((v) => !v)} data-testid="portfolio-rules-auto-toggle" aria-expanded={showAuto}>
                          {showAuto ? "Hide" : "Show"} the auto baskets ({autoRest.length})
                        </Button>
                        <span className="text-xs text-muted-foreground">Each classification value, country, exchange and tag value, as the Lists page lists them.</span>
                        {showAuto && (
                          <Input className="h-7 w-56 text-xs" placeholder="Search the auto baskets" value={autoQ} onChange={(e) => setAutoQ(e.target.value)} aria-label="Search the auto baskets" />
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                {showAuto && autoShown.map(row)}
              </TableBody>
            </Table>
          </div>
        )}

        {orphaned.length > 0 && (
          <div className="space-y-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3">
            <p className="text-sm text-destructive">
              These rules point at portfolios that no longer exist, so they never match.
            </p>
            <AssignedChannels
              rules={orphaned}
              byId={byId}
              onRemove={(r) => editor.remove(r)}
              disabled={editor.isSaving}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AssignedChannels({
  rules,
  byId,
  onRemove,
  disabled,
}: {
  rules: ChannelRuleData[];
  byId: Map<string, InboxChannelData>;
  onRemove: (rule: ChannelRuleData) => void;
  disabled?: boolean;
}) {
  if (rules.length === 0) return <span className="text-sm text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {rules.map((r) => {
        const ch = byId.get(r.channelId);
        return (
          <span
            key={`${r.channelId}\u0000${r.value}\u0000${r.timeframes.join(",")}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 py-0.5 pr-0.5 pl-2 text-xs"
            title={timeframesLabel(r.timeframes)}
          >
            <ChannelDot color={ch?.color ?? ""} />
            {ch?.name ?? "unknown channel"}
            {r.timeframes.length > 0 && <span className="text-muted-foreground">({r.timeframes.join(", ")})</span>}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove ${ch?.name ?? "channel"}`}
              onClick={() => onRemove(r)}
              disabled={disabled}
            >
              <XIcon />
            </Button>
          </span>
        );
      })}
    </div>
  );
}
