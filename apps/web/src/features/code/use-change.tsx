import { useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@/features/diff";
import { mountsQuery } from "@/features/github/api";
import { contextLoader } from "@/features/github/changes/loaders";
import { usePullScope } from "@/features/github/pull/context";
import type { PullPage } from "@/features/github/pull/types";
import { AskTask, type AskedTask } from "./ask-task";
import type { ChangePart } from "./change-parts";
import type { ChangeThing } from "./pointing";
import { useTeamRoot } from "./repos";
import { useWorkingOn } from "./working-on";

/**
 * What a change's page and its review page both need beyond the pull request: where it came from, who is
 * at work on it, who gets what somebody asks for, and how to read more of its files.
 */
export function useChange(page: PullPage, repo: string) {
  const { api, where } = usePullScope();
  const queryClient = useQueryClient();
  const from = page.conversation;
  const taskId = from?.taskId ?? null;
  const chatId = taskId ? null : (from?.chatId ?? null);
  const { run, stop } = useWorkingOn({ chatId, taskId });
  const open = page.state === "open";

  // A task's agent is asked here, at the place itself. A chat's is in the box beside the page.
  const agent = page.madeBy?.agent ?? null;
  const task: AskedTask | null = taskId && agent && open && page.viewer.can.fix?.allowed ? { workspaceId: where.workspaceId, taskId, agent } : null;
  const folderId = useTeamRoot(useQuery(mountsQuery(where.workspaceId)).data?.find(({ id }) => id === where.mountId));
  const thing: ChangeThing = { about: { kind: "pull", id: `${where.mountId}/${where.number}` }, title: page.title, chatId, byAgent: agent !== null && open, folderId };
  const here = task ? (part: ChangePart, done: () => void): ReactNode => <AskTask key={JSON.stringify(part)} task={task} part={part} working={run !== null} onDone={done} autoFocus /> : undefined;

  const mount = useMemo(() => ({ id: where.mountId, repo }), [where.mountId, repo]);
  const loadContext = useMemo(
    () => contextLoader(queryClient, where.workspaceId, { mountId: where.mountId, head: { ref: page.headBranch, sha: page.headSha }, pushed: true }),
    [queryClient, where, page.headBranch, page.headSha],
  );
  const loadFile = useMemo(
    () => async (file: DiffFile) => (await api.files(where.mountId, where.number, file.path)).files.find((each) => each.path === file.path) ?? Promise.reject(new Error("It isn't in this change anymore.")),
    [api, where],
  );
  return { mount, chatId, taskId, run, stop, thing, task, here, loadContext, loadFile };
}
