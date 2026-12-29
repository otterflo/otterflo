import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileViewed } from "@/features/diff";
import { applyChangesUpdated, changeSetQuery, changesKeys, commitsQuery, turnsQuery } from "@/features/github/changes/api";
import type { BranchCommit, ChangeSet, ChangesQuery, Conversation, GithubChangesUpdated } from "@/features/github/changes/types";
import { pullKeys } from "@/features/github/pull/api";
import { usePullScope } from "@/features/github/pull/context";
import { blobShaFor, personLabel } from "@/features/github/pull/format";
import type { PullCommit, PullConversation, PullFiles } from "@/features/github/pull/types";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import type { TurnPick } from "./address";
import type { ReviewCommit, ReviewScope } from "./review-view";

/** The conversation a pull request came from, as the routes of its branch take it; null for someone who can't open it. */
export function conversationOf(from: Pick<PullConversation, "chatId" | "taskId"> | null, workspaceId: string): Conversation | null {
  if (from?.taskId) return { kind: "task", taskId: from.taskId, workspaceId };
  return from?.chatId ? { kind: "chat", chatId: from.chatId } : null;
}

const NOBODY: Conversation = { kind: "chat", chatId: "" };

export type ReadQuery = Exclude<ChangesQuery, { scope: "turns" } | { scope: "commits"; sha?: undefined }>;

/**
 * What a conversation did on its branch in one repository: all of it, turn by turn, commit by commit. It
 * reads only what is on screen, and again when the person's events say that something moved, or every 15
 * seconds while those don't come.
 */
export function useBranchReads(conversation: Conversation | null, mountId: string, at: { scope: ReviewScope; turn: TurnPick | null; commit: string | null }) {
  const queryClient = useQueryClient();
  const live = useMeEventsConnected();
  const on = conversation ?? NOBODY;
  const has = conversation !== null;
  const poll = { poll: !live };

  useMeEvent<GithubChangesUpdated>("github.changes.updated", (event) => {
    if (has && event.mountId === mountId && (on.kind === "task" ? event.taskId === on.taskId : event.chatId === on.chatId)) applyChangesUpdated(queryClient, event);
  });
  // Back after the stream was gone: what it missed is read again.
  const key = JSON.stringify(on);
  useEffect(() => {
    if (live && has) void queryClient.invalidateQueries({ queryKey: changesKeys.branch(JSON.parse(key) as Conversation, mountId) });
  }, [live, has, key, mountId, queryClient]);

  const whole = useQuery({ ...changeSetQuery(on, mountId, { scope: "branch" }, poll), enabled: has && at.scope === "all" });
  const turns = useQuery({ ...turnsQuery(on, mountId, poll), enabled: has && at.scope === "turns" });
  const newest = turns.data?.turns[0];
  const turn = at.turn ?? (newest ? { runId: newest.runId, turn: newest.turn } : null);
  const ofTurn = useQuery({ ...changeSetQuery(on, mountId, { scope: "turn", runId: turn?.runId ?? "", turn: turn?.turn ?? 0 }, poll), enabled: has && at.scope === "turns" && turn !== null });
  const commits = useQuery({ ...commitsQuery(on, mountId, poll), enabled: has && at.scope === "commits" });
  const commit = at.commit ?? commits.data?.commits[0]?.sha ?? null;
  const ofCommit = useQuery({ ...changeSetQuery(on, mountId, { scope: "commits", sha: commit ?? "" }, poll), enabled: has && at.scope === "commits" && commit !== null });
  const query: ReadQuery = at.scope === "all" ? { scope: "branch" } : at.scope === "turns" ? { scope: "turn", runId: turn?.runId ?? "", turn: turn?.turn ?? 0 } : { scope: "commits", sha: commit ?? "" };
  return { whole, turns, turn, ofTurn, commits, commit, ofCommit, query };
}

/** A commit of a conversation's branch, for the list. An agent's says the agent, as everywhere. */
export const branchCommit = ({ sha, subject, author, date, pushed, newToYou }: BranchCommit): ReviewCommit => ({ sha, subject, by: author, at: date, pushed, newToYou });

/** A commit as GitHub knows it: everything there is on GitHub, and nobody counts what is new. */
export const pullCommit = ({ sha, subject, author, date }: PullCommit): ReviewCommit => ({
  sha,
  subject,
  by: author ? { name: personLabel(author).name, agent: author.kind === "agent" && author.agent ? { id: author.agent.id, name: author.agent.name } : null } : null,
  at: date,
  pushed: true,
  newToYou: false,
});

/** Says that this person has read a file of a pull request, or hasn't. The mark is there at once, and goes back when that didn't work. */
export function useViewedOnPull() {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const key = pullKeys.files(where.workspaceId, where.mountId, where.number, page.headSha);
  const put = (path: string, mark: FileViewed | undefined) =>
    queryClient.setQueryData<PullFiles>(key, (data) => {
      if (!data) return data;
      const viewed = { ...data.viewed };
      if (mark) viewed[path] = mark;
      else delete viewed[path];
      return { ...data, viewed };
    });
  const mark = useMutation({
    mutationFn: (input: { path: string; viewed: boolean; blobSha: string | null }) => api.viewed(where.mountId, where.number, input),
    onMutate: ({ path, viewed }) => {
      const before = queryClient.getQueryData<PullFiles>(key)?.viewed[path];
      put(path, { viewed, stale: false });
      return { before };
    },
    onSuccess: ({ path, viewed }) => put(path, viewed),
    onError: (_error, { path }, context) => put(path, context?.before),
  });
  const { mutate } = mark;
  return { mutate, blobOf: (path: string) => blobOf(queryClient.getQueryData<PullFiles>(key), path) };
}

const blobOf = (files: PullFiles | undefined, path: string): string | null => {
  const file = files?.files.find((each) => each.path === path);
  return file ? blobShaFor(file) : null;
};

/** Whether the agent changed more than the pull request has: work it did since, which isn't on GitHub. */
export function movedOn(whole: Pick<ChangeSet, "pushed" | "files"> | undefined, onGithub: Pick<PullFiles, "files" | "moreFiles"> | undefined): boolean {
  if (!whole || whole.pushed || !onGithub) return false;
  const there = new Map(onGithub.files.map((file) => [file.path, file]));
  const more = whole.files.some((file) => (there.has(file.path) ? blobShaFor(file) !== blobShaFor(there.get(file.path)!) : !onGithub.moreFiles));
  return more || onGithub.files.some((file) => !whole.files.some((each) => each.path === file.path));
}
