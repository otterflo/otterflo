import { useContext, type ReactNode } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { cn } from "@otterflo/ui/lib/utils";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { isPlainClick } from "@/lib/markdown/app-links";
import { useOpenItem } from "@/shell/use-open-item";
import { mountsQuery } from "../api";
import { gitPreview } from "../git-preview";
import type { RepoMount } from "../types";

/** The mount a pull request's repo is in: by its folder's path when the call named one, else by `owner/name`. */
export function mountForPull(mounts: readonly RepoMount[] | undefined, pull: { repo?: string | null; path?: string | null }): RepoMount | null {
  if (!mounts) return null;
  if (pull.path) {
    const byPath = mounts.find((mount) => mount.path === pull.path);
    if (byPath) return byPath;
  }
  if (!pull.repo) return null;
  const repo = pull.repo.toLowerCase();
  return mounts.find((mount) => mount.repo.toLowerCase() === repo) ?? null;
}

/**
 * A pull request's title that opens its page in Otterflo (an `ask_to_merge` card's,
 * contracts/pull-request-review.md, "Where the page lives"). The page opens in development only
 * while it is built (../git-preview.ts); outside a workspace, or for a repo that isn't in Files,
 * the title stays plain text, as the card drew it before.
 */
export function PullTitleLink({ repo, path, number, children, className }: { repo?: string | null; path?: string | null; number: number; children: ReactNode; className?: string }) {
  const active = useContext(ActiveWorkspaceContext);
  const client = useContext(QueryClientContext);
  if (!gitPreview() || !active || !client || (!repo && !path)) return <>{children}</>;
  return (
    <LinkInWorkspace workspaceId={active.workspace.id} repo={repo} path={path} number={number} className={className}>
      {children}
    </LinkInWorkspace>
  );
}

function LinkInWorkspace({ workspaceId, repo, path, number, children, className }: { workspaceId: string; repo?: string | null; path?: string | null; number: number; children: ReactNode; className?: string }) {
  const opener = useOpenItem();
  const mounts = useQuery(mountsQuery(workspaceId));
  const mount = mountForPull(mounts.data, { repo, path });
  if (!mount) return <>{children}</>;
  const item = { kind: "pull" as const, mountId: mount.id, number, repo: mount.repo };
  return (
    <a
      href={opener.href(item)}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        opener.open(item);
      }}
      className={cn(className, "rounded-[3px] underline decoration-border underline-offset-[3px] outline-none hover:decoration-current focus-visible:decoration-current")}
    >
      {children}
    </a>
  );
}
