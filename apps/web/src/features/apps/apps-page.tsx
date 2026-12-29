import { Link } from "@tanstack/react-router";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { menuIcon } from "@/features/icons/drawings";
import { at } from "@/lib/links";
import { useMenuApps, type MenuApp } from "@/shell/menu";
import { PageTop } from "@/shell/page-top";
import { useLeadingToggle } from "@/shell/window-chrome";
import type { InMenu } from "./app-card";
import { CodeCard } from "./code-card";
import { DesignsCard } from "./designs-card";
import { TasksCard } from "./tasks-card";

/**
 * Apps: every app in Otterflo, each with a small picture of what the person has in it, and a switch
 * that keeps it in their left menu or takes it out. Every other section always stands there.
 */
export function AppsPage() {
  const { hidden, setInMenu } = useMenuApps();
  const inMenu = (app: MenuApp): InMenu => setInMenu && { on: !hidden.includes(app), onChange: (on) => setInMenu(app, on) };
  // The side panel says where this is, so the row only does while that is hidden.
  const panelHidden = useLeadingToggle();
  return (
    <>
      <PageTop>{panelHidden ? <Crumbs items={[{ icon: <ColorIcon name={menuIcon("apps")} />, label: "Apps" }]} /> : null}</PageTop>
      <PageBody width="list" data-scroll-restoration-id="apps" className="max-w-[1096px] gap-5 pt-0.5 pb-[50px]">
        <PageTitle>Your apps</PageTitle>
        <TasksCard inMenu={inMenu("tasks")} />
        <DesignsCard inMenu={inMenu("design")} />
        <CodeCard inMenu={inMenu("code")} />
        <p className="px-1 text-sm text-muted-foreground">
          To work with Gmail, Slack or Notion,{" "}
          <Link {...at.plugins()} className="font-medium text-link outline-none hover:underline focus-visible:underline">
            connect them in Plugins
          </Link>
          .
        </p>
      </PageBody>
    </>
  );
}
