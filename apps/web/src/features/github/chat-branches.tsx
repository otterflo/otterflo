import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { GitPullRequestCreateIcon, GitPullRequestIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderIcon } from "@/features/files/file-icon";
import { chatBranchesQuery, useOpenChatPullRequest, useWatchChatBranch } from "./api";
import { aheadLine, chatChecksSummary, openedText, pathParts, stripChecks, stripStatus } from "./format";
import { BranchChip, ChecksBadge, GithubLoadError, PullChip, WatchToggle } from "./github-bits";
import type { ChatBranch, PullRequestState } from "./types";

/*
 * A chat's branch strip (contracts/github.md, "Chats"): under the chat's last message, one row per
 * repo its runs pushed to. The branch and how far ahead of its base, then Open pull request, or the
 * pull request with its checks and whether it is watched. Only the chat's person (and owners and
 * admins) get the buttons; everyone else reads the same rows.
 */

export function ChatBranchStrip({ chatId, canAct }: { chatId: string; canAct: boolean }) {
  const branches = useQuery(chatBranchesQuery(chatId));
  const open = useOpenChatPullRequest(chatId);
  const watch = useWatchChatBranch(chatId);
  if (branches.isPending) return null;
  if (branches.isError) {
    // GitHub not set up here, out of reach, or another failure: each says so (contracts/github.md, "Errors").
    return <GithubLoadError error={branches.error} failedText="The chat's branches didn't load." onRetry={() => void branches.refetch()} />;
  }
  if (branches.data.length === 0) return null;
  return (
    <ChatBranches
      branches={branches.data}
      canAct={canAct}
      opening={open.isPending ? open.variables : null}
      onOpen={(mountId) =>
        open.mutate(mountId, {
          onSuccess: (result) =>
            toast.success(openedText(result), {
              action: { label: "View", onClick: () => window.open(result.url, "_blank", "noopener,noreferrer") },
            }),
          // A 409 says what to do: "Push otterflo/chat-… first: it isn't on GitHub yet."
          onError: (error) => toast.error("Couldn't open the pull request", { description: error.message }),
        })
      }
      watching={watch.isPending ? watch.variables.mountId : null}
      onWatch={(mountId, on) =>
        watch.mutate(
          { mountId, on },
          { onError: (error) => toast.error(on ? "Couldn't start watching" : "Couldn't stop watching", { description: error.message }) },
        )
      }
    />
  );
}

export function ChatBranches({
  branches,
  canAct,
  opening = null,
  onOpen,
  watching = null,
  onWatch,
}: {
  branches: readonly ChatBranch[];
  canAct: boolean;
  /** The branch whose pull request is opening now. */
  opening?: string | null;
  onOpen?: (mountId: string) => void;
  /** The branch whose watch is changing now. */
  watching?: string | null;
  onWatch?: (mountId: string, on: boolean) => void;
}) {
  return (
    <section aria-label="Branches" className="flex flex-col overflow-hidden rounded-xl border border-border">
      {branches.map((branch) => (
        <BranchStripRow
          key={branch.mountId}
          branch={branch}
          canAct={canAct}
          opening={opening === branch.mountId}
          onOpen={() => onOpen?.(branch.mountId)}
          watching={watching === branch.mountId}
          onWatch={(on) => onWatch?.(branch.mountId, on)}
        />
      ))}
    </section>
  );
}

function BranchStripRow({
  branch,
  canAct,
  opening,
  onOpen,
  watching,
  onWatch,
}: {
  branch: ChatBranch;
  canAct: boolean;
  opening: boolean;
  onOpen: () => void;
  watching: boolean;
  onWatch: (on: boolean) => void;
}) {
  const folder = pathParts(branch.path).pop() ?? branch.repo;
  const pull = branch.pullRequest;
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3.5 py-2.5 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs text-foreground" title={branch.repo}>
          <FolderIcon className="size-3.5 text-muted-foreground" />
          {folder}
        </span>
        <BranchChip name={branch.branch} className="min-w-0" />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{aheadLine(branch)}</span>
        {/* Checks on the pushed head before there is a pull request (contracts/git-changes.md). */}
        {!pull && branch.headChecks ? <ChecksBadge summary={chatChecksSummary(branch.headChecks)} /> : null}
        {!pull && canAct && branch.pushedAt ? (
          <Button size="sm" loading={opening} onClick={onOpen}>
            <HugeiconsIcon icon={GitPullRequestCreateIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
            Open pull request
          </Button>
        ) : null}
      </div>
      {pull ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <PullChip pull={pull} />
          <ChecksBadge summary={chatChecksSummary(pull.checks)} />
          <WatchToggle watch={branch.watch} canChange={canAct} pending={watching} onChange={onWatch} className="ml-auto" />
        </div>
      ) : null}
    </div>
  );
}

// --- G1: the strip under a turn's changes (contracts/git-changes.md, "Web surfaces") ----------------

const PULL_WORDS: Record<PullRequestState, { label: string; tone: string }> = {
  open: { label: "Open", tone: "bg-[#E6F4EA] text-success dark:bg-success/15" },
  closed: { label: "Closed", tone: "bg-destructive/10 text-destructive" },
  merged: { label: "Merged", tone: "bg-[#8250df]/10 text-[#8250df]" },
};

/**
 * One repo's branch under a turn's changes (board G1): "Pushed · 2 commits ahead of main" with its
 * checks under it, and Open pull request; or the pull request's number and state, which opens the
 * pull request page; or "Not pushed", waiting for the person's OK when a push card does.
 */
export function TurnBranchStrip({
  branch,
  canAct,
  opening = false,
  onOpen,
  onOpenPull,
}: {
  branch: ChatBranch;
  canAct: boolean;
  opening?: boolean;
  onOpen?: () => void;
  onOpenPull?: (number: number) => void;
}) {
  const status = stripStatus(branch);
  const checks = stripChecks(branch);
  const pull = branch.pullRequest;
  const state = pull ? (pull.draft && pull.state === "open" ? { label: "Draft", tone: "bg-muted text-muted-foreground" } : PULL_WORDS[pull.state]) : null;
  return (
    <div className="flex items-center gap-3.5 border-t border-border py-2.5 pr-1 pl-2" data-slot="turn-branch-strip">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex w-fit min-w-0 items-center gap-1.5">
          {status.pushed ? (
            <svg viewBox="0 0 24 24" aria-hidden className="size-[15px] shrink-0">
              <path d="M12 16V5m-5 5 5-5 5 5M5 20h14" fill="none" stroke="var(--color-success)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden className="size-[15px] shrink-0">
              <path d="M12 16V5m-5 5 5-5 5 5M5 20h14" fill="none" stroke="var(--color-muted-foreground)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <span className="min-w-0 truncate text-xs text-foreground">
            {status.text}
            {status.detail ? <span className="text-muted-foreground"> · {status.detail}</span> : null}
          </span>
        </span>
        {checks ? (
          <span
            className={cn(
              "flex w-fit items-center gap-[7px] pl-px text-[12px] leading-4",
              checks.state === "running" ? "text-warning" : checks.state === "failed" ? "text-destructive" : "text-success",
            )}
          >
            <CheckMark state={checks.state} />
            {checks.text}
          </span>
        ) : null}
      </div>
      <span className="flex-1" />
      {pull && state ? (
        <button
          type="button"
          onClick={() => onOpenPull?.(pull.number)}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] px-2 text-xs font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />#{pull.number}
          <span className={cn("flex h-5 items-center rounded-full px-2 text-[12px] leading-4", state.tone)}>{state.label}</span>
        </button>
      ) : canAct && status.pushed && onOpen ? (
        <Button loading={opening} onClick={onOpen} className="pr-3 pl-2.5">
          <HugeiconsIcon icon={GitPullRequestCreateIcon} strokeWidth={1.8} data-icon="inline-start" aria-hidden className="size-3.5" />
          Open pull request
        </Button>
      ) : null}
    </div>
  );
}

/** The checks line's mark: a ring turning while they run, a cross or a tick once done. */
function CheckMark({ state }: { state: "running" | "failed" | "passed" }) {
  if (state === "running") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden className="size-3 shrink-0 animate-spin [animation-duration:1.6s]">
        <circle cx="12" cy="12" r="8.5" fill="none" stroke="#F1E3CC" strokeWidth={2.4} />
        <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" fill="none" stroke="var(--color-warning)" strokeWidth={2.4} strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-3 shrink-0">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth={2} />
      {state === "failed" ? (
        <path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
      ) : (
        <path d="M8 12.2l2.7 2.7L16 9.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}
