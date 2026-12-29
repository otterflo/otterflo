import { useQuery } from "@tanstack/react-query";
import { useContext, useMemo, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { Markdown, type MarkdownSize } from "@/lib/markdown";
import { useOpenItem } from "@/shell/use-open-item";
import { chatItemParts, itemPlugins } from "./item-cards/chat-items";
import { type ChatItems, ChatItemsChatContext, ChatItemsContext, useChatItems } from "./item-cards/item-context";
import { useItems, useTree } from "./item-cards/item-resolve";
import { endsInRecord } from "./plugin-records/record-parse";
import { RecordComingContext, recordParts, withRecordParts } from "./plugin-records/record-parts";

/**
 * An agent's answer through the app's safe Markdown renderer (lib/markdown): no raw
 * HTML, links that open in a new tab, and no image that loads from outside the app. Links to this
 * workspace's tasks, projects, designs, files, chats, routines and plugins show as cards or chips
 * that open in the app (./item-cards), and so do task keys and paths the agent didn't link.
 * Records an agent read from a plugin (```record blocks) show as record cards (./plugin-records).
 *
 * `size`: `chat` as it stands in the chat (15 on 24), `reading` for the same answer on a page of its
 * own (`reading` is short for it), `compact` in a list or on a card. `writing`: more of it is on its way,
 * so a record that isn't all there yet doesn't show as code first.
 */
export function ChatMarkdown({ text, className, size, reading = false, writing = false }: { text: string; className?: string; size?: MarkdownSize; reading?: boolean; writing?: boolean }) {
  const active = useContext(ActiveWorkspaceContext);
  const prose = cn("wrap-anywhere", className);
  const reads = size ?? (reading ? "reading" : "compact");
  const answer = active ? <ItemsMarkdown text={text} className={prose} workspace={active.workspace} size={reads} /> : <Markdown text={text} className={prose} components={recordParts} size={reads} />;
  return <RecordComingContext value={writing && endsInRecord(text)}>{answer}</RecordComingContext>;
}

/**
 * How items open from a chat in this workspace: where shell/open-item.ts says from the activity
 * the tab shows (the router, the chat beside files, folders shown in Files' tree).
 */
function useOwnChatItems(workspace: Pick<WorkspaceSummary, "id" | "slug">): ChatItems {
  const opener = useOpenItem();
  const chatId = useContext(ChatItemsChatContext);
  const place = useMemo(() => ({ origin: globalThis.location?.origin ?? "", slug: workspace.slug }), [workspace.slug]);
  return useMemo<ChatItems>(() => ({ workspaceId: workspace.id, place, chatId, open: opener.perform }), [workspace.id, place, chatId, opener]);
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

/** The prefixes of the workspace's task keys (`MKT`), upper case: one per team. */
export function useTaskPrefixes(workspaceId: string): ReadonlySet<string> {
  const teams = useQuery(teamsQuery(workspaceId));
  return useMemo(() => new Set((teams.data ?? []).map((team) => team.key.toUpperCase())), [teams.data]);
}

/**
 * Markdown people and agents write outside a chat (a task's comment): the tasks, files and other
 * items it names are mentions, linked or not, and its lists stay lists.
 */
export function MentionMarkdown({ text, className }: { text: string; className?: string }) {
  const active = useContext(ActiveWorkspaceContext);
  if (!active) return <Markdown text={text} className={className} />;
  return (
    <ChatItemsProvider>
      <MentionsMarkdown text={text} className={className} workspaceId={active.workspace.id} />
    </ChatItemsProvider>
  );
}

function MentionsMarkdown({ text, className, workspaceId }: { text: string; className?: string; workspaceId: string }) {
  const { place } = useItems();
  const tree = useTree();
  const prefixes = useTaskPrefixes(workspaceId);
  const plugins = useMemo(() => itemPlugins(place, prefixes, { lists: false, tree }), [place, prefixes, tree]);
  return <Markdown text={text} className={className} components={chatItemParts} rehypePlugins={plugins} />;
}

function ItemsMarkdown({ text, className, workspace, size }: { text: string; className?: string; workspace: WorkspaceSummary; size: MarkdownSize }) {
  const outer = useChatItems();
  const own = useOwnChatItems(workspace);
  const items = outer ?? own;
  const prefixes = useTaskPrefixes(workspace.id);
  const plugins = useMemo(() => itemPlugins(items.place, prefixes), [items.place, prefixes]);
  const parts = useMemo(() => withRecordParts(chatItemParts, plugins), [plugins]);
  return (
    <ChatItemsContext value={items}>
      <Markdown text={text} className={className} components={parts} rehypePlugins={plugins} size={size} />
    </ChatItemsContext>
  );
}
