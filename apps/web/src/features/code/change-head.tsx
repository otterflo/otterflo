import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DetailLine } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { GitBranchIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { WriteError } from "@/features/github/pull/bits";
import { usePullScope } from "@/features/github/pull/context";
import { personName } from "@/features/github/pull/format";
import { LeadStopDialog } from "@/features/swarms/stop-confirm";
import { pageTime } from "@/lib/time";
import type { ChangeActs } from "./change-acts";
import { ChangeButtons, type ChangePanel } from "./change-buttons";
import { ChangeTitle } from "./change-title";
import { byWords, pullBy, type ChangeView } from "./change-view";
import type { WorkWords } from "./working-on";

/** An agent on a change right now, as its page says it. */
export interface AtWork {
  runId: string;
  agent: string;
  words: WorkWords;
  /** How many agents of its own are at work with it. */
  helpers: number;
  /** For whoever may stop it. */
  onStop?: () => void;
  stopping: boolean;
  /** Leads to its question, when it waits for the reader. */
  onAnswer?: () => void;
}

/** A branch's name, which a click copies. A long one is cut, and its tooltip has all of it. */
export function BranchTag({ name, className }: { name: string; className?: string }) {
  const copy = () => {
    void navigator.clipboard.writeText(name).then(
      () => toast.success("Branch name copied"),
      () => toast.error("Couldn't copy the branch name"),
    );
  };
  return (
    <Tooltip>
      <TooltipTrigger
        delay={500}
        render={
          <button
            type="button"
            data-slot="branch-tag"
            onClick={copy}
            aria-label={`Copy the branch name ${name}`}
            className={cn(
              "inline-flex h-5 max-w-60 min-w-0 shrink items-center gap-[5px] rounded-sm bg-chip pr-[7px] pl-[5px] text-[12px] leading-4 font-medium text-chip-foreground outline-none hover:bg-secondary-hover focus-visible:bg-secondary-hover",
              className,
            )}
          />
        }
      >
        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.65} aria-hidden className="size-[13px] shrink-0" />
        <span className="min-w-0 truncate">{name}</span>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}

/**
 * What a change is and the one thing to do with it: its name with its button, whose it is, when it last
 * changed, and only when there is something: what is in the way, who is at work on it, what went wrong.
 */
export function ChangeHead({
  view,
  acts,
  repo,
  detailed,
  editing,
  onEditing,
  panel,
  onPanel,
  waiting = false,
  atWork,
  returnTo,
}: {
  view: ChangeView;
  acts: ChangeActs;
  /** The repository's own name, "acme-app". */
  repo: string;
  /** More detail: the number and the branch. */
  detailed: boolean;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  panel: ChangePanel | null;
  onPanel: (panel: ChangePanel | null) => void;
  /** An agent waits for the reader to merge it, which the page's own button does. */
  waiting?: boolean;
  atWork: AtWork | null;
  returnTo: string;
}) {
  const { page, now = new Date() } = usePullScope();
  const by = byWords(pullBy(page), page.viewer.userId);
  const merged = page.state === "merged";
  const at = (merged && page.mergedAt) || page.updatedAt;
  const mergedBy = page.mergedBy ?? page.merge.mergedBy;
  const lines = [
    atWork ? <WorkLine key="work" atWork={atWork} /> : null,
    view.note ? <span key="note">{view.note}</span> : null,
    view.merges ? (
      <span key="merges" className="flex flex-wrap items-center gap-x-1.5">
        {view.merges.text}
        {view.merges.cancel ? (
          <Button variant="ghost" size="sm" loading={acts.going?.act === "stop_auto_merge"} disabled={acts.going !== null} onClick={() => acts.run("stop_auto_merge")}>
            Cancel
          </Button>
        ) : null}
      </span>
    ) : null,
    acts.refused ? <WriteError key="refused" error={acts.refused.error} action={acts.refused.name} onThroughApp={acts.refused.throughApp} /> : null,
  ].filter(Boolean);
  return (
    <header className="flex min-w-0 flex-col gap-1.5">
      <ChangeTitle
        number={detailed ? page.number : null}
        editing={editing}
        onEditing={onEditing}
        actions={view.main || view.second ? <ChangeButtons view={view} acts={acts} panel={panel} onPanel={onPanel} returnTo={returnTo} /> : undefined}
      />
      <ChangeFacts repo={page.repo} name={repo} by={by} at={at} now={now} hint={merged ? undefined : "When it last changed"}>
        {waiting ? <Tag tone="amber">Waiting for you</Tag> : null}
        {view.tag && !atWork ? <Tag tone={view.tag.tone}>{view.tag.text}</Tag> : null}
        {merged && mergedBy ? <span>by {mergedBy.otterflo?.userId === page.viewer.userId ? "you" : personName(mergedBy)}</span> : null}
        {detailed ? <BranchTag name={page.headBranch} /> : null}
      </ChangeFacts>
      <HeadLines>{lines}</HeadLines>
    </header>
  );
}

/** Under a change's name: its repository, whose it is, and when it last changed, with what else there is to say after that. */
export function ChangeFacts({ repo, name, by, at, now, hint, children }: { repo: string; name: string; by: string | null; at: string | null; now: Date; hint?: string; children?: ReactNode }) {
  return (
    <DetailLine>
      <>
        <RepoFolderIcon className="size-3.5" />
        <span title={repo}>{name}</span>
      </>
      {by ? <span>{by}</span> : null}
      <>
        {at ? (
          <time dateTime={at} title={hint}>
            {pageTime(at, now)}
          </time>
        ) : null}
        {children}
      </>
    </DetailLine>
  );
}

/** What is in the way, who is at work, what went wrong: a line each, and no room taken without one. */
export function HeadLines({ children }: { children: readonly ReactNode[] }) {
  return children.length > 0 ? <div className="flex min-w-0 flex-col items-start gap-1.5 pt-1 text-sm text-muted-foreground">{children}</div> : null;
}

/** "Otterflo is still working on this", with Stop, or what it asks, with Answer. */
export function WorkLine({ atWork }: { atWork: AtWork }) {
  const [asking, setAsking] = useState(false);
  const { agent, words, helpers, onStop, stopping, onAnswer, runId } = atWork;
  return (
    <span role="status" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      {words.state === "asks" ? <Tag tone="amber">Waiting for you</Tag> : words.state === "working" ? <WorkingDots size={14} label="" /> : null}
      <span className={cn("min-w-0 wrap-anywhere", words.state === "asks" && "text-foreground")}>{words.text}</span>
      {words.state === "asks" && onAnswer ? (
        <Button variant="ghost" size="sm" onClick={onAnswer}>
          Answer
        </Button>
      ) : null}
      {onStop ? (
        <Button variant="ghost" size="sm" loading={stopping} onClick={helpers > 0 ? () => setAsking(true) : onStop}>
          Stop
        </Button>
      ) : null}
      {asking && onStop ? <LeadStopDialog runId={runId} leadAgent={agent} going={helpers} onConfirm={onStop} onClose={() => setAsking(false)} /> : null}
    </span>
  );
}
