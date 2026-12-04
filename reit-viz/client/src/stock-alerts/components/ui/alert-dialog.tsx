// The alert UI uses viz's alert-dialog, plus the alert app's `variant` / `size`
// on AlertDialogAction and AlertDialogCancel (e.g. a destructive confirm).
import * as React from "react";
import {
  AlertDialogAction as VizAction,
  AlertDialogCancel as VizCancel,
} from "@/components/ui/alert-dialog";
import { buttonVariants, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type Variant = Pick<ButtonProps, "variant" | "size">;

// Viz's versions apply the default (or outline) button style first; cn's
// tailwind-merge lets the requested variant's classes win.
const AlertDialogAction = React.forwardRef<
  React.ElementRef<typeof VizAction>,
  React.ComponentPropsWithoutRef<typeof VizAction> & Variant
>(({ variant = "default", size = "default", className, ...props }, ref) => (
  <VizAction ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
AlertDialogAction.displayName = "AlertDialogAction";

const AlertDialogCancel = React.forwardRef<
  React.ElementRef<typeof VizCancel>,
  React.ComponentPropsWithoutRef<typeof VizCancel> & Variant
>(({ variant = "outline", size = "default", className, ...props }, ref) => (
  <VizCancel ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
AlertDialogCancel.displayName = "AlertDialogCancel";

export { AlertDialogAction, AlertDialogCancel };
