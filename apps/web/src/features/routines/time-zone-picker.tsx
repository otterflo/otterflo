import { useMemo, useState } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { GlobeIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { findZones, localTimeZone, timeZones, zoneCity, zoneOffsetLabel } from "./cron";

/** More than anybody reads: typing finds the others. */
const SHOWN = 200;

/** Where a clock is: every time zone by its city, with a field to find one. */
export function TimeZonePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Before any words: the one it has, then the reader's own.
  const zones = useMemo(() => [...new Set([value, localTimeZone(), ...timeZones()])], [value]);
  const found = useMemo(() => findZones(zones, query).slice(0, SHOWN), [zones, query]);
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger
        render={
          <ChoiceButton icon={GlobeIcon} aria-label={`Time zone: ${zoneCity(value)}`}>
            {zoneCity(value)} <span className="font-normal text-muted-foreground">{zoneOffsetLabel(value)}</span>
          </ChoiceButton>
        }
      />
      <PopoverContent align="start" className="w-72 overflow-hidden p-0">
        <PopoverTitle className="sr-only">Time zone</PopoverTitle>
        <Command resetKey={query} className="flex max-h-80 flex-col">
          <CommandInput autoFocus aria-label="Find a time zone" placeholder="London, New York, UTC" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label="Time zones">
            {found.length ? null : <CommandEmpty>No time zone by that name</CommandEmpty>}
            {found.map((zone) => (
              <CommandItem
                key={zone}
                value={zone}
                icon={zone === value ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Chosen" /> : <span />}
                meta={zoneOffsetLabel(zone)}
                onSelect={() => {
                  onChange(zone);
                  toggle(false);
                }}
              >
                {zoneCity(zone)} <span className="text-muted-foreground">{zone.includes("/") ? zone.split("/")[0]!.replace(/_/g, " ") : null}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
