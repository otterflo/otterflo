import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowLeft01Icon, GitCommitIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { errorText, pullCommitQuery, pullCommitsQuery } from "./api";
import { PersonFace } from "./bits";
import { usePullScope } from "./context";
import { DiffView, useDiffLayout } from "./diff-seam";
import { ago, personText, plural, shortSha } from "./format";
import type { PullCommit } from "./types";

/*
 * The Commits tab: the branch's commits, newest last (`GET …/commits`); one opens its diff
 * (`GET …/commits/:sha`, a ChangeSet) in the shared DiffView.
 */

export function CommitsTab() {
  const { api, where, now } = usePullScope();
  const commits = useQuery(pullCommitsQuery(api, where));
  const [open, setOpen] = useState<PullCommit | null>(null);
  if (open) return <CommitDiff commit={open} onBack={() => setOpen(null)} />;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pt-[18px] pb-10">
      {commits.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : commits.isError ? (
        <p className="text-sm text-muted-foreground">{errorText(commits.error, "The commits didn't load.")}</p>
      ) : commits.data.commits.length === 0 ? (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">No commits on this branch yet.</p>
      ) : (
        <>
          <h2 className="text-sm font-semibold text-foreground">{plural(commits.data.total, "commit")}</h2>
          <ul className="flex flex-col rounded-xl border border-border">
            {commits.data.commits.map((commit) => (
              <li key={commit.sha} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => setOpen(commit)}
                  className="flex h-12 w-full items-center gap-3 px-4 text-left outline-none hover:bg-accent focus-visible:bg-accent"
                >
                  <HugeiconsIcon icon={GitCommitIcon} strokeWidth={1.7} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{commit.subject}</span>
                  {commit.author ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <PersonFace person={commit.author} size={16} />
                      {personText(commit.author)}
                    </span>
                  ) : null}
                  <span className="w-20 shrink-0 text-right text-[12px] leading-4 text-muted-foreground">{ago(commit.date, now)}</span>
                  <span className="flex h-5 shrink-0 items-center rounded-[5px] bg-muted px-1.5 font-mono text-[12px] leading-4 text-foreground">{shortSha(commit.sha)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function CommitDiff({ commit, onBack }: { commit: PullCommit; onBack: () => void }) {
  const { api, where } = usePullScope();
  const [layout] = useDiffLayout();
  const changes = useQuery(pullCommitQuery(api, where, commit.sha));
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" />
          All commits
        </Button>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{commit.subject}</span>
        <span className="flex h-5 shrink-0 items-center rounded-[5px] bg-muted px-1.5 font-mono text-[12px] leading-4 text-foreground">{shortSha(commit.sha)}</span>
      </div>
      {changes.isPending ? (
        <div className="p-6">
          <Skeleton className="h-40 w-full" />
        </div>
      ) : changes.isError ? (
        <p className="p-6 text-sm text-muted-foreground">{errorText(changes.error, "This commit's changes didn't load.")}</p>
      ) : (
        <DiffView files={changes.data.files} layout={layout} emptyText="This commit changed no files." />
      )}
    </div>
  );
}
