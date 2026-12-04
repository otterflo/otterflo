import { useNavigate } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { HugeiconsIcon, Logout01Icon, Moon02Icon, PaintBoardIcon, Sun03Icon } from "@otterflo/ui/lib/icons";
import { useSignOut } from "@/lib/api/queries";
import { COLOR_THEMES, useColorTheme } from "@/lib/theme/color-theme";
import { at } from "@/lib/links";
import type { ActivityDefinition } from "./activity";
import { rankByMatch, type CommandEntry, type CommandSource } from "./commands";

/** "Go to Files", "Go to Chats": one row per activity. */
export function navigationCommands(activities: readonly ActivityDefinition[]): CommandSource {
  return {
    id: "navigation",
    order: 50,
    useGroups(query) {
      const navigate = useNavigate();
      const entries: CommandEntry[] = rankByMatch(activities, query, (activity) => activity.label).map(
        ({ item, match }) => ({
          id: `go:${item.id}`,
          label: item.label,
          highlight: match.ranges,
          icon: <HugeiconsIcon icon={item.icon} strokeWidth={1.5} />,
          run: () => void navigate(at.activity(item.path)),
        }),
      );
      return [{ heading: "Go to", entries }];
    },
  };
}

/** Light or dark, the color themes and sign out. Only while typing, so an empty palette stays about files. */
export const accountCommands: CommandSource = {
  id: "account",
  order: 60,
  useGroups(query) {
    const navigate = useNavigate();
    const { resolvedTheme, setTheme } = useTheme();
    const [colorTheme, setColorTheme] = useColorTheme();
    const signOut = useSignOut();
    if (!query.trim()) return [];
    const dark = resolvedTheme === "dark";
    const actions: CommandEntry[] = [
      {
        id: "theme",
        label: dark ? "Switch to light mode" : "Switch to dark mode",
        icon: <HugeiconsIcon icon={dark ? Sun03Icon : Moon02Icon} strokeWidth={1.5} />,
        run: () => setTheme(dark ? "light" : "dark"),
      },
      ...COLOR_THEMES.filter((item) => item.id !== colorTheme).map(
        (item): CommandEntry => ({
          id: `color-theme:${item.id}`,
          label: `Use the ${item.name} theme`,
          icon: <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.5} />,
          run: () => setColorTheme(item.id),
        }),
      ),
      {
        id: "sign-out",
        label: "Sign out",
        icon: <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />,
        run: () => signOut.mutate(undefined, { onSettled: () => void navigate({ to: "/sign-in", search: {} }) }),
      },
    ];
    const entries = rankByMatch(actions, query, (action) => action.label).map(({ item, match }) => ({
      ...item,
      highlight: match.ranges,
    }));
    return [{ heading: "Actions", entries }];
  },
};
