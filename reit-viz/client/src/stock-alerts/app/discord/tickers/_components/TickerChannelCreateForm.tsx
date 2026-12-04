// Ported from stockalert/apps/ui/web/app/discord/tickers/_components/TickerChannelCreateForm.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/stock-alerts/components/ui/card";
import { Separator } from "@/stock-alerts/components/ui/separator";
import { useCreateTickerDiscordChannel } from "@/stock-alerts/lib/hooks/useDiscordTickers";
import { TickerMultiSelect } from "@/stock-alerts/components/channel-rules/TickerMultiSelect";
import { PairMultiSelect } from "@/stock-alerts/components/channel-rules/PairMultiSelect";
import { TimeframeCheckboxes, TIMEFRAME_OPTIONS } from "@/stock-alerts/components/channel-rules/TimeframeCheckboxes";

export function TickerChannelCreateForm() {
  const [name, setName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [description, setDescription] = useState("");
  const [tickers, setTickers] = useState<string[]>([]);
  const [pairs, setPairs] = useState<string[]>([]);
  const [timeframes, setTimeframes] = useState<string[]>([...TIMEFRAME_OPTIONS]);
  const [enabled, setEnabled] = useState(true);

  const createMutation = useCreateTickerDiscordChannel();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Channel name is required.");
      return;
    }
    if (tickers.length === 0 && pairs.length === 0) {
      toast.error("Add at least one ticker or pair.");
      return;
    }
    if (timeframes.length === 0) {
      toast.error("Select at least one timeframe.");
      return;
    }

    const result = await createMutation.mutateAsync({
      name: name.trim(),
      webhookUrl,
      description,
      tickers,
      enabled,
      timeframes,
      pairs,
    });

    if (result.success) {
      toast.success(`Ticker channel "${name.trim()}" created.`);
      setName("");
      setWebhookUrl("");
      setDescription("");
      setTickers([]);
      setPairs([]);
      setTimeframes([...TIMEFRAME_OPTIONS]);
      setEnabled(true);
    } else {
      toast.error(result.errorMessage ?? "Failed to create ticker channel.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create ticker channel</CardTitle>
        <CardDescription>
          Route every alert for one or more specific companies to a dedicated
          Discord webhook — on top of their industry, portfolio, and condition
          channels.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="tc-name">Name</Label>
            <Input
              id="tc-name"
              placeholder="e.g. Apple, or Mega Caps"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tc-webhook">Webhook URL</Label>
            <Input
              id="tc-webhook"
              type="password"
              placeholder="https://discord.com/api/webhooks/..."
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tc-description">Description</Label>
            <Textarea
              id="tc-description"
              placeholder="Optional description for this channel"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
            />
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>Tickers</Label>
            <TickerMultiSelect value={tickers} onChange={setTickers} />
          </div>

          <div className="space-y-2">
            <Label>Pairs (optional)</Label>
            <p className="text-xs text-muted-foreground">
              Route ratio alerts on a pair here. Matching ignores order
              (AAPL/MSFT = MSFT/AAPL).
            </p>
            <PairMultiSelect value={pairs} onChange={setPairs} />
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>Timeframes</Label>
            <p className="text-xs text-muted-foreground">
              Only alerts on the selected timeframes route to this channel.
            </p>
            <TimeframeCheckboxes
              value={timeframes}
              onChange={setTimeframes}
              idPrefix="tc-create"
            />
          </div>

          <Separator />

          <div className="flex items-center gap-3">
            <Checkbox
              id="tc-enabled"
              checked={enabled}
              onCheckedChange={(v) => setEnabled(Boolean(v))}
            />
            <Label htmlFor="tc-enabled">Enabled</Label>
          </div>

          <Button
            type="submit"
            disabled={createMutation.isPending}
            className="w-full"
          >
            {createMutation.isPending ? "Creating…" : "Create channel"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
