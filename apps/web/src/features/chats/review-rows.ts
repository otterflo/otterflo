import { designDisplayName, isArtboardFileName } from "@otterflo/design";
import { getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isTaskFilePath } from "@/features/files/display-name";
import { fileKind, isSheetKind } from "@/features/files/file-kinds";
import { designOf } from "@/features/files/open-node";
import type { ReviewFile } from "@/features/runs/to-review";
import type { ChangeSubject } from "./change-lines";

/*
 * The review card's rows (First Light, "File review" and the split views): one per thing a person
 * decides on. A file is its own row; a task's file is the task (its status, its title, its key);
 * the files of one design (its artboards, its design.json, its assets) are one row, the design,
 * so Keep and Rewind take them together and the card says "Gift guide", not an artboard's file.
 * Plain functions over the tree.
 */

export interface ReviewRow {
  /** The file's node id, or the design's. */
  key: string;
  kind: "file" | "task" | "design";
  /** What Keep and Rewind act on: the file, or each of the design's files that waits. */
  files: ReviewFile[];
  /** What opens: the file, or the design's folder. */
  node: TreeNode;
  path: string;
  /** The file's name, a task's title, a design's name. */
  name: string;
  /** A task's key, from its file's name: `HC-32`. */
  taskKey: string | null;
}

/** `HC-32 Confirm the shipping cutoff.md` → `HC-32` and `Confirm the shipping cutoff`, as the API names task files. */
const TASK_FILE = /^([A-Za-z]{2,5}-[0-9]{1,9})(?:\s+(.*?))?\.md$/i;

export function taskFileParts(name: string): { key: string; title: string } | null {
  const match = TASK_FILE.exec(name.trim());
  if (!match) return null;
  const key = match[1]!.toUpperCase();
  return { key, title: match[2]?.trim() || key };
}

/** The rows for the files that wait, in their order (newest change first). */
export function reviewRows(files: readonly ReviewFile[], tree: TreeState): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const designs = new Map<string, ReviewRow>();
  for (const file of files) {
    const design = tree.loaded ? designOf(tree, file.nodeId) : null;
    if (design) {
      const row = designs.get(design.id);
      if (row) {
        row.files.push(file);
        continue;
      }
      const made: ReviewRow = {
        key: design.id,
        kind: "design",
        files: [file],
        node: design,
        path: pathOf(tree, design.id) ?? design.path,
        name: designDisplayName(design.name),
        taskKey: null,
      };
      designs.set(design.id, made);
      rows.push(made);
      continue;
    }
    const task = isTaskFilePath(file.path) ? taskFileParts(file.name) : null;
    rows.push({
      key: file.nodeId,
      kind: task ? "task" : "file",
      files: [file],
      node: file.node,
      path: file.path,
      name: task?.title ?? file.name,
      taskKey: task?.key ?? null,
    });
  }
  return rows;
}

/** What a row's line is read from: one file, and what it is. */
export interface ChangeSource {
  file: ReviewFile;
  subject: ChangeSubject;
  /** How its versions read: as text, or as a sheet's rows (CSV, TSV, XLSX). */
  read: "text" | "sheet";
}

/**
 * The file a row's line comes from, or null when nothing cheap says what changed: an image, a
 * PDF, a design whose changes aren't one artboard's (`artboards` says how many it changed).
 */
export function changeSource(row: ReviewRow, tree: TreeState): ChangeSource | null {
  if (row.kind === "design") {
    const artboards = designArtboards(row, tree);
    return artboards.length === 1 ? { file: artboards[0]!, subject: "artboard", read: "text" } : null;
  }
  const file = row.files[0]!;
  if (row.kind === "task") return { file, subject: "task", read: "text" };
  const kind = fileKind(file.name, file.node.mediaType);
  if (kind === "markdown") return { file, subject: "page", read: "text" };
  if (kind === "text") return { file, subject: "text", read: "text" };
  if (isSheetKind(kind)) return { file, subject: "sheet", read: "sheet" };
  return null;
}

/** A design row's artboards: its files in the design's `artboards` folder. */
export function designArtboards(row: ReviewRow, tree: TreeState): ReviewFile[] {
  if (row.kind !== "design") return [];
  return row.files.filter((file) => {
    const parent = file.node.parentId ? getNode(tree, file.node.parentId) : undefined;
    return parent?.name.toLowerCase() === "artboards" && parent.parentId === row.node.id && isArtboardFileName(file.name);
  });
}
