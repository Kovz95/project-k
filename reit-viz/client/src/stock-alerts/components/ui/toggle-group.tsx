// viz's toggle group, with the data-slot the alert pages style through
// (`*:data-[slot=toggle-group-item]:…`).
import * as React from "react";
import { ToggleGroup, ToggleGroupItem as VizToggleGroupItem } from "@/components/ui/toggle-group";

const ToggleGroupItem = React.forwardRef<
  React.ElementRef<typeof VizToggleGroupItem>,
  React.ComponentPropsWithoutRef<typeof VizToggleGroupItem>
>((props, ref) => <VizToggleGroupItem ref={ref} data-slot="toggle-group-item" {...props} />);
ToggleGroupItem.displayName = "ToggleGroupItem";

export { ToggleGroup, ToggleGroupItem };
