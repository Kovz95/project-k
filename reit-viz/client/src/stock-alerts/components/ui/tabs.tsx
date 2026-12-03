// The alert UI uses viz's tabs, with the alert app's TabsList width: w-fit, as
// wide as its tabs (In-App Channels adds `flex`, which stretched viz's).
import * as React from "react";
import { Tabs, TabsContent, TabsList as VizTabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const TabsList = React.forwardRef<
  React.ElementRef<typeof VizTabsList>,
  React.ComponentPropsWithoutRef<typeof VizTabsList>
>(({ className, ...props }, ref) => <VizTabsList ref={ref} className={cn("w-fit", className)} {...props} />);
TabsList.displayName = "TabsList";

export { Tabs, TabsContent, TabsList, TabsTrigger };
