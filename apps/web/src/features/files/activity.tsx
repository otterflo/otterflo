import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { HomeActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { HomeSidePanel } from "@/features/side-panel/side-panel";
import { FilesWorkbench, validateFilesSearch } from "./workbench";

/**
 * Files (W03, W04, W05): the explorer and the workbench, the workspace's home (`/w/{ws}`). A file
 * or a design is `/w/{ws}/files/{name}-{id}`, a database table `/w/{ws}/tables/{source}-{id}/{table}`
 * and the workspace map `/w/{ws}/map` (contracts/web-addresses.md). The workbench is their parent,
 * so moving between them keeps it (and the chat beside the file) mounted; the addresses have no
 * view of their own.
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
        // The workspace map (W116, features/workspace-map).
        createRoute({ getParentRoute: () => workbench, path: "/map" }),
      ]),
    ];
  },
});
