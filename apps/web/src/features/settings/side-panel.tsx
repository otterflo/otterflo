import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { PanelHeading, PanelRow } from "@otterflo/ui/components/panel-row";
import { SidebarContent } from "@otterflo/ui/components/sidebar";
import { moveRowFocus } from "@otterflo/ui/lib/row-focus";
import { ClaudeCodeMark } from "@/features/desktop/claude-code-actions";
import { at } from "@/lib/links";
import { SidePanelHeader } from "@/shell/side-panel-header";
import type { SettingsEntry, SettingsGroup } from "./settings-nav";
import { useOpenSettings, useSettingsCounts, useSettingsGroups } from "./use-settings-nav";

/** Settings' side panel: the pages this person sees, in their groups. The page under the open one stays marked. */
export function SettingsSidePanel() {
  const groups = useSettingsGroups();
  const counts = useSettingsCounts();
  const { entry } = useOpenSettings(groups);
  const list = useRef<HTMLElement>(null);
  // In a low window the open page can be under the end of the list, such as Billing.
  useEffect(() => {
    list.current?.querySelector("[data-selected]")?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <>
      <SidePanelHeader>Settings</SidePanelHeader>
      <SidebarContent>
        <nav ref={list} aria-label="Settings" className="flex flex-col px-2 pb-3" onKeyDown={moveRowFocus}>
          {groups.map((group) => (
            <Group key={group.label} group={group} counts={counts} open={entry} />
          ))}
        </nav>
      </SidebarContent>
    </>
  );
}

function Group({ group, counts, open }: { group: SettingsGroup; counts: ReturnType<typeof useSettingsCounts>; open: SettingsEntry | null }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <PanelHeading id={id}>{group.label}</PanelHeading>
      {group.entries.map((entry) => (
        <PanelRow
          key={entry.page}
          label={entry.label}
          icon={settingsIcon(entry)}
          count={counts[entry.page]}
          selected={entry.page === open?.page}
          // The router marks what an address starts with too, such as Overview while Drives is open.
          render={<Link {...at.settings(entry.page)} activeOptions={{ exact: true }} />}
        />
      ))}
    </section>
  );
}

/** What stands before a page's name wherever the pages are listed, for an `IconSlot`. */
export const settingsIcon = (entry: SettingsEntry): PartIcon => (entry.icon === "claude-code" ? <ClaudeCodeMark size={16} /> : entry.icon);
