import { pullListSearch, readPullFilters } from "./pull-list/api";
import type { PullListFilters } from "./pull-list/types";
import { repoTabOf, repoTabParam, tabSearch, type RepoTab } from "./repo-tabs";
import type { RepoMount } from "./types";

/*
 * Where somebody is in a repository, and the address of that in Code: which part of it, at which branch and
 * in which folder or file, and which of its pull requests. Plain functions, tested without a DOM.
 */

export interface RepoSpot {
  tab: RepoTab;
  /** The branch whose files show. */
  branch: string;
  /** Its folder that is open; "" is the top. */
  folder: string;
  /** The file that shows in the folder's place. Always null in Files. */
  file: string | null;
  pulls: PullListFilters;
}

/** What a repository's address in Code says after its name. It leaves out what is as it is at first. */
export interface RepoSearch {
  tab?: Exclude<RepoTab, "code">;
  branch?: string;
  folder?: string;
  /** The file that is open. */
  path?: string;
  state?: string;
  view?: string;
  author?: string;
  checks?: string;
  q?: string;
  sort?: string;
  cursor?: string;
}

/** A word in an address. One of digits alone may come as a number. */
const word = (value: unknown): string | undefined => (typeof value === "string" && value ? value : typeof value === "number" ? String(value) : undefined);

export function readRepoSearch(search: Record<string, unknown>): RepoSearch {
  const pulls = readPullFilters({ ...search, author: word(search.author), q: word(search.q) });
  return { tab: repoTabParam(search.tab), branch: word(search.branch), folder: word(search.folder), path: word(search.path), ...pullSearch(pulls) };
}

const AS_AT_FIRST = { state: undefined, view: undefined, author: undefined, checks: undefined, q: undefined, sort: undefined, cursor: undefined };

const pullSearch = (filters: PullListFilters): Partial<RepoSearch> => ({ ...AS_AT_FIRST, ...Object.fromEntries(new URLSearchParams(pullListSearch(filters))) });

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export function spotOf(search: RepoSearch, main: string): RepoSpot {
  return {
    tab: repoTabOf(search.tab),
    branch: search.branch ?? main,
    folder: search.path ? folderOf(search.path) : (search.folder ?? ""),
    file: search.path ?? null,
    pulls: readPullFilters({ ...search }),
  };
}

/** What changes in the address on the way there. */
export function searchOf(to: Partial<RepoSpot>, main: string): RepoSearch {
  return {
    ...(to.tab ? { tab: tabSearch(to.tab) } : {}),
    ...(to.branch ? { branch: to.branch === main ? undefined : to.branch } : {}),
    ...(to.file ? { path: to.file, folder: undefined } : to.folder !== undefined ? { folder: to.folder || undefined, path: undefined } : {}),
    ...(to.pulls ? pullSearch(to.pulls) : {}),
  };
}

/** The branch a repository shows at first. */
export const mainOf = (mount: Pick<RepoMount, "defaultBranch">): string => mount.defaultBranch ?? "main";
