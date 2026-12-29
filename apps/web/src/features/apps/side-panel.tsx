import { Link } from "@tanstack/react-router";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { PanelRow } from "@otterflo/ui/components/panel-row";
import { SidebarContent } from "@otterflo/ui/components/sidebar";
import { GridViewIcon } from "@otterflo/ui/lib/icons";
import { moveRowFocus } from "@otterflo/ui/lib/row-focus";
import { at } from "@/lib/links";
import { MENU_APPS } from "@/shell/menu";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { APPS } from "./apps";

/** Apps' side panel: the page with all of them, then each app, also one that isn't in the person's menu. */
export function AppsSidePanel() {
  return (
    <>
      <SidePanelHeader>Apps</SidePanelHeader>
      <SidebarContent>
        <nav aria-label="Apps" className="flex flex-col px-2 pb-3" onKeyDown={moveRowFocus}>
          <PanelRow label="All apps" icon={GridViewIcon} selected render={<Link {...at.apps()} />} />
          {MENU_APPS.map((id) => (
            <PanelRow key={id} label={APPS[id].label} icon={<ColorIcon name={APPS[id].icon} />} render={<Link {...at.activity(APPS[id].path)} />} />
          ))}
        </nav>
      </SidebarContent>
    </>
  );
}
