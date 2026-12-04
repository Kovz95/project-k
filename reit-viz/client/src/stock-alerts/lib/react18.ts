// React 19 → 18 for the alert-app primitives copied into components/ui/
// (combobox, field, input-group, table). React 19 passes `ref` to a function
// component as an ordinary prop; React 18 drops it unless the component uses
// forwardRef. Each copied `function X({ ...props })` is wrapped with this, so a
// ref from Base UI's `render` or Radix's `asChild` comes back in as
// `props.ref` and lands on the element the component spreads its props onto.
import * as React from "react";

export function forwardRef19<P extends object>(Impl: (props: P) => React.ReactNode): React.FC<P> {
  // Impl runs as this component's render (one call per render, so its hooks
  // keep their order).
  const Forwarded = React.forwardRef<unknown, P>((props, ref) =>
    Impl((ref == null ? props : { ...props, ref }) as P) as React.ReactElement | null,
  );
  Forwarded.displayName = Impl.name.replace(/__impl$/, "");
  return Forwarded as unknown as React.FC<P>;
}
