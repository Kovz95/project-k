import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

// On/off is styled from `aria-checked`, NOT the root's `data-state`: most switches
// sit inside <Hinted> (a Radix TooltipTrigger asChild), which overwrites the
// root's data-state with the tooltip's own "closed"/"delayed-open" — the
// data-[state=checked] track colour then never applied and the switch rendered
// as a bare black knob on a transparent track. The Thumb keeps Radix's own
// data-state (the tooltip only touches the root), so it can use either.
//
//   on  → blue track, white knob on the right
//   off → grey outlined track, grey knob on the left
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50",
      "border-muted-foreground/45 bg-muted aria-checked:border-primary aria-checked:bg-primary",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none block h-5 w-5 rounded-full shadow-md ring-0 transition-[transform,background-color] translate-x-0 bg-muted-foreground data-[state=checked]:translate-x-5 data-[state=checked]:bg-white"
      )}
    />
  </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
