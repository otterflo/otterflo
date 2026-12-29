import { Link } from "@tanstack/react-router";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";

/** After why GitHub can't be read: where whoever may can put it right. Nothing for everyone else. */
export function SeePlugins() {
  const { workspace } = useActiveWorkspace();
  if (!canManageWorkspace(workspace.role)) return null;
  return (
    <Link {...at.githubPlugin()} className="rounded-xs text-link outline-none hover:underline focus-visible:underline">
      Open Plugins
    </Link>
  );
}
