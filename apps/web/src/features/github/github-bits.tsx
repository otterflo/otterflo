import { useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  GitBranchIcon,
  GithubIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  Loading03Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { Switch } from "@otterflo/ui/components/switch";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { canManageWorkspace } from "@/features/settings/permissions";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { githubLoadState, githubStatusQuery, isUnavailable } from "./api";
import { madeByText, pathParts, summarizeChecks, watchFinished, watchStopText, type CheckSummary } from "./format";
import type { Check, MadeBy, PullRequest, Watch } from "./types";

/** GitHub's mark on its black tile (W113a–c): 36 on cards, 32 in dialogs, 20 in rows. */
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
  return <WorkspaceIcon kind="repository" className={className} />;
}

/** `● acme/web` in a pill (W113d, W114a). */
export function RepoChip({ repo, className }: { repo: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-border px-1.5 text-xs font-medium text-foreground", className)}>
      <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      {repo}
    </span>
  );
}

/** A branch name, with the branch mark (W115a). */
export function BranchChip({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs text-foreground", className)}>
      <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Where a repo is in Files: the team's square, `Development /` gray, then the folder (W113b). */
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

/** A task's ID in the blue outline (W114a). */
export function TaskIdChip({ id, className }: { id: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center rounded-sm border border-tint-foreground/30 bg-tint px-1.5 text-xs font-medium text-tint-foreground", className)}>
      {id}
    </span>
  );
}

/** The tree's repo badge: the branch in gray, then the open pull requests on green (W114a). */
export function RepoBadge({ branch, pulls }: { branch: string | null; pulls: number | null | undefined }) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
      {branch ? <span className="max-w-20 truncate text-2xs text-muted-foreground">{branch}</span> : null}
      {pulls ? (
        <span className="flex h-4 items-center gap-0.5 rounded-sm bg-success/10 px-1 text-2xs font-medium text-success tabular-nums" aria-label={`${pulls} open pull requests`}>
          <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-2.5" />
          {pulls}
        </span>
      ) : null}
    </span>
  );
}

/** "Claude Code for Alex" with the agent's logo, or a person's name. */
export function MadeByLabel({ by, className }: { by: MadeBy | null | undefined; className?: string }) {
  if (!by) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      {by.agent ? <AgentLogo agent={{ id: by.agent.id }} size={16} /> : null}
      <span className="truncate">{madeByText(by)}</span>
    </span>
  );
}

const PULL_STATE: Record<PullRequest["state"], { label: string; tone: string }> = {
  open: { label: "Open", tone: "text-success" },
  closed: { label: "Closed", tone: "text-destructive" },
  merged: { label: "Merged", tone: "text-[#8250df]" },
};

/** `#482 Add CSV export · Open ↗`: a task's or a chat's pull request, to GitHub (W115a). */
export function PullChip({ pull }: { pull: Pick<PullRequest, "number" | "url" | "title" | "state" | "draft"> }) {
  const state = pull.draft && pull.state === "open" ? { label: "Draft", tone: "text-muted-foreground" } : PULL_STATE[pull.state];
  return (
    <a
      href={pull.url}
      target="_blank"
      rel="noreferrer"
      className="flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.5} aria-hidden className={cn("size-3.5 shrink-0", state.tone)} />
      <span className="min-w-0 truncate font-medium text-foreground">
        #{pull.number} {pull.title}
      </span>
      <span className={cn("shrink-0", state.tone)}>{state.label}</span>
      <span className="text-muted-foreground">
        <ExternalMark />
      </span>
    </a>
  );
}

/** A pull request's checks as one line: red when one failed, green when all passed (W114a). */
export function ChecksState({ checks, className }: { checks: readonly Check[] | null | undefined; className?: string }) {
  return <ChecksBadge summary={summarizeChecks(checks)} className={className} />;
}

/** The same line from a summary: a chat's strip has its checks as one word ("passing"). */
export function ChecksBadge({ summary, className }: { summary: Pick<CheckSummary, "state" | "short">; className?: string }) {
  if (summary.state === "none") return null;
  const tone = summary.state === "failed" ? "text-destructive" : summary.state === "passed" ? "text-success" : "text-muted-foreground";
  const icon = summary.state === "failed" ? CancelCircleIcon : summary.state === "passed" ? CheckmarkCircle02Icon : Loading03Icon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs", tone, className)}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5", summary.state === "running" && "animate-spin")} />
      {summary.short}
    </span>
  );
}

/**
 * "Watching" / "Not watching" a pull request ("Watching a pull request"), with why it stopped. The
 * conversation's person (and owners and admins) get the switch; everyone else reads the eye.
 */
export function WatchToggle({
  watch,
  canChange,
  pending = false,
  onChange,
  className,
}: {
  watch: Watch;
  canChange: boolean;
  pending?: boolean;
  onChange?: (on: boolean) => void;
  className?: string;
}) {
  const stopped = watchStopText(watch);
  const label = watch.on ? "Watching" : "Not watching";
  const hint = "Failed checks and review comments come back here";
  return (
    <span className={cn("flex min-w-0 items-center gap-2 text-xs", className)} title={hint}>
      {canChange ? (
        <label className="flex shrink-0 cursor-pointer items-center gap-2 has-disabled:cursor-default">
          <Switch checked={watch.on} disabled={pending || watchFinished(watch)} onCheckedChange={(on) => onChange?.(on)} />
          <span className={watch.on ? "text-foreground" : "text-muted-foreground"}>{label}</span>
        </label>
      ) : (
        <span className={cn("flex shrink-0 items-center gap-1.5", watch.on ? "text-foreground" : "text-muted-foreground")}>
          <HugeiconsIcon icon={watch.on ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          {label}
        </span>
      )}
      {stopped ? <span className="-ml-1 min-w-0 truncate text-muted-foreground">· {stopped}</span> : null}
    </span>
  );
}

/** A link styled as text that leaves for GitHub, with the ↗. */
export function ExternalMark() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M4 3h5v5M9 3 3 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A task's Code card or a chat's branch strip whose GitHub read failed (`githubLoadState`), in the
 * row its "didn't load" line uses: "GitHub isn't set up on this server." (owners and admins get
 * Plugins › GitHub), "Couldn't reach GitHub. Try again.", or `failedText`, each of the last two
 * with Try again. Outside a workspace (a test, a gallery) it can't read GitHub's status, so a 503
 * reads as out of reach and nobody gets the link.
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
    <div className={cn("flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5", className)}>
      {state === "not_set_up" ? (
        <>
          <p className="text-xs text-muted-foreground">GitHub isn't set up on this server.</p>
          {manage ? (
            <Link {...at.githubPlugin()} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Plugins › GitHub
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-xs text-destructive">{state === "unreachable" ? "Couldn't reach GitHub. Try again." : failedText}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </>
      )}
    </div>
  );
}
