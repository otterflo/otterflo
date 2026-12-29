import { useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { GithubIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { canManageWorkspace } from "@/features/settings/permissions";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { githubLoadState, githubStatusQuery, isUnavailable } from "./api";
import { pathParts } from "./format";
import type { PullRequest, PullRequestState } from "./types";

/** GitHub's mark on its black tile: 36 on cards, 32 in dialogs, 20 in rows. */
export function GithubTile({ size = 36, className, children }: { size?: 20 | 28 | 32 | 36; className?: string; children?: ReactNode }) {
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center bg-[#0d1117] text-white",
        size === 20 ? "size-5 rounded-[5px]" : size === 28 ? "size-7 rounded-md" : size === 32 ? "size-8 rounded-lg" : "size-9 rounded-lg",
        className,
      )}
    >
      <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className={size === 20 ? "size-3.5" : "size-5"} />
      {children}
    </span>
  );
}

/** The repository mark is shared by the tree and the map. */
export function RepoFolderIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.repo} className={className} />;
}

/** Where a repo is in Files: the team's icon, `Development /` gray, then the folder. */
export function PathChip({ path, team, className }: { path: string; team: Pick<Team, "color" | "icon" | "isGeneral"> | undefined; className?: string }) {
  const parts = pathParts(path);
  const last = parts.pop() ?? "";
  return (
    <span className={cn("inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-1.5 text-xs", className)}>
      <TeamFolderSquare team={team ?? { color: "indigo" }} size={14} />
      <span className="min-w-0 truncate">
        {parts.length > 0 ? <span className="text-muted-foreground">{parts.join(" / ")} / </span> : null}
        <span className="font-medium text-foreground">{last}</span>
      </span>
    </span>
  );
}

/** In the tree, at a repository: the branch whose files show there, when that isn't the main one. */
export const RepoBadge = ({ branch }: { branch: string }) => <span className="ml-auto max-w-24 shrink-0 truncate pl-2 text-2xs text-muted-foreground">{branch}</span>;

const PULL_TAG: Record<PullRequestState | "draft", { tone: TagTone; text: string }> = {
  open: { tone: "gray", text: "Open" },
  draft: { tone: "gray", text: "Draft" },
  closed: { tone: "gray", text: "Closed" },
  merged: { tone: "green", text: "Merged" },
};

/** What became of a pull request, on every card and row of one. */
export function PullTag({ pull }: { pull: Pick<PullRequest, "state" | "draft"> }) {
  const { tone, text } = PULL_TAG[pull.draft && pull.state === "open" ? "draft" : pull.state];
  return <Tag tone={tone}>{text}</Tag>;
}

/** The ↗ of a link that leaves for GitHub. */
export function ExternalMark() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M4 3h5v5M9 3 3 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A task's code or a chat's branches whose GitHub read failed (`githubLoadState`), in one quiet line:
 * "GitHub isn't set up on this server." (owners and admins get Plugins › GitHub), "Couldn't reach
 * GitHub.", or `failedText`, each of the last two with Try again. Outside a workspace (a test, a
 * gallery) it can't read GitHub's status, so a 503 reads as out of reach and nobody gets the link.
 */
export function GithubLoadError({ error, failedText, onRetry, className }: { error: unknown; failedText: string; onRetry: () => void; className?: string }) {
  const active = useContext(ActiveWorkspaceContext);
  const asks = Boolean(active) && isUnavailable(error);
  const status = useQuery({ ...githubStatusQuery(active?.workspace.id ?? ""), enabled: asks });
  // A 503 waits for GitHub's status to say which it is.
  if (asks && status.isPending) return null;
  const state = githubLoadState(error, status.data?.configured);
  const manage = active ? canManageWorkspace(active.workspace.role) : false;
  return (
    <div role="alert" className={cn("flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground", className)}>
      {state === "not_set_up" ? "GitHub isn't set up on this server." : state === "unreachable" ? "Couldn't reach GitHub." : failedText}
      {state !== "not_set_up" ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : manage ? (
        <Link {...at.githubPlugin()} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
          Plugins › GitHub
        </Link>
      ) : null}
    </div>
  );
}
