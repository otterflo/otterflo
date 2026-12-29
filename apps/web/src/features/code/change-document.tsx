import { useMemo, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import type { DiffFile, LoadContext } from "@/features/diff";
import { GithubNote } from "@/features/github/github-note";
import { useDrafts, usePullScope } from "@/features/github/pull/context";
import type { PullFiles, PullThreads } from "@/features/github/pull/types";
import { ChangeAbout, type AboutMode } from "./change-about";
import type { ChangeActs } from "./change-acts";
import type { ChangePanel } from "./change-buttons";
import { ChecksLine } from "./change-checks";
import { ChangeHead, type AtWork } from "./change-head";
import { ReviewerLines } from "./change-people";
import { CameFromLine, CommentsLine } from "./change-talk";
import type { ChangeView } from "./change-view";
import { FileRows } from "./file-rows";
import type { LinkTo } from "./link-words";
import { useAnnotations } from "./threads";

/** What is open on the page, or being written: its menu opens these too, so the page holds them. */
export interface ChangeOpen {
  title: boolean;
  about: AboutMode;
  panel: ChangePanel | null;
  comments: "closed" | "open" | "writing";
}

export const NOTHING_OPEN: ChangeOpen = { title: false, about: { kind: "start" }, panel: null, comments: "closed" };

export interface ChangeDocumentProps {
  view: ChangeView;
  acts: ChangeActs;
  repo: string;
  detailed: boolean;
  open: ChangeOpen;
  onOpen: (change: Partial<ChangeOpen>) => void;
  /** An agent waits for the reader to merge it. */
  waiting?: boolean;
  atWork: AtWork | null;
  files: { data?: PullFiles; error: string | null; retry: () => void };
  threads: PullThreads | undefined;
  loadContext?: LoadContext;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  /** The page with every file one after the other, at one of them. */
  reviewLink?: (path?: string) => LinkTo;
  taskLink?: LinkTo;
  /** Shows the chat it came from, when that isn't beside the page. */
  onChat?: () => void;
  returnTo: string;
  /** Its checks are open from the start. */
  startChecks?: boolean;
  /** Where to ask for more, for a change whose agent isn't in a chat. */
  ask?: ReactNode;
}

/**
 * A change's page under its header: what it is and what to do with it, what it is for, what changed, and
 * a line each for the checks, the people and the talk, only when there is something to say. The page is
 * the one thing that scrolls.
 */
export function ChangeDocument({ view, acts, repo, detailed, open, onOpen, waiting, atWork, files, threads, loadContext, loadFile, reviewLink, taskLink, onChat, returnTo, startChecks = false, ask }: ChangeDocumentProps) {
  const { page } = usePullScope();
  const drafts = useDrafts();
  const annotations = useAnnotations(threads);
  const comments = useMemo(() => {
    const count: Record<string, number> = {};
    for (const thread of threads?.threads ?? []) if (!thread.isResolved) count[thread.anchor.path] = (count[thread.anchor.path] ?? 0) + thread.comments.length;
    return count;
  }, [threads]);
  const mayComment = Boolean(page.viewer.can.line_comment?.allowed) && page.state === "open";
  const { data } = files;
  return (
    <ChangeColumn id={`${page.mountId}:${page.number}`}>
      <ChangeHead
        view={view}
        acts={acts}
        repo={repo}
        detailed={detailed}
        editing={open.title}
        onEditing={(title) => onOpen({ title })}
        panel={open.panel}
        onPanel={(panel) => onOpen({ panel })}
        waiting={waiting}
        atWork={atWork}
        returnTo={returnTo}
      />
      <ChangeAbout mode={open.about} onMode={(about) => onOpen({ about })} />
      {data ? (
        <FileRows
          files={data.files}
          moreFiles={data.moreFiles?.count ?? 0}
          words={data.words ?? null}
          detailed={detailed}
          annotations={annotations}
          comments={comments}
          onAddComment={mayComment ? drafts.start : undefined}
          loadContext={loadContext}
          loadFile={loadFile}
          reviewLink={reviewLink?.()}
        />
      ) : files.error ? (
        <FilesFailed message={files.error} url={`${page.url}/files`} onRetry={files.retry} />
      ) : (
        <FileRowsLoading rows={Math.min(page.counts.files || 1, 6)} />
      )}
      <ChangeLines>
        <ChecksLine acts={acts} startOpen={startChecks} />
        <ReviewerLines />
        <CommentsLine threads={threads} open={open.comments !== "closed"} write={open.comments === "writing"} onOpen={(shown) => onOpen({ comments: shown ? "open" : "closed" })} lineLink={reviewLink} />
        <CameFromLine from={page.conversation} taskLink={taskLink} onChat={onChat} />
      </ChangeLines>
      {ask}
    </ChangeColumn>
  );
}

/** The page of a change: one column that scrolls, 840 wide at most, whose button takes ⌘↵. */
export function ChangeColumn({ id, children }: { id: string; children: ReactNode }) {
  return (
    <ShortcutScope page data-change={id} className="@container/page flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-[30px] px-[60px] pt-9 pb-16 @max-[560px]/page:px-6 @max-[560px]/page:pt-6">{children}</div>
    </ShortcutScope>
  );
}

/** The lines under what changed: checks, people, where it came from. */
export function ChangeLines({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1 empty:hidden">{children}</div>;
}

export function FilesFailed({ message, url, onRetry }: { message: string; url?: string; onRetry: () => void }) {
  return (
    <GithubNote message={message} url={url} className="px-1">
      <Button variant="ghost" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </GithubNote>
  );
}

export function FileRowsLoading({ rows }: { rows: number }) {
  return (
    <div aria-busy aria-label="Loading what changed" className="flex min-w-0 flex-col">
      <div className="flex h-8 items-center px-1">
        <Skeleton className="h-4 w-32" />
      </div>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-14 items-center gap-2.5 border-b border-line-subtle px-1">
          <span className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-52 max-w-full" />
            <Skeleton className="h-3 w-32 max-w-full" />
          </span>
          <Skeleton className="h-5 w-9" />
        </div>
      ))}
    </div>
  );
}
