import { ArrowRight02Icon, HugeiconsIcon, SecurityCheckIcon } from "@otterflo/ui/lib/icons";
import { filesChip, plural } from "./format";
import { BranchChip } from "./github-bits";
import type { GitPushInput } from "./types";

export const GIT_PUSH = "git_push";

/** Whether an approval is the runner's `git_push` card (contracts/agent-runs.md, "Git proxy"). */
export function isGitPush(tool: string): boolean {
  return tool === GIT_PUSH || tool.endsWith(`:${GIT_PUSH}`);
}

// --- the body every card system shows (chats, the Inbox, tasks) ----------------------------------

/** W115a's middle: branch → base, the commits, then the rule and the files it changes. */
export function GitPushBody({ push, baseBranch, showFiles = false }: { push: GitPushInput; baseBranch?: string | null; showFiles?: boolean }) {
  const base = push.baseBranch ?? baseBranch ?? null;
  const chip = filesChip(push);
  const more = push.commitCount - push.commits.length;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <BranchChip name={push.branch} className="h-[22px] bg-muted" />
        {base ? (
          <>
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-label="into" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex h-[22px] items-center rounded-md border border-border bg-muted px-2 font-mono text-xs text-foreground">{base}</span>
          </>
        ) : null}
        {push.forced ? <span className="text-xs text-warning">rewrites the branch</span> : null}
      </div>
      {push.commits.length > 0 ? (
        <ul aria-label="Commits" className="flex flex-col gap-2 rounded-lg border border-border bg-muted px-3 py-2.5">
          {push.commits.map((commit) => (
            <li key={commit.sha} title={commit.sha.slice(0, 7)} className="flex items-center gap-2.5 text-sm text-foreground">
              <span aria-hidden className="size-2 shrink-0 rounded-full border-[1.5px] border-muted-foreground" />
              <span className="min-w-0 truncate">{commit.subject || commit.sha.slice(0, 7)}</span>
            </li>
          ))}
          {more > 0 ? <li className="pl-[18px] text-xs text-muted-foreground">and {plural(more, "more commit")}</li> : null}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex h-5 items-center gap-1 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground">
          <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
          Rule: pushing asks a person
        </span>
        <span className="flex h-5 items-center gap-1 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground tabular-nums">
          {chip.files}
          {chip.additions ? <span className="text-success">{chip.additions}</span> : null}
          {chip.deletions ? <span className="text-destructive">{chip.deletions}</span> : null}
        </span>
      </div>
      {showFiles && push.files.length > 0 ? (
        <ul aria-label="Files changed" className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2 font-mono text-xs text-foreground">
          {push.files.map((file) => (
            <li key={file} className="truncate">
              {file}
            </li>
          ))}
          {push.fileCount > push.files.length ? <li className="font-sans text-muted-foreground">and {plural(push.fileCount - push.files.length, "more file")}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

