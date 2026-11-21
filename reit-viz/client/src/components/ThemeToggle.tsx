// NavBar theme button (docs/light-mode-plan.md): cycles Dark → Light → System.
// The choice is per device (lib/theme), so it follows to other tabs and kiosk
// wall windows on this machine but never rides a workspace.

import { Monitor, Moon, Sun } from "lucide-react";
import { nextThemePref, useResolvedTheme, useThemePref, type ThemePref } from "@/lib/theme";

const LABEL: Record<ThemePref, string> = { dark: "Dark", light: "Light", system: "System" };

export default function ThemeToggle() {
  const [pref, setPref] = useThemePref();
  const resolved = useResolvedTheme();
  const next = nextThemePref(pref);
  const Icon = pref === "system" ? Monitor : pref === "light" ? Sun : Moon;
  const now = pref === "system" ? ` (follows your computer — ${resolved} now)` : "";
  return (
    <button
      type="button"
      onClick={() => setPref(next)}
      className="inline-flex items-center px-1.5 h-7 text-muted-foreground hover:text-foreground"
      title={`Theme: ${LABEL[pref]}${now}. Click for ${LABEL[next]}.`}
      aria-label={`Theme: ${LABEL[pref]}. Switch to ${LABEL[next]}`}
      data-testid="theme-toggle"
      data-theme-pref={pref}
    >
      <Icon className="w-3.5 h-3.5" />
    </button>
  );
}
