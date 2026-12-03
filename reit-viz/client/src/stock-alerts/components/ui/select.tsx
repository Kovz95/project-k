// viz's select, plus what the alert pages use from the newer shadcn one: a
// `size` on the trigger and data-slot attributes they style through.
import * as React from "react";
import * as Viz from "@/components/ui/select";
import { cn } from "@/lib/utils";

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
} from "@/components/ui/select";

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof Viz.SelectTrigger>,
  React.ComponentPropsWithoutRef<typeof Viz.SelectTrigger> & { size?: "sm" | "default" }
>(({ size = "default", className, ...props }, ref) => (
  <Viz.SelectTrigger
    ref={ref}
    data-slot="select-trigger"
    data-size={size}
    className={cn(size === "sm" && "h-8 min-h-8 py-1 text-xs", className)}
    {...props}
  />
));
SelectTrigger.displayName = "SelectTrigger";

const SelectValue = React.forwardRef<
  React.ElementRef<typeof Viz.SelectValue>,
  React.ComponentPropsWithoutRef<typeof Viz.SelectValue>
>((props, ref) => <Viz.SelectValue ref={ref} data-slot="select-value" {...props} />);
SelectValue.displayName = "SelectValue";

export { SelectTrigger, SelectValue };
