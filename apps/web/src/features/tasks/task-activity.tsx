import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { ArrowRight01Icon, Comment01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ChatItemsProvider, MentionMarkdown } from "@/features/chats/chat-markdown";
import { joinWords } from "@/features/chats/drafts";
import { KnowledgeNoteLine, useKnowledgeNotes } from "@/features/chats/knowledge-notes";
import type { Approval } from "@/features/chats/run-types";
import { membersQuery } from "@/lib/api/queries";
import { composing } from "@/lib/composing";
import { tabWords, useTabWords } from "@/lib/tab-words";
import { momentTitle, pageTime } from "@/lib/time";
import { activityLines, filesChanged, nameAlone, type ActivityLine, type LineAuthor } from "./activity-lines";
import { activityQuery, approvalsQuery, taskKeys, useAddComment } from "./queries";
import { RunDetails } from "./run-details";
import { isGoing, useRunEvents, type RunView } from "./run-events";
import { cardsOf, runAbove, runNow, type RunAbove } from "./run-facts";
import { latestRun } from "./task-display";
import { fixNote, wasFixed } from "./task-fixes";
import { TaskFace } from "./task-look";
import type { ActivityItem, Run, Task } from "./types";

/*
 * What happened on a task, under its description: a line each, the newest first, with a line to write a
 * comment in at the end. The words are in ./activity-lines.ts. An agent at work, what it asks and what it
 * did last stand above the description (./task-run.tsx). Its line here is one like any other, and the one
 * of its end opens what it did.
 */

/**
 * A task's activity and the run to follow in it, with its events: the one at work, else the newest. One
 * that has just started is there without waiting for the next refresh. And what of that run stands above
 * the description: why it does, and the questions of its agent that wait for an answer.
 */
export function useActivityFeed(workspaceId: string, taskId: string | null, task: Pick<Task, "status" | "running"> | null) {
  const queryClient = useQueryClient();
  const activity = useQuery({ ...activityQuery(workspaceId, taskId ?? ""), enabled: Boolean(taskId) });
  const runningId = task?.running?.runId ?? null;
  const latest = latestRun(activity.data);
  const followId = runningId ?? latest?.id ?? null;
  const known = activity.data?.find((item) => item.run?.id === followId)?.run ?? null;
  const live = useRunEvents(followId, () => {
    // The events of a run that had ended before are read here too. Nothing is new then.
    if (!known || isGoing(known.status)) void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
  });

  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!runningId || seen.current === runningId) return;
    if (activity.data && !activity.data.some((item) => item.run?.id === runningId)) {
      seen.current = runningId;
      void activity.refetch();
    }
  }, [runningId, activity.data]);

  const run = known ?? live.run;
  const status = run && runNow(run, live).status;
  const pending = useQuery({ ...approvalsQuery(workspaceId), enabled: Boolean(taskId) });
  const cards = useMemo(() => {
    if (!status) return NO_CARDS;
    return cardsOf(live, isGoing(status), pending.data ? new Set(pending.data.map(({ id }) => id)) : null);
  }, [live, status, pending.data]);
  const above = task && run && status ? runAbove({ task, run, status, asks: cards.length > 0, items: activity.data ?? [] }) : null;
  return { activity, run, live, cards, above };
}

const NO_CARDS: readonly Approval[] = [];

/** So many of the newest. The rest comes when it is asked for. */
const SHOWN = 30;

export function TaskActivity({
  items,
  loading = false,
  failed = false,
  onTryAgain,
  taskId,
  workspaceId,
  me,
  reviewer,
  run = null,
  view = null,
  cards = NO_CARDS,
  above = null,
  own = null,
  now,
  className,
}: {
  items: readonly ActivityItem[] | undefined;
  loading?: boolean;
  /** It couldn't be read. */
  failed?: boolean;
  onTryAgain?: () => void;
  taskId: string;
  workspaceId: string;
  me: string;
  /** Who looks at the task now. */
  reviewer: Task["reviewer"];
  /** The run being followed, and its events. */
  run?: Run | null;
  view?: RunView | null;
  /** The questions of its agent that wait for an answer. */
  cards?: readonly Approval[];
  /** Why its agent stands above the description, if it does. */
  above?: RunAbove | null;
  /** The task's own file: what an agent changed in it is the task's description. */
  own?: string | null;
  now: Date;
  className?: string;
}) {
  const id = useId();
  const pictures = usePictures(workspaceId);
  // What Otterflo remembered and the skills agents saved in this task's work.
  const notes = useKnowledgeNotes({ taskId, workspaceId }, Boolean(run && isGoing(view?.status ?? run.status)));
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const lines = items
    ? activityLines({
        items,
        notes,
        me,
        reviewer: reviewer ?? null,
        live: run && view ? { runId: run.id, view } : null,
        cards,
        // The files of the one in review have their cards up there.
        above: above === "review" && run ? run.id : null,
        fixOf: (version) => (wasFixed(workspaceId, taskId, version) ? { note: fixNote(workspaceId, taskId, version) } : null),
      })
    : [];
  const shown = all ? lines : lines.slice(0, SHOWN);
  const earlier = lines.length - shown.length;

  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col", className)}>
      <SectionTitle id={id}>Activity</SectionTitle>
      <ChatItemsProvider>
        <ul ref={list} className="mt-0.5 flex min-w-0 flex-col empty:hidden">
          {shown.map((line) => {
            const followed = line.kind === "end" && line.run.id === run?.id;
            return <Line key={line.key} line={line} now={now} pictures={pictures} me={me} workspaceId={workspaceId} view={followed ? view : null} above={followed ? above : null} own={own} />;
          })}
        </ul>
      </ChatItemsProvider>
      {loading ? <Loading /> : null}
      {failed ? (
        <p role="status" className="flex min-h-8 flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          Can't show the activity
          {onTryAgain ? (
            <Button variant="link" size="sm" className="h-auto px-0" onClick={onTryAgain}>
              Try again
            </Button>
          ) : null}
        </p>
      ) : null}
      {items && lines.length === 0 ? <p className="flex min-h-8 items-center text-sm text-muted-foreground">Nothing yet.</p> : null}
      {earlier > 0 ? (
        <Button variant="link" size="sm" className="my-1.5 ml-[30px] h-5 self-start px-0 text-sm" onClick={() => setAll(true)}>
          Show {earlier} earlier
        </Button>
      ) : null}
      <CommentLine
        workspaceId={workspaceId}
        taskId={taskId}
        onPosted={(commentId) => list.current?.querySelector(`[data-comment="${CSS.escape(commentId)}"]`)?.scrollIntoView({ block: "nearest" })}
      />
    </section>
  );
}

/** People's pictures, by user id. */
function usePictures(workspaceId: string): ReadonlyMap<string, string | null> {
  const members = useQuery(membersQuery(workspaceId));
  return useMemo(() => new Map((members.data ?? []).map(({ userId, image }) => [userId, image])), [members.data]);
}

function Loading() {
  return (
    <div role="status" aria-label="Loading the activity" className="mt-0.5 flex flex-col">
      {["w-56", "w-40", "w-48"].map((width) => (
        <div key={width} className="flex h-8 items-center gap-2.5">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className={cn("h-3.5", width)} />
        </div>
      ))}
    </div>
  );
}

// A line ----------------------------------------------------------------------------------------

const Who = ({ by, name = by.name }: { by: LineAuthor; name?: string }) => (
  <bdi title={by.inFull} className="font-medium text-foreground">
    {name}
  </bdi>
);

function When({ at, now }: { at: string; now: Date }) {
  return (
    <time dateTime={at} title={momentTitle(at, now)} className="shrink-0 text-[12px] leading-5 text-muted-foreground tabular-nums">
      {pageTime(at, now)}
    </time>
  );
}

interface LineProps {
  now: Date;
  pictures: ReadonlyMap<string, string | null>;
}

const ROW = "flex min-w-0 items-start gap-2.5 py-1.5";
const WORDS = "min-w-0 flex-1 text-sm wrap-anywhere text-muted-foreground";

function Line({ line, now, pictures, me, workspaceId, view, above, own }: LineProps & { line: ActivityLine; me: string; workspaceId: string; view: RunView | null; above: RunAbove | null; own: string | null }) {
  switch (line.kind) {
    case "note":
      return (
        <li className="flex min-h-8 min-w-0 flex-col justify-center pl-[3px]">
          <KnowledgeNoteLine workspaceId={workspaceId} item={line.note} />
        </li>
      );
    case "comment":
      return (
        <li data-comment={line.comment.id} className="flex min-w-0 flex-col pb-1.5">
          <div className={cn(ROW, "pb-0")}>
            <TaskFace who={line.by.who} look={{ pictures }} />
            <p className={WORDS}>
              <Who by={line.by} name={nameAlone(line.by)} />
            </p>
            <When at={line.at} now={now} />
          </div>
          {/* Markdown, the files and tasks it names as links, with the line breaks people type (⇧↵) kept. */}
          <MentionMarkdown text={line.comment.content} className="ml-[30px] gap-2 wrap-anywhere [&_p]:whitespace-pre-line" />
        </li>
      );
    case "end":
      return <EndLine line={line} now={now} pictures={pictures} me={me} view={view} above={above} own={own} />;
    default:
      return (
        <li className={ROW}>
          <TaskFace who={line.by.who} look={{ pictures }} />
          <p className={WORDS}>
            <Who by={line.by} /> {line.text}
          </p>
          <When at={line.at} now={now} />
        </li>
      );
  }
}

/** The end of an agent's work. The whole line opens what it did. */
function EndLine({ line, now, pictures, me, view, above, own }: LineProps & { line: Extract<ActivityLine, { kind: "end" }>; me: string; view: RunView | null; above: RunAbove | null; own: string | null }) {
  const [open, setOpen] = useState(false);
  const [words, details] = [useId(), useId()];
  return (
    <li className="flex min-w-0 flex-col">
      <div className={cn(ROW, "group/end relative")}>
        <TaskFace who={line.by.who} look={{ pictures }} />
        <p className={WORDS}>
          <span id={words}>
            <Who by={line.by} /> {line.text}
            {line.files > 0 ? ` · ${filesChanged(line.files)}` : null}
          </span>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? details : undefined}
            aria-labelledby={words}
            onClick={() => setOpen((value) => !value)}
            className={cn(
              "ml-1 inline-flex cursor-default align-[-2px] outline-none after:absolute after:-inset-x-1.5 after:inset-y-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring",
              // Files it changed are worth opening, and say so. What else it did waits for the pointer.
              !(open || line.files > 0) && "opacity-0 group-focus-within/end:opacity-100 group-hover/end:opacity-100 pointer-coarse:opacity-100",
            )}
          >
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </button>
        </p>
        <When at={line.at} now={now} />
      </div>
      {open ? (
        <div id={details} className="min-w-0 pt-1 pb-3 pl-[30px]">
          <RunDetails run={line.run} view={view} me={me} above={above} own={own} />
        </div>
      ) : null}
    </li>
  );
}

// Writing one ------------------------------------------------------------------------------------

/** "Write a comment": ↵ posts it, ⇧↵ makes a new line. */
function CommentLine({ workspaceId, taskId, onPosted }: { workspaceId: string; taskId: string; onPosted: (commentId: string) => void }) {
  const [kept, setText] = useTabWords(`comment.${taskId}`);
  const text = kept ?? "";
  const field = useRef<HTMLTextAreaElement>(null);
  const add = useAddComment(workspaceId, taskId);
  // One after the other, in the order they were written.
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const [onTheirWay, setOnTheirWay] = useState(0);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [text]);
  const post = () => {
    // What is there now: a second ↵ comes before the page is drawn again.
    const content = (tabWords.get(`comment.${taskId}`) ?? "").trim();
    if (!content) return;
    // The field is free for the next one at once. One that couldn't go is back before what was typed since.
    setText(null);
    setOnTheirWay((count) => count + 1);
    last.current = last.current
      .then(() => add.mutateAsync(content))
      .then(
        // It stands at the top of the list: they see it land.
        ({ id }) => requestAnimationFrame(() => onPosted(id)),
        () => tabWords.set(`comment.${taskId}`, joinWords(content, tabWords.get(`comment.${taskId}`) ?? "")),
      )
      .finally(() => setOnTheirWay((count) => count - 1));
  };
  return (
    <div className="flex min-h-9 items-start gap-2.5 pl-0.5" onClick={(event) => event.target === event.currentTarget && field.current?.focus()}>
      <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.5} aria-hidden className="mt-2.5 size-4 shrink-0 text-muted-foreground" />
      <textarea
        ref={field}
        rows={1}
        dir="auto"
        value={text}
        aria-label="Write a comment"
        placeholder={onTheirWay > 0 ? "Posting…" : "Write a comment"}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || composing(event.nativeEvent)) return;
          // ⌘↵ posts it too, and never reaches the page's button.
          event.preventDefault();
          event.stopPropagation();
          post();
        }}
        className="field-sizing-content max-h-60 min-w-0 flex-1 resize-none bg-transparent py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      />
      {text.trim() ? (
        <KeyTooltip keys="enter">
          <Button variant="outline" size="sm" onClick={post} className="mt-1 shrink-0">
            Comment
          </Button>
        </KeyTooltip>
      ) : null}
    </div>
  );
}
