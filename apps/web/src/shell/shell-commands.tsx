import { useNavigate } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { HugeiconsIcon, Logout01Icon, Moon02Icon, Sun03Icon } from "@otterflo/ui/lib/icons";
import { AnyIcon } from "@/features/icons/any-icon";
import { useSignOut } from "@/lib/api/queries";
import { at } from "@/lib/links";
import { isDesktop } from "@/features/desktop/bridge";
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
          icon: <AnyIcon icon={item.icon} />,
          run: () => void navigate(at.activity(item.path)),
        }),
      );
      return [{ heading: "Go to", entries }];
    },
  };
}

/** Light or dark, and sign out. Only while typing, so an empty palette stays about files. */
export const accountCommands: CommandSource = {
  id: "account",
  order: 60,
  useGroups(query) {
    const navigate = useNavigate();
    const { resolvedTheme, setTheme } = useTheme();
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
      {
        id: "sign-out",
        label: "Sign out",
        icon: <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />,
        // The palette has closed by the time the server answers, and a callback given to `mutate`
        // only runs while its component is there. The promise settles either way.
        run: () => void signOut.mutateAsync().catch(() => undefined).then(() => navigate({ to: "/sign-in", search: {} })),
      },
    ];
    // This sign-out is the browser's. The desktop app signs an account out from its own menu, which
    // asks first: the account's drives and folders stop syncing on that computer.
    const offered = isDesktop() ? actions.filter((action) => action.id !== "sign-out") : actions;
    const entries = rankByMatch(offered, query, (action) => action.label).map(({ item, match }) => ({
      ...item,
      highlight: match.ranges,
    }));
    return [{ heading: "Actions", entries }];
  },
};
