import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useMemo, type ReactNode } from "react";
import { teamsQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { Markdown } from "@/lib/markdown";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import { chatItemParts, itemPlugins } from "./item-cards/chat-items";
import { type ChatItems, ChatItemsChatContext, ChatItemsContext, useChatItems } from "./item-cards/item-context";

/**
 * An agent's answer (W04, W05) through the app's safe Markdown renderer (lib/markdown): no raw
 * HTML, links that open in a new tab, and no image that loads from outside the app. Links to this
 * workspace's tasks, projects, designs, files, chats, routines and plugins show as cards or chips
 * that open in the app (./item-cards), and so do task keys and paths the agent didn't link.
 */
export function ChatMarkdown({ text, className }: { text: string; className?: string }) {
  const active = useContext(ActiveWorkspaceContext);
  if (!active) return <Markdown text={text} className={className} />;
  return <ItemsMarkdown text={text} className={className} workspace={active.workspace} />;
}

/** How items open from a chat in this workspace: the router, the chat beside files, folders shown in Files. */
function useOwnChatItems(workspace: Pick<WorkspaceSummary, "id" | "slug">): ChatItems {
  const navigate = useNavigate();
  const session = useWorkspaceStorage();
  const chatId = useContext(ChatItemsChatContext);
  const place = useMemo(() => ({ origin: globalThis.location?.origin ?? "", slug: workspace.slug }), [workspace.slug]);
  return useMemo<ChatItems>(
    () => ({
      workspaceId: workspace.id,
      place,
      chatId,
      go: (path) => void navigate({ href: path }),
      revealFolder: (nodeId) => {
        const tree = session?.tree.getState();
        const store = filesStore(workspace.id);
        store.expand([...(tree ? ancestorsOf(tree, nodeId).map((ancestor) => ancestor.id) : []), nodeId]);
        store.select(nodeId);
      },
    }),
    [workspace.id, place, chatId, navigate, session],
  );
}

/**
 * Items named in a run (its steps' files and tasks, the files it changed) open as an answer's
 * cards do. Inside one already given (a gallery's, or a run in a chat), that one holds.
 */
export function ChatItemsProvider({ children }: { children: ReactNode }) {
  const outer = useChatItems();
  const active = useContext(ActiveWorkspaceContext);
  if (outer || !active) return <>{children}</>;
  return <OwnItems workspace={active.workspace}>{children}</OwnItems>;
}

function OwnItems({ workspace, children }: { workspace: WorkspaceSummary; children: ReactNode }) {
  const items = useOwnChatItems(workspace);
  return <ChatItemsContext value={items}>{children}</ChatItemsContext>;
}

function ItemsMarkdown({ text, className, workspace }: { text: string; className?: string; workspace: WorkspaceSummary }) {
  const outer = useChatItems();
  const own = useOwnChatItems(workspace);
  const items = outer ?? own;
  const teams = useQuery(teamsQuery(workspace.id));
  const prefixes = useMemo(() => new Set((teams.data ?? []).map((team) => team.key.toUpperCase())), [teams.data]);
  const plugins = useMemo(() => itemPlugins(items.place, prefixes), [items.place, prefixes]);
  return (
    <ChatItemsContext value={items}>
      <Markdown text={text} className={className} components={chatItemParts} rehypePlugins={plugins} />
    </ChatItemsContext>
  );
}
