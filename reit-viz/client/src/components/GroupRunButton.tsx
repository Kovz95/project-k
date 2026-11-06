// The Run button for a group run. Group runs never start on a filter click: a
// 9,414-name job shouldn't follow from choosing Global.
import { Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedPickers";

/** Puts a whole group into a leg set in one click. */
export function AddGroupButton({ count, onAdd, testId }: { count: number; onAdd: () => void; testId: string }) {
  return (
    <Hinted id="shared-pair-combo-add-group">
      <Button size="sm" variant="outline" className="h-6 text-[10px] mt-1" onClick={onAdd} data-testid={testId}>
        Add all {count.toLocaleString()} in this group
      </Button>
    </Hinted>
  );
}

export function GroupRunButton({
  count,
  running,
  ran = false,
  onRun,
  onCancel,
  testId,
  noun = "names",
}: {
  count: number;
  running: boolean;
  /** The results on screen are from this exact scope, so there's nothing to run. */
  ran?: boolean;
  onRun: () => void;
  onCancel?: () => void;
  testId: string;
  noun?: string;
}) {
  if (ran && !running) return null;
  return (
    <Hinted id="shared-scope-run">
      <Button
        size="sm"
        className="h-6 text-[11px] gap-1"
        disabled={running ? !onCancel : count < 2}
        onClick={running ? onCancel : onRun}
        data-testid={testId}
      >
        {running ? (onCancel ? <><X className="w-3 h-3" /> Cancel</> : "Running…") : <><Play className="w-3 h-3" /> Run {count.toLocaleString()} {noun}</>}
      </Button>
    </Hinted>
  );
}
