import { queryOptions } from "@tanstack/react-query";
import type { PullRequestState } from "@/features/github/types";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import { isApiError } from "@/lib/http/errors";

/*
 * What each chat in the list is about and what it changed (contracts/product-api.md, "What chats are
 * about"). The API leaves out everything the person can't open.
 */

/** Under the chat list's: a run's end, a message sent, a rename, a pin, a share and a delete refresh it. */
export const chatWorkKey = (workspaceId: string) => [...queryKeys.chats(workspaceId), "work"] as const;

/** A branch's pull request, as last seen on GitHub. */
export interface WorkPullRequest {
  number: number;
  title: string;
  state: PullRequestState;
  draft: boolean;
  url: string;
}

/** What a chat is about: the repo it worked in or the file it changed, whichever came last, else its focus. */
export interface ChatAbout {
  kind: "repo" | "file" | "project" | "team";
  /** The repo's own name without its owner, or the file's, project's or team's. */
  name: string;
  path: string;
  /** Null for a file in the person's Private folder, and for one its run just changed. */
  nodeId: string | null;
  /** The team folder it sits in; null for a file in the person's Private folder. */
  teamId: string | null;
  /** A repo's only. */
  mountId: string | null;
  branch: string | null;
}

export interface ChatWork {
  chatId: string;
  about: ChatAbout | null;
  /** A repo's: the whole branch. A file's: all the files of the run that changed it. Lines are null while they aren't counted. */
  changes: { added: number | null; removed: number | null; files: number } | null;
  /** A repo's only. */
  pullRequest: WorkPullRequest | null;
  /**
   * What a person wrote last, one line of 140 characters at most and plain text, in a chat with other
   * people. Null when nobody did or nobody else is in it. Older servers leave it out.
   */
  lastMessage?: { /** Null once the account is gone. */ authorId: string | null; authorName: string; text: string; at: string } | null;
}

/** By the chat's id. A chat with nothing to say isn't there. */
export type ChatWorkById = Record<string, ChatWork>;

async function readChatWork(workspaceId: string): Promise<ChatWorkById> {
  try {
    const { items } = await api.request<{ items: ChatWork[] }>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/chat-work`);
    return Object.fromEntries(items.map((item) => [item.chatId, item]));
  } catch (error) {
    // A server from before this route: the rows show the chat list's own facts.
    if (isApiError(error, "not_found")) return {};
    throw error;
  }
}

/**
 * What the chats of the person's list are about. Read again every minute too: a run's lines are
 * counted a moment after it ends, and a pull request changes on GitHub.
 */
export const chatWorkQuery = (workspaceId: string) =>
  queryOptions({ queryKey: chatWorkKey(workspaceId), queryFn: () => readChatWork(workspaceId), staleTime: 30_000, refetchInterval: 60_000 });
