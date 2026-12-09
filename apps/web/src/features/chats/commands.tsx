import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, AgentSparkleIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type ChatRef } from "@/lib/links";
import { rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { useOpenItem } from "@/shell/use-open-item";
import { agentSettingsQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { chatsListQuery } from "./api";
import { shortTimeAgo } from "./format";
import { chatAgents, pickAgent } from "./picker";
import { postChatMessage } from "./send";
import { useRunsStore } from "./use-runs";

const MAX_CHATS = 6;

/**
 * Chats in the ⌘K palette (order 20, after files): the recent ones with no query, the matching
 * ones as the person types. ↵ opens the chat where it opens from the activity the tab shows
 * (shell/open-item.ts: beside the files in Files, else in Chats), ⌥↵ always beside the files. The
 * last row hands the query to an agent in a new chat (⌘↵).
 */
export const chatCommands: CommandSource = {
  id: "chats",
  order: 20,
  useGroups(query) {
    const { me, workspace } = useActiveWorkspace();
    const queryClient = useQueryClient();
    const store = useRunsStore();
    const navigate = useNavigate();
    const opener = useOpenItem();
    const chats = useQuery(chatsListQuery(workspace.id));
    const settings = useQuery({ ...agentSettingsQuery(workspace.id), staleTime: 60_000 });
    const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });

    const open = (chat: ChatRef, beside: boolean) => {
      if (beside && opener.from !== "files") void navigate({ ...at.home(), search: { chat: chat.id } });
      else opener.open({ kind: "chat", chat });
    };

    const trimmed = query.trim();
    const list = chats.data ?? [];
    const ranked = trimmed
      ? rankByMatch(list, trimmed, (chat) => chat.title ?? "New chat", MAX_CHATS)
      : list.slice(0, 5).map((chat) => ({ item: chat, match: { score: 0, ranges: [] as Array<[number, number]> } }));
    const entries: CommandEntry[] = ranked.map(({ item, match }) => ({
      id: `chat:${item.id}`,
      label: item.title ?? "New chat",
      highlight: match.ranges,
      icon: <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} />,
      meta: shortTimeAgo(item.updatedAt),
      opens: { kind: "chat", chat: { id: item.id, title: item.title } },
      run: (event) => open(item, event.altKey),
    }));

    if (trimmed) {
      const agent = pickAgent(chatAgents(agents.data), [settings.data?.defaultAgent]);
      if (agent) {
        const agentName = agentDisplayName(agent);
        entries.push({
          id: "ask-agent",
          label: `Ask an agent about “${trimmed}”`,
          icon: <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.5} />,
          meta: agentName,
          // "Ask: …" (⇧↵) answers with sources in the palette (W140b); this one starts a chat, picked from the list.
          run: () => {
            void postChatMessage(
              { workspaceId: workspace.id, queryClient, store, me: { userId: me.user.id, name: me.user.name }, agentName },
              null,
              { content: trimmed, agent: { id: agent.id } },
            )
              .then(({ chatId }) => open({ id: chatId }, false))
              .catch((error: unknown) =>
                toast.error("Couldn't start the chat", { description: error instanceof Error ? error.message : undefined }),
              );
          },
        });
      }
    }
    return [{ heading: "Chats", entries }];
  },
};
