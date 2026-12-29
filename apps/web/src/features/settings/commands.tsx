import { useNavigate } from "@tanstack/react-router";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { at } from "@/lib/links";
import { rankByMatch, type CommandSource, type TextMatch } from "@/shell/commands";
import type { SettingsEntry, SettingsGroup } from "./settings-nav";
import { settingsIcon } from "./side-panel";
import { useSettingsGroups } from "./use-settings-nav";

const MAX_PAGES = 5;

/** The pages of Settings a query is about, best first: by their name, then by what people call what is on them. */
export function findSettings(groups: readonly SettingsGroup[], query: string): { entry: SettingsEntry; group: string; ranges: TextMatch["ranges"] }[] {
  // "settings members" and "billing settings" ask for a page of it. "Settings" alone is under "Go to".
  const wanted = query.trim().replace(/^settings\s+|\s+settings$/gi, "");
  if (wanted.length < 2) return [];
  const pages = groups.flatMap((group) => group.entries.map((entry) => ({ entry, group: group.label })));
  const named = rankByMatch(pages, wanted, ({ entry }) => entry.label).map(({ item, match }) => ({ ...item, ranges: match.ranges }));
  const known = pages.filter(({ entry }) => ` ${entry.also ?? ""}`.includes(` ${wanted.toLowerCase()}`) && !named.some((page) => page.entry === entry));
  return [...named, ...known.map((page) => ({ ...page, ranges: [] }))].slice(0, MAX_PAGES);
}

/** The pages of Settings this person sees, in the ⌘K palette after "Go to". Only while typing, so an empty palette stays about files. */
export const settingsCommands: CommandSource = {
  id: "settings",
  order: 55,
  useGroups(query) {
    const navigate = useNavigate();
    const groups = useSettingsGroups(query.trim() !== "");
    const entries = findSettings(groups, query).map(({ entry, group, ranges }) => ({
      id: `settings:${entry.page}`,
      label: entry.label,
      highlight: ranges,
      icon: <IconSlot icon={settingsIcon(entry)} />,
      meta: group,
      run: () => void navigate(at.settings(entry.page)),
    }));
    return [{ heading: "Settings", entries }];
  },
};
