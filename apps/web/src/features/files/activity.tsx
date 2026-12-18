import { createRoute, lazyRouteComponent, notFound, redirect, type AnyRoute } from "@tanstack/react-router";
import { HomeActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { HomeSidePanel } from "@/features/side-panel/side-panel";
import { validateNewSkillSearch } from "@/features/skills/search";
import { gitPreview } from "@/features/github/git-preview";
import { pullNumber, pullPageTab } from "./page-tabs";
import { FilesWorkbench, validateFilesSearch } from "./workbench";

/** A pull request's address: `?path=` opens its Files tab at a file (contracts/pull-request-review.md, "Where the page lives"). */
const validatePullSearch = (search: Record<string, unknown>): { path?: string } => ({
  path: typeof search.path === "string" && search.path ? search.path : undefined,
});

/** A pull request's number and tab segment as the address has them, or not found. */
function checkPullParams({ params }: { params: unknown }): void {
  const { number, pullTab } = params as { number?: string; pullTab?: string };
  if (pullNumber(number) === null || pullPageTab(pullTab) === null) throw notFound();
}

/**
 * Home (formerly Files; W03, W04, W05, 3QSS-0): the side panel and the workbench, the workspace's
 * home (`/w/{ws}`). A file or a design is `/w/{ws}/files/{name}-{id}` and a database table
 * `/w/{ws}/tables/{source}-{id}/{table}` (contracts/web-addresses.md). The workbench is their
 * parent, so moving between them keeps it (and the chat beside the file) mounted; the addresses
 * have no view of their own. So are the Guide (`/guide`) and a teamspace's page
 * (`/teamspaces/{name}-{id}`): they open as tabs, the chat beside them (./page-tabs.ts). So is a
 * mounted repo's pull request (`/repos/{repo}-{id}/pulls/{number}`, and `/files`, `/checks` or
 * `/commits`), in development while it is built (features/github/git-preview.ts).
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
        // The Guide (3R5Y-0, features/guide): what Otterflo reads before every task, in a tab.
        createRoute({ getParentRoute: () => workbench, path: "/guide" }),
        // A teamspace's page (3SGX-0, features/home), in a tab: `/teamspaces/{name}-{id}`.
        createRoute({ getParentRoute: () => workbench, path: "/teamspaces/$teamspace" }),
        // A pull request's page (G3, G4, features/github/pull), in a tab: `/repos/acme-api-{id}/pulls/318`, and its other tabs.
        ...(gitPreview()
          ? [
              createRoute({ getParentRoute: () => workbench, path: "/repos/$repo/pulls/$number", validateSearch: validatePullSearch, beforeLoad: checkPullParams }),
              createRoute({ getParentRoute: () => workbench, path: "/repos/$repo/pulls/$number/$pullTab", validateSearch: validatePullSearch, beforeLoad: checkPullParams }),
            ]
          : []),
      ]),
      // The workspace map's old address goes to the Guide.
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
    ];
  },
});
