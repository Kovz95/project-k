// viz's button, plus the sizes the alert app's newer shadcn button has
// (xs, icon-xs, icon-sm, icon-lg).
import * as React from "react";
import { Button as VizButton, buttonVariants, type ButtonProps as VizButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const EXTRA_SIZES = {
  xs: "min-h-6 h-6 gap-1 rounded-md px-2 text-xs",
  "icon-xs": "min-h-6 h-6 w-6 rounded-md p-0",
  "icon-sm": "min-h-8 h-8 w-8 p-0",
  "icon-lg": "min-h-10 h-10 w-10 p-0",
} as const;

type ExtraSize = keyof typeof EXTRA_SIZES;

export type ButtonProps = Omit<VizButtonProps, "size"> & { size?: VizButtonProps["size"] | ExtraSize };

const isExtra = (s: unknown): s is ExtraSize => typeof s === "string" && s in EXTRA_SIZES;

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ size, className, ...props }, ref) =>
  isExtra(size) ? (
    <VizButton ref={ref} size="icon" className={cn(EXTRA_SIZES[size], className)} {...props} />
  ) : (
    <VizButton ref={ref} size={size} className={className} {...props} />
  ),
);
Button.displayName = "Button";

export { Button, buttonVariants };
