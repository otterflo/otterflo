import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { Files01Icon } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";
import { FilesSidePanel } from "./explorer";
import { FilesWorkbench, validateFilesSearch } from "./workbench";

/** Files (W03, W04, W05): the explorer and the workbench. The app opens here, at `/`. */
export const filesActivity = defineActivity({
  id: "files",
  label: "Files",
  icon: Files01Icon,
  path: "/",
  sidePanel: FilesSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/",
      validateSearch: validateFilesSearch,
      component: FilesWorkbench,
    }),
  ],
});
