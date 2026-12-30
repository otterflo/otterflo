import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { PanelItem } from "@otterflo/ui/components/panel-item";
import { Face } from "@otterflo/ui/components/face";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowDown01Icon, HugeiconsIcon, LeftToRightListBulletIcon, ListTreeIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { DiffFileTree, DiffView, type DiffAnnotation, type DiffFile, type DiffLayout, type DiffViewProps, type FileViewed } from "@/features/diff";
import { count, isViewed } from "@/features/diff/model";
import type { TurnInfo } from "@/features/github/changes/types";
import { undoLine, undone } from "@/features/github/changes/words";
import { GithubNote } from "@/features/github/github-note";
import { plural, shortSha } from "@/features/github/pull/format";
import { useStoredState } from "@/lib/local-storage";
import { firstName } from "@/lib/storage/authors";
import { rowTime } from "@/lib/time";
import type { TurnPick } from "./address";
import { textAt } from "./change-parts";
import { usePointing } from "./pointing";

/** What the review page shows: all of the change, what one message to the agent brought, or one commit. */
export type ReviewScope = "all" | "turns" | "commits";

export interface ReviewCommit {
  sha: string;
  subject: string;
  /** Who made it, with the agent when one did. */
  by: { name: string; agent: { id: string; name: string } | null } | null;
  at: string | null;
  pushed: boolean;
  newToYou: boolean;
}

/** Something that is read: not there yet, there, or why it isn't. */
export interface Reading<T> {
  data: T | null;
  error: string | null;
  /** Null when reading it again would say the same. */
  retry: (() => void) | null;
}

export interface ReviewFiles {
  files: readonly DiffFile[];
  /** Files it has that didn't come. */
  moreFiles: number;
  viewed?: Readonly<Record<string, FileViewed>>;
  newToYou?: ReadonlySet<string>;
}

export interface ReviewViewProps extends Pick<DiffViewProps, "loadContext" | "loadFile" | "onToggleViewed" | "onAddComment" | "fileActions"> {
  scope: ReviewScope;
  onScope: (scope: ReviewScope) => void;
  /** Turns are the conversation's, so only somebody who may read that has them. */
  withTurns: boolean;
  layout: DiffLayout;
  onLayout: (layout: DiffLayout) => void;
  files: Reading<ReviewFiles>;
  /** The file in view. */
  active: string | null;
  onActive: (path: string) => void;
  turns: Reading<readonly TurnInfo[]>;
  turn: TurnPick | null;
  onTurn: (turn: TurnPick) => void;
  commits: Reading<{ list: readonly ReviewCommit[]; total: number }>;
  commit: string | null;
  onCommit: (sha: string) => void;
  viewerId: string;
  now: Date;
  /** What people wrote on lines. */
  annotations?: readonly DiffAnnotation[];
  /** Above the code: which turn or commit this is, and what can be done with it. */
  bar?: ReactNode;
  /** Said when there is nothing to show. */
  emptyText?: string;
}

const NONE: readonly DiffAnnotation[] = [];

/**
 * Every changed line of a change, to read it through: at the left its files, its turns or its commits, at
 * the right one file under the other. Without the room for both, the list waits behind a button.
 */
export function ReviewView({ scope, onScope, withTurns, layout, onLayout, files, active, onActive, annotations = NONE, bar, emptyText = "No file is different from what is there already.", ...props }: ReviewViewProps) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [picking, setPicking] = useState(false);
  const { part, point, here } = usePointing();
  const { data } = files;

  const anchor = part?.kind === "line" ? part.anchor : null;
  const under = useMemo<readonly DiffAnnotation[]>(() => (anchor && here ? [...annotations, { id: "ask", anchor, render: () => here }] : annotations), [annotations, anchor, here]);
  const pointedFile = useMemo(() => (part?.kind === "file" ? { path: part.path, here } : null), [part, here]);
  const all = data?.files;
  const onAsk = useCallback<NonNullable<DiffViewProps["onAsk"]>>(
    (at) => {
      const file = all?.find((each) => each.path === at.path);
      point({ kind: "line", anchor: at, text: file ? textAt(file, at) : "" });
    },
    [all, point],
  );
  const onAskFile = useCallback((path: string) => point({ kind: "file", path }), [point]);

  const list = (done: () => void) => <Side scope={scope} files={files} active={active} onActive={(path) => (onActive(path), done())} {...props} onTurn={(turn) => (props.onTurn(turn), done())} onCommit={(sha) => (props.onCommit(sha), done())} />;
  // Old beside new needs the room before the list does.
  const split = layout === "split";
  return (
    <div className="@container/page flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-subtle px-4 pb-1.5">
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger render={<Button variant="outline" className={split ? "@min-[1180px]/page:hidden" : "@min-[880px]/page:hidden"} />}>
            {scope === "all" ? "Files" : scope === "turns" ? "Turns" : "Commits"}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden />
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-[min(520px,var(--available-height))] w-[320px] max-w-[calc(100vw-2rem)] overflow-y-auto p-1.5">
            {list(() => setPicking(false))}
          </PopoverContent>
        </Popover>
        <Segmented
          label="What to show"
          value={scope}
          onChange={onScope}
          items={[{ value: "all", label: "All changes" }, ...(withTurns ? [{ value: "turns" as const, label: "By turn" }] : []), { value: "commits", label: "Commits" }]}
        />
        <span className="flex-1" />
        <span ref={setSlot} className="flex shrink-0 items-center" />
        {/* Without the room for two sides it would change nothing. */}
        <Segmented
          label="Layout"
          value={layout}
          onChange={onLayout}
          items={[
            { value: "unified", label: "Unified" },
            { value: "split", label: "Split" },
          ]}
          className="hidden @min-[900px]/page:inline-flex"
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <aside aria-label={scope === "all" ? "Files" : scope === "turns" ? "Turns" : "Commits"} className={cn("hidden w-[272px] shrink-0 flex-col overflow-y-auto border-r border-line-subtle px-2 pt-2 pb-6", split ? "@min-[1180px]/page:flex" : "@min-[880px]/page:flex")}>
          {list(() => undefined)}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {bar}
          {files.error ? (
            <GithubNote message={files.error} className="px-6 py-4">
              {files.retry ? (
                <Button variant="ghost" size="sm" onClick={files.retry}>
                  Try again
                </Button>
              ) : null}
            </GithubNote>
          ) : data ? (
            <DiffView
              autoFocus
              files={data.files}
              layout={layout}
              navigation
              toolbarSlot={slot}
              activePath={active}
              onActivePathChange={onActive}
              viewed={data.viewed}
              newToYou={data.newToYou}
              onToggleViewed={props.onToggleViewed}
              annotations={under}
              pointed={anchor}
              pointedFile={pointedFile}
              onAsk={onAsk}
              onAskFile={onAskFile}
              onAddComment={props.onAddComment}
              fileActions={props.fileActions}
              loadContext={props.loadContext}
              loadFile={props.loadFile}
              emptyText={emptyText}
              footer={data.moreFiles > 0 ? <p className="px-1 text-xs text-muted-foreground">{plural(data.moreFiles, "more file")} on GitHub, not shown here.</p> : null}
              className="pt-4"
            />
          ) : scope === "turns" && props.turns.data?.length === 0 ? (
            <Quiet>No turns kept for this branch</Quiet>
          ) : scope === "commits" && props.commits.data?.list.length === 0 ? (
            <Quiet>No commits on this branch yet</Quiet>
          ) : (
            <CodeLoading />
          )}
        </div>
      </div>
    </div>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function CodeLoading() {
  return (
    <div aria-busy aria-label="Loading the code" className="flex flex-col gap-4 px-6 pt-4">
      {[164, 236].map((height) => (
        <div key={height} className="rounded-[10px] border border-line-raised p-3" style={{ height }}>
          <Skeleton className="h-4 w-52 max-w-full" />
        </div>
      ))}
    </div>
  );
}

// The list ------------------------------------------------------------------------------------------------

type SideProps = Pick<ReviewViewProps, "scope" | "files" | "active" | "onActive" | "onToggleViewed" | "turns" | "turn" | "onTurn" | "commits" | "commit" | "onCommit" | "viewerId" | "now">;

function Side({ scope, ...props }: SideProps) {
  if (scope === "turns") return <TurnList {...props} />;
  if (scope === "commits") return <CommitList {...props} />;
  return <FileList {...props} />;
}

const isShape = (value: unknown): value is "list" | "tree" => value === "list" || value === "tree";

function FileList({ files, active, onActive, onToggleViewed }: Omit<SideProps, "scope">) {
  const [shape, setShape] = useStoredState<"list" | "tree">("otterflo.review.files", "list", isShape);
  const { data } = files;
  if (!data) return files.error ? null : <ListLoading />;
  if (data.files.length === 0) return null;
  const { viewed } = data;
  const read = data.files.filter((file) => isViewed(viewed?.[file.path])).length;
  const total = data.files.length + data.moreFiles;
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-2 pr-2 pb-1 pl-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{onToggleViewed ? `${count(read)} of ${count(data.files.length)} viewed` : plural(total, "file")}</span>
        <RowButton label={shape === "list" ? "Show them in their folders" : "Show them as a list"} icon={shape === "list" ? ListTreeIcon : LeftToRightListBulletIcon} onClick={() => setShape(shape === "list" ? "tree" : "list")} />
      </div>
      <DiffFileTree files={data.files} variant={shape} activePath={active ?? data.files[0]?.path ?? null} onSelect={onActive} viewed={viewed} onToggleViewed={onToggleViewed} newToYou={data.newToYou} />
    </>
  );
}

function ListLoading() {
  return (
    <div aria-busy aria-label="Loading" className="flex flex-col gap-3 p-2">
      {[168, 132, 196].map((width) => (
        <Skeleton key={width} className="h-3.5 max-w-full" style={{ width }} />
      ))}
    </div>
  );
}

/** A list that couldn't be read says so in its place, and what is beside it stays. */
function Unread({ children, onRetry }: { children: string; onRetry: (() => void) | null }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 px-2 py-2 text-xs text-muted-foreground">
      {children}
      {onRetry ? (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </p>
  );
}

function TurnList({ turns, turn, onTurn, viewerId, now }: Omit<SideProps, "scope">) {
  if (turns.error) return <Unread onRetry={turns.retry}>The turns didn't load.</Unread>;
  if (!turns.data) return <ListLoading />;
  return (
    <ul className="@container/panel flex min-w-0 flex-col gap-px">
      {turns.data.map((info) => (
        <li key={`${info.runId}:${info.turn}`} className="min-w-0">
          <PanelItem
            face={<Face agent={{ harness: info.agent.id, name: info.agent.name }} size={20} aria-hidden />}
            title={info.title || "A turn"}
            time={rowTime(info.at, now)}
            muted={undone(info.undo)}
            selected={turn?.runId === info.runId && turn.turn === info.turn}
            onClick={() => onTurn({ runId: info.runId, turn: info.turn })}
            line={{ text: info.undo ? undoLine(info.undo) : `${info.agent.name} for ${info.person.userId === viewerId ? "you" : firstName(info.person.name)}` }}
          />
        </li>
      ))}
    </ul>
  );
}

function CommitList({ commits, commit, onCommit, now }: Omit<SideProps, "scope">) {
  if (commits.error) return <Unread onRetry={commits.retry}>The commits didn't load.</Unread>;
  if (!commits.data) return <ListLoading />;
  const { list, total } = commits.data;
  return (
    <ul className="@container/panel flex min-w-0 flex-col gap-px">
      {list.map((each) => (
        <li key={each.sha} className="min-w-0">
          <PanelItem
            face={each.by ? each.by.agent ? <Face agent={{ harness: each.by.agent.id, name: each.by.agent.name }} size={20} aria-hidden /> : <Face name={each.by.name} size={20} aria-hidden /> : <span className="size-5" />}
            title={each.subject}
            time={rowTime(each.at, now)}
            unread={each.newToYou}
            selected={each.sha === commit}
            onClick={() => onCommit(each.sha)}
            line={{ text: [shortSha(each.sha), each.by ? (each.by.agent?.name ?? firstName(each.by.name)) : null, each.pushed ? null : "not on GitHub yet"].filter(Boolean).join(" · ") }}
          />
        </li>
      ))}
      {total > list.length ? <li className="px-2 py-2 text-xs text-muted-foreground">And {plural(total - list.length, "older commit")}</li> : null}
    </ul>
  );
}
