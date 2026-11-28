import type { ReactNode } from "react";
import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  FolderGitIcon,
  GitBranchIcon,
  GithubIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  Loading03Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { madeByText, pathParts, summarizeChecks } from "./format";
import type { Check, MadeBy } from "./types";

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

/** A repo folder's mark: the folder with code in it, as the tree and the map draw it. */
export function RepoFolderIcon({ className }: { className?: string }) {
  return <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-hidden className={className} />;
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

/** A branch name in mono, with the branch mark (W115a). */
export function BranchChip({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground", className)}>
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

/** A task's ID in the indigo outline (W114a). */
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

/** A pull request's checks as one line: red when one failed, green when all passed (W114a). */
export function ChecksState({ checks, className }: { checks: readonly Check[] | null | undefined; className?: string }) {
  const summary = summarizeChecks(checks);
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

/** A link styled as text that leaves for GitHub, with the ↗. */
export function ExternalMark() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M4 3h5v5M9 3 3 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
