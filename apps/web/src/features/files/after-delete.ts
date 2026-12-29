import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { at, idFromSlug, workspaceRelativePath, type Target } from "@/lib/links";
import type { TreeNode } from "@/lib/tree/tree-state";

/**
 * Where someone goes who deleted what their page shows: the list it was in, instead of a page that
 * says it isn't there anymore. Null when the page shows something else, and in Files, whose workbench
 * closes what was deleted by itself.
 */
export function pageAfterDelete(pathname: string, gone: Pick<TreeNode, "id">, isTask = false): Target | null {
  const [app, shown = ""] = workspaceRelativePath(pathname).split("/").filter(Boolean);
  if (app === "design" && idFromSlug(shown) === gone.id) return at.designs();
  // A task's address has its number, not its file's id; only its own page offers to delete it.
  return app === "tasks" && isTask && /^[A-Z][A-Z0-9]*-\d+$/i.test(shown) ? at.tasks() : null;
}

/** Leaves the page of what was just deleted. */
export function useLeaveDeleted(): (gone: Pick<TreeNode, "id">, isTask?: boolean) => void {
  const router = useRouter();
  const navigate = useNavigate();
  return useCallback(
    (gone, isTask) => {
      const to = pageAfterDelete(router.state.location.pathname, gone, isTask);
      if (to) void navigate({ ...to, replace: true });
    },
    [router, navigate],
  );
}
