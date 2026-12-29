import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { DatabaseAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useRowFacts } from "@/features/search/use-row-facts";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { at } from "@/lib/links";
import { sourcesQuery } from "./api";
import { CONNECT } from "./side-panel";
import { DatabaseTile } from "./source-bits";

/**
 * Databases in the ⌘K palette, while typing: each opens on its Tables tab. Owners and admins also
 * get "Connect a database", in the same group.
 */
export const sourceCommands: CommandSource = {
  id: "sources",
  order: 30,
  useGroups(query) {
    const { workspace } = useActiveWorkspace();
    const navigate = useNavigate();
    const facts = useRowFacts();
    const sources = useQuery({ ...sourcesQuery(workspace.id), enabled: query.trim().length > 0 });
    const trimmed = query.trim();
    if (!trimmed) return [];

    const entries: CommandEntry[] = rankByMatch(sources.data ?? [], trimmed, (source) => source.name, 6).map(({ item, match }) => ({
      id: `source:${item.id}`,
      label: item.name,
      highlight: match.ranges,
      icon: <DatabaseTile size={16} />,
      place: facts.folder(item.folder.rootId) ?? { name: item.folder.name },
      run: () => void navigate({ ...at.database(item), search: {} }),
    }));

    // In the same group: the palette keys groups by heading, and Files has "Actions" already.
    const connect = workspace.role !== "member" ? matchText(trimmed, "Connect a database") : null;
    if (connect) {
      entries.push({
        id: "connect-database",
        label: "Connect a database",
        highlight: connect.ranges,
        icon: <HugeiconsIcon icon={DatabaseAddIcon} strokeWidth={1.5} />,
        run: () => void navigate(CONNECT()),
      });
    }
    return [{ heading: "Databases", entries }];
  },
};
