/*
 * The run pickers' places (contracts/run-locations.md, "The run picker"), shared by the task's
 * Start, the chat composer and the routine form: what each may pick, what stays picked, which
 * places run on the person's own plan (no model, no budget), and what a start sends. Plain
 * functions, tested on their own (__tests__/choices.test.ts).
 *
 * A new kind of place (a person's cloud machine) is one `where` the API lists in `/places`, one
 * entry in KIND_ICONS and KIND_WORDS (place-picker.tsx, words.ts), and, when it runs on the
 * person's own plan, one entry in OWN_PLAN_KINDS below.
 */
import type { Place, PlaceKind, RunOrder } from "./types";

/** What a picker holds: Automatic, Otterflo cloud, or a place by name. */
export type PlaceWhere = "auto" | "cloud" | "machine" | `mac:${string}` | `server:${string}` | `runner:${string}`;

export const AUTO_WHERE = "auto";

/** The kinds of place a run uses the person's own plan on: its CLI picks the model, and no budget applies. */
export const OWN_PLAN_KINDS: readonly PlaceKind[] = ["mac", "server", "machine"];

const NAMED = /^(mac|server|runner):[0-9a-f-]{8,}$/i;

/** A `where` a picker can hold, read from a stored value or an option. */
export function isPlaceWhere(value: unknown): value is PlaceWhere {
  return value === AUTO_WHERE || value === "cloud" || value === "machine" || (typeof value === "string" && NAMED.test(value));
}

/** The kind a `where` names, `auto`, or null for anything else. */
export function kindOfWhere(where: string | null | undefined): PlaceKind | "auto" | null {
  if (!where) return null;
  if (where === AUTO_WHERE) return "auto";
  if (where === "cloud" || where === "docker" || where === "hosted") return "cloud";
  if (where === "machine") return "machine";
  const kind = where.split(":")[0];
  return kind === "mac" || kind === "server" || kind === "runner" ? kind : null;
}

/** The run goes to a place on the person's own plan: the picker hides the model and the budget. */
export const ownPlan = (where: string | null | undefined) => OWN_PLAN_KINDS.includes(kindOfWhere(where) as PlaceKind);

/** What a start sends as `where`: Otterflo cloud is the deployment's own runners (no `where`); anything else as it is. */
export const startWhere = (where: PlaceWhere): Exclude<PlaceWhere, "cloud"> | undefined => (where === "cloud" ? undefined : where);

/** The places for one agent's run, and the person's order filled in with them (what Automatic walks). */
export interface PlaceChoices {
  places: Place[];
  order: Place[];
}

/**
 * The picker's places from `GET …/places?agent=` and `GET …/run-order/mine`. `blockMac`: why this
 * run can't go to a Mac (a chats-only agent's task), which grays the person's Macs out. Null
 * until both load, or when the API has no places (an older server): the pickers then keep their
 * own runners and Macs.
 */
export function placeChoices(places: readonly Place[] | undefined, order: RunOrder | undefined, options: { blockMac?: string | null } = {}): PlaceChoices | null {
  if (!places || !order) return null;
  const blocked = (place: Place): Place => (options.blockMac && place.kind === "mac" ? { ...place, state: "unavailable", reason: options.blockMac } : place);
  const listed = places.map(blocked);
  return {
    places: listed,
    order: order.order.map((entry) => listed.find((place) => place.where === entry.where) ?? blocked(entry)),
  };
}

/** A place the picker lets a person pick: anything but one turned off or that can't run the agent. Away places wait. */
export const pickable = (place: Pick<Place, "state">) => place.state !== "off" && place.state !== "unavailable";

/** Whether there is anything to pick: a place besides Otterflo cloud. */
export const showsPlaces = (choices: PlaceChoices | null | undefined) => Boolean(choices && choices.places.some((place) => place.kind !== "cloud"));

/**
 * The place a picker holds: the one wanted while it can take this run, Automatic once the order
 * holds more than Otterflo cloud (the contract's default), else the order's first place that can
 * take it, else any. Before the places load, a place picked earlier stays picked.
 */
export function settlePlace(choices: PlaceChoices | null, wanted: string | null | undefined): PlaceWhere {
  if (!choices) return isPlaceWhere(wanted) ? wanted : "cloud";
  if (wanted === AUTO_WHERE && showsPlaces(choices)) return AUTO_WHERE;
  const picked = choices.places.find((place) => place.where === wanted);
  if (picked && pickable(picked)) return picked.where as PlaceWhere;
  if (choices.order.length > 1 && showsPlaces(choices)) return AUTO_WHERE;
  const first = choices.order.find(pickable) ?? choices.places.find(pickable);
  return (first?.where as PlaceWhere | undefined) ?? "cloud";
}

/** A picker's places as a menu or a list shows them: the choices, the place held, and the words for who pays. */
export interface PlacePick {
  choices: PlaceChoices;
  value: PlaceWhere;
  onChange: (where: PlaceWhere) => void;
  workspaceName: string;
  /** The agent's harness, for the plan's name ("Your Claude plan"). */
  harness?: string | null;
}

/** The place a `where` names, for a trigger: "alex-server", "Automatic". */
export function placeName(choices: PlaceChoices | null, where: string): string {
  if (where === AUTO_WHERE) return "Automatic";
  return choices?.places.find((place) => place.where === where)?.name ?? (where === "cloud" ? "Otterflo cloud" : "a place");
}

/**
 * A routine's places ("A routine's form offers Automatic, Otterflo cloud and the team servers"):
 * never a person's own; Automatic is where the workspace sends runs Otterflo starts.
 */
export function routinePlaces(choices: PlaceChoices | null, starts: { where: string; then: "cloud" | null } | null | undefined): PlaceChoices | null {
  if (!choices) return null;
  const places = choices.places.filter((place) => place.kind === "cloud" || place.kind === "runner");
  const wheres = starts ? [starts.where, ...(starts.then === "cloud" && starts.where !== "cloud" ? ["cloud"] : [])] : ["cloud"];
  return { places, order: wheres.map((where) => places.find((place) => place.where === where)).filter((place): place is Place => Boolean(place)) };
}
