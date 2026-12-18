import type { DiffFileStatus, DiffFileSummary, DiffStats } from "@otterflo/diff";
import type { GitChangesEvent, MoreFiles } from "./types";

/*
 * Reading the `git.changes` run event (contracts/git-changes.md, "Events"): fields the client
 * doesn't know are dropped, and an event that isn't what the contract says is left out.
 */

type Data = Record<string, unknown>;

const STATUSES: readonly DiffFileStatus[] = ["added", "modified", "deleted", "renamed", "copied"];
const int = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const object = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);

export function readStats(value: unknown): DiffStats | null {
  const data = object(value);
  if (!data) return null;
  const files = int(data.files);
  const additions = int(data.additions);
  const deletions = int(data.deletions);
  return files === null || additions === null || deletions === null ? null : { files, additions, deletions };
}

export function readMoreFiles(value: unknown): MoreFiles {
  const data = object(value);
  return { count: int(data?.count) ?? 0, additions: int(data?.additions) ?? 0, deletions: int(data?.deletions) ?? 0 };
}

export function readFileSummary(value: unknown): DiffFileSummary | null {
  const data = object(value);
  const path = str(data?.path);
  if (!data || !path) return null;
  const status = STATUSES.includes(data.status as DiffFileStatus) ? (data.status as DiffFileStatus) : "modified";
  return {
    path,
    oldPath: str(data.oldPath),
    status,
    additions: int(data.additions) ?? 0,
    deletions: int(data.deletions) ?? 0,
    binary: data.binary === true,
    generated: data.generated === true,
  };
}

/** The event's data, or null when it isn't one. */
export function readGitChanges(data: Data): GitChangesEvent | null {
  const turn = int(data.turn);
  const mountId = str(data.mountId);
  const repo = str(data.repo);
  const branch = str(data.branch);
  if (turn === null || !mountId || !repo || !branch) return null;
  const files = Array.isArray(data.files) ? data.files.map(readFileSummary).filter((file): file is DiffFileSummary => file !== null) : [];
  const moreFiles = readMoreFiles(data.moreFiles);
  const stats = readStats(data.stats) ?? {
    files: files.length + moreFiles.count,
    additions: files.reduce((sum, file) => sum + file.additions, moreFiles.additions),
    deletions: files.reduce((sum, file) => sum + file.deletions, moreFiles.deletions),
  };
  return { turn, mountId, repo, path: str(data.path) ?? "", branch, baseBranch: str(data.baseBranch) ?? "main", stats, files, moreFiles };
}
