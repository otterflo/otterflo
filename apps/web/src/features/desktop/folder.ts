/**
 * Words for the workspace folder pages (D18a, D18b, and D22b–D28 on "Desktop · Extras"): the
 * preview tree, the folder's summary line, each row's state, This computer's strip of team folders
 * and repos, and leaving a team folder out. Framework-free.
 */
import type { DriveSyncStatus, FolderPlanRow, FolderRow, FolderStatus } from "./bridge";
import { formatBytes } from "./format";
import { pathName } from "./platform";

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

/** `acme`, the folder's own name, from its path (`~/Code/acme`, `C:\Users\alex\Otterflo\acme`). */
export function folderName(path: string): string {
  return pathName(path);
}

/** How the folder's sync stands, for its tag, and what is quiet beside it: "2.4 GB · 1 repo still copying". */
export function folderSummary(status: Pick<FolderStatus, "state" | "pending" | "spaceUsed" | "repos">): { text: string; tone: "green" | "blue" | "red" | "gray"; line: string | null } {
  const documents: Record<FolderStatus["state"], { text: string; tone: "green" | "blue" | "red" | "gray" }> = {
    synced: { text: "Documents up to date", tone: "green" },
    syncing: { text: status.pending > 0 ? `Syncing ${plural(status.pending, "file", "files")}` : "Syncing documents", tone: "blue" },
    paused: { text: "Syncing paused", tone: "gray" },
    offline: { text: "Offline, waiting to sync", tone: "gray" },
    error: { text: "Some documents can’t sync", tone: "red" },
  };
  const parts: string[] = [];
  if (status.spaceUsed !== null) parts.push(formatBytes(status.spaceUsed));
  if (status.repos.copying > 0) parts.push(`${plural(status.repos.copying, "repo", "repos")} still copying`);
  return { ...documents[status.state], line: parts.join(" · ") || null };
}

/** "Otterflo sync", "git · alex/rate-limits", or "git · your own clone" for a folder that is the person's own checkout. */
export function keptBy(row: Pick<FolderRow, "keptBy" | "branch" | "kind" | "state">): string | null {
  if (row.keptBy === "otterflo") return "Otterflo sync";
  if (row.keptBy === "git" && row.kind !== "repo" && row.state === "checkout") return "git · your own clone";
  if (row.keptBy === "git") return row.branch ? `git · ${row.branch}` : "git";
  return null;
}

/** Whether a row is the person's own git checkout (D24b): an older app said so in a left-out row's message. */
export function isCheckout(row: Pick<FolderRow, "kind" | "state" | "message">): boolean {
  return row.kind !== "repo" && (row.state === "checkout" || (row.state === "leftOut" && row.message !== null));
}

/** What a row's "On this computer" says, and the one action it offers. */
export interface RowState {
  kind: "ok" | "syncing" | "leaving" | "pull" | "push" | "changes" | "cloning" | "waiting" | "problem" | "leftOut" | "checkout";
  text: string;
  action: "pull" | "retry" | "add" | null;
  /** The whole story behind a short state (a blocked clone's sentence), for its tooltip. */
  detail?: string;
  /** Offer Show in Finder (or the file manager) beside the action (a blocked clone: what's in the way is there). */
  reveal?: boolean;
}

export function rowState(row: FolderRow): RowState {
  if (row.kind !== "repo") {
    if (isCheckout(row)) return { kind: "checkout", text: "Not synced: git keeps it", action: null };
    if (row.state === "leftOut") return { kind: "leftOut", text: "Left out on this computer", action: "add" };
    // Leaving it out (D27): its changes upload first, then it is left out.
    if (row.state === "leaving") return { kind: "leaving", text: row.pending > 0 ? uploadFirst(row.pending) : "Syncing", action: null };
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
      return { kind: "push", text: `${plural(row.ahead, "commit", "commits")} to push`, action: null };
    case "blocked":
      return { kind: "problem", text: "Folder isn’t empty", action: "retry", reveal: true, ...(row.message ? { detail: row.message } : {}) };
    case "failed":
      return { kind: "problem", text: row.message ?? "Git couldn’t clone it", action: "retry", ...(row.message ? { detail: row.message } : {}) };
    default:
      return { kind: "ok", text: "Up to date", action: null };
  }
}

/** "3 changes upload first": what leaving a team folder out waits for (D27). */
export function uploadFirst(pending: number): string {
  return `${plural(pending, "change", "changes")} upload first`;
}

/** This computer's strip under the folder card (D22b): the team folders and repos, in two short facts. */
export interface FolderStrip {
  teams: FolderRow[];
  /** "3 team folders · 1 left out". */
  teamsText: string;
  /** "3 repos · 1 to pull", or null without repos. */
  reposText: string | null;
}

export function folderStrip(rows: readonly FolderRow[]): FolderStrip {
  const teams = rows.filter((row) => row.kind === "team");
  const leftOut = teams.filter((row) => row.state === "leftOut").length;
  const syncing = teams.length - leftOut;
  const teamsText = [plural(syncing, "team folder", "team folders"), ...(leftOut > 0 ? [`${leftOut} left out`] : [])].join(" · ");
  const repos = rows.filter((row) => row.kind === "repo");
  if (repos.length === 0) return { teams, teamsText, reposText: null };
  const count = (states: string[]) => repos.filter((repo) => states.includes(repo.state)).length;
  const facts: [number, string][] = [
    [count(["blocked", "failed"]), "can’t clone"],
    [count(["behind"]), "to pull"],
    [count(["waiting", "cloning"]), "still copying"],
    [count(["ahead"]), "to push"],
  ];
  const first = facts.find(([n]) => n > 0);
  return { teams, teamsText, reposText: [plural(repos.length, "repo", "repos"), ...(first ? [`${first[0]} ${first[1]}`] : [])].join(" · ") };
}

/**
 * D27's picture: the team folder being left out and its neighbors on each side, at most three,
 * as they are in the folder here and in Otterflo.
 */
export function leaveOutNeighbors(rows: readonly FolderRow[], path: string): { row: FolderRow; leaving: boolean }[] {
  const teams = rows.filter((row) => row.kind === "team");
  const at = teams.findIndex((row) => row.path.toLowerCase() === path.toLowerCase());
  if (at < 0) return [];
  const start = Math.max(0, Math.min(at - 1, teams.length - 3));
  return teams.slice(start, start + 3).map((row, index) => ({ row, leaving: start + index === at }));
}

/** Whether D27 offers "Also move its files here to the Trash": never with a repo inside. */
export function canTrash(team: Pick<FolderRow, "path" | "repoInside">, rows: readonly Pick<FolderRow, "kind" | "path">[]): boolean {
  if (team.repoInside) return false;
  const prefix = `${team.path.toLowerCase()}/`;
  return !rows.some((row) => row.kind === "repo" && row.path.toLowerCase().startsWith(prefix));
}

/** Where a drive's clones are, as the person knows it (contracts/desktop.md, "Repo folders on a drive"). */
export const DRIVE_CLONES = "~/Otterflo/.repos";

/** A drive's repos from `syncStatus()`, or null when the app is older than drives with repos (the section then doesn't show). */
export function driveRepos(statuses: readonly DriveSyncStatus[] | undefined, driveId: string): FolderRow[] | null {
  const status = statuses?.find((item) => item.driveId === driveId);
  return status?.repos ?? null;
}

/**
 * A drive's repos that aren't on this computer yet, for the Drives page: not cloned (waiting,
 * cloning, failed or blocked) or cloned and not in the drive yet. A clone the app hasn't checked
 * yet (waiting, with its folder already here) is on this computer.
 */
export function reposNotHere(rows: readonly FolderRow[] | null | undefined): FolderRow[] {
  return (rows ?? []).filter((row) => {
    if (row.kind !== "repo") return false;
    if (row.state === "cloning" || row.state === "failed" || row.state === "blocked") return true;
    if (row.state === "waiting") return !row.localPath;
    return row.linked === false;
  });
}

/** "Tries again in 5 min": a failed repo's next try on its own, from `now` (milliseconds since 1970). */
export function retryText(retryAt: number | null | undefined, now: number): string | null {
  if (retryAt == null) return null;
  const minutes = Math.ceil((retryAt - now) / 60_000);
  if (minutes <= 0) return "Tries again in a moment";
  if (minutes >= 60) return "Tries again in an hour";
  return `Tries again in ${minutes} min`;
}

/** The Drives page's line under a repo not on this computer: why, and what happens next. Null when its state says it all. */
export function notHereLine(row: FolderRow, now: number): string | null {
  if (row.state === "failed") return [row.message ?? "Git couldn’t clone it.", retryText(row.retryAt, now)].filter(Boolean).join(" · ");
  if (row.state === "blocked") return row.message;
  if (row.linked === false && !["waiting", "cloning"].includes(row.state)) return "Cloned. It appears in the drive once its folder there is free.";
  return null;
}

/** The remove warning's line for a drive's clones, which stay: "2 repos stay in ~/Otterflo/.repos: they may hold work that isn't pushed." */
export function reposStay(count: number): string | null {
  if (count === 0) return null;
  return `${plural(count, "repo stays", "repos stay")} in ${DRIVE_CLONES}: ${count === 1 ? "it" : "they"} may hold work that isn’t pushed.`;
}

/** The settings page of a drive's or folder's workspace on this computer (D18a, D18b). */
export function folderTarget(driveId: string): { to: string; params: Record<string, string> } {
  return { to: "/w/$workspace/settings/this-mac/drives/$drive", params: { drive: driveId } };
}
