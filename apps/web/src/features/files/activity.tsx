import { createRoute, lazyRouteComponent, redirect, type AnyRoute } from "@tanstack/react-router";
import { HomeActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { HomeSidePanel } from "@/features/side-panel/side-panel";
import { validateAskSearch } from "@/features/home/ask";
import { validateNewSkillSearch } from "@/features/skills/search";
import { FilesWorkbench, validateFilesSearch } from "./workbench";

/**
 * Home (formerly Files; W03, W04, W05, 3QSS-0): the side panel and the workbench, the workspace's
 * home (`/w/{ws}`). A file or a design is `/w/{ws}/files/{name}-{id}` and a database table
 * `/w/{ws}/tables/{source}-{id}/{table}` (contracts/web-addresses.md). The workbench is their
 * parent, so moving between them keeps it (and the chat beside the file) mounted; the addresses
 * have no view of their own. The Guide (`/guide`) and a teamspace's page (`/teamspaces/…`) are
 * pages of their own beside it.
 */
export const filesActivity = defineActivity({
  id: "files",
  label: "Home",
  icon: HomeActivityIcon,
  path: "/",
  sidePanel: HomeSidePanel,
  routes: (parent: AnyRoute) => {
    const workbench = createRoute({ getParentRoute: () => parent, id: "workbench", validateSearch: validateFilesSearch, component: FilesWorkbench });
    return [
      workbench.addChildren([
        createRoute({ getParentRoute: () => workbench, path: "/" }),
        createRoute({
          getParentRoute: () => workbench,
          path: "/files",
          beforeLoad: ({ params }) => {
            throw redirect({ ...at.home(), params: { workspace: (params as { workspace: string }).workspace } });
          },
        }),
        createRoute({ getParentRoute: () => workbench, path: "/files/$file" }),
        // A design's preview address, from before designs opened in Files again (2026-12-06): it opens the design here.
        createRoute({ getParentRoute: () => workbench, path: "/files/$file/preview" }),
        createRoute({ getParentRoute: () => workbench, path: "/tables/$source/$table" }),
      ]),
      // The Guide (3R5Y-0, features/guide): what Otterflo reads before every task. The workspace
      // map's old address goes there.
      createRoute({ getParentRoute: () => parent, path: "/guide", component: lazyRouteComponent(() => import("@/features/guide/guide-page"), "GuidePage") }),
      createRoute({
        getParentRoute: () => parent,
        path: "/map",
        beforeLoad: ({ params }) => {
          throw redirect({ ...at.guide(), params: { workspace: (params as { workspace: string }).workspace }, replace: true });
        },
      }),
      // Skills (contracts/skills.md, "The skill page", features/skills): New skill, and a skill's
      // page, `/skills/{name}-{id}`, opened from the Guide, a "Used the … skill" step or the tree.
      createRoute({
        getParentRoute: () => parent,
        path: "/skills/new",
        validateSearch: validateNewSkillSearch,
        component: lazyRouteComponent(() => import("@/features/skills/new-skill-page"), "NewSkillPage"),
      }),
      createRoute({ getParentRoute: () => parent, path: "/skills/$skill", component: lazyRouteComponent(() => import("@/features/skills/skill-page"), "SkillPage") }),
      // A teamspace's page (3SGX-0, features/home): `/teamspaces/{name}-{id}`.
      createRoute({
        getParentRoute: () => parent,
        path: "/teamspaces/$teamspace",
        validateSearch: validateAskSearch,
        component: lazyRouteComponent(() => import("@/features/home/teamspace-page"), "TeamspacePage"),
      }),
    ];
  },
});
