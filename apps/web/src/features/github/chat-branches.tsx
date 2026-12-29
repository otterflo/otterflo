import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  GitBranchIcon,
  GitPullRequestCreateIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  LinkSquare02Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "@/features/chats/item-cards/item-card";
import { changeItem, pullItem, useOnPage } from "@/features/code/change-item";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { chatBranchesQuery, useOpenChatPullRequest, useWatchChatBranch } from "./api";
import { aheadLine, openedText, stripChecks, watchFinished, watchGaveUp, watchStopText } from "./format";
import { GithubLoadError, PullTag } from "./github-bits";
import type { ChatBranch } from "./types";

/*
 * A chat's branches (contracts/github.md, "Chats"), under its last message: a line for each repo its
 * agents worked in. The branch and how far ahead of its base it is, with Open pull request once it is
 * pushed; then the pull request, its checks, and whether the chat watches it. Either one's name opens the
 * change in Code. Only the chat's person (and owners and admins) get the buttons; everyone else reads the
 * same lines.
 */

export function ChatBranchStrip({ chatId, canAct }: { chatId: string; canAct: boolean }) {
  const branches = useQuery(chatBranchesQuery(chatId));
  if (branches.isPending) return null;
  if (branches.isError) {
    // GitHub not set up here, out of reach, or another failure: each says so (contracts/github.md, "Errors").
    return (
      <GithubLoadError
        error={branches.error}
        failedText="The chat's branches didn't load."
        onRetry={() => void branches.refetch()}
      />
    );
  }
  return branches.data.length ? <LiveBranches chatId={chatId} branches={branches.data} canAct={canAct} /> : null;
}

function LiveBranches({ chatId, branches, canAct }: { chatId: string; branches: readonly ChatBranch[]; canAct: boolean }) {
  const open = useOpenChatPullRequest(chatId);
  const watch = useWatchChatBranch(chatId);
  const opener = useOpenItem();
  const onPage = useOnPage();
  // The change on the page beside the chat says all of this itself.
  const shown = branches.filter((branch) => !onPage(branch, { chatId }));
  if (!shown.length) return null;
  const itemOf = (branch: ChatBranch): OpenItem => (branch.pullRequest ? pullItem(branch, branch.pullRequest.number) : changeItem(branch, { chatId }));
  return (
    <ChatBranches
      branches={shown}
      canAct={canAct}
      opening={open.isPending ? open.variables : null}
      onOpen={({ mountId, path }) =>
        open.mutate(mountId, {
          onSuccess: (result) =>
            toast.success(openedText(result), {
              action: { label: "View", onClick: () => opener.open(pullItem({ mountId, path }, result.number), { chat: chatId }) },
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
      hrefOf={(branch) => opener.href(itemOf(branch), { chat: chatId })}
      onOpenChange={(branch) => opener.open(itemOf(branch), { chat: chatId })}
    />
  );
}

export interface ChatBranchesProps {
  branches: readonly ChatBranch[];
  canAct: boolean;
  /** The branch whose pull request is opening now. */
  opening?: string | null;
  onOpen?: (branch: ChatBranch) => void;
  /** The branch whose watch is changing now. */
  watching?: string | null;
  onWatch?: (mountId: string, on: boolean) => void;
  /** The change's page here, and how to get there without leaving the chat. */
  hrefOf?: (branch: ChatBranch) => string;
  onOpenChange?: (branch: ChatBranch) => void;
}

export function ChatBranches({ branches, canAct, opening = null, onOpen, watching = null, onWatch, hrefOf, onOpenChange }: ChatBranchesProps) {
  return (
    <section aria-label="Branches" className="@container/branches flex min-w-0 flex-col gap-1">
      {branches.map((branch) => (
        <BranchLine
          key={branch.mountId}
          branch={branch}
          canAct={canAct}
          opening={opening === branch.mountId}
          onOpen={() => onOpen?.(branch)}
          watching={watching === branch.mountId}
          onWatch={(on) => onWatch?.(branch.mountId, on)}
          href={hrefOf?.(branch)}
          onOpenChange={() => onOpenChange?.(branch)}
        />
      ))}
    </section>
  );
}

function BranchLine({
  branch,
  canAct,
  opening,
  onOpen,
  watching,
  onWatch,
  href,
  onOpenChange,
}: {
  branch: ChatBranch;
  canAct: boolean;
  opening: boolean;
  onOpen: () => void;
  watching: boolean;
  onWatch: (on: boolean) => void;
  href?: string;
  onOpenChange: () => void;
}) {
  const pull = branch.pullRequest;
  const name = pull ? `#${pull.number} ${pull.title}` : branch.branch;
  const ahead = pull ? null : aheadLine(branch);
  const opens = !pull && canAct && !!branch.pushedAt;
  const hint = [`${branch.repo}, ${branch.branch}`, ahead].filter(Boolean).join(" · ");
  const gaveUp = watchGaveUp(pull?.state, branch.watch);
  return (
    <div data-slot="chat-branch" className="flex min-w-0 flex-col gap-1 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <div onPointerEnter={showCutText} className="flex min-h-7 min-w-0 flex-[1_1_190px] items-center gap-2">
          <IconSlot icon={pull ? GitPullRequestIcon : GitBranchIcon} className="text-muted-foreground" />
          {href ? (
            <a
              href={href}
              {...CUT}
              title={hint}
              onClick={(event) => openHere(event, onOpenChange)}
              className="min-w-0 truncate rounded-sm outline-none hover:underline focus-visible:underline"
            >
              {name}
            </a>
          ) : (
            <span {...CUT} title={hint} className="min-w-0 truncate">
              {name}
            </span>
          )}
          {pull ? (
            <PullTag pull={pull} />
          ) : (
            // Beside the button a narrow chat keeps the branch's name; how far ahead it is is in its tooltip.
            <span className={cn("shrink-0 text-xs text-muted-foreground", opens && "@max-[460px]/branches:sr-only")}>{ahead}</span>
          )}
        </div>
        <div className="flex min-h-7 shrink-0 items-center gap-1">
          <ChecksWords branch={branch} />
          {pull ? (
            <>
              <WatchButton branch={branch} canChange={canAct} pending={watching} onChange={onWatch} />
              <a
                href={pull.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open #${pull.number} on GitHub`}
                title="Open on GitHub"
                className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground pointer-coarse:size-8"
              >
                <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.5} aria-hidden className="size-3.5" />
              </a>
            </>
          ) : opens ? (
            <Button size="sm" variant="outline" loading={opening} onClick={onOpen}>
              <HugeiconsIcon icon={GitPullRequestCreateIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
              Open pull request
            </Button>
          ) : null}
        </div>
      </div>
      {gaveUp ? <p className="pl-6 text-xs text-muted-foreground">{gaveUp}</p> : null}
    </div>
  );
}

const CHECKS = {
  passed: { icon: CheckmarkCircle02Icon, tone: "text-success" },
  failed: { icon: CancelCircleIcon, tone: "text-destructive" },
  running: { icon: Clock01Icon, tone: "text-muted-foreground" },
} as const;

/** The checks on what is pushed, in words where there is room: a narrow chat has the mark and its tooltip. */
function ChecksWords({ branch }: { branch: ChatBranch }) {
  const checks = stripChecks(branch);
  if (!checks) return null;
  const { icon, tone } = CHECKS[checks.state];
  return (
    <span title={checks.text} className={cn("mr-1 flex shrink-0 items-center gap-1.5 text-xs", tone)}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      <span className="@max-[460px]/branches:sr-only">{checks.text}</span>
    </span>
  );
}

/** Whether failed checks and review comments come back to the chat: a switch for who may change it. */
function WatchButton({ branch, canChange, pending, onChange }: { branch: ChatBranch; canChange: boolean; pending: boolean; onChange: (on: boolean) => void }) {
  const { watch, pullRequest } = branch;
  const finished = watchFinished(watch);
  if (!canChange && !watch.on) return null;
  const state = watch.on ? "Watching" : "Not watching";
  const why = watchStopText(watch);
  const hint = finished ? `${state} · ${why}` : `${[state, why].filter(Boolean).join(" · ")}. Failed checks and review comments come back here`;
  const icon = <HugeiconsIcon icon={watch.on ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.5} aria-hidden className="size-3.5" />;
  if (!canChange) {
    return (
      <span title={hint} className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
        {icon}
        <span className="sr-only">{state}</span>
      </span>
    );
  }
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      role="switch"
      aria-checked={watch.on}
      aria-label={`Watch #${pullRequest?.number}`}
      title={hint}
      disabled={pending || finished}
      onClick={() => onChange(!watch.on)}
      className={cn("pointer-coarse:size-8", watch.on && "text-foreground")}
    >
      {icon}
    </Button>
  );
}
