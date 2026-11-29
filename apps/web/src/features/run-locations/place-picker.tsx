import { useNavigate } from "@tanstack/react-router";
import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@otterflo/ui/components/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { CloudIcon, HugeiconsIcon, LaptopIcon, ServerStack01Icon, SparklesIcon, Tick02Icon, UnavailableIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { AUTO_WHERE, pickable, type PlaceWhere } from "./choices";
import type { Place, PlaceKind } from "./types";
import { automaticLine, billingLine, STATE_WORDS, stateTone, takesRuns } from "./words";

/*
 * The run picker's places (contracts/run-locations.md, "The run picker"), built from the picker's
 * own rows (features/runners/where-picker.tsx). "Automatic" comes first and names the place it
 * would use now, and why; then each place with its state and who pays there ("Your Claude plan ·
 * Your computer", "Acme's keys · Otterflo sandbox time"). A place that can't take the run says
 * why, under its name, with the API's whole sentence on hover. A place picked by name is that
 * place only; Automatic is how a person asks for fallbacks.
 */

export const AUTO = AUTO_WHERE;

/** A signed-out cloud machine: picking it opens its sign-in instead (contracts/agent-runs.md, "Which runs"). */
export function opensSignIn(place: Pick<Place, "kind" | "state"> | undefined): boolean {
  return place?.kind === "machine" && place.state === "signed_out";
}

/** Picks a place, or for a signed-out cloud machine opens Settings › Cloud machine and its sign-in. */
function usePick(places: readonly Place[], onChange: (where: string) => void): (where: string) => void {
  const navigate = useNavigate();
  return (where) => {
    if (opensSignIn(places.find((place) => place.where === where))) void navigate({ ...at.settings("machine"), search: { signIn: true } });
    else onChange(where);
  };
}

const KIND_ICONS: Record<PlaceKind, IconSvgElement> = { mac: LaptopIcon, server: ServerStack01Icon, runner: ServerStack01Icon, cloud: CloudIcon, machine: CloudIcon };

/** A place's mark: its machine, with a dot for its state (green ready, amber waiting, gray off). */
export function PlaceMark({ place, size = "sm" }: { place: Pick<Place, "kind" | "state">; size?: "sm" | "lg" }) {
  const tone = stateTone(place.state);
  const large = size === "lg";
  return (
    <span aria-hidden className={cn("relative flex shrink-0 items-center justify-center text-foreground", large ? "size-9 rounded-lg bg-muted" : "size-[18px] rounded-[5px]")}>
      <HugeiconsIcon icon={KIND_ICONS[place.kind]} strokeWidth={1.5} className={large ? "size-[18px]" : "size-4"} />
      {place.kind === "cloud" && tone === "ok" ? null : (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-background",
            large ? "size-2" : "size-[7px]",
            tone === "ok" ? "bg-success" : tone === "wait" ? "bg-warning" : "bg-muted-foreground/60",
          )}
        />
      )}
    </span>
  );
}

function AutomaticMark() {
  return (
    <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-tint text-primary">
      <HugeiconsIcon icon={SparklesIcon} strokeWidth={1.75} className="size-3.5" />
    </span>
  );
}

/** A short reason beside the name for a place that can't take the run; the API's sentence is the whole one. */
function shortReason(place: Place): string | null {
  if (takesRuns(place.state)) return null;
  if (place.state === "asleep" || place.state === "offline") return place.kind === "mac" ? "Asleep · runs wait for it" : "Offline · runs wait for it";
  // A cloud machine signed out: its own Settings page signs in (contracts/agent-runs.md, "Which runs").
  if (place.state === "signed_out") return place.kind === "machine" ? "Sign in to Claude…" : "Not signed in there";
  if (place.state === "off") return "Turned off for this workspace";
  return place.reason ? place.reason.replace(/\.$/, "") : "Can't run it now";
}

/** One place: mark, name and state on the first line; who pays, or why it can't, under it. */
export function PlaceRow({ place, selected = false, workspaceName, harness }: { place: Place; selected?: boolean; workspaceName: string; harness?: string | null }) {
  const blocked = place.state === "off" || place.state === "unavailable";
  const reason = shortReason(place);
  const tone = stateTone(place.state);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2" title={place.reason ?? undefined}>
      <PlaceMark place={place} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={cn("truncate", blocked ? "text-muted-foreground" : selected ? "font-medium text-tint-foreground" : "text-foreground")}>{place.name}</span>
          {place.kind === "cloud" && tone === "ok" ? null : (
            <span className={cn("shrink-0 text-xs", tone === "ok" ? "text-success" : tone === "wait" ? "text-warning" : "text-muted-foreground")}>{STATE_WORDS[place.state].toLowerCase()}</span>
          )}
        </span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{reason ?? billingLine(place, { workspaceName, harness })}</span>
      </span>
      {place.reason ? <span className="sr-only">: {place.reason}</span> : null}
    </span>
  );
}

function AutomaticRow({ places, selected }: { places: readonly Place[]; selected: boolean }) {
  const line = automaticLine(places);
  const rest = line.text.includes(" · ") ? line.text.slice(line.text.indexOf(" · ") + 3) : null;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2" title={line.text}>
      <AutomaticMark />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", selected ? "font-medium text-tint-foreground" : "text-foreground")}>Automatic</span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{rest ?? "Your run order decides"}</span>
      </span>
    </span>
  );
}

/**
 * The task's Start menu and Settings: "Where" as a list, Automatic first, the picked row on the
 * tint. `order` is the person's run order, which Automatic walks; `places` everywhere they could
 * send this run. Away places stay pickable: a run sent there waits for it.
 */
export function PlaceList({
  places,
  order,
  value,
  onChange,
  workspaceName,
  harness,
  label = "Where",
}: {
  places: readonly Place[];
  order: readonly Place[];
  value: string;
  onChange: (where: string) => void;
  workspaceName: string;
  harness?: string | null;
  label?: string;
}) {
  const pick = usePick(places, onChange);
  return (
    <div className="flex flex-col">
      <div className="flex h-7 shrink-0 items-center px-1.5 pt-1.5 text-xs font-medium text-muted-foreground">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-px">
        <PlaceButton selected={value === AUTO} onClick={() => onChange(AUTO)}>
          <AutomaticRow places={order} selected={value === AUTO} />
        </PlaceButton>
        {places.map((place) => (
          <PlaceButton key={place.where} selected={value === place.where} disabled={!pickable(place)} onClick={() => pick(place.where)}>
            <PlaceRow place={place} selected={value === place.where} workspaceName={workspaceName} harness={harness} />
          </PlaceButton>
        ))}
      </div>
    </div>
  );
}

function PlaceButton({ selected, disabled = false, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      className={cn(
        "relative flex min-h-[34px] shrink-0 items-center gap-2 rounded-sm py-1 pr-8 pl-1.5 text-left text-sm outline-none transition-colors",
        disabled ? "cursor-not-allowed" : selected ? "bg-tint focus-visible:bg-tint-hover" : "hover:bg-accent focus-visible:bg-accent",
      )}
    >
      {children}
      {selected && !disabled ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="absolute right-2 size-3.5 text-tint-foreground" />
      ) : disabled ? (
        <HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.5} aria-hidden className="absolute right-2 size-3.5 text-muted-foreground" />
      ) : null}
    </button>
  );
}

/** The composer's agent menu: a "Where" group of radio rows, Automatic first. */
export function PlaceMenuGroup({
  places,
  order,
  value,
  onChange,
  workspaceName,
  harness,
}: {
  places: readonly Place[];
  order: readonly Place[];
  value: string;
  onChange: (where: string) => void;
  workspaceName: string;
  harness?: string | null;
}) {
  const pick = usePick(places, onChange);
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Where</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={(next) => pick(String(next))}>
        <DropdownMenuRadioItem value={AUTO} className={cn("h-auto min-h-[34px] gap-2 py-1", value === AUTO && "bg-tint data-highlighted:bg-tint-hover")}>
          <AutomaticRow places={order} selected={value === AUTO} />
        </DropdownMenuRadioItem>
        {places.map((place) => (
          <DropdownMenuRadioItem
            key={place.where}
            value={place.where}
            disabled={!pickable(place)}
            className={cn("h-auto min-h-[34px] gap-2 py-1 data-disabled:opacity-100", value === place.where && pickable(place) && "bg-tint data-highlighted:bg-tint-hover")}
          >
            <PlaceRow place={place} selected={value === place.where} workspaceName={workspaceName} harness={harness} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}

/**
 * A routine's form: "Runs on" as a select, Automatic first ("Where runs Otterflo starts go"), then
 * Otterflo cloud and the team servers (`routinePlaces`). The trigger names the place and its state.
 */
export function PlaceSelect({
  places,
  order,
  value,
  onChange,
  workspaceName,
  harness,
  automaticNote,
  className,
}: {
  places: readonly Place[];
  order: readonly Place[];
  value: string;
  onChange: (where: PlaceWhere) => void;
  workspaceName: string;
  harness?: string | null;
  /** Automatic's second line when it isn't the person's run order. */
  automaticNote?: string;
  className?: string;
}) {
  const items: Record<string, string> = { [AUTO]: "Automatic", ...Object.fromEntries(places.map((place) => [place.where, place.name])) };
  const current = places.find((place) => place.where === value) ?? null;
  const pick = usePick(places, (where) => onChange(where as PlaceWhere));
  return (
    <Select value={value} items={items} onValueChange={(next) => next && pick(String(next))}>
      <SelectTrigger aria-label="Runs on" className={cn("w-full", className)}>
        <SelectValue>
          {() =>
            value === AUTO ? (
              <span className="flex min-w-0 items-center gap-2">
                <AutomaticMark />
                <span className="truncate">Automatic</span>
                <span className="truncate text-muted-foreground">· {automaticNow(order) ?? "waits for its place"}</span>
              </span>
            ) : current ? (
              <span className="flex min-w-0 items-center gap-2">
                <PlaceMark place={current} />
                <span className="truncate">{current.name}</span>
                {current.kind === "cloud" && stateTone(current.state) === "ok" ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">{STATE_WORDS[current.state].toLowerCase()}</span>
                )}
              </span>
            ) : null
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTO} className="h-auto min-h-[34px] gap-2 py-1">
          {automaticNote ? (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <AutomaticMark />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-foreground">Automatic</span>
                <span className="truncate text-xs leading-4 text-muted-foreground">{automaticNote}</span>
              </span>
            </span>
          ) : (
            <AutomaticRow places={order} selected={value === AUTO} />
          )}
        </SelectItem>
        {places.map((place) => (
          <SelectItem key={place.where} value={place.where} disabled={!pickable(place)} className="h-auto min-h-[34px] gap-2 py-1 data-disabled:opacity-100">
            <PlaceRow place={place} selected={value === place.where} workspaceName={workspaceName} harness={harness} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The place Automatic would use now, by name: "alex-server now". */
function automaticNow(order: readonly Place[]): string | null {
  const now = automaticLine(order).now;
  return now ? `${now.name} now` : null;
}
