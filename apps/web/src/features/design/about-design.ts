import type { ParsedArtboard } from "@otterflo/design";
import type { About } from "@/features/chats/beside/about";
import type { MessageAboutPart } from "@/lib/api/types";
import { agentsCanChange } from "./agents-can";
import type { DesignSelection } from "./extensions";
import type { ChangedFile } from "./history/design-changes";
import { findNode } from "./layers/layer-tree";

/*
 * What a message beside an open design is about (features/chats/beside/about.ts): the design, or what
 * is picked in it. An artboard and its layers go along as parts, by the ids the agent's design tools
 * take. Their names are for the person's chip, and tell the agent which is meant.
 */

/** The design a message is about, by the name people read, with the folder at the top of the tree it lies in. */
export interface AskedDesign {
  id: string;
  name: string;
  rootId: string;
}

/** A message takes ten parts. With more picked it is about the design: naming only some would say the wrong thing. */
export const MAX_PICKED = 10;

const NUMBERS = ["three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "both", "all four", "all 12". */
const everyOne = (count: number): string => (count === 2 ? "both" : `all ${NUMBERS[count - 3] ?? count}`);

/** What the empty message box says beside a design with this many artboards. */
export function askForDesign(artboards: number, canChange: boolean): string {
  if (!canChange) return "Ask about this design";
  return artboards > 1 ? `Ask for a change to ${everyOne(artboards)}` : "Ask for a change";
}

/** A change is offered only where one can happen: a reader's agent can't make one, and none can in Private. */
const canAskForChange = (design: AskedDesign, canEdit: boolean) => canEdit && agentsCanChange(design.rootId);

/** What a menu calls asking about something in it. */
export const askLabel = (design: AskedDesign, canEdit: boolean): string => (canAskForChange(design, canEdit) ? "Ask for a change" : "Ask about this");

/** The design in view, as a page says it: all of it. */
export function aboutDesign(design: AskedDesign, artboards: number, canEdit: boolean): About {
  return { kind: "node", id: design.id, label: design.name, placeholder: askForDesign(artboards, canAskForChange(design, canEdit)) };
}

function askForPicked(parts: readonly MessageAboutPart[], canChange: boolean): string {
  if (canChange) return askForDesign(parts.length, true);
  const { kind } = parts[0]!;
  return parts.length > 1 ? `Ask about these ${kind === "body" ? "bodies" : `${kind}s`}` : `Ask about this ${kind}`;
}

/** What is picked in a CAD model or on a circuit board. Null with nothing picked, or too much of it. */
export function aboutKindParts(design: AskedDesign, parts: readonly MessageAboutPart[], canEdit: boolean): About | null {
  if (parts.length === 0 || parts.length > MAX_PICKED) return null;
  const what = parts.length > 1 ? `${parts.length} ${parts[0]!.kind === "body" ? "bodies" : `${parts[0]!.kind}s`}` : parts[0]!.label;
  return { ...aboutDesign(design, 1, canEdit), label: `${what} in ${design.name}`, placeholder: askForPicked(parts, canAskForChange(design, canEdit)), parts: [...parts] };
}

/** The layers picked in the design in view, or the artboard itself. Null with nothing picked, or too much of it. */
export function aboutPicked(
  design: AskedDesign,
  { artboard: id, oids }: DesignSelection,
  artboards: readonly { id: string; tree: ParsedArtboard }[],
  canEdit: boolean,
): About | null {
  const artboard = artboards.find((each) => each.id === id);
  if (!artboard || oids.length === 0 || oids.length > MAX_PICKED) return null;
  const inside = { id: artboard.id, label: artboard.tree.name ?? "Artboard" };
  const parts = oids.flatMap((oid): MessageAboutPart[] => {
    if (oid === artboard.tree.root.oid) return [{ kind: "artboard", ...inside }];
    const layer = findNode(artboard.tree, oid);
    return layer ? [{ kind: "layer", id: oid, label: layer.label, in: inside }] : [];
  });
  if (parts.length === 0) return null;
  const what = parts.length > 1 ? `${parts.length} layers` : parts[0]!.label;
  return { ...aboutDesign(design, 1, canEdit), label: `${what} in ${design.name}`, placeholder: askForPicked(parts, canAskForChange(design, canEdit)), parts };
}

/**
 * A change to the design in view: what it is called and when it was, with the artboards it touched
 * and which of their versions are meant.
 */
export function aboutChange(design: Pick<AskedDesign, "id">, change: { title: string; when: string; files: readonly ChangedFile[] }): About {
  const artboards = change.files.flatMap(({ kind, name, artboard, changes }): MessageAboutPart[] => {
    if (kind !== "artboard") return [];
    const { from = null, to = null } = changes[0] ?? {};
    return [{ kind: "artboard", label: name, ...(artboard ? { id: artboard } : {}), ...(from ? { fromVersion: from } : {}), ...(to ? { version: to } : {}) }];
  });
  return {
    kind: "node",
    id: design.id,
    label: change.title,
    placeholder: "Ask about this change",
    parts: [{ kind: "change", label: change.title, place: change.when }, ...artboards].slice(0, MAX_PICKED),
  };
}
