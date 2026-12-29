import { Link, Outlet } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel } from "@otterflo/ui/components/dropdown-menu";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import { PageTop } from "@/shell/page-top";
import { SidePanelControlContext } from "@/shell/window-chrome";
import type { SettingsEntry, SettingsGroup } from "./settings-nav";
import { PageDrawerContext } from "./settings-page";
import { settingsIcon } from "./side-panel";
import { useOpenSettings, useSettingsGroups } from "./use-settings-nav";

/**
 * Settings, beside its side panel (./side-panel.tsx): the top row every page has, and under it the
 * box every settings page scrolls in. The row holds the chat's button. The side panel says where you
 * are, so the row only does while the panel is hidden, and "Settings" opens the list of pages then:
 * nothing else would lead to them.
 *
 * What is under the row is the container pages measure (`@…/page:`), and never the window, which a
 * chat or the side panel may share. A page's drawer lies in it, beside the box that scrolls.
 */
export function SettingsMain() {
  const groups = useSettingsGroups();
  const { path, entry } = useOpenSettings(groups);
  // Also with a chat at the page's left, which has the panel's button then.
  const panelHidden = useContext(SidePanelControlContext)?.open === false;
  const [drawer, setDrawer] = useState<HTMLElement | null>(null);
  return (
    <>
      <PageTop>{panelHidden ? <Crumbs items={places(groups, entry, path)} /> : null}</PageTop>
      <div className="@container/page relative flex min-h-0 flex-1 flex-col [--page-top:4px]">
        {/* A box of its own for each page: the router puts one that comes back where it was scrolled, and a new one starts at its top. */}
        <div key={path} data-scroll-restoration-id={`settings/${path}`} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <PageDrawerContext value={drawer}>
            <Outlet />
          </PageDrawerContext>
        </div>
        <div ref={setDrawer} className="contents" />
      </div>
    </>
  );
}

/** "Settings ⌄ › Members". Of a page under a page, the name leads back up. */
function places(groups: readonly SettingsGroup[], entry: SettingsEntry | null, path: string) {
  const settings = { label: "Settings", menu: <Pages groups={groups} open={entry} /> };
  if (!entry) return [settings];
  return [settings, { label: entry.label, render: path === entry.page ? undefined : <Link {...at.settings(entry.page)} /> }];
}

/** The side panel's list, as a menu. */
function Pages({ groups, open }: { groups: readonly SettingsGroup[]; open: SettingsEntry | null }) {
  return groups.map((group) => (
    <DropdownMenuGroup key={group.label}>
      <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
      {group.entries.map((entry) => (
        <DropdownMenuItem key={entry.page} render={<Link {...at.settings(entry.page)} activeOptions={{ exact: true }} />}>
          <IconSlot icon={settingsIcon(entry)} />
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          {entry.page === open?.page ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Open" className="size-3.5" /> : null}
        </DropdownMenuItem>
      ))}
    </DropdownMenuGroup>
  ));
}
