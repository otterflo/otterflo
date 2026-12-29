import type { PullRequestState } from "@/features/github/types";
import type { OpenItem } from "@/shell/open-item";
import { turnParam, type ChangeTab, type TurnPick } from "./address";
import { useCodePlace } from "./place";

/** A repository a chat or a task works in, with its pull request, as whoever names it knows it. */
export interface WorkedOn {
  mountId: string;
  /** Where the repository is in Files, `/Development/web`: its folder's name is in the address. */
  path: string;
  pullRequest: { number: number; state: PullRequestState } | null;
}

export type WorkOf = { chatId: string } | { taskId: string };

/**
 * The change of a chat or a task in one repository, for `useOpenItem`: its open pull request, else the work
 * itself. That page finds out which it is now: a pull request opened meanwhile, one that was merged, or
 * what was done since.
 */
export function changeItem({ mountId, path, pullRequest }: WorkedOn, from: WorkOf, { turn, ...where }: { tab?: ChangeTab; path?: string; turn?: TurnPick } = {}): OpenItem {
  const at = { mountId, repo: folderName(path), ...where, ...(turn ? { tab: "turns" as const, turn: turnParam(turn) } : {}) };
  return pullRequest?.state === "open" ? { kind: "pull", number: pullRequest.number, ...at } : { kind: "change", from, ...at };
}

/** A pull request by its number, whatever became of it. */
export const pullItem = ({ mountId, path }: Pick<WorkedOn, "mountId" | "path">, number: number): OpenItem => ({ kind: "pull", mountId, number, repo: folderName(path) });

const folderName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** A page here, from a card: its address, how to get there without leaving what stands beside it, and the address to hand on, without the chat. */
export interface CardLink {
  href: string;
  onOpen: () => void;
  address: string;
}

/** Whether a change is on the page now, for what stands beside it: a chat's card of it leads on to its lines. */
export function useOnPage(): (branch: Pick<WorkedOn, "mountId" | "pullRequest">, from: WorkOf) => boolean {
  const { change } = useCodePlace();
  return ({ mountId, pullRequest }, from) => {
    if (change?.mountId !== mountId) return false;
    if (change.number !== null) return change.number === pullRequest?.number;
    return "taskId" in from ? change.taskId === from.taskId : change.chatId === from.chatId;
  };
}
