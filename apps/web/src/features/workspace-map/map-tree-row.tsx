import { useNavigate, useRouterState } from "@tanstack/react-router";
import { TreeRow } from "@otterflo/ui/components/tree";
import { BookOpen01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { at, workspaceRelativePath } from "@/lib/links";

/**
 * "Guide", the second row of the side panel's tree (3R5Y-0): opens the Guide page, what Otterflo
 * reads before every task. It replaced "Map of Acme" (W116), whose address goes there too. It is
 * no file, so it never takes part in moves, renames or drops.
 */
export function MapTreeRow() {
  const navigate = useNavigate();
  const selected = useRouterState({ select: (router) => workspaceRelativePath(router.location.pathname) === "/guide" });
  const open = () => void navigate(at.guide());
  return (
    <TreeRow
      depth={0}
      selected={selected}
      icon={<HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.5} aria-hidden />}
      tabIndex={-1}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }}
    >
      Guide
    </TreeRow>
  );
}
