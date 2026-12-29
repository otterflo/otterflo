import { designDisplayName, isArtboardFileName, MANIFEST_FILE } from "@otterflo/design";
import { isDrawn } from "@/features/changes/change";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import { currentPath, isDesignNode, isTaskFilePath } from "@/features/files/display-name";
import { fileKind, isSheetKind } from "@/features/files/file-kinds";
import { itemTitleOf, markerTitle, skillTitleOf } from "@/features/files/item-titles";
import { designOf, skillOf } from "@/features/files/open-node";
import { getNode, nodeAtPath, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { changesText } from "./change-lines";
import type { RunFileChange } from "./run-types";

/*
 * What a run changed, as the things a person would name: a task's file is the task, the files of one
 * design (its artboards, its design.json, its images) are the design, and a skill's the skill. Any
 * other file is itself. And what the card of each says about it, in one tag. Plain functions over
 * the tree.
 */

export interface ChangeRow {
  /** The file's node id, or the design's or the skill's. */
  key: string;
  kind: "file" | "task" | "design" | "skill";
  /** What opens: the file, or the folder of the design or the skill. Null: the tree doesn't have it, not yet or not any more. */
  node: TreeNode | null;
  path: string;
  /** What it is called: a task by its title. */
  name: string;
  /** A task's key, from its file's name: `HC-32`. */
  taskKey: string | null;
  /** Each of its files the run changed, from which version to which. Empty while nobody counted: the run just ended, or is an older one. */
  files: RunFileChange[];
}

/** `HC-32 Confirm the shipping cutoff.md` → `HC-32` and `Confirm the shipping cutoff`, as the API names task files. */
const TASK_FILE = /^([A-Za-z]{2,5}-[0-9]{1,9})(?:\s+(.*?))?\.md$/i;

export function taskFileParts(name: string): { key: string; title: string } | null {
  const match = TASK_FILE.exec(name.trim());
  if (!match) return null;
  const key = match[1]!.toUpperCase();
  return { key, title: match[2]?.trim() || key };
}

const nameAt = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The folder of the design a file is in, told by its path alone: for one the tree doesn't have. */
const IN_DESIGN = /^(.+)\/(?:artboards\/[^/]+\.html?|design\.json)$/i;

/** The thing a file belongs to. `path` is where the run had it. */
export function rowOf(node: TreeNode | undefined, nodeId: string | null, path: string, tree: TreeState): Omit<ChangeRow, "files"> {
  const folder = node ? undefined : IN_DESIGN.exec(path)?.[1];
  const there = folder ? nodeAtPath(tree, folder) : undefined;
  const design = node ? designOf(tree, node.id) : isDesignNode(there, tree) ? there! : null;
  if (design) return { key: design.id, kind: "design", node: design, path: pathOf(tree, design.id) ?? design.path, name: designDisplayName(design.name), taskKey: null };
  if (folder) return { key: folder.toLowerCase(), kind: "design", node: null, path: folder, name: designDisplayName(nameAt(folder)), taskKey: null };
  const skill = node ? skillOf(tree, node.id) : null;
  if (skill) return { key: skill.id, kind: "skill", node: skill, path: pathOf(tree, skill.id) ?? skill.path, name: skillTitleOf(skill, tree), taskKey: null };

  const at = node ? currentPath(node, tree) : path;
  const task = isTaskFilePath(at) ? taskFileParts(nameAt(at)) : null;
  return {
    key: node?.id ?? nodeId ?? path.toLowerCase(),
    kind: task ? "task" : "file",
    node: node ?? null,
    path: at,
    name: task?.title ?? (node ? itemTitleOf(node, tree) : (markerTitle({ name: nameAt(path), path }) ?? nameAt(path))),
    taskKey: task?.key ?? null,
  };
}

/** The things a run changed, each once, in the order they came. */
export function changeRows(files: readonly RunFileChange[], tree: TreeState): ChangeRow[] {
  return rowsOf(files, [], tree);
}

function rowsOf(files: readonly RunFileChange[], paths: readonly string[], tree: TreeState): ChangeRow[] {
  const rows = new Map<string, ChangeRow>();
  const every = [...files.map(({ path }) => path), ...paths];
  const add = (row: Omit<ChangeRow, "files">, file: RunFileChange | null) => {
    const found = rows.get(row.key) ?? { ...row, files: [] };
    if (file) found.files.push(file);
    rows.set(row.key, found);
  };
  // Otterflo draws a design's preview by itself: nobody made that.
  for (const file of files) if (!isDrawn(file.path, every)) add(rowOf(getNode(tree, file.nodeId), file.nodeId, file.path, tree), file);
  for (const path of paths) if (!isDrawn(path, every)) add(rowOf(tree.loaded ? nodeAtPath(tree, path) : undefined, null, path, tree), null);
  return [...rows.values()];
}

export interface ChangedThings {
  /** What gets a card. */
  rows: ChangeRow[];
  /** The names of what isn't there to open: it was deleted or moved, or this reader can't open it. Never say which. */
  rest: string[];
}

/** A path without its team folder: the one part of it that changes under an older run. */
const inFolder = (path: string) => path.split("/").slice(2).join("/").toLowerCase();

/**
 * What a run changed, for one reader: `files` with their versions, and those of `paths` that came
 * without. `stays` keeps the card of a thing that is gone: one the reader just undid.
 */
export function changedThings(paths: readonly string[], files: readonly RunFileChange[], tree: TreeState, stays: (row: ChangeRow) => boolean = () => false): ChangedThings {
  const counted = new Set(files.flatMap(({ path }) => [path, inFolder(path)]));
  // A counted file has its newer path when its team folder has another name since: the old one is no other file.
  const others = paths.filter((path) => !counted.has(path) && (!counted.has(inFolder(path)) || nodeAtPath(tree, path) !== undefined));
  const rows = rowsOf(files, others, tree);
  const isHere = (row: ChangeRow) => !tree.loaded || row.node !== null || stays(row);
  const names = rows.filter((row) => !isHere(row)).map((row) => (row.taskKey && row.taskKey !== row.name ? `${row.taskKey} ${row.name}` : row.name));
  return { rows: rows.filter(isHere), rest: [...new Set(names)] };
}

// What a card says ------------------------------------------------------------------------------

/** What says how much changed in a thing. */
export type Measure =
  /** The run made it. */
  | { by: "new" }
  /** Counted without reading anything. */
  | { by: "number"; count: number }
  /** Read from two versions of one file, as the pages and sheets of History are. */
  | { by: "versions"; read: "page" | "sheet"; file: RunFileChange }
  | { by: "lines"; added: number; removed: number }
  /** It changed, and nothing says how much: a picture, a PDF, a model, a text too large to compare. */
  | { by: "changed" }
  /** Nobody counted (yet). */
  | { by: "unknown" };

/** A sheet of this size or more isn't read for a number. Texts that large the server doesn't count either. */
const MOST_BYTES = 1024 * 1024;

export function measureOf(row: ChangeRow, tree: TreeState): Measure {
  const [first] = row.files;
  if (!first) return { by: "unknown" };
  const marker = row.kind === "design" ? MANIFEST_FILE : row.kind === "skill" ? "skill.md" : null;
  if (marker ? row.files.some((file) => file.baseVersion === 0 && nameAt(file.path).toLowerCase() === marker) : first.baseVersion === 0) return { by: "new" };

  if (row.kind === "design") {
    const screens = designArtboards(row, tree).length;
    return screens ? { by: "number", count: screens } : { by: "changed" };
  }
  if (row.files.length > 1) return linesOf(row.files);
  const node = getNode(tree, first.nodeId);
  const kind = fileKind(node?.name ?? nameAt(first.path), node?.mediaType ?? null);
  const isText = first.added !== null;
  if (kind === "markdown") return isText ? { by: "versions", read: "page", file: first } : { by: "changed" };
  if (isSheetKind(kind)) return isText || (kind === "xlsx" && (node?.size ?? 0) < MOST_BYTES) ? { by: "versions", read: "sheet", file: first } : { by: "changed" };
  return linesOf(row.files);
}

function linesOf(files: readonly RunFileChange[]): Measure {
  const counted = files.filter((file) => file.added !== null || file.removed !== null);
  if (!counted.length) return { by: "changed" };
  const sum = (side: "added" | "removed") => counted.reduce((total, file) => total + (file[side] ?? 0), 0);
  return { by: "lines", added: sum("added"), removed: sum("removed") };
}

const blue = (text: string): ChangeTag[] => [{ tone: "blue", text }];

/**
 * The tag of a card, the first that is true: "New", then "2 changes" for pages, sheets and designs,
 * then "+64 −21" for code and other text, then "Changed". None while it isn't known. `count` is what
 * was read of two versions: undefined while they are read, null when they can't be.
 */
export function measureTags(measure: Measure, count?: number | null): ChangeTag[] {
  switch (measure.by) {
    case "new":
      return blue("New");
    case "number":
      return blue(changesText(measure.count));
    case "versions": {
      if (count === undefined) return [];
      if (count !== null) return blue(changesText(count));
      const lines = linesOf([measure.file]);
      return measureTags(lines.by === "lines" ? lines : { by: "changed" });
    }
    case "lines":
      return changeTags({ changes: { added: measure.added, removed: measure.removed, files: 1 } });
    case "changed":
      return blue("Changed");
    case "unknown":
      return [];
  }
}

/** A design's artboards among its changed files: those in its `artboards` folder. */
export function designArtboards(row: ChangeRow, tree: TreeState): RunFileChange[] {
  if (row.kind !== "design") return [];
  return row.files.filter((file) => {
    const node = getNode(tree, file.nodeId);
    const parent = node?.parentId ? getNode(tree, node.parentId) : undefined;
    // One that is gone goes by where it was.
    if (!node) return /\/artboards\/[^/]+$/i.test(file.path) && isArtboardFileName(nameAt(file.path));
    return parent?.name.toLowerCase() === "artboards" && parent.parentId === row.node?.id && isArtboardFileName(node.name);
  });
}
