import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { toast } from "@otterflo/ui/components/sonner";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { ChatRef } from "@/lib/links";
import { rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { useOpenItem } from "@/shell/use-open-item";
import { useStillIn } from "@/features/home/still-in";
import { useRowFacts } from "@/features/search/use-row-facts";
import { agentSettingsQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { chatsListQuery } from "./api";
import { chatAgents, pickAgent } from "./picker";
import { postChatMessage } from "./send";
import { useRunsStore } from "./use-runs";

const MAX_CHATS = 6;

/**
 * Chats in the ⌘K palette (order 20, after files): the recent ones with no query, the matching
 * ones as the person types. ↵ opens the chat where a chat opens (shell/open-item.ts): beside the
 * page. The last row hands the query to an agent in a new chat.
 */
export const chatCommands: CommandSource = {
  id: "chats",
  order: 20,
  useGroups(query) {
    const { me, workspace } = useActiveWorkspace();
    const queryClient = useQueryClient();
    const store = useRunsStore();
    const opener = useOpenItem();
    const stillIn = useStillIn(workspace.slug);
    const facts = useRowFacts();
    const chats = useQuery(chatsListQuery(workspace.id));
    const settings = useQuery({ ...agentSettingsQuery(workspace.id), staleTime: 60_000 });
    const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });

    const open = (chat: ChatRef) => opener.open({ kind: "chat", chat });

    const trimmed = query.trim();
    const list = chats.data ?? [];
    const ranked = trimmed
      ? rankByMatch(list, trimmed, (chat) => chat.title ?? "New chat", MAX_CHATS)
      : list.slice(0, 5).map((chat) => ({ item: chat, match: { score: 0, ranges: [] as Array<[number, number]> } }));
    const entries: CommandEntry[] = ranked.map(({ item, match }) => ({
      id: `chat:${item.id}`,
      label: item.title ?? "New chat",
      highlight: match.ranges,
      icon: <ColorIcon name="chats" />,
      ...facts.chat(item),
      opens: { kind: "chat", chat: { id: item.id, title: item.title } },
      run: () => open(item),
    }));

    if (trimmed) {
      const agent = pickAgent(chatAgents(agents.data), [settings.data?.defaultAgent]);
      if (agent) {
        const agentName = agentDisplayName(agent);
        entries.push({
          id: "ask-agent",
          label: `Ask an agent about “${trimmed}”`,
          icon: <AgentAvatar agent={agent} size={16} />,
          meta: agentName,
          offer: true,
          // The Ask row (⇧↵) answers with sources in the palette (W140b); this one starts a chat, picked from the list.
          run: () => {
            void postChatMessage(
              { workspaceId: workspace.id, queryClient, store, me: { userId: me.user.id, name: me.user.name }, agentName },
              null,
              { content: trimmed, agent: { id: agent.id } },
            )
              // Once they went to another workspace, it waits for them in this one's list.
              .then(({ chatId }) => (stillIn() ? open({ id: chatId }) : undefined))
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
