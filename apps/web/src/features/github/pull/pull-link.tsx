import { useContext, type ReactNode } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { cn } from "@otterflo/ui/lib/utils";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { CHAT_WIDTH } from "@/features/chats/beside/panes";
import { usePanes } from "@/features/chats/beside/use-panes";
import { ChatItemsChatContext } from "@/features/chats/item-cards/item-context";
import { openHere } from "@/features/chats/item-cards/item-card";
import { pullItem } from "@/features/code/change-item";
import { useCodePlace } from "@/features/code/place";
import { useOpenItem } from "@/shell/use-open-item";
import { mountsQuery } from "../api";
import type { RepoMount } from "../types";

/** The mount a pull request's repo is in: by its folder's path when the call named one, else by `owner/name`. */
export function mountForPull(mounts: readonly RepoMount[] | undefined, pull: { repo?: string | null; path?: string | null }): RepoMount | null {
  if (!mounts) return null;
  if (pull.path) {
    const byPath = mounts.find((mount) => mount.path === pull.path);
    if (byPath) return byPath;
  }
  if (!pull.repo) return null;
  const repo = pull.repo.toLowerCase();
  return mounts.find((mount) => mount.repo.toLowerCase() === repo) ?? null;
}

/**
 * A pull request's title inside a sentence, as a link to its page in Code (an `ask_to_merge`
 * card's, contracts/pull-request-review.md, "Where the page lives"). In a chat, the chat comes
 * along. Outside a workspace, or for a repo that isn't in Files, the title is plain text.
 */
export function PullTitleLink({ repo, path, number, children, className }: { repo?: string | null; path?: string | null; number: number; children: ReactNode; className?: string }) {
  const active = useContext(ActiveWorkspaceContext);
  const client = useContext(QueryClientContext);
  if (!active || !client || (!repo && !path)) return <>{children}</>;
  return (
    <LinkInWorkspace workspaceId={active.workspace.id} repo={repo} path={path} number={number} className={className}>
      {children}
    </LinkInWorkspace>
  );
}

function LinkInWorkspace({ workspaceId, repo, path, number, children, className }: { workspaceId: string; repo?: string | null; path?: string | null; number: number; children: ReactNode; className?: string }) {
  const opener = useOpenItem();
  const chat = useContext(ChatItemsChatContext);
  const mounts = useQuery(mountsQuery(workspaceId));
  const mount = mountForPull(mounts.data, { repo, path });
  if (!mount) return <>{children}</>;
  const item = pullItem({ mountId: mount.id, path: mount.path }, number);
  return (
    <a
      href={opener.href(item, { chat })}
      onClick={(event) => openHere(event, () => opener.open(item, { chat }))}
      className={cn(className, "rounded-[3px] underline decoration-border underline-offset-[3px] outline-none hover:decoration-current focus-visible:decoration-current")}
    >
      {children}
    </a>
  );
}

/**
 * Draws what differs while a pull request's own page is open beside the chat: that page has the filled
 * button then, so a card that asks about the same pull request keeps a white one.
 */
export function WithItsPage({ repo, path, number, children }: { repo?: string | null; path?: string | null; number: number; children: (open: boolean) => ReactNode }) {
  const active = useContext(ActiveWorkspaceContext);
  const client = useContext(QueryClientContext);
  const router = useRouter({ warn: false }) as object | null;
  if (!active || !client || !router) return <>{children(false)}</>;
  return (
    <InWorkspace workspaceId={active.workspace.id} repo={repo} path={path} number={number}>
      {children}
    </InWorkspace>
  );
}

function InWorkspace({ workspaceId, repo, path, number, children }: { workspaceId: string; repo?: string | null; path?: string | null; number: number; children: (open: boolean) => ReactNode }) {
  const { change } = useCodePlace();
  // In a window too narrow for both, the chat covers the page and its button.
  const { covered } = usePanes({ chat: true, page: true, chatWidth: CHAT_WIDTH.default, panelOpen: false, panelWidth: 0 });
  const mounts = useQuery(mountsQuery(workspaceId));
  return <>{children(!covered && change?.number === number && mountForPull(mounts.data, { repo, path })?.id === change.mountId)}</>;
}
