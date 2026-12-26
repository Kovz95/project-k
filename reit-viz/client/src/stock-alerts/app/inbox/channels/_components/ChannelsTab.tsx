// Ported from stockalert/apps/ui/web/app/inbox/channels/_components/ChannelsTab.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { toast } from "sonner";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BellIcon, BellOffIcon, GripVerticalIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/stock-alerts/components/ui/card";
import { Checkbox } from "@/stock-alerts/components/ui/checkbox";
import { Input } from "@/stock-alerts/components/ui/input";
import { Label } from "@/stock-alerts/components/ui/label";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/stock-alerts/components/ui/tooltip";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/stock-alerts/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  useCreateInboxChannel,
  useDeleteInboxChannel,
  useInboxChannels,
  useReorderInboxChannels,
  useUpdateInboxChannel,
} from "@/stock-alerts/lib/hooks/useInbox";
import type { InboxChannelData } from "@/stock-alerts/actions/inbox-actions";
import { channelPlacements } from "@/stock-alerts/app/inbox/channels/_components/channelText";
import { ChannelDot, ColorPicker, EmptyState, ErrorState, groupChannels } from "@/stock-alerts/app/inbox/channels/_components/channel-ui";

const CATEGORY_LIST_ID = "inbox-channel-categories";

export function ChannelsTab() {
  const { data, isLoading, error } = useInboxChannels();
  const channels = data?.channels ?? [];
  const categories = [...new Set(channels.map((c) => c.category).filter(Boolean))].sort();

  return (
    <div className="space-y-6">
      <datalist id={CATEGORY_LIST_ID}>
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <CreateChannelCard />

      {isLoading && (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}
      {error && <ErrorState error={error} />}
      {!isLoading && !error && channels.length === 0 && (
        <EmptyState>
          No channels yet. Create one above, or use the Import tab to copy your Discord setup.
        </EmptyState>
      )}
      {channels.length > 0 &&
        groupChannels(channels).map((g) => <CategoryGroup key={g.category || "__uncat"} label={g.label} category={g.category} channels={g.channels} />)}
    </div>
  );
}

function CreateChannelCard() {
  const create = useCreateInboxChannel();
  const [name, setName] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [color, setColor] = React.useState("");
  const [description, setDescription] = React.useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const res = await create.mutateAsync({ name, category, color, description });
    if (res.ok) {
      toast.success(`Channel "${res.data.name}" created. Point a route or rule at it to start receiving alerts.`);
      setName("");
      setDescription("");
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">New channel</CardTitle>
        <CardDescription>
          A channel receives nothing until the Routing tab or a rule (Conditions, Tickers &amp; Pairs,
          Portfolios) points at it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="new-channel-name">Name</Label>
            <Input id="new-channel-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. technology" maxLength={80} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-channel-category">Category</Label>
            <Input
              id="new-channel-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Routed"
              list={CATEGORY_LIST_ID}
              maxLength={60}
            />
          </div>
          <Button type="submit" className="md:justify-self-start" disabled={!name.trim() || create.isPending}>
            <PlusIcon />
            {create.isPending ? "Creating…" : "Create"}
          </Button>
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="new-channel-desc">Description (optional)</Label>
            <Textarea id="new-channel-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={500} />
          </div>
          <div className="space-y-1.5">
            <Label>Color</Label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function CategoryGroup({ label, category, channels }: { label: string; category: string; channels: InboxChannelData[] }) {
  const reorder = useReorderInboxChannels();
  // While a reorder is saving, show the new order instead of the stale list.
  // It applies only to the server order it was made from, so it drops out by
  // itself once the refetch lands.
  const serverOrder = channels.map((c) => c.id).join(",");
  const [pending, setPending] = React.useState<{ base: string; ids: string[] } | null>(null);
  const ids = pending && pending.base === serverOrder ? pending.ids : channels.map((c) => c.id);

  const byId = new Map(channels.map((c) => [c.id, c]));
  const ordered = ids.map((id) => byId.get(id)).filter(Boolean) as InboxChannelData[];

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  async function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const current = ordered.map((c) => c.id);
    const next = arrayMove(current, current.indexOf(String(active.id)), current.indexOf(String(over.id)));
    setPending({ base: serverOrder, ids: next });
    const res = await reorder.mutateAsync(channelPlacements(next, category));
    if (!res.ok) {
      setPending(null);
      toast.error(res.error);
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</h3>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
        <SortableContext items={ordered.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {ordered.map((ch) => (
              <ChannelRow key={ch.id} channel={ch} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  );
}

function ChannelRow({ channel }: { channel: InboxChannelData }) {
  const update = useUpdateInboxChannel();
  const del = useDeleteInboxChannel();
  const [editing, setEditing] = React.useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: channel.id });

  async function patch(p: { enabled?: boolean; muted?: boolean }) {
    const res = await update.mutateAsync({ id: channel.id, patch: p });
    if (!res.ok) toast.error(res.error);
  }

  async function remove() {
    const res = await del.mutateAsync(channel.id);
    if (res.ok) toast.success(`Channel "${channel.name}" deleted.`);
    else toast.error(res.error);
  }

  const receives = channel.routeCount + channel.ruleCount > 0;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex flex-wrap items-center gap-3 bg-card px-3 py-2.5", isDragging && "relative z-10 shadow-md")}
    >
      <button
        type="button"
        className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
        aria-label={`Drag to reorder ${channel.name}`}
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-4" />
      </button>
      <ChannelDot color={channel.color} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("font-medium", !channel.enabled && "text-muted-foreground line-through")}>{channel.name}</span>
          {channel.routeCount > 0 && (
            <Badge variant="secondary">
              {channel.routeCount} route{channel.routeCount === 1 ? "" : "s"}
            </Badge>
          )}
          {channel.ruleCount > 0 && (
            <Badge variant="secondary">
              {channel.ruleCount} rule{channel.ruleCount === 1 ? "" : "s"}
            </Badge>
          )}
          {!receives && <Badge variant="outline">receives nothing yet</Badge>}
        </div>
        {channel.description && <p className="truncate text-xs text-muted-foreground">{channel.description}</p>}
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id={`enabled-${channel.id}`}
          checked={channel.enabled}
          onCheckedChange={(v) => patch({ enabled: Boolean(v) })}
          disabled={update.isPending}
        />
        <Label htmlFor={`enabled-${channel.id}`} className="cursor-pointer text-xs">
          Enabled
        </Label>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={channel.muted ? "Unmute" : "Mute"}
            onClick={() => patch({ muted: !channel.muted })}
            disabled={update.isPending}
          >
            {channel.muted ? <BellOffIcon /> : <BellIcon />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{channel.muted ? "Muted: alerts arrive and count, without a pop-up or sound" : "Mute"}</TooltipContent>
      </Tooltip>
      <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEditing(true)}>
        <PencilIcon />
      </Button>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="Delete" disabled={del.isPending}>
            <Trash2Icon />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{channel.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Its routes and rules go with it, and its alerts leave this channel (they stay in All alerts).
              This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {editing && <EditChannelDialog channel={channel} onClose={() => setEditing(false)} />}
    </li>
  );
}

function EditChannelDialog({ channel, onClose }: { channel: InboxChannelData; onClose: () => void }) {
  const update = useUpdateInboxChannel();
  const [name, setName] = React.useState(channel.name);
  const [category, setCategory] = React.useState(channel.category);
  const [color, setColor] = React.useState(channel.color);
  const [description, setDescription] = React.useState(channel.description);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const p: Record<string, string> = {};
    if (name.trim() !== channel.name) p.name = name;
    if (category.trim() !== channel.category) p.category = category;
    if (color !== channel.color) p.color = color;
    if (description.trim() !== channel.description) p.description = description;
    if (Object.keys(p).length === 0) return onClose();
    const res = await update.mutateAsync({ id: channel.id, patch: p });
    if (res.ok) {
      toast.success("Channel saved.");
      onClose();
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Edit channel</DialogTitle>
            <DialogDescription>Renaming keeps the channel&apos;s routes, rules and alerts.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="edit-channel-name">Name</Label>
            <Input id="edit-channel-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-channel-category">Category</Label>
            <Input id="edit-channel-category" value={category} onChange={(e) => setCategory(e.target.value)} list={CATEGORY_LIST_ID} maxLength={60} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-channel-desc">Description</Label>
            <Textarea id="edit-channel-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={500} />
          </div>
          <div className="space-y-1.5">
            <Label>Color</Label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || update.isPending}>
              {update.isPending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
