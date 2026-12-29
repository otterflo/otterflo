import { changeOfRunFile, type Change } from "@/features/changes/change";
import { changeOfDone, chatOfFilesPath, type DoneAction, type DoneImage, type DoneItem } from "@/features/runs/done-actions";
import { getNode, nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import { changedThings, rowOf, type ChangeRow } from "./change-rows";
import type { RunFileChange } from "./run-types";

/*
 * What stands under an agent's answer: a card for each thing it made or changed, a line for what has no
 * card, and the names of what isn't there to open. It comes from the files the run changed, and from what
 * it did with Otterflo's own tools: a task, an image, a routine, an app account's rules. However many
 * calls it took, one thing is one card. Plain functions.
 */

export type TurnThing =
  /** A file, a task, a design or a skill. `done`: what Otterflo's own tools did to it, in order. */
  | { kind: "change"; key: string; row: ChangeRow; done: readonly DoneAction[] }
  /** An image it made into the chat's own files, which aren't in anyone's folders. */
  | { kind: "image"; key: string; action: DoneAction; image: DoneImage }
  /** What isn't a file. `changes`: how often it changed one that was there; null for one it made. */
  | { kind: "item"; key: string; item: DoneItem; changes: number | null };

export interface TurnThings {
  /** What it did that has no card: a file back at an older version, a Guide, a task that is gone. */
  lines: DoneAction[];
  things: TurnThing[];
  /** Names of what isn't there to open. */
  rest: string[];
}

/** The tools whose thing gets a card. The others leave a line. */
const MAKES_THINGS: ReadonlySet<string> = new Set(["create_task", "update_task", "generate_image"]);

/** The file an action was about: by the id it can be undone by, else its image's. */
export const nodeIdOf = ({ undo, image }: DoneAction): string | null => (undo && "nodeId" in undo ? undo.nodeId : (image?.nodeId ?? null));

/** The files a card stands for, for what the person took back of it. */
export function nodeIdsOf(row: ChangeRow, done: readonly DoneAction[]): string[] {
  return [...new Set([...row.files.map((file) => file.nodeId), ...done.flatMap((action) => nodeIdOf(action) ?? [])])];
}

/** All that a card stands for was taken back. */
export const isUndone = (row: ChangeRow, done: readonly DoneAction[], undone: ReadonlySet<string>): boolean => {
  const ids = nodeIdsOf(row, done);
  return ids.length > 0 && ids.every((id) => undone.has(id));
};

const NONE: ReadonlySet<string> = new Set();

export function turnThings({
  done,
  paths,
  files,
  tree,
  undone = NONE,
}: {
  done: readonly DoneAction[];
  /** The run's `changedFiles`. */
  paths: readonly string[];
  /** Its `fileChanges`. */
  files: readonly RunFileChange[];
  tree: TreeState;
  /** What the person took back here (./change-undone.ts): its card stays, whether the file does or not. */
  undone?: ReadonlySet<string>;
}): TurnThings {
  const lines: DoneAction[] = [];
  const things = new Map<string, TurnThing>();
  const { rows, rest } = changedThings(paths, files, tree, (row) => isUndone(row, [], undone));
  const changed = new Map(rows.map((row) => [row.key, row]));

  for (const action of done) {
    const { item, image, path } = action;
    if (item) {
      const key = `${item.kind}:${item.id}`;
      const before = things.get(key);
      const changes = before?.kind === "item" ? before.changes : 0;
      things.set(key, { kind: "item", key, item, changes: item.change === "created" || changes === null ? null : changes + 1 });
      continue;
    }
    if (image && chatOfFilesPath(path)) {
      things.set(image.nodeId, { kind: "image", key: image.nodeId, action, image });
      continue;
    }
    const row = MAKES_THINGS.has(action.tool) ? rowOfDone(action, tree, undone) : null;
    if (!row) {
      lines.push(action);
      continue;
    }
    const before = things.get(row.key);
    things.set(row.key, before?.kind === "change" ? { ...before, done: [...before.done, action] } : { kind: "change", key: row.key, row: changed.get(row.key) ?? row, done: [action] });
  }
  for (const row of rows) if (!things.has(row.key)) things.set(row.key, { kind: "change", key: row.key, row, done: [] });
  return { lines, things: [...things.values()], rest };
}

/** What an action made or changed; null when it isn't there (any more) and this person didn't take it back. */
function rowOfDone(action: DoneAction, tree: TreeState, undone: ReadonlySet<string>): ChangeRow | null {
  const nodeId = nodeIdOf(action);
  const node = (nodeId ? getNode(tree, nodeId) : undefined) ?? (action.path && tree.loaded ? nodeAtPath(tree, action.path) : undefined);
  if (!node && (!action.path || (tree.loaded && !(nodeId && undone.has(nodeId))))) return null;
  return { ...rowOf(node, nodeId, action.path ?? "", tree), files: [] };
}

// A card's menu ----------------------------------------------------------------------------------

/** What Undo takes back, the newest first: what a tool did to it after the run's own saves, then those. */
export function undoOf(row: ChangeRow, done: readonly DoneAction[]): Change[] {
  const files = row.files.map(changeOfRunFile);
  const actions = done.flatMap((action) => changeOfDone(action) ?? []);
  // The run's own range of versions holds what a tool saved in between.
  const others = actions.filter((change) => !files.some((file) => file.nodeId === change.nodeId && (file.from ?? 0) <= (change.from ?? 0) && (change.from ?? 0) < (file.to ?? 0)));
  return [...others.reverse(), ...files];
}

/** What a card's menu has besides Open and Copy link: the file whose versions show what changed, and what Undo takes back, if this person may. */
export function menuOf({ row, done, isNew, takenBack, canWrite }: { row: ChangeRow; done: readonly DoneAction[]; isNew: boolean; takenBack: boolean; canWrite: boolean }): { see: RunFileChange | null; undo: Change[] } {
  if (takenBack) return { see: null, undo: [] };
  return {
    // A file's history has both versions. A design and a task have pages of their own for that.
    see: row.kind === "file" && !isNew ? (row.files[0] ?? null) : null,
    undo: canWrite ? undoOf(row, done) : [],
  };
}
