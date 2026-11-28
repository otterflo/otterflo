/**
 * Words for the workspace folder pages (D18a, D18b): the preview tree, the folder's summary line
 * and each row's state. Framework-free.
 */
import type { FolderPlanRow, FolderRow, FolderStatus } from "./bridge";
import { formatBytes } from "./format";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A line of D18a's preview tree. */
export interface TreeLine {
  /** `├─ `, `│  └─ `: the drawing before the name. */
  prefix: string;
  /** `web/`, padded so the notes line up. */
  name: string;
  repo: boolean;
  /** `git clone · main` for a repo folder. */
  note: string | null;
}

/**
 * D18a's preview: each row as a line of a tree under the folder, its repo folders marked
 * "git clone · <default branch>", their notes in one column.
 */
export function treeLines(rows: readonly FolderPlanRow[]): TreeLine[] {
  const isLast = (index: number) => {
    const depth = rows[index]!.depth;
    for (let next = index + 1; next < rows.length; next += 1) {
      const other = rows[next]!.depth;
      if (other < depth) return true;
      if (other === depth) return false;
    }
    return true;
  };
  const width = Math.max(10, ...rows.filter((row) => row.kind === "repo").map((row) => row.name.length + 1)) + 2;
  const open: boolean[] = [];
  return rows.map((row, index) => {
    const last = isLast(index);
    open.length = row.depth;
    const prefix = open.map((more) => (more ? "│  " : "   ")).join("") + (last ? "└─ " : "├─ ");
    open[row.depth] = !last;
    const name = `${row.name}/`;
    const repo = row.kind === "repo";
    return {
      prefix,
      name: repo ? name.padEnd(width) : name,
      repo,
      note: repo && row.repo ? `git clone · ${row.repo.defaultBranch}` : null,
    };
  });
}

/** `acme`, the folder's own name, from its path. */
export function folderName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** D18b's line under the folder: "Documents up to date · 2.4 GB · 1 repo still copying". */
export function folderSummary(status: Pick<FolderStatus, "state" | "pending" | "spaceUsed" | "repos">): { text: string; tone: "ok" | "busy" | "warn" | "muted" } {
  const documents: Record<FolderStatus["state"], { text: string; tone: "ok" | "busy" | "warn" | "muted" }> = {
    synced: { text: "Documents up to date", tone: "ok" },
    syncing: { text: status.pending > 0 ? `Syncing ${plural(status.pending, "file", "files")}` : "Syncing documents", tone: "busy" },
    paused: { text: "Syncing paused", tone: "muted" },
    offline: { text: "Offline, waiting to sync", tone: "muted" },
    error: { text: "Some documents can’t sync", tone: "warn" },
  };
  const first = documents[status.state];
  const parts = [first.text];
  if (status.spaceUsed !== null) parts.push(formatBytes(status.spaceUsed));
  if (status.repos.copying > 0) parts.push(`${plural(status.repos.copying, "repo", "repos")} still copying`);
  return { text: parts.join(" · "), tone: first.tone };
}

/** "Otterflo sync" or "git · alex/rate-limits": who keeps a row. */
export function keptBy(row: Pick<FolderRow, "keptBy" | "branch">): string | null {
  if (row.keptBy === "otterflo") return "Otterflo sync";
  if (row.keptBy === "git") return row.branch ? `git · ${row.branch}` : "git";
  return null;
}

/** What a row's "On this Mac" says, and the one action it offers. */
export interface RowState {
  kind: "ok" | "syncing" | "pull" | "changes" | "cloning" | "waiting" | "problem" | "leftOut";
  text: string;
  action: "pull" | "retry" | "add" | null;
}

export function rowState(row: FolderRow): RowState {
  if (row.kind !== "repo") {
    if (row.state === "leftOut") {
      return { kind: "leftOut", text: row.message ?? "Left out on this Mac", action: row.message ? null : "add" };
    }
    if (row.state === "syncing") return { kind: "syncing", text: `Syncing ${plural(row.pending, "file", "files")}`, action: null };
    return { kind: "ok", text: "Up to date", action: null };
  }
  switch (row.state) {
    case "waiting":
      return { kind: "waiting", text: "Waiting to clone", action: null };
    case "cloning":
      return { kind: "cloning", text: "Cloning", action: null };
    case "changes":
      return { kind: "changes", text: `${plural(row.changed, "changed file", "changed files")}, yours`, action: null };
    case "behind":
      return { kind: "pull", text: `${plural(row.behind, "new commit", "new commits")} on GitHub`, action: "pull" };
    case "ahead":
      return { kind: "changes", text: `${plural(row.ahead, "commit", "commits")} not on GitHub`, action: null };
    case "blocked":
    case "failed":
      return { kind: "problem", text: row.message ?? "Git couldn’t clone it", action: "retry" };
    default:
      return { kind: "ok", text: "Up to date", action: null };
  }
}

/** The settings page of a drive's or folder's workspace on this Mac (D18a, D18b). */
export function folderTarget(driveId: string): { to: string; params: Record<string, string> } {
  return { to: "/w/$workspace/settings/this-mac/drives/$drive", params: { drive: driveId } };
}
