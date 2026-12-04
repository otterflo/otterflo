import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useMemo } from "react";
import { teamsQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { Markdown } from "@/lib/markdown";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import { chatItemParts, itemPlugins } from "./item-cards/chat-items";
import { type ChatItems, ChatItemsChatContext, ChatItemsContext } from "./item-cards/item-context";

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

function ItemsMarkdown({ text, className, workspace }: { text: string; className?: string; workspace: WorkspaceSummary }) {
  const navigate = useNavigate();
  const session = useWorkspaceStorage();
  const chatId = useContext(ChatItemsChatContext);
  const teams = useQuery(teamsQuery(workspace.id));
  const prefixes = useMemo(() => new Set((teams.data ?? []).map((team) => team.key.toUpperCase())), [teams.data]);
  const place = useMemo(() => ({ origin: globalThis.location?.origin ?? "", slug: workspace.slug }), [workspace.slug]);
  const plugins = useMemo(() => itemPlugins(place, prefixes), [place, prefixes]);
  const items = useMemo<ChatItems>(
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
  return (
    <ChatItemsContext value={items}>
      <Markdown text={text} className={className} components={chatItemParts} rehypePlugins={plugins} />
    </ChatItemsContext>
  );
}
