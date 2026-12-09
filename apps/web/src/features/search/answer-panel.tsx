import { useState, type FormEvent } from "react";
import { ItemIcon } from "@/features/icons";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { BubbleChatIcon, HugeiconsIcon, InformationCircleIcon, AgentSparkleIcon, MessageCircleIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { TASK_STATUSES, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { displayNameAt, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { answerPieces, citedSources, readSummary } from "./answer-text";
import type { AnswerSource } from "./answers-api";
import type { AnswerThread, AnswerTurn } from "./use-answer";

/*
 * The answer at the top of the ⌘K palette (W140, idea 1; the Search page's until 2026-12-08):
 * Otterflo's name, the halftone sea while it reads and writes, what it read when done, Open as
 * chat, the text with a small number wherever it cites a source, the sources it cited as chips
 * under it, and Ask a follow-up, which continues in place. A number or a chip picks its source:
 * the preview shows it with the cited passage (idea 4), or, with no preview, it opens.
 */

const isTaskStatus = (value: string | null): value is TaskStatus => value !== null && (TASK_STATUSES as readonly string[]).includes(value);

/** A source's 14px mark: the file's kind, the task's status, a chat bubble or a person. */
export function SourceIcon({ source, className }: { source: AnswerSource; className?: string }) {
  if (source.kind === "task" && isTaskStatus(source.status)) return <TaskStatusIcon status={source.status} className={cn("size-3.5", className)} />;
  if (source.kind === "file") {
    const fallback = <NodeIcon name={source.title} role={fileRoleAt(source.title, source.path)} className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
    return <ItemIcon nodeId={source.nodeId} size="xs" className={className} fallback={fallback} />;
  }
  return (
    <HugeiconsIcon icon={source.kind === "person" ? UserIcon : MessageCircleIcon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />
  );
}

/** How a chip names its source: a task by its ID, a file as Files names it. */
export function sourceLabel(source: AnswerSource): string {
  if (source.kind === "task" && source.taskId) return source.taskId;
  if (source.kind === "file") return displayNameAt(source.title, source.path);
  return source.title;
}

const isPicked = (selected: AnswerSource | null, source: AnswerSource) => selected !== null && selected.n === source.n && selected.title === source.title;

/** Where the text cites a source: its number, small, in the line. */
function CiteMark({ source, selected, onSelect }: { source: AnswerSource; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Source ${source.n}: ${sourceLabel(source)}`}
      title={source.path ?? source.title}
      // The cursor stays in the palette's field.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        "mx-px inline-flex h-4 min-w-4 translate-y-[-1px] items-center justify-center rounded-[4px] px-1 align-middle text-2xs leading-none font-medium tabular-nums outline-none transition-colors",
        selected ? "bg-tint text-tint-foreground" : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent",
      )}
    >
      {source.n}
    </button>
  );
}

/** A source the answer cited, under its text: its number, its mark and its name. */
function SourceChip({ source, selected, onSelect }: { source: AnswerSource; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={source.path ?? source.title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        "flex h-6 max-w-56 shrink-0 items-center gap-1.5 rounded-md border pr-2 pl-1.5 text-xs outline-none transition-colors",
        selected ? "border-tint-foreground/25 bg-tint text-tint-foreground" : "border-border bg-background text-foreground hover:bg-muted focus-visible:border-border-focus",
      )}
    >
      <span className={cn("text-2xs font-medium tabular-nums", selected ? "text-tint-foreground" : "text-muted-foreground")}>{source.n}</span>
      <SourceIcon source={source} className={selected ? "text-tint-foreground" : undefined} />
      <span className="truncate">{sourceLabel(source)}</span>
    </button>
  );
}

function TurnText({ turn, selected, onSelect }: { turn: AnswerTurn; selected: AnswerSource | null; onSelect: (source: AnswerSource) => void }) {
  if (turn.status === "failed") return <p className="text-sm text-muted-foreground">{turn.message}</p>;
  if (!turn.text && turn.status === "reading") {
    return (
      <div aria-hidden className="flex flex-col gap-2 py-1">
        <Skeleton className="h-2.5 w-[92%]" />
        <Skeleton className="h-2.5 w-[64%]" />
      </div>
    );
  }
  const byNumber = new Map(turn.sources.map((source) => [source.n, source]));
  const pieces = answerPieces(turn.text, Math.max(0, ...turn.sources.map((source) => source.n)), turn.status === "answering");
  return (
    <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
      {pieces.map((piece, index) =>
        "text" in piece ? (
          <span key={index}>{piece.text}</span>
        ) : (
          piece.cites.map((n) => {
            const source = byNumber.get(n);
            return source ? <CiteMark key={`${index}-${n}`} source={source} selected={isPicked(selected, source)} onSelect={() => onSelect(source)} /> : null;
          })
        ),
      )}
      {turn.status === "stopped" ? <span className="text-muted-foreground"> Stopped.</span> : null}
    </p>
  );
}

/** The sources a turn cited, once each, in the order it first cites them. */
function CitedSources({ turn, selected, onSelect }: { turn: AnswerTurn; selected: AnswerSource | null; onSelect: (source: AnswerSource) => void }) {
  const byNumber = new Map(turn.sources.map((source) => [source.n, source]));
  const cited = citedSources(turn.text, Math.max(0, ...turn.sources.map((source) => source.n)))
    .map((n) => byNumber.get(n))
    .filter((source): source is AnswerSource => source !== undefined);
  if (!cited.length) return null;
  return (
    <div role="group" aria-label="Sources" className="flex flex-wrap gap-1 pt-0.5">
      {cited.map((source) => (
        <SourceChip key={source.n} source={source} selected={isPicked(selected, source)} onSelect={() => onSelect(source)} />
      ))}
    </div>
  );
}

/** The line beside Otterflo's name: the sea while it works, what it read once it's done. */
function WorkLine({ turn }: { turn: AnswerTurn }) {
  const working = turn.status === "reading" || turn.status === "answering";
  const kinds = turn.sources.map((source) => source.kind);
  if (!working && !kinds.length) return null;
  const words = working ? (turn.status === "reading" && kinds.length ? readSummary(kinds, false) : turn.status === "reading" ? "Reading" : "Answering") : readSummary(kinds, true);
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs", working ? "text-tint-foreground" : "text-muted-foreground")}>
      <HalftoneSea state={working ? "working" : "done"} size="row" />
      <span className="truncate">{words}</span>
    </span>
  );
}

function FollowUp({ onAsk }: { onAsk: (question: string) => void }) {
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onAsk(text);
    setText("");
  };
  return (
    <form
      onSubmit={submit}
      className="flex h-7 shrink-0 items-center gap-2 rounded-md border border-border bg-field pr-1.5 pl-2.5 transition-colors focus-within:border-border-focus"
    >
      <input
        aria-label="Ask a follow-up"
        placeholder="Ask a follow-up"
        value={text}
        maxLength={500}
        onChange={(event) => setText(event.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      />
      <Kbd variant="quiet" size="sm" aria-hidden>
        ↵
      </Kbd>
    </form>
  );
}

/** One short line instead of an answer: why there is none (no model, a spent budget, nothing found). */
export function AnswerNotice({ message }: { message: string }) {
  return (
    <p role="status" className="flex items-start gap-1.5 px-2.5 text-xs leading-4 text-muted-foreground">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.25 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

export function AnswerPanel({
  thread,
  running,
  selected,
  opening,
  onSelectSource,
  onStop,
  onFollowUp,
  onOpenAsChat,
}: {
  thread: AnswerThread;
  running: boolean;
  /** The source the preview shows, when its number or chip was picked. */
  selected: AnswerSource | null;
  opening: boolean;
  onSelectSource: (source: AnswerSource) => void;
  onStop: () => void;
  onFollowUp: (question: string) => void;
  onOpenAsChat: () => void;
}) {
  const last = thread.turns.at(-1);
  if (!last) return thread.notice ? <AnswerNotice message={thread.notice.message} /> : null;
  const answered = thread.turns.some((turn) => turn.status === "done" && turn.answerId);
  const many = thread.turns.length > 1;
  return (
    <section aria-label="Answer" aria-busy={running || undefined} className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-background px-3 pt-2 pb-3">
      <div className="flex h-6 min-w-0 items-center gap-2.5">
        <span className="flex shrink-0 items-center gap-1.25 text-sm font-semibold text-foreground">
          <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-agent" />
          Otterflo
        </span>
        <WorkLine turn={last} />
        <span className="flex-1" />
        {running ? (
          <Button variant="ghost" size="sm" shortcut="escape" onClick={onStop}>
            Stop
          </Button>
        ) : answered ? (
          <Button variant="ghost" size="sm" loading={opening} onClick={onOpenAsChat}>
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden className="text-muted-foreground" />
            Open as chat
          </Button>
        ) : null}
      </div>
      {thread.turns.map((turn) => (
        <div key={turn.key} className="flex flex-col gap-1.5 px-0.5">
          {many ? <p className="text-xs font-medium text-muted-foreground">{turn.question}</p> : null}
          <TurnText turn={turn} selected={selected} onSelect={onSelectSource} />
          <CitedSources turn={turn} selected={selected} onSelect={onSelectSource} />
        </div>
      ))}
      {thread.notice ? <AnswerNotice message={thread.notice.message} /> : null}
      {answered && !running ? <FollowUp onAsk={onFollowUp} /> : null}
    </section>
  );
}
