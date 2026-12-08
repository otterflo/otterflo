import { useNavigate } from "@tanstack/react-router";
import { HugeiconsIcon, AgentSparkleIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import type { CommandSource } from "@/shell/commands";
import { at } from "@/lib/links";
import { isSearchable } from "./api";
import { SEARCH_HOTKEY } from "./search-state";

/**
 * ⌘K's way into Search: while typing, "Ask about “churn”, with sources" (⌘↵, W140b) opens the
 * results page with Otterflo's answer on its way, and "Search for “churn”" opens it with the
 * words typed, past the names the palette matches itself (contents, tasks, chats).
 */
export const searchCommands: CommandSource = {
  id: "search",
  order: 45,
  useGroups(query) {
    const navigate = useNavigate();
    const q = query.trim();
    if (!isSearchable(q)) return [];
    return [
      {
        heading: "Search",
        entries: [
          {
            id: "search:ask",
            label: `Ask about “${q}”, with sources`,
            icon: <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.5} />,
            meta: "Otterflo",
            shortcut: "mod+enter",
            run: () => void navigate({ ...at.search(), search: { q, ask: true } }),
          },
          {
            id: "search:everything",
            label: `Search for “${q}”`,
            icon: <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} />,
            shortcut: SEARCH_HOTKEY,
            run: () => void navigate({ ...at.search(), search: { q } }),
          },
        ],
      },
    ];
  },
};
