// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/PortfoliosTab.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { XIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/stock-alerts/components/ui/table";
import { usePortfoliosList } from "@/stock-alerts/lib/hooks/usePortfolios";
import type { ChannelRuleData, InboxChannelData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelDot, ChannelSelect, EmptyState, ErrorState, timeframesLabel } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { useRuleEditor } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";

export function PortfoliosTab() {
  const editor = useRuleEditor(["portfolio"]);
  const portfoliosQ = usePortfoliosList();

  if (editor.isLoading || portfoliosQ.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;
  if (portfoliosQ.error) return <ErrorState error={portfoliosQ.error} />;
  if (editor.channels.length === 0) {
    return <EmptyState>Create a channel first (Channels tab), or import your Discord setup.</EmptyState>;
  }

  const portfolios = [...(portfoliosQ.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(editor.channels.map((c) => [c.id, c]));
  const known = new Set(portfolios.map((p) => p.portfolioId));
  const orphaned = editor.rules.filter((r) => !known.has(r.value));

  const rulesFor = (portfolioId: string) => editor.rules.filter((r) => r.value === portfolioId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Portfolio channels</CardTitle>
        <CardDescription>
          Alerts on a portfolio&apos;s tickers are copied to the channels chosen here, on top of their economy
          route. Holdings are edited on the Portfolios page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {portfolios.length === 0 ? (
          <EmptyState>No portfolios yet. Create one on the Portfolios page.</EmptyState>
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
                {portfolios.map((p) => {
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
                })}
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
