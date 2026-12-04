// Ported from stockalert/apps/ui/web/app/discord/custom/_components/CustomChannelListCard.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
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
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/stock-alerts/components/ui/card";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Label } from "@/stock-alerts/components/ui/label";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Separator } from "@/stock-alerts/components/ui/separator";
import {
  useDeleteCustomDiscordChannel,
  useSendCustomDiscordChannelTestMessage,
  useUpdateCustomDiscordChannel,
} from "@/stock-alerts/lib/hooks/useDiscordCustom";
import type { CustomDiscordChannel } from "@/stock-alerts/actions/discord-custom-actions";

interface Props {
  channel: CustomDiscordChannel;
}

export function CustomChannelListCard({ channel }: Props) {
  const updateMutation = useUpdateCustomDiscordChannel();
  const deleteMutation = useDeleteCustomDiscordChannel();
  const testMutation = useSendCustomDiscordChannelTestMessage();

  async function handleToggleEnabled(checked: boolean) {
    const result = await updateMutation.mutateAsync({
      name: channel.name,
      patch: { enabled: checked },
    });
    if (!result.success) {
      toast.error(result.errorMessage ?? "Failed to update channel.");
    }
  }

  async function handleTest() {
    const result = await testMutation.mutateAsync(channel.name);
    if (result.success) {
      toast.success(`Test message sent to "${channel.name}".`);
    } else {
      toast.error(result.errorMessage ?? "Test message failed.");
    }
  }

  async function handleDelete() {
    const result = await deleteMutation.mutateAsync(channel.name);
    if (result.success) {
      toast.success(`Channel "${channel.name}" deleted.`);
    } else {
      toast.error(result.errorMessage ?? "Failed to delete channel.");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-base">{channel.name}</CardTitle>
            <p className="text-sm text-muted-foreground">{channel.channelName}</p>
          </div>
          <Badge variant={channel.enabled ? "default" : "secondary"}>
            {channel.enabled ? "Enabled" : "Disabled"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {channel.description && (
          <p className="text-sm text-muted-foreground">{channel.description}</p>
        )}

        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            Condition
          </p>
          <code className="block rounded bg-muted px-2.5 py-1.5 text-xs font-mono break-all">
            {channel.condition}
          </code>
        </div>

        <Separator />

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id={`enable-${channel.name}`}
              checked={channel.enabled}
              onCheckedChange={handleToggleEnabled}
              disabled={updateMutation.isPending}
            />
            <Label htmlFor={`enable-${channel.name}`} className="cursor-pointer">
              {channel.enabled ? "Enabled" : "Disabled"}
            </Label>
          </div>

          <div className="ml-auto flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleTest}
              disabled={testMutation.isPending}
            >
              {testMutation.isPending ? "Testing…" : "Test"}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending ? "Deleting…" : "Delete"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete &quot;{channel.name}&quot;?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes the custom channel{" "}
                    <strong>{channel.name}</strong> and its routing configuration.
                    This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleteMutation.isPending}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleDelete}
                    disabled={deleteMutation.isPending}
                  >
                    {deleteMutation.isPending ? "Deleting…" : "Delete"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
