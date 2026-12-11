// In-App Channels › Screens: which channels viz's nightly screens go to. They
// come with a channel of their own (stockalert migration 022), and one screen
// can be sent somewhere else.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { MoonStarIcon, PlusIcon } from "lucide-react";
import Link from "@/stock-alerts/lib/nav";
import { listAlerts } from "@/lib/alerts";
import { screenKindLabel } from "@shared/alerts";
import { Button } from "@/stock-alerts/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Label } from "@/stock-alerts/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { useCreateInboxChannel, useSetChannelRules } from "@/stock-alerts/lib/hooks/useInbox";
import type { ChannelRuleData } from "@/stock-alerts/actions/inbox-actions";
import { ChannelSelect, ErrorState } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";
import { RulesByChannel, useRuleEditor } from "@/stock-alerts/app/inbox/channels/_components/rules-shared";

/** Radix Select can't hold an empty value. */
const EVERY = "every";

export function ScreensTab() {
  const editor = useRuleEditor(["screen"]);
  const createChannel = useCreateInboxChannel();
  const setRules = useSetChannelRules();
  const screensQ = useQuery({ queryKey: ["viz", "nightly-screens"], queryFn: listAlerts, staleTime: 30_000 });
  const screens = screensQ.data?.alerts ?? [];
  const [channelId, setChannelId] = React.useState("");
  const [screen, setScreen] = React.useState(EVERY);

  if (editor.isLoading) return <Skeleton className="h-64 w-full" />;
  if (editor.error) return <ErrorState error={editor.error} />;
  const busy = editor.isSaving || createChannel.isPending || setRules.isPending;

  const nameOf = (value: string) => {
    if (!value) return "Every nightly screen";
    const s = screens.find((a) => String(a.id) === value);
    return s ? `${s.name} (${screenKindLabel(s.screenId)})` : screensQ.isSuccess ? "A screen that has been deleted" : `Screen ${value}`;
  };

  async function addRule() {
    const ok = await editor.add(channelId, [{ kind: "screen", value: screen === EVERY ? "" : screen, timeframes: [] }], "Nightly screens will go to this channel.");
    if (ok) setChannelId("");
  }

  async function quickCreate() {
    const created = await createChannel.mutateAsync({ name: "Screens", description: "What your nightly screens newly found, one card per screen.", color: "violet" });
    if (!created.ok) {
      toast.error(created.error);
      return;
    }
    const res = await setRules.mutateAsync({ channelId: created.data.id, rules: [{ kind: "screen", value: "", timeframes: [] }], replaceKinds: ["screen"] });
    if (res.ok) toast.success("Created the Screens channel.");
    else toast.error(res.error);
  }

  return (
    <div className="space-y-6" data-testid="inbox-screens-tab">
      {editor.rules.length === 0 && !editor.channels.some((c) => c.name.toLowerCase() === "screens") && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MoonStarIcon className="size-4" />
              Quick start
            </CardTitle>
            <CardDescription>Create a channel named Screens that gets every nightly screen.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={quickCreate} disabled={busy}>
              <PlusIcon />
              Create a Screens channel
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Send nightly screens to a channel</CardTitle>
          <CardDescription>
            The screens you saved with &ldquo;Alert me&rdquo; in Research and Setups (listed on{" "}
            <Link href="/alerts/screens" className="underline hover:text-foreground">
              Nightly Screens
            </Link>
            ). Each posts one card a night, when it finds something new. They are always under All alerts, never in
            Discord. Mute the channel (Channels tab) to keep them without a pop-up or a phone notification.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {editor.channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">Create a channel first (Channels tab, or the quick start above).</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-4">
                <div className="w-full max-w-sm space-y-1.5">
                  <Label>Channel</Label>
                  <ChannelSelect channels={editor.channels} value={channelId} onChange={setChannelId} />
                </div>
                <div className="w-full max-w-sm space-y-1.5">
                  <Label htmlFor="inbox-screen-which">Screen</Label>
                  <Select value={screen} onValueChange={setScreen}>
                    <SelectTrigger id="inbox-screen-which" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={EVERY}>Every nightly screen</SelectItem>
                      {screens.map((a) => (
                        <SelectItem key={a.id} value={String(a.id)}>
                          {a.name} ({screenKindLabel(a.screenId)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button onClick={addRule} disabled={!channelId || busy}>
                <PlusIcon />
                {editor.isSaving ? "Saving…" : "Add rule"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Rules</h3>
        <RulesByChannel
          channels={editor.channels}
          rules={editor.rules}
          renderValue={(r: ChannelRuleData) => <span className="font-medium">{nameOf(r.value)}</span>}
          onRemove={(r) => editor.remove(r)}
          disabled={busy}
          empty="No rules yet: nightly screens show only under All alerts."
        />
      </section>
    </div>
  );
}
