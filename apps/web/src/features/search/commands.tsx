import { useNavigate } from "@tanstack/react-router";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import type { CommandSource } from "@/shell/commands";
import { at } from "@/lib/links";
import { isSearchable } from "./api";
import { SEARCH_HOTKEY } from "./search-state";

/**
 * ⌘K's way into Search: while typing, "Search for “churn”" opens the results page with the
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
