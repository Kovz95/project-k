// Ported from stockalert/apps/ui/web/app/portfolios/_components/PortfolioSettings.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import type { PortfolioView as Portfolio } from "@/stock-alerts/actions/portfolio-actions";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/stock-alerts/components/ui/alert-dialog";
import {
  useUpdatePortfolio,
  useDeletePortfolio,
  useSendPortfolioWebhookTest,
} from "@/stock-alerts/lib/hooks/usePortfolios";
import { isLikelyDiscordWebhook } from "@/stock-alerts/lib/discord-webhook";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";

type PortfolioSettingsProps = {
  portfolio: Portfolio;
  onDeleted?: () => void;
};

export function PortfolioSettings({ portfolio, onDeleted }: PortfolioSettingsProps) {
  const [name, setName] = React.useState(portfolio.name);
  // The stored webhook never reaches the browser (portfolioView): `webhook` is a new one typed here, empty keeps the
  // stored one, and `clearWebhook` removes it.
  const [webhook, setWebhook] = React.useState("");
  const [clearWebhook, setClearWebhook] = React.useState(false);
  const [enabled, setEnabled] = React.useState(portfolio.enabled);

  const updateMutation = useUpdatePortfolio();
  const deleteMutation = useDeletePortfolio();
  const testMutation = useSendPortfolioWebhookTest();

  const webhookValid = isLikelyDiscordWebhook(webhook);
  const typedWebhook = webhook.trim();
  const willHaveWebhook = typedWebhook !== "" || (portfolio.webhookSet && !clearWebhook);

  const handleTestWebhook = async () => {
    const res = await testMutation.mutateAsync(
      typedWebhook ? { webhookUrl: typedWebhook } : { portfolioId: portfolio.portfolioId },
    );
    if (res.ok) toast.success("Test message sent — check the Discord channel.");
    else toast.error(res.error ?? "Failed to send test message.");
  };

  // Sync local state when portfolio prop changes
  React.useEffect(() => {
    setName(portfolio.name);
    setWebhook("");
    setClearWebhook(false);
    setEnabled(portfolio.enabled);
  }, [portfolio.portfolioId, portfolio.name, portfolio.webhookSet, portfolio.enabled]);

  const isDirty =
    name !== portfolio.name ||
    typedWebhook !== "" ||
    clearWebhook ||
    enabled !== portfolio.enabled;

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync({
        portfolioId: portfolio.portfolioId,
        name: name.trim(),
        ...(typedWebhook ? { discordWebhook: typedWebhook } : {}),
        ...(clearWebhook && !typedWebhook ? { clearWebhook: true } : {}),
        enabled,
      });
      toast.success("Portfolio settings saved");
    } catch (err) {
      toast.error(`Failed to save: ${err}`);
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(portfolio.portfolioId);
      toast.success("Portfolio deleted");
      onDeleted?.();
    } catch (err) {
      toast.error(`Failed to delete: ${err}`);
    }
  };

  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle>Routing and portfolio settings</CardTitle>
        <CardDescription>
          Control naming, Discord destination, and whether this workspace is
          allowed to emit alerts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border bg-muted/20 p-3">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              Status
            </p>
            <p className="mt-2 font-semibold">{enabled ? "Enabled" : "Disabled"}</p>
          </div>
          <div className="rounded-xl border bg-muted/20 p-3">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              Webhook
            </p>
            <p className="mt-2 font-semibold">
              {willHaveWebhook ? "Configured" : "Missing"}
            </p>
          </div>
          <div className="rounded-xl border bg-muted/20 p-3">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              Holdings
            </p>
            <p className="mt-2 font-semibold">{portfolio.tickers.length} tracked</p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="edit-name" className="text-xs">Portfolio name</Label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="edit-webhook" className="text-xs">
              Discord webhook URL
            </Label>
            <Input
              id="edit-webhook"
              type="url"
              value={webhook}
              onChange={(e) => setWebhook(e.target.value)}
              placeholder={
                portfolio.webhookSet
                  ? "A webhook is set (hidden). Paste a new one to replace it."
                  : "https://discord.com/api/webhooks/..."
              }
              aria-invalid={!webhookValid}
            />
            {portfolio.webhookSet && !typedWebhook ? (
              <div className="flex items-center gap-2 pt-1">
                <Checkbox
                  id="edit-clear-webhook"
                  checked={clearWebhook}
                  onCheckedChange={(checked) => setClearWebhook(checked === true)}
                />
                <Label htmlFor="edit-clear-webhook" className="text-xs">
                  Remove the webhook
                </Label>
              </div>
            ) : null}
            {webhookValid ? (
              <p className="text-muted-foreground">
                Portfolio alerts route here. Leave blank only if this workspace
                should stay unassigned for now.
              </p>
            ) : (
              <p className="text-destructive text-xs">
                That doesn&apos;t look like a Discord webhook URL (expected
                https://discord.com/api/webhooks/…).
              </p>
            )}
            <div className="pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleTestWebhook}
                disabled={
                  !willHaveWebhook || !webhookValid || testMutation.isPending
                }
              >
                {testMutation.isPending ? "Sending…" : "Send test message"}
              </Button>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-lg border bg-muted/20 p-3">
            <Checkbox
              id="edit-enabled"
              checked={enabled}
              onCheckedChange={(checked) => setEnabled(checked === true)}
            />
            <Label htmlFor="edit-enabled" className="text-xs">
              Enable portfolio alerts
            </Label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={handleSave}
            disabled={
              !isDirty || !name.trim() || !webhookValid || updateMutation.isPending
            }
          >
            {updateMutation.isPending ? "Saving..." : "Save changes"}
          </Button>
          <span className="text-muted-foreground">
            {isDirty ? "Unsaved changes" : "All changes saved"}
          </span>
        </div>

        <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="font-medium text-destructive">Danger zone</p>
          <p className="mt-1 text-muted-foreground">
            Deleting a portfolio removes its stock associations and pair setup permanently.
          </p>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                className="mt-3"
                size="sm"
                variant="destructive"
                disabled={deleteMutation.isPending}
              >
                Delete portfolio
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete portfolio?</AlertDialogTitle>
                <AlertDialogDescription>
                  This will permanently delete &quot;{portfolio.name}&quot; and remove all
                  its stock associations. This action cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleDelete}>
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}
