// The Run button for a group run. Group runs never start on a filter click: a
// 9,414-name job shouldn't follow from choosing Global.
import { Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedPickers";

export function GroupRunButton({
  count,
  running,
  onRun,
  onCancel,
  testId,
  noun = "names",
}: {
  count: number;
  running: boolean;
  onRun: () => void;
  onCancel?: () => void;
  testId: string;
  noun?: string;
}) {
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
