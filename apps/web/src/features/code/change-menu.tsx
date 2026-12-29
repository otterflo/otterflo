import { useRef, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import {
  BubbleChatIcon,
  CodeIcon,
  EyeIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestIcon,
  MagicWand01Icon,
  PencilEdit02Icon,
  RefreshIcon,
  TextIcon,
  Undo02Icon,
  UserIcon,
} from "@otterflo/ui/lib/icons";
import { usePullScope } from "@/features/github/pull/context";
import { methodHint, methodLabel } from "@/features/github/pull/format";
import type { MergeMethod, PullAction } from "@/features/github/pull/types";
import type { AboutMode } from "./change-about";
import type { ChangeActs } from "./change-acts";
import { Panel, type ChangePanel } from "./change-buttons";
import type { LinkTo } from "./link-words";
import { CopyLinkItem, GithubItem, itemIcon, WatchItem, type WatchChoice } from "./menu-items";

export interface ChangeMenuProps {
  acts: ChangeActs;
  /** This page's whole address, asked for when it is copied. */
  address: () => string;
  onTitle: () => void;
  onAbout: (mode: AboutMode) => void;
  /** What is open at this menu: a review or whom to ask, for a page that has no button for it. */
  panel: ChangePanel | null;
  onPanel: (panel: ChangePanel | null) => void;
  onComments: () => void;
  /** The page with every line. */
  reviewLink?: LinkTo;
  /** The repository's files as they are on this branch. */
  filesLink?: LinkTo;
  /** The task or the chat it came from, for someone who can open it. */
  from?: { label: string; onOpen: () => void } | null;
  /** Null when no agent could go on with it. */
  watch?: WatchChoice | null;
  /** Writes "Take this change back" into the message box, for a merged one. */
  onTakeBack?: () => void;
}

/** Everything else that can be done with a change. What this person can't do is gray, and the last line says why. */
export function ChangeMenu({ acts, address, onTitle, onAbout, panel, onPanel, onComments, reviewLink, filesLink, from, watch, onTakeBack }: ChangeMenuProps) {
  const { page } = usePullScope();
  const button = useRef<HTMLButtonElement>(null);
  const { can } = page.viewer;
  const open = page.state === "open";
  const whys = new Set<string>();
  /** Whether they may, and if not, the reason goes under the menu. */
  const may = (action: PullAction): boolean => {
    const ability = can[action];
    if (ability?.allowed) return true;
    if (ability?.reason) whys.add(ability.reason);
    return false;
  };
  const busy = acts.going !== null;
  const { methods, autoMerge } = page.merge;
  const items: ReactNode = (
    <>
      <GithubItem url={page.url} />
      <CopyLinkItem address={address} />
      <DropdownMenuSeparator />
      {reviewLink ? (
        <DropdownMenuItem render={reviewLink}>
          {itemIcon(CodeIcon)}
          Review the code
        </DropdownMenuItem>
      ) : null}
      {open && can.review_comment?.allowed ? (
        <DropdownMenuItem onClick={() => onPanel("review")}>
          {itemIcon(EyeIcon)}
          Send a review…
        </DropdownMenuItem>
      ) : null}
      {open ? (
        <DropdownMenuItem disabled={!may("request_reviewers")} onClick={() => onPanel("ask_review")}>
          {itemIcon(UserIcon)}
          Ask for a review…
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={onComments}>
        {itemIcon(BubbleChatIcon)}
        {can.comment?.allowed ? "Write a comment" : "What happened"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!may("edit")} onClick={onTitle}>
        {itemIcon(PencilEdit02Icon)}
        Edit title
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!may("edit")} onClick={() => onAbout({ kind: "edit", text: page.body })}>
        {itemIcon(TextIcon)}
        Edit description
      </DropdownMenuItem>
      {can.rewrite?.allowed && can.edit?.allowed ? (
        <DropdownMenuItem onClick={() => onAbout({ kind: "rewriting" })}>
          {itemIcon(MagicWand01Icon)}
          Rewrite description with AI
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      {open && methods.length > 1 && can.merge?.allowed && acts.method ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {itemIcon(GitMergeIcon)}
            How it merges
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-60">
            <DropdownMenuRadioGroup value={acts.method} onValueChange={(method) => acts.setMethod(method as MergeMethod)}>
              {methods.map((method) => (
                <DropdownMenuRadioItem key={method} value={method} className="items-start py-1.5" closeOnClick>
                  <span className="flex min-w-0 flex-col">
                    {methodLabel(method)}
                    <span className="text-xs text-muted-foreground">{methodHint(method, page.counts.commits, page.baseBranch)}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {open && (autoMerge.shown || autoMerge.enabled) ? (
        <DropdownMenuCheckboxItem checked={autoMerge.enabled !== null} disabled={busy || !may("auto_merge")} onCheckedChange={(on) => acts.run(on ? "auto_merge" : "stop_auto_merge")}>
          Merge when checks pass
        </DropdownMenuCheckboxItem>
      ) : null}
      {open && page.merge.state === "behind" ? (
        <DropdownMenuItem disabled={busy || !may("update_branch")} onClick={() => acts.run("update_branch")}>
          {itemIcon(RefreshIcon)}
          Update branch
        </DropdownMenuItem>
      ) : null}
      {open && watch ? <WatchItem watch={watch} /> : null}
      {filesLink ? (
        <DropdownMenuItem render={filesLink}>
          {itemIcon(GitBranchIcon)}
          See the branch's files
        </DropdownMenuItem>
      ) : null}
      {from ? (
        <DropdownMenuItem onClick={from.onOpen}>
          {itemIcon(BubbleChatIcon)}
          {from.label}
        </DropdownMenuItem>
      ) : null}
      {page.state === "merged" ? (
        onTakeBack ? (
          <DropdownMenuItem onClick={onTakeBack}>
            {itemIcon(Undo02Icon)}
            Take it back
          </DropdownMenuItem>
        ) : null
      ) : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={busy || !may("close")} onClick={() => acts.run(open ? "close" : "reopen")}>
            {itemIcon(open ? GitPullRequestClosedIcon : GitPullRequestIcon)}
            {open ? "Close without merging" : "Reopen"}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton ref={button} label="More" />} />
        <DropdownMenuContent align="end" className="w-[272px]">
          {items}
          {whys.size > 0 ? (
            <p data-why className="mt-1 border-t border-border px-2 pt-2 pb-1 text-xs text-muted-foreground">
              {[...whys].slice(0, 2).join(" ")}
            </p>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {panel ? <Panel kind={panel} open anchor={button} onOpen={(shown) => (shown ? undefined : onPanel(null))} /> : null}
    </>
  );
}

