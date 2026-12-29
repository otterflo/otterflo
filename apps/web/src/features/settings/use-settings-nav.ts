import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { cloudLinkQuery } from "@/features/cloud/api";
import { desktopBridge } from "@/features/desktop/bridge";
import { desktopKeys, useDesktopPlatform } from "@/features/desktop/queries";
import { useMachinesOffered } from "@/features/machines/api";
import { useRunners } from "@/features/runners/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { SettingsPage } from "@/lib/links";
import { canManageWorkspace } from "./permissions";
import { settingsEntry, settingsFor, settingsPath, type SettingsEntry, type SettingsGroup } from "./settings-nav";

/** The pages of Settings this person sees. `ask` false leaves the server alone, for a list that isn't wanted yet. */
export function useSettingsGroups(ask = true): SettingsGroup[] {
  const { me, workspace } = useActiveWorkspace();
  const server = useQuery({ ...cloudLinkQuery(), enabled: ask }).data?.mode ?? null;
  const machines = useMachinesOffered(workspace.id, ask);
  const { drives } = useDesktopPlatform();
  const manages = canManageWorkspace(workspace.role);
  const serverAdmin = me.serverAdmin === true;
  return useMemo(
    () =>
      settingsFor({
        manages,
        serverAdmin,
        server,
        machines,
        computer: desktopBridge() ? (drives ? "drives" : "folders") : null,
      }),
    [manages, serverAdmin, server, machines, drives],
  );
}

/** How many there are of what a page is about: runners (members never ask), and the drives that are on. */
export function useSettingsCounts(): Partial<Record<SettingsPage, number>> {
  const { workspace } = useActiveWorkspace();
  const runners = useRunners(workspace.id, workspace.role);
  const bridge = desktopBridge();
  const drives = useQuery({ queryKey: desktopKeys.drives, queryFn: () => bridge!.drives(), enabled: bridge !== null, staleTime: 10_000 });
  return { runners: runners.query.data?.length, "this-mac/drives": drives.data?.filter((drive) => drive.on).length };
}

/** Where in Settings the tab is: the path after `/settings/`, and the page of the list it belongs to. */
export function useOpenSettings(groups: readonly SettingsGroup[]): { path: string; entry: SettingsEntry | null } {
  // The page that is drawn, not the one a click is still loading.
  const path = useRouterState({ select: (router) => settingsPath(router.matches.at(-1)?.pathname ?? "") });
  return { path, entry: useMemo(() => settingsEntry(path, groups), [path, groups]) };
}
