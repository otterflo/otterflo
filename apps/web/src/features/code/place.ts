import { useMemo } from "react";
import { useRouterState } from "@tanstack/react-router";
import { at, idFromSlug, type Target } from "@/lib/links";
import { changeFrom, pullNumber } from "./address";
import type { CodeChange, ListState } from "./list";

/*
 * Where somebody is in Code, as the address says it: a list, a repository, or a change. And the other way
 * round, where a change's row leads.
 */

/** A change by its address: a pull request's number, or whose work it is while it has none. */
export type ChangeRef = Pick<CodeChange, "mountId" | "number" | "chatId" | "taskId">;

export interface CodePlace {
  list: ListState | "repositories" | null;
  /** The repository on the page, or the one its change is in. */
  mountId: string | null;
  change: ChangeRef | null;
}

const NO_PARAMS = {};
const LISTS = /\/code\/(open|merged|repositories)$/;

export function codePlace(pathname: string, params: { repo?: string; number?: string; conversation?: string }): CodePlace {
  const list = (LISTS.exec(pathname)?.[1] as CodePlace["list"] | undefined) ?? null;
  const mountId = list ? null : idFromSlug(params.repo);
  const number = pullNumber(params.number);
  const from = changeFrom(params.conversation);
  const change = !mountId ? null : number !== null ? { mountId, number, chatId: null, taskId: null } : from ? { mountId, number: null, ...from } : null;
  return { list, mountId, change };
}

export function useCodePlace(): CodePlace {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Read from the router and not from the page around: the chat beside a page asks too.
  const { repo, number, conversation } = useRouterState({ select: (state) => state.matches.at(-1)?.params ?? NO_PARAMS }) as { repo?: string; number?: string; conversation?: string };
  return useMemo(() => codePlace(pathname, { repo, number, conversation }), [pathname, repo, number, conversation]);
}

/** Whether a row is the change at an address. Before it has a number it goes by whose work it is. */
export function isChange(row: ChangeRef, change: ChangeRef | null): boolean {
  if (!change || row.mountId !== change.mountId || row.number !== change.number) return false;
  return change.number !== null || (change.taskId ? row.taskId === change.taskId : change.chatId !== null && row.chatId === change.chatId);
}

/** Where a change's row leads. Null for a branch of a conversation the reader can't open: it has no page they could see. */
export function changeTarget(change: ChangeRef & { name?: string }): Target | null {
  const mount = { id: change.mountId, repo: change.name };
  if (change.number !== null) return at.pull(mount, change.number);
  if (change.taskId) return at.branch(mount, { taskId: change.taskId });
  return change.chatId ? at.branch(mount, { chatId: change.chatId }) : null;
}
