import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { Files01Icon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { FilesSidePanel } from "./explorer";
import { FilesWorkbench, validateFilesSearch } from "./workbench";

/**
 * Files (W03, W04, W05): the explorer and the workbench, the workspace's home (`/w/{ws}`). A file
 * is `/w/{ws}/files/{name}-{id}`, a design's preview `/w/{ws}/files/{name}-{id}/preview`, a
 * database table `/w/{ws}/tables/{source}-{id}/{table}` and the workspace map `/w/{ws}/map`
 * (contracts/web-addresses.md). The workbench is their parent, so moving between them keeps it
 * (and the chat beside the file) mounted; the addresses have no view of their own.
 */
export const filesActivity = defineActivity({
  id: "files",
  label: "Files",
  icon: Files01Icon,
  path: "/",
  sidePanel: FilesSidePanel,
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
        // A design's preview (contracts/design.md, "Where a design opens"); its bare address opens Design.
        createRoute({ getParentRoute: () => workbench, path: "/files/$file/preview" }),
        createRoute({ getParentRoute: () => workbench, path: "/tables/$source/$table" }),
        // The workspace map (W116, features/workspace-map).
        createRoute({ getParentRoute: () => workbench, path: "/map" }),
      ]),
    ];
  },
});
