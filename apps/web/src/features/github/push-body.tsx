import { ArrowRight02Icon, GitBranchIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { changeTags, ChangeTags } from "@/features/changes/change-tags";
import { Part } from "@/features/chats/waiting-card";
import { firstWords } from "@/features/plugins/words";
import { plural } from "./format";
import type { GitPushInput } from "./types";

export const GIT_PUSH = "git_push";

/** Whether an approval is the runner's `git_push` card (contracts/agent-runs.md, "Git proxy"). */
export function isGitPush(tool: string): boolean {
  return tool === GIT_PUSH || tool.endsWith(`:${GIT_PUSH}`);
}

/**
 * What a push would send, in every card that asks for it (chats, the Inbox, tasks): the branch and where
 * it goes, its commits, the rule that makes it ask and the files it changes.
 */
export function GitPushBody({ push, baseBranch, showFiles = false }: { push: GitPushInput; baseBranch?: string | null; showFiles?: boolean }) {
  const base = push.baseBranch ?? baseBranch ?? null;
  const more = push.commitCount - push.commits.length;
  const lines = push.additions === undefined && push.deletions === undefined ? null : { added: push.additions ?? 0, removed: push.deletions ?? 0, files: 0 };
  return (
    <div className="flex min-w-0 flex-col gap-2.5 text-xs text-muted-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="flex min-w-0 items-start gap-1.5">
          <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere text-foreground">{push.branch}</span>
        </span>
        {base ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-label="into" className="size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{base}</span>
          </span>
        ) : null}
        {push.forced ? <span className="font-medium text-foreground">· rewrites the branch</span> : null}
      </div>
      {push.commits.length > 0 ? (
        <ul aria-label="Commits" className="flex min-w-0 flex-col gap-1.5 rounded-md bg-muted px-3 py-2.5">
          {push.commits.map((commit) => (
            <li key={commit.sha} title={commit.sha.slice(0, 7)} className="min-w-0 text-sm wrap-anywhere text-foreground">
              <Part part={{ key: commit.sha, kind: "commit", label: firstWords(commit.subject || commit.sha.slice(0, 7)), text: commit.subject || commit.sha.slice(0, 7) }}>
                {commit.subject || commit.sha.slice(0, 7)}
              </Part>
            </li>
          ))}
          {more > 0 ? <li>and {plural(more, "more commit")}</li> : null}
        </ul>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="tabular-nums">{plural(push.fileCount, "file")}</span>
        {lines ? <ChangeTags tags={changeTags({ changes: lines })} /> : null}
        <span>· Rule: pushing asks a person</span>
      </div>
      {showFiles && push.files.length > 0 ? (
        <ul aria-label="Files changed" className="flex min-w-0 flex-col gap-1 rounded-md bg-muted px-3 py-2.5 text-foreground">
          {push.files.map((file) => (
            <li key={file} className="min-w-0 wrap-anywhere">
              {file}
            </li>
          ))}
          {push.fileCount > push.files.length ? <li className="text-muted-foreground">and {plural(push.fileCount - push.files.length, "more file")}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
