import type { ReactNode } from "react";
import { DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@otterflo/ui/components/dropdown-menu";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { CloudIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AnyIcon, type AnyIconValue } from "@/features/icons/any-icon";
import type { Where } from "@/features/runners/types";
import { RunsOnMenuGroup, showsRunsOn } from "@/features/runners/runs-on";
import { showsWhere, WhereMenuGroup } from "@/features/runners/where-picker";
import type { WhereOption } from "@/features/runners/where";
import { AUTO_WHERE, placeName, showsPlaces, type PlacePick } from "@/features/run-locations/choices";
import { PlaceMenuGroup } from "@/features/run-locations/place-picker";
import { STATE_WORDS, stateTone } from "@/features/run-locations/words";
import type { PlaceKind } from "@/features/run-locations/types";

/*
 * "Runs on" in the message box's plus menu: where the message's run goes, by name, with a dot for its
 * state (green ready or online, gray asleep, away or off). Behind it is the run picker's group:
 * the run-locations places (Automatic first), W119's "Runs on" with the person's Macs alone, or W102's
 * runners. The line isn't there while there is only one place.
 */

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

type Tone = "ok" | "wait" | "off";

/** What the line shows: the menu it opens, the picked place's name, its kind and its state. */
export interface WhereShown {
  menu: "places" | "runs-on" | "where";
  name: string;
  kind: PlaceKind | "auto";
  tone: Tone | null;
  /** That state in a word: "asleep". */
  state: string | null;
}

/** What the line shows for a choice; null when there's nothing to pick (it isn't there then). */
export function whereShown(where: WhereChoice | null | undefined): WhereShown | null {
  if (!where) return null;
  const places = where.places && showsPlaces(where.places.choices) ? where.places : null;
  if (places) {
    if (places.value === AUTO_WHERE) return { menu: "places", name: "Automatic", kind: "auto", tone: null, state: null };
    const place = places.choices.places.find((option) => option.where === places.value);
    const state = place?.state ?? "ready";
    return { menu: "places", name: placeName(places.choices, places.value), kind: place?.kind ?? "cloud", tone: stateTone(state), state: STATE_WORDS[state].toLowerCase() };
  }
  const runsOn = showsRunsOn(where.options);
  if (!runsOn && !showsWhere(where.options)) return null;
  const option = where.options.find((item) => item.where === where.value) ?? where.options[0];
  if (!option) return null;
  const tone: Tone = option.kind === "cloud" ? "ok" : option.presence === "online" && !option.reason ? "ok" : "off";
  return { menu: runsOn ? "runs-on" : "where", name: option.name, kind: option.kind, tone, state: tone === "ok" ? "ready" : "away" };
}

const KIND_ICONS: Record<PlaceKind, AnyIconValue> = {
  cloud: CloudIcon,
  machine: CloudIcon,
  mac: "computer",
  server: "computer",
  runner: "computer",
};

/** The place in words: "Studio Mac, asleep", for the plus and its line. */
export const whereWords = (shown: WhereShown): string => [shown.name, shown.state].filter(Boolean).join(", ");

/** The line itself: the place's mark, "Runs on", then the place's name and the dot for its state. */
export function WhereLine({ shown }: { shown: WhereShown }) {
  return (
    <>
      <span aria-hidden className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
        {shown.kind === "auto" ? <OtterFace size={16} /> : <AnyIcon icon={KIND_ICONS[shown.kind]} strokeWidth={1.5} className="size-4" />}
      </span>
      <span className="shrink-0">Runs on</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 pl-3 text-xs text-muted-foreground">
        <span className="truncate">{shown.name}</span>
        {shown.tone ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", shown.tone === "ok" ? "bg-success" : "bg-line-number")}>
            <span className="sr-only">{shown.state}</span>
          </span>
        ) : null}
      </span>
    </>
  );
}

/** "Runs on" in the plus menu, with the places behind it. A pick closes the whole menu (`onPicked`). */
export function WhereMenu({
  where,
  open,
  onOpenChange,
  onPicked,
}: {
  where: WhereChoice | null | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPicked: () => void;
}): ReactNode {
  const shown = whereShown(where);
  if (!where || !shown) return null;
  const places = shown.menu === "places" ? where.places! : null;
  const picked = <T,>(change: (value: T) => void) => (value: T) => {
    change(value);
    onPicked();
  };
  return (
    <DropdownMenuSub open={open} onOpenChange={onOpenChange}>
      <DropdownMenuSubTrigger>
        <WhereLine shown={shown} />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={places ? "w-[min(22rem,calc(100vw-1.5rem))]" : "w-[min(20rem,calc(100vw-1.5rem))]"}>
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
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
