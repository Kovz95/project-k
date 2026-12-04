// viz's dialog, without its fit-to-window attribute. viz's global CSS caps any
// `[data-fit-dialog]` at `calc(100vw - 2rem) !important`, which also overrides
// the width a call site asks for (`sm:max-w-md`, the scanner chart's 1100px),
// so every alert dialog opened nearly full-width. The base classes already
// keep it inside the window (`w-[calc(100%-2rem)]`, `max-h-[calc(100dvh-2rem)]`).
import * as React from "react";
import { DialogContent as VizDialogContent } from "@/components/ui/dialog";

export {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const DialogContent = React.forwardRef<
  React.ElementRef<typeof VizDialogContent>,
  React.ComponentPropsWithoutRef<typeof VizDialogContent>
>((props, ref) => <VizDialogContent ref={ref} {...props} {...{ "data-fit-dialog": undefined }} />);
DialogContent.displayName = "DialogContent";

export { DialogContent };
