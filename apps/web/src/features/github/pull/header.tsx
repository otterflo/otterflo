import { useState, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import {
  ArrowDown01Icon,
  ArrowRight02Icon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  FileEditIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { PullPageTab } from "@/features/files/page-tabs";
import { ExternalMark } from "../github-bits";
import { errorText, type ReviewEvent } from "./api";
import { AgentFace, GithubMark, WriteError } from "./bits";
import { useDrafts, usePullScope, useRefresh, useSetPage } from "./context";
import { canSubmitReview, choiceBlocked, draftCountText, madeByLine, REVIEW_CHOICES, reviewAsText, stateChip, type ReviewChoice } from "./format";
import type { PullPage } from "./types";

/*
 * The page's header (G3, G4): the pull request mark, its title, `#318`, the state chip; "acme/api ·
 * Open in GitHub ↗" and Review changes with who it goes out as; the head → base chips and who
 * opened it. Then the tabs. The Review changes menu is the side frame "G3 · Review changes menu".
 */

const CHIP_TONE: Record<ReturnType<typeof stateChip>["tone"], { chip: string; dot: string; mark: string; icon: typeof GitPullRequestIcon }> = {
  open: { chip: "bg-callout-tip text-success", dot: "bg-success", mark: "text-success", icon: GitPullRequestIcon },
  draft: { chip: "bg-muted text-muted-foreground", dot: "bg-muted-foreground", mark: "text-muted-foreground", icon: GitPullRequestDraftIcon },
  merged: { chip: "bg-callout-important text-important", dot: "bg-important", mark: "text-important", icon: GitMergeIcon },
  closed: { chip: "bg-callout-caution text-destructive", dot: "bg-destructive", mark: "text-destructive", icon: GitPullRequestClosedIcon },
};

export function PullHeader({ loginFallback }: { loginFallback?: string | null }) {
  const { page, now } = usePullScope();
  const chip = stateChip(page);
  const tone = CHIP_TONE[chip.tone];
  const made = madeByLine(page, now);
  const reviewAs = reviewAsText(page.viewer, loginFallback);
  return (
    // One row as G3 and G4 draw it; in a narrow pane (beside a chat) the repo link and Review changes
    // wrap under the title instead of drawing over it.
    <header data-slot="pull-header" className="flex shrink-0 flex-wrap items-start justify-between gap-x-6 gap-y-2.5 px-6 pt-5 pb-3.5">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <HugeiconsIcon icon={tone.icon} strokeWidth={1.7} aria-hidden className={cn("size-5 shrink-0", tone.mark)} />
          <PullTitle />
          <span className="shrink-0 text-lg tracking-[-0.02em] text-muted-foreground">#{page.number}</span>
          <span className={cn("flex h-[22px] shrink-0 items-center gap-[5px] rounded-full px-2 text-[12px] leading-4 font-medium", tone.chip)}>
            <span aria-hidden className={cn("size-1.5 rounded-full", tone.dot)} />
            {chip.label}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 pl-[30px]">
          <BranchName name={page.headBranch} />
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.8} aria-label="into" className="size-3.5 shrink-0 text-muted-foreground" />
          <BranchName name={page.baseBranch} />
          <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-border" />
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {made.agent ? <AgentFace agent={made.agent} size={16} /> : null}
            <span className="truncate">
              <span className="font-medium text-foreground">{made.strong}</span> {made.rest}
            </span>
          </span>
        </div>
      </div>
      <div className="ml-auto flex shrink-0 flex-col items-end gap-[5px]">
        <div className="flex items-center gap-1.5">
          <a href={page.url} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "ghost" }), "gap-1.5 px-2 text-xs font-normal")}>
            <GithubMark />
            <span className="font-medium text-foreground">{page.repo}</span>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <span className="text-muted-foreground">Open in GitHub</span>
            <span className="text-muted-foreground">
              <ExternalMark />
            </span>
          </a>
          {page.state === "open" ? <ReviewChangesMenu /> : null}
        </div>
        {page.state === "open" && reviewAs ? <span className="text-[12px] leading-4 text-muted-foreground">{reviewAs}</span> : null}
      </div>
    </header>
  );
}

/** A branch's name in its chip, in the code font. */
function BranchName({ name }: { name: string }) {
  return (
    <span className="flex h-[22px] max-w-72 min-w-0 items-center gap-[5px] rounded-sm border border-border bg-muted px-[7px]">
      <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.8} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate font-mono text-[12px] leading-4 text-foreground">{name}</span>
    </span>
  );
}

/** The title; whoever may edit it clicks it to change it (Enter saves, Esc cancels). */
function PullTitle() {
  const { api, where, page } = usePullScope();
  const setPage = useSetPage();
  const [editing, setEditing] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (title: string) => api.update(where.mountId, where.number, { title }),
    onSuccess: (next) => {
      setPage(next);
      setEditing(null);
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const canEdit = Boolean(page.viewer.can.edit?.allowed);
  if (editing !== null) {
    const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") setEditing(null);
      if (event.key === "Enter" && editing.trim() && !save.isPending) save.mutate(editing.trim());
    };
    return (
      <Input
        autoFocus
        aria-label="Title"
        value={editing}
        maxLength={256}
        disabled={save.isPending}
        onChange={(event) => setEditing(event.target.value)}
        onKeyDown={onKey}
        onBlur={() => (editing.trim() && editing.trim() !== page.title && !save.isPending ? save.mutate(editing.trim()) : setEditing(null))}
        className="h-8 min-w-80 text-lg font-semibold tracking-[-0.02em]"
      />
    );
  }
  return (
    <h1
      className={cn("min-w-0 truncate text-lg font-semibold tracking-[-0.02em] text-foreground", canEdit && "cursor-text rounded-sm hover:bg-accent/60")}
      title={canEdit ? "Click to edit the title" : undefined}
      onClick={canEdit ? () => setEditing(page.title) : undefined}
    >
      {page.title}
    </h1>
  );
}

// Tabs ----------------------------------------------------------------------------------------------

const TABS: ReadonlyArray<{ tab: PullPageTab; label: string; icon: typeof BubbleChatIcon; count: (page: PullPage) => number | null }> = [
  { tab: "conversation", label: "Conversation", icon: BubbleChatIcon, count: () => null },
  { tab: "files", label: "Files", icon: FileEditIcon, count: (page) => page.counts.files },
  { tab: "checks", label: "Checks", icon: CheckmarkCircle02Icon, count: (page) => page.checks.total },
  { tab: "commits", label: "Commits", icon: GitCommitIcon, count: (page) => page.counts.commits },
];

/** Conversation, Files (count), Checks (count), Commits (count); the selected one is underlined, never bolder. */
export function PullTabs({ tab, onTab }: { tab: PullPageTab; onTab: (tab: PullPageTab) => void }) {
  const { page } = usePullScope();
  return (
    <nav role="tablist" aria-label="Pull request" className="flex h-10 shrink-0 gap-5 border-b border-border px-6">
      {TABS.map((one) => {
        const selected = one.tab === tab;
        const count = one.count(page);
        return (
          <button
            key={one.tab}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onTab(one.tab)}
            className={cn(
              "flex items-center gap-1.5 border-b-2 pt-0.5 text-sm font-medium outline-none",
              selected ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground focus-visible:text-foreground",
            )}
          >
            <HugeiconsIcon icon={one.icon} strokeWidth={1.7} aria-hidden className="size-[15px]" />
            {one.label}
            {count !== null ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}

// Review changes ------------------------------------------------------------------------------------

/** Review changes ▾ and its menu. */
export function ReviewChangesMenu({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button className="pr-[9px] pl-3 font-semibold" />}>
        Review changes
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform", open && "rotate-180")} />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] p-0">
        <ReviewChangesPanel onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The menu's panel: the summary, Comment / Approve / Request changes (each disabled with why when
 * the viewer can't), how many drafts go with it, and Submit review.
 */
export function ReviewChangesPanel({ onDone, initial }: { onDone?: () => void; initial?: { choice?: ReviewChoice; body?: string } }) {
  const { api, where, page } = usePullScope();
  const drafts = useDrafts();
  const refresh = useRefresh();
  const firstAllowed = REVIEW_CHOICES.find((one) => !choiceBlocked(page.viewer, one.choice))?.choice ?? "comment";
  const [choice, setChoice] = useState<ReviewChoice>(initial?.choice ?? firstAllowed);
  const [body, setBody] = useState(initial?.body ?? "");
  const submit = useMutation({
    mutationFn: async ({ event, prefer }: { event: ReviewEvent; prefer?: "app" }) => {
      await drafts.flush();
      return api.review(where.mountId, where.number, { event, body: body.trim(), commitId: page.headSha, ...(prefer ? { prefer } : {}) });
    },
    onSuccess: () => {
      drafts.submitted();
      setBody("");
      refresh(["threads", "reviews", "timeline"]);
      toast.success("Review submitted");
      onDone?.();
    },
  });
  const event = REVIEW_CHOICES.find((one) => one.choice === choice)!.event;
  const ready = canSubmitReview(page.viewer, choice, body, drafts.count);
  const draftText = draftCountText(drafts.count);
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-2 px-3.5 pt-3.5 pb-3">
        <label htmlFor="review-summary" className="text-xs font-semibold text-foreground">
          Summary
        </label>
        <Textarea id="review-summary" value={body} onChange={(changed) => setBody(changed.target.value)} className="min-h-[72px] rounded-md text-sm" />
      </div>
      <RadioGroup aria-label="Review" value={choice} onValueChange={(value) => setChoice(value as ReviewChoice)} className="flex flex-col gap-0.5 px-1.5 pb-2">
        {REVIEW_CHOICES.map((one) => {
          const blocked = choiceBlocked(page.viewer, one.choice);
          const selected = choice === one.choice;
          return (
            <label
              key={one.choice}
              data-choice={one.choice}
              className={cn("flex items-start gap-2.5 rounded-md p-2", selected ? "bg-tint" : blocked ? "cursor-not-allowed" : "cursor-pointer hover:bg-accent has-focus-visible:bg-accent")}
            >
              <RadioGroupItem value={one.choice} disabled={Boolean(blocked)} className="mt-0.5 data-disabled:opacity-50" />
              <span className="flex min-w-0 flex-col gap-px">
                <span className={cn("text-sm font-medium", selected ? "text-selected-foreground" : blocked ? "text-muted-foreground" : "text-foreground")}>{one.label}</span>
                <span className="text-xs text-muted-foreground">{blocked ?? one.hint}</span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
      <div className="flex flex-col gap-2 border-t border-border px-3.5 py-2.5">
        <WriteError error={submit.error} action="Submit" onThroughApp={() => submit.mutate({ event, prefer: "app" })} />
        <div className="flex items-center gap-2">
          {draftText ? <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
          <span className="flex-1 text-xs text-muted-foreground">{draftText}</span>
          <Button className="px-3 font-semibold" disabled={!ready} loading={submit.isPending} onClick={() => submit.mutate({ event })}>
            Submit review
          </Button>
        </div>
      </div>
    </div>
  );
}

