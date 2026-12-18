import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import type { PullPageTab } from "@/features/files/page-tabs";
import { useOpenItem } from "@/shell/use-open-item";
import { mountsQuery } from "../api";
import { PullPage } from "./pull-page";
import type { PullConversation } from "./types";

/**
 * A pull request's page in Home (G3, G4, contracts/pull-request-review.md, "The page"):
 * Conversation, Files, Checks and Commits. The editor panel loads it for a `pull:<mountId>:<number>`
 * tab (features/files/page-tabs.ts); `tab` and `path` come from its address (`…/pulls/318/files?path=`)
 * when the address is this pull request's, else Conversation. Switching tabs changes the address.
 */
export function PullTab({ mountId, number, tab, path }: { mountId: string; number: number; tab: PullPageTab; path: string | null }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const opener = useOpenItem();
  const href = useRouterState({ select: (state) => state.location.href });
  const mounts = useQuery(mountsQuery(workspace.id));
  const repo = mounts.data?.find((mount) => mount.id === mountId)?.repo ?? null;

  const onTab = (next: PullPageTab) => {
    void navigate({ ...at.pull({ id: mountId, repo }, number, next), search: (previous: Record<string, unknown>) => ({ ...previous, path: undefined }) });
  };
  const onOpenConversation = (conversation: PullConversation) => {
    if (conversation.taskId) opener.open({ kind: "task", id: conversation.taskId, title: conversation.taskTitle });
    else if (conversation.chatId) opener.open({ kind: "chat", chat: { id: conversation.chatId, title: conversation.chatTitle } });
  };

  return (
    <PullPage
      key={`${mountId}:${number}`}
      workspaceId={workspace.id}
      mountId={mountId}
      number={number}
      tab={tab}
      path={path}
      onTab={onTab}
      returnTo={href}
      repo={repo}
      onOpenConversation={onOpenConversation}
    />
  );
}
