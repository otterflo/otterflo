import { useState, type RefObject } from "react";
import { OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, CloudIcon, HugeiconsIcon, LaptopIcon, ServerStack01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Where } from "@/features/runners/types";
import { RunsOnMenuGroup, showsRunsOn } from "@/features/runners/runs-on";
import { showsWhere, WhereMenuGroup } from "@/features/runners/where-picker";
import type { WhereOption } from "@/features/runners/where";
import { AUTO_WHERE, placeName, showsPlaces, type PlacePick } from "@/features/run-locations/choices";
import { PlaceMenuGroup } from "@/features/run-locations/place-picker";
import { stateTone } from "@/features/run-locations/words";
import type { PlaceKind } from "@/features/run-locations/types";

/** Where the message's run goes (W102): the places, the one picked, and how to change it. */
export interface WhereChoice {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
  /**
   * The run-locations places (contracts/run-locations.md, "The run picker"), which replace the
   * runners and Macs above when the server lists them: Automatic first, then each place.
   */
  places?: PlacePick | null;
}

/*
 * The composer's Where chip, above the message box beside Project: where the message's run goes,
 * by name, with a dot for its state (green ready or online, amber waiting, gray away or off). Its
 * menu is the run picker's group: the run-locations places (Automatic first), W119's "Runs on"
 * with the person's Macs alone, or W102's runners. Hidden while there is only one place.
 */

type Tone = "ok" | "wait" | "off";

/** What the chip shows: the menu it opens, the picked place's name, its kind and its state. */
export interface WhereShown {
  menu: "places" | "runs-on" | "where";
  name: string;
  kind: PlaceKind | "auto";
  tone: Tone | null;
}

/** What the chip shows for a choice; null when there's nothing to pick (it hides then). */
export function whereShown(where: WhereChoice | null | undefined): WhereShown | null {
  if (!where) return null;
  const places = where.places && showsPlaces(where.places.choices) ? where.places : null;
  if (places) {
    if (places.value === AUTO_WHERE) return { menu: "places", name: "Automatic", kind: "auto", tone: null };
    const place = places.choices.places.find((option) => option.where === places.value);
    return { menu: "places", name: placeName(places.choices, places.value), kind: place?.kind ?? "cloud", tone: place ? stateTone(place.state) : "ok" };
  }
  const runsOn = showsRunsOn(where.options);
  if (!runsOn && !showsWhere(where.options)) return null;
  const option = where.options.find((item) => item.where === where.value) ?? where.options[0];
  if (!option) return null;
  const tone: Tone = option.kind === "cloud" ? "ok" : option.presence === "online" && !option.reason ? "ok" : "off";
  return { menu: runsOn ? "runs-on" : "where", name: option.name, kind: option.kind, tone };
}

const KIND_ICONS: Record<PlaceKind, IconSvgElement> = {
  cloud: CloudIcon,
  machine: CloudIcon,
  mac: LaptopIcon,
  server: ServerStack01Icon,
  runner: ServerStack01Icon,
};

const TONE_WORDS: Record<Tone, string> = { ok: "ready", wait: "waiting", off: "away" };

export function WhereChip({
  where,
  open,
  onOpenChange,
  disabled,
  returnFocus,
}: {
  where: WhereChoice | null | undefined;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  /** The message field, which takes the focus back after a pick. */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const shown = whereShown(where);
  if (!where || !shown) return null;
  const places = shown.menu === "places" ? where.places! : null;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  // A pick closes the menu, and the focus goes back to the message.
  const picked = <T,>(change: (value: T) => void) => (value: T) => {
    change(value);
    setOpen(false);
  };
  return (
    <DropdownMenu open={open ?? ownOpen} onOpenChange={(next) => setOpen(next)}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Where: ${shown.name}${shown.tone ? `, ${TONE_WORDS[shown.tone]}` : ""}`}
        className={chipClass}
      >
        {shown.kind === "auto" ? (
          <OtterAgentIcon />
        ) : (
          <HugeiconsIcon icon={KIND_ICONS[shown.kind]} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        )}
        <span className="truncate">{shown.name}</span>
        {shown.tone ? (
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", shown.tone === "ok" ? "bg-success" : shown.tone === "wait" ? "bg-warning" : "bg-muted-foreground/60")}
          />
        ) : null}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className={places ? "w-[22rem]" : "w-80"} finalFocus={returnFocus}>
        {places ? (
          <PlaceMenuGroup
            places={places.choices.places}
            order={places.choices.order}
            value={places.value}
            onChange={picked((next: string) => places.onChange(next as typeof places.value))}
            workspaceName={places.workspaceName}
            harness={places.harness}
          />
        ) : shown.menu === "runs-on" ? (
          <RunsOnMenuGroup options={where.options} value={where.value} onChange={picked(where.onChange)} />
        ) : (
          <WhereMenuGroup options={where.options} value={where.value} onChange={picked(where.onChange)} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The context row's chips (Project, Where): quiet text buttons, the open one on the accent. */
export const chipClass =
  "flex h-7 max-w-64 min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground";
