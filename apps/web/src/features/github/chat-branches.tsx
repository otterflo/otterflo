import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { GitPullRequestCreateIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { FolderIcon } from "@/features/files/file-icon";
import { chatBranchesQuery, isNotBuilt, isUnavailable, useOpenChatPullRequest, useWatchChatBranch } from "./api";
import { aheadLine, chatChecksSummary, openedText, pathParts } from "./format";
import { BranchChip, ChecksBadge, PullChip, WatchToggle } from "./github-bits";
import type { ChatBranch } from "./types";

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
    if (isUnavailable(branches.error) || isNotBuilt(branches.error)) return null;
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5">
        <p className="text-xs text-destructive">The chat's branches didn't load.</p>
        <Button variant="outline" size="sm" onClick={() => void branches.refetch()}>
          Try again
        </Button>
      </div>
    );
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
