// Ported from stockalert/apps/ui/web/components/inbox/channel-color.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { cn } from "@/lib/utils";

/**
 * Channel accent colors. The server accepts any palette name or hex color;
 * the UI offers these. Class names are spelled out in full so Tailwind
 * generates them.
 */
export const CHANNEL_COLORS: { value: string; label: string; dot: string }[] = [
  { value: "", label: "None", dot: "bg-muted-foreground/40" },
  { value: "slate", label: "Slate", dot: "bg-slate-500" },
  { value: "red", label: "Red", dot: "bg-red-500" },
  { value: "orange", label: "Orange", dot: "bg-orange-500" },
  { value: "amber", label: "Amber", dot: "bg-amber-500" },
  { value: "green", label: "Green", dot: "bg-green-500" },
  { value: "emerald", label: "Emerald", dot: "bg-emerald-500" },
  { value: "teal", label: "Teal", dot: "bg-teal-500" },
  { value: "sky", label: "Sky", dot: "bg-sky-500" },
  { value: "blue", label: "Blue", dot: "bg-blue-500" },
  { value: "violet", label: "Violet", dot: "bg-violet-500" },
  { value: "pink", label: "Pink", dot: "bg-pink-500" },
];

/** A channel color as a background: a palette class, or an inline hex. */
export function channelColorFill(color: string): { className: string; style?: React.CSSProperties } {
  const known = CHANNEL_COLORS.find((c) => c.value === color);
  if (known) return { className: known.dot };
  if (/^#[0-9a-fA-F]{3,6}$/.test(color)) return { className: "", style: { backgroundColor: color } };
  return { className: CHANNEL_COLORS[0].dot };
}

export function ChannelDot({ color, className }: { color: string; className?: string }) {
  const fill = channelColorFill(color);
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-full", fill.className, className)}
      style={fill.style}
    />
  );
}

export function ColorPicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (color: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Channel color">
      {CHANNEL_COLORS.map((c) => (
        <button
          key={c.value || "none"}
          type="button"
          role="radio"
          aria-checked={value === c.value}
          title={c.label}
          disabled={disabled}
          onClick={() => onChange(c.value)}
          className={cn(
            "flex size-6 items-center justify-center rounded-md border border-border",
            value === c.value ? "ring-2 ring-ring ring-offset-1 ring-offset-background" : "hover:bg-muted"
          )}
        >
          <ChannelDot color={c.value} className="size-3" />
        </button>
      ))}
    </div>
  );
}
