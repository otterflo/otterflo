import { taskFileParts } from "@/features/chats/change-rows";
import { previewNodeOf } from "@/features/design/kinds/preview-refresh";
import { isTaskFilePath } from "@/features/files/display-name";
import { fileKind } from "@/features/files/file-kinds";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import { isArtboardPath, isMade } from "./change";
import type { ChangedThing, ChangeEntry } from "./change-entries";
import { isTitled } from "./entry-words";
import type { Pictured } from "./picture-of";
import type { Happened, Thing } from "./what-happened";

/*
 * What there is to look at in a line, or in a change by itself, before anything of it is read. Plain
 * data that says all the reading goes by, so that the same thing is read once wherever it shows.
 */

/** A thing with its changes, the newest first. Of a change by itself only those. */
export interface Seen {
  changes: readonly Pictured[];
  /** What the changes are about, for its title and for a design. A file when left out. */
  kind?: Thing["kind"];
  /** Its newest change's file when left out. */
  name?: string;
  path?: string;
  /** The design's folder. */
  nodeId?: string;
  happened?: Happened;
  /** When it began and ended: which pictures of a model are from before and after it. */
  startedAt?: string;
  at?: string;
  /** The version of the picture that is drawn of a model: once there is a newer one, that may be the one from after this change. */
  pictureNow?: number | null;
  /** The file with the title, as it is now, for when nothing in it changed. */
  now?: { nodeId: string; version: number };
}

/** One whose file is known, as a line's always is. */
export type SeenThing = Seen & Required<Pick<Seen, "kind" | "name" | "path">>;

/** A turn of an agent in a repo. */
export interface SeenTurn {
  runId: string;
  turn: number;
  mountId: string;
}

export type ToSee =
  | { kind: "thing"; seen: Seen }
  /** Several things: the first names, and how many more there are. */
  | { kind: "names"; names: string[]; more: number }
  | { kind: "repo"; turns: SeenTurn[] }
  | { kind: "routine"; before: object | null; after: object | null };

/** A bigger text isn't read for a glance. */
export const MOST_TEXT_BYTES = 1024 * 1024;
/** So many names are shown. */
const MOST_NAMES = 4;

const isSave = ({ kind, to }: Pictured) => (kind === "made" || kind === "changed") && to !== null;
/** A skill's own page. */
export const isSkillPage = (path: string) => /\/skill\.md$/i.test(path);

/** The newest save of the file that has the title. */
const titledSave = ({ kind, changes }: Pick<SeenThing, "kind" | "changes">) => changes.find((change) => isSave(change) && (kind !== "skill" || isSkillPage(change.path)));

/** A line's thing, with all its reading goes by and nothing else. Also a thing by itself, that nothing changed in. */
export function seenOf({ changes = [], kind, name, path, nodeId, happened, startedAt, at, gone, pageId }: Thing & Partial<ChangedThing>, tree: TreeState): SeenThing {
  const page = titledSave({ kind, changes }) || gone || kind === "design" ? undefined : getNode(tree, pageId ?? nodeId);
  return {
    changes,
    kind,
    name,
    path,
    nodeId,
    happened,
    ...(kind === "design" ? { startedAt, at } : {}),
    ...(kind === "design" && !changes.some((change) => isArtboardPath(change.path)) ? { pictureNow: previewNodeOf(tree, nodeId)?.version ?? null } : {}),
    ...(page?.kind === "file" && page.version ? { now: { nodeId: page.id, version: page.version } } : {}),
  };
}

/**
 * The version a thing's own title is read from (`ownTitle`): the newest one it got here, else the one
 * it has now. Null for what is known by its name, and for what is gone.
 */
export function titleAt(seen: SeenThing): { nodeId: string; version: number } | null {
  if (!isTitled(seen)) return null;
  const save = titledSave(seen);
  return save ? { nodeId: save.nodeId, version: save.to! } : (seen.now ?? null);
}

/** What there is to look at in a line. Null when that is no more than its words. */
export function toSeeOf(entry: ChangeEntry, tree: TreeState): ToSee | null {
  if (entry.kind === "routine") return { kind: "routine", before: entry.before, after: entry.after };
  if (entry.kind === "repo") {
    const turns = entry.turns.flatMap(({ runId, turn, mountId }) => (runId !== null && turn !== null ? [{ runId, turn, mountId }] : []));
    return turns.length > 0 ? { kind: "repo", turns } : null;
  }
  if (entry.things.length > 1) return { kind: "names", names: entry.things.slice(0, MOST_NAMES).map(nameOf), more: Math.max(0, entry.things.length - MOST_NAMES) };
  const seen = entry.things[0] ? seenOf(entry.things[0], tree) : null;
  return seen && (seen.now || seen.changes.some(({ kind }) => kind !== "deleted")) ? { kind: "thing", seen } : null;
}

/** A task by its title, anything else as its line would be called. */
const nameOf = ({ kind, name, path, title }: ChangedThing) => (kind === "file" && isTaskFilePath(path) ? (taskFileParts(name)?.title ?? title) : title);

/** Whether two are about the same thing, at another time: until the second is read, the first still stands. */
export function isSameThing(a: ToSee, b: ToSee): boolean {
  const aboutOf = (each: ToSee) => (each.kind === "thing" ? (each.seen.nodeId ?? each.seen.changes[0]?.nodeId ?? null) : null);
  return aboutOf(a) !== null && aboutOf(a) === aboutOf(b);
}

/** How high the picture will be, where there is always one: an image's and an artboard's, new ones higher. */
export function heightOf(what: ToSee): 124 | 164 | null {
  if (what.kind !== "thing" || what.seen.happened === "deleted") return null;
  const drawn = what.seen.changes.filter((change) => isSave(change) && (isArtboardPath(change.path) || fileKind(change.path.slice(change.path.lastIndexOf("/") + 1), change.mediaType) === "image"));
  if (drawn.length === 0 || (what.seen.kind !== "design" && drawn.length < what.seen.changes.filter(isSave).length)) return null;
  return drawn.every(isMade) ? 164 : 124;
}
