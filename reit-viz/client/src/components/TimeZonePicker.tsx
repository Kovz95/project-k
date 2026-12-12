// Which zone the app's times are shown in (docs/time-zone-plan.md §3, §12), and
// whether they read 12-hour or 24-hour (docs/clock-format-plan.md). The setting
// is the globe in the top bar; "Change" links beside some times open the same
// popover. The phone app has the phone's own rows, on its More page.
import { useId, useState } from "react";
import { Check, Globe } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AUTO_TIME_ZONE, deviceTimeZone, isClock, useClockPref, useTimeZone, useTimeZonePref, type Clock } from "@/lib/timeZone";
import { cn } from "@/lib/utils";
import { formatClock, zoneCity, zoneLabel, zoneName } from "@/lib/timeFormat";
import { allZones, COMMON_ZONES, searchZones } from "@/lib/timeZoneList";

const NOTE = "Every time in the app is shown in this zone and clock, on all your devices. Daily, weekly and monthly bars keep their dates, and jobs still run when each exchange closes.";

const CLOCKS: { value: Clock; label: string; example: string }[] = [
  { value: "12h", label: "12-hour", example: "9:40 PM" },
  { value: "24h", label: "24-hour", example: "21:40" },
];

/** 12-hour or 24-hour, for every device. */
function ClockSwitch({ large = false }: { large?: boolean }) {
  const [clock, setClock] = useClockPref();
  return (
    <ToggleGroup
      type="single"
      value={clock}
      // A second press on the chosen one would clear it: keep it.
      onValueChange={(v) => isClock(v) && setClock(v)}
      aria-label="Clock"
      className={cn("w-full gap-0 rounded-md border border-border p-0.5", large && "p-1")}
      data-testid="clock-switch"
      data-clock={clock}
    >
      {CLOCKS.map((c) => (
        <ToggleGroupItem
          key={c.value}
          value={c.value}
          title={`${c.label}: ${c.example}`}
          className={cn("flex-1 rounded-sm text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground", large ? "h-10 text-base" : "h-7 px-2")}
          data-testid={`clock-${c.value}`}
        >
          {c.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ZoneList({ onPicked }: { onPicked: () => void }) {
  const [pref, setPref] = useTimeZonePref();
  const [clock] = useClockPref();
  const [query, setQuery] = useState("");
  const now = new Date();
  const device = deviceTimeZone();
  const zones = searchZones(query);
  const pick = (p: string) => {
    setPref(p);
    onPicked();
  };
  const check = (on: boolean) => <Check className={cn("h-3.5 w-3.5", on ? "opacity-100" : "opacity-0")} />;
  return (
    <Command shouldFilter={false} data-testid="time-zone-list">
      <div className="border-b border-border p-2">
        <ClockSwitch />
      </div>
      <CommandInput placeholder="Search a city…" value={query} onValueChange={setQuery} />
      <CommandList>
        {zones.length === 0 && <CommandEmpty>No time zone matches.</CommandEmpty>}
        {!query.trim() && (
          <CommandGroup>
            <CommandItem value={AUTO_TIME_ZONE} onSelect={() => pick(AUTO_TIME_ZONE)} data-testid="time-zone-auto">
              {check(pref === AUTO_TIME_ZONE)}
              <span className="flex-1">
                Automatic
                <span className="block text-xs text-muted-foreground">Follows each device: {zoneCity(device)} on this one</span>
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">{formatClock(now, { zone: device, clock })}</span>
            </CommandItem>
          </CommandGroup>
        )}
        {zones.length > 0 && (
          <CommandGroup heading={query.trim() ? undefined : "Always use"}>
            {zones.map((z) => (
              <CommandItem key={z} value={z} onSelect={() => pick(z)} data-testid={`time-zone-${z}`}>
                {check(pref === z)}
                <span className="flex-1 truncate" title={z}>
                  {zoneCity(z)}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatClock(now, { zone: z, clock })}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <p className="border-t border-border px-3 py-2 text-[11px] leading-snug text-muted-foreground">{NOTE}</p>
    </Command>
  );
}

export function TimeZonePicker({ variant }: { variant: "nav" | "link" }) {
  const tz = useTimeZone();
  const [pref] = useTimeZonePref();
  const [clock] = useClockPref();
  const [open, setOpen] = useState(false);
  const name = zoneName(tz);
  const hours = clock === "24h" ? "24-hour" : "12-hour";
  const title = `Times are shown in ${name}${pref === AUTO_TIME_ZONE ? ", this device's time zone" : ""}, ${hours}. Click to change.`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {variant === "nav" ? (
          <button
            type="button"
            title={title}
            aria-label={`Time zone and clock: ${name}, ${hours}. Change`}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap px-1.5 text-xs text-muted-foreground hover:text-foreground"
            data-testid="time-zone-nav"
            data-time-zone={tz}
            data-clock={clock}
          >
            <Globe className="h-3.5 w-3.5 flex-shrink-0" />
            {zoneLabel(tz)}
          </button>
        ) : (
          <button type="button" title={title} className="text-xs text-primary hover:underline" data-testid="time-zone-change" data-time-zone={tz}>
            Change
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent side="bottom" align={variant === "nav" ? "end" : "start"} className="w-72 p-0">
        <ZoneList onPicked={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Under viz's 1H buttons (Charts, Pair Math): which zone the hourly chart's times are in. */
export function HourlyTimeZone() {
  const tz = useTimeZone();
  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="chart-time-zone">
      <span className="min-w-0 truncate">Times: {zoneName(tz)}</span>
      <TimeZonePicker variant="link" />
    </div>
  );
}

/** The phone app's More page: the clock, for every device. */
export function PhoneClockRow() {
  const [clock] = useClockPref();
  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-card p-4" data-testid="phone-clock" data-clock={clock}>
      <p className="text-sm font-medium">Clock</p>
      <ClockSwitch large />
      <p className="text-xs text-muted-foreground">Every time in the app, and in job notifications, on all your devices.</p>
    </div>
  );
}

/** The phone app's More page: a row that opens the phone's own list. */
export function PhoneTimeZoneRow() {
  const [pref, setPref] = useTimeZonePref();
  const tz = useTimeZone();
  const id = useId();
  const device = deviceTimeZone();
  const zones = allZones();
  const common: readonly string[] = COMMON_ZONES;
  const rest = zones.filter((z) => !common.includes(z)).sort((a, b) => zoneCity(a).localeCompare(zoneCity(b)));
  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-card p-4" data-testid="phone-time-zone" data-time-zone={tz}>
      <label htmlFor={id} className="block text-sm font-medium">
        Time zone
      </label>
      {/* 16 px text: iOS zooms the page into a smaller field. */}
      <select
        id={id}
        value={pref === AUTO_TIME_ZONE || zones.includes(pref) ? pref : AUTO_TIME_ZONE}
        onChange={(e) => setPref(e.target.value)}
        className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
      >
        <option value={AUTO_TIME_ZONE}>Automatic: {zoneName(device)}</option>
        <optgroup label="Always use">
          {common.map((z) => (
            <option key={z} value={z}>
              {zoneCity(z)}
            </option>
          ))}
        </optgroup>
        <optgroup label="More">
          {rest.map((z) => (
            <option key={z} value={z}>
              {zoneCity(z)}
            </option>
          ))}
        </optgroup>
      </select>
      <p className="text-xs text-muted-foreground">{NOTE}</p>
    </div>
  );
}
