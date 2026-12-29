import type { HomeFile } from "@/features/files/home/group";
import type { Change, Place } from "./change";
import type { HistoryChange } from "./history-answer";
import type { Pictured } from "./picture-of";

/*
 * What someone did to one thing in one go, from the changes to its files: in a word, as changes to
 * look at, and as what Undo takes.
 */

/** What happened. `restored`: brought back, or put back to an older version, and the answer can't tell which. */
export type Happened = "made" | "changed" | "renamed" | "moved" | "earlier" | "back" | "restored" | "deleted";

/** A change to a file or a folder, by its place in the log. */
export interface Step extends HistoryChange {
  order: number;
}

/** A file, a design or a skill as one, or a folder. */
export type Thing = Omit<HomeFile, "kind"> & { kind: HomeFile["kind"] | "folder" };

export interface Outcome {
  happened: Happened;
  /** Where it was put, when it got another name or place. */
  placed: { isMoved: boolean; parentId: string | null; path: string } | null;
  /** What there is to see of it. */
  changes: Pictured[];
  undo: Change[];
}

/** What a restore was: History says it by its versions. A folder is only ever brought back. */
export function restoreKind({ nodeKind, fromVersion, version }: Pick<HistoryChange, "nodeKind" | "fromVersion" | "version">): "back" | "earlier" | "restored" {
  if (nodeKind === "folder") return "back";
  if (fromVersion === null) return "restored";
  return fromVersion === version ? "back" : "earlier";
}

const kindOf = (step: HistoryChange) => (step.kind === "restore" ? restoreKind(step) : step.kind);
const isPlacing = ({ kind }: HistoryChange) => kind === "rename" || kind === "move";
const handOf = ({ by }: HistoryChange) => JSON.stringify([by.userId, by.agent?.id ?? null, by.runId, by.device]);

/** The file that makes a folder a design or a skill. */
const MARKER = /^(?:design\.json|skill\.md)$/i;

/** One hand's work on one file, with nobody else in between. */
interface Stroke {
  change: Pictured;
  order: number;
  hand: string;
  isBack?: boolean;
}

/** `steps` are one actor's, newest first. */
export function whatHappened(thing: Thing, steps: readonly Step[]): Outcome {
  const files = new Map<string, Step[]>();
  for (const step of steps) files.set(step.nodeId, [...(files.get(step.nodeId) ?? []), step]);
  const strokes = [...files.values()].map((file) => strokesOf([...file].reverse()));
  const newest = (list: Stroke[]) => list.sort((a, b) => b.order - a.order).map(({ change }) => change);

  const own = steps.filter(({ nodeId }) => nodeId === thing.nodeId);
  const placing = own.find(isPlacing);
  return {
    happened: happenedTo(thing, steps, own, strokes.flat()),
    placed: placing ? { isMoved: own.some(({ kind }) => kind === "move"), parentId: placing.parentId, path: placing.path } : null,
    changes: newest(strokes.flatMap(visible)),
    undo: newest(strokes.flatMap(undoable)),
  };
}

function happenedTo(thing: Thing, steps: readonly Step[], own: readonly Step[], strokes: readonly Stroke[]): Happened {
  if (own[0]?.kind === "delete") return "deleted";
  const isMade = ({ kind, nodeId, name }: Step) => kind === "create" && (nodeId === thing.nodeId || ((thing.kind === "design" || thing.kind === "skill") && MARKER.test(name)));
  if (steps.some(isMade)) return "made";
  const saves = steps.filter((step) => step.nodeId !== thing.nodeId || kindOf(step) === "update" || kindOf(step) === "earlier" || kindOf(step) === "restored");
  const isBack = strokes.some((stroke) => stroke.isBack && stroke.change.nodeId === thing.nodeId) || (saves.length === 0 && own.some((step) => kindOf(step) === "back"));
  if (isBack) return "back";
  if (saves.length === 0) return own.some(({ kind }) => kind === "move") ? "moved" : "renamed";
  const kinds = new Set(saves.map((step) => (step.nodeId === thing.nodeId ? kindOf(step) : "update")));
  if (kinds.size > 1) return "changed";
  return kinds.has("earlier") ? "earlier" : kinds.has("restored") ? "restored" : "changed";
}

/** The steps of one file or folder, the oldest first, with what belongs together in one stroke. */
function strokesOf(steps: readonly Step[]): Stroke[] {
  const strokes: Stroke[] = [];
  const start = (step: Step, change: Pick<Change, "kind"> & Partial<Change>, more: Partial<Stroke> = {}) =>
    strokes.push({ change: { nodeId: step.nodeId, path: step.path, mediaType: step.mediaType, from: null, to: null, ...change }, order: step.order, hand: handOf(step), ...more });
  const latest = (...kinds: Change["kind"][]) => strokes.filter(({ change }) => kinds.includes(change.kind)).at(-1);

  for (const step of steps) {
    switch (kindOf(step)) {
      case "create":
        start(step, { kind: "made", to: step.version });
        break;
      case "update":
      case "earlier": {
        // Without both versions nobody can tell what was saved, and nothing can be taken back.
        if (step.fromVersion === null || step.version === null) break;
        const before = latest("made", "changed");
        if (before && before.change.to === step.fromVersion && !before.isBack && before.hand === handOf(step)) {
          before.change = { ...before.change, path: step.path, to: step.version };
          before.order = step.order;
        } else start(step, { kind: "changed", from: step.fromVersion, to: step.version });
        break;
      }
      case "rename":
      case "move": {
        const after: Place = { parentId: step.parentId ?? "", name: step.name, path: step.path };
        const before = latest("moved");
        if (before && step.before && isSamePlace(before.change.after!, step.before)) {
          before.change = { ...before.change, path: step.path, after };
          before.order = step.order;
        } else start(step, { kind: "moved", ...(step.before ? { before: step.before } : {}), after });
        break;
      }
      case "delete":
        start(step, { kind: "deleted" });
        break;
      case "back":
        // Deleted and brought back by the same hand: as if nothing had been.
        if (strokes.at(-1)?.change.kind === "deleted") strokes.pop();
        else start(step, { kind: "made", from: step.version, to: step.version }, { isBack: true });
        break;
      case "restored":
        break;
    }
  }
  // There and back again.
  return strokes.filter(({ change }) => !(change.before && change.after && isSamePlace(change.before, change.after)));
}

const isSamePlace = (a: Place, b: Place) => a.parentId === b.parentId && a.name === b.name;

/** A file that is gone has nothing to show, and one that came back is as it was. */
const visible = (strokes: readonly Stroke[]): Stroke[] => (strokes.at(-1)?.change.kind === "deleted" ? [] : strokes.filter(({ isBack }) => !isBack));

/** The part of one file's strokes that Undo takes. */
function undoable(strokes: readonly Stroke[]): Stroke[] {
  const last = strokes.at(-1);
  // It comes back as it was when it was deleted.
  if (last?.change.kind === "deleted") return [last];
  // What was made goes as a whole. A folder that was brought back stays: people may have put more in it by now.
  const made = strokes.find(({ change }) => change.kind === "made");
  if (made) return made.isBack && made.change.to === null ? [] : [made];
  return strokes.filter(({ change }) => change.kind !== "moved" || (change.before && change.after?.parentId));
}
