/*
 * Words and order for task ↔ design links (contracts/icons-and-design-links.md): plain helpers,
 * with no imports, so the file bar can use them without pulling in the task screens.
 */

const segments = (path: string) => path.split("/").filter(Boolean);
const lower = (path: string) => segments(path).join("/").toLowerCase();

/** Whether `path` is at or inside `folder`, by whole names, in any case. */
export function isInside(path: string, folder: string): boolean {
  const inner = lower(path);
  const outer = lower(folder);
  return outer === "" || inner === outer || inner.startsWith(`${outer}/`);
}

/** "2 linked" beside the Designs heading; nothing when none are linked. */
export function designsNote(count: number): string | null {
  return count === 0 ? null : `${count} linked`;
}

/** A design's new name from its task: the title, without characters file names can't hold. */
export function newDesignName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
  return clean || "Untitled design";
}

/**
 * The designs a task's picker offers: not linked yet, those in the task's own folder (its project,
 * or its team folder) first, newest first within each group as `designs` comes.
 */
export function designChoices<T extends { node: { id: string }; folderPath: string }>(designs: readonly T[], folder: string | null, linked: ReadonlySet<string>): T[] {
  const open = designs.filter((design) => !linked.has(design.node.id));
  if (!folder) return open;
  return [...open.filter((design) => isInside(design.folderPath, folder)), ...open.filter((design) => !isInside(design.folderPath, folder))];
}

/**
 * The tasks a design's picker offers: not linked yet, those in the design's own folder (its
 * project) first, then its team's, then the rest, keeping the list's order within each group.
 */
export function taskChoices<T extends { id: string | null; path: string }>(tasks: readonly T[], designPath: string, linked: ReadonlySet<string>): T[] {
  const parts = segments(designPath);
  const folder = `/${parts.slice(0, -1).join("/")}`;
  const team = parts[0] ? `/${parts[0]}` : "/";
  const rank = (task: T) => (isInside(task.path, folder) ? 0 : isInside(task.path, team) ? 1 : 2);
  return tasks
    .filter((task) => task.id && !linked.has(task.id))
    .map((task, index) => ({ task, index, rank: rank(task) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.task);
}
