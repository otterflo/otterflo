import { useQuery } from "@tanstack/react-query";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { githubStatusQuery, isNotBuilt, isUnavailable, mountsQuery } from "@/features/github/api";
import type { GithubStatus, RepoMount } from "@/features/github/types";
import type { UnreadReason } from "./list";

/*
 * The repositories a person can open, and why there are none.
 */

/** What stands between a workspace and its first change. */
export type NoCode = "not_set_up" | "not_connected" | "no_repository";

/** Why there is nothing in Code. Null when there is a repository, and while nobody knows. */
export function noCode({ repos, status, error }: { repos: readonly unknown[] | undefined; status: Pick<GithubStatus, "configured" | "installation"> | undefined; error?: unknown }): NoCode | null {
  if (repos?.length) return null;
  if (status?.configured === false || isNotBuilt(error) || (isUnavailable(error) && !status)) return "not_set_up";
  if (!repos || !status) return null;
  return status.installation ? "no_repository" : "not_connected";
}

export interface Repos {
  repos: readonly RepoMount[];
  /** Known: how many there are, and with none why. */
  loaded: boolean;
  failed: boolean;
  retry: () => void;
  nothing: NoCode | null;
}

const NONE: readonly RepoMount[] = [];

export function useRepos(workspaceId: string): Repos {
  const mounts = useQuery(mountsQuery(workspaceId));
  // Only a workspace without a repository has to know why.
  const empty = mounts.data?.length === 0 || mounts.isError;
  const status = useQuery({ ...githubStatusQuery(workspaceId), enabled: empty });
  const nothing = empty ? noCode({ repos: mounts.data, status: status.data, error: mounts.error ?? status.error }) : null;
  return {
    repos: mounts.data ?? NONE,
    loaded: mounts.isSuccess && !(empty && status.isPending),
    failed: mounts.isError && nothing === null && !status.isPending,
    retry: () => {
      void mounts.refetch();
      void status.refetch();
    },
    nothing,
  };
}

/** The team folder a repository is in: a new chat about something of it works there. */
export function useTeamRoot(repo: Pick<RepoMount, "teamId"> | null | undefined): string | null {
  const { byRoot } = useTeamsByRoot();
  return [...byRoot.values()].find(({ id }) => id === repo?.teamId)?.rootId ?? null;
}

/** Whether GitHub can be read for it. One that can't is listed all the same, and says why. */
export const isConnected = (repo: Pick<RepoMount, "status">): boolean => repo.status !== "disconnected";

/** Why the newest changes of a repository may be missing: GitHub couldn't be asked just now. */
export function unreadWords(repo: Pick<RepoMount, "statusReason">, reason: UnreadReason): string {
  if (reason === "rate_limited") return "GitHub's limit is used up for now, so newer changes may be missing.";
  if (reason === "unreachable") return "GitHub didn't answer, so newer changes may be missing.";
  if (repo.statusReason === "suspended") return "The GitHub app is suspended on GitHub.";
  if (repo.statusReason === "removed_from_app") return "The GitHub app can't see it anymore.";
  return "GitHub isn't connected.";
}
