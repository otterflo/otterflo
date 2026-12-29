import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Pointable } from "@otterflo/ui/components/pointed";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { Cancel01Icon, HugeiconsIcon, SquareIcon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { atTime, clockTime, momentTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { ChatMarkdown } from "@/features/chats/chat-markdown";
import { firstName } from "@/features/chats/format";
import { HiddenAnswer } from "@/features/chats/hidden-line";
import { ChatItemsChatContext } from "@/features/chats/item-cards/item-context";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { taskQuery } from "@/features/tasks/queries";
import { answerPieces, lastWords, type AnswerBlock, type AnswerPiece } from "./answer";
import { runMessagesQuery } from "./api";
import { Check } from "./lanes-section";
import { checkerLine } from "./lanes";
import { nextWords } from "./next-run";
import { dateWords, endOf, isGoing, newestResult, runLabel } from "./past";
import { problemWords } from "./plugin-triggers";
import { usePart } from "./pointing";
import { Tall } from "./tall";
import type { Firing, FiringRun, Routine, Wrote } from "./types";
import { rewrittenSince, type RoutineChange } from "./versions";

/** How tall an answer is before the rest of it waits behind "Show all". */
const MOST = 420;
/** So many pieces are far more than that shows. */
const FIRST_PIECES = 60;

/**
 * What a routine's newest run wrote, or the past run somebody picked. Each piece of it is something to
 * point at. For a run that made a task: the task.
 */
export function WhatItWrites({
  routine,
  firings,
  picked,
  onNewest,
  changes,
  onShowChange,
}: {
  routine: Routine;
  /** The newest first. Null while they are read. */
  firings: readonly Firing[] | null;
  /** The past run somebody wants to see. */
  picked: Firing | null;
  /** Back from it to the newest. */
  onNewest: () => void;
  changes: readonly RoutineChange[] | null;
  /** Opens its History at a change. */
  onShowChange: (key: string) => void;
}) {
  const { me } = useActiveWorkspace();
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const now = useNow(60_000);
  const { shown: newest, trouble } = newestResult(firings ?? []);
  const shown = picked ?? newest;
  const since = !picked && newest && changes ? rewrittenSince(changes, newest.run?.startedAt ?? newest.receivedAt) : null;
  const makesTasks = routine.action.kind === "task";
  const checker = checkerLine(routine.keeper, me.user.id);

  // Whoever picks a run further down the page sees it.
  const last = useRef(picked?.id);
  useEffect(() => {
    if (picked && picked.id !== last.current) {
      section.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    last.current = picked?.id;
  }, [picked?.id]);

  return (
    <section ref={section} aria-labelledby={id} className="flex scroll-my-6 flex-col gap-1.5">
      <SectionTitle
        id={id}
        note={checker}
        action={
          shown ? (
            <>
              {picked && picked.id !== newest?.id ? (
                <button type="button" onClick={onNewest} className="outline-none hover:underline focus-visible:underline">
                  Show the newest
                </button>
              ) : null}
              {/* A past run by its date, as in the list it was picked from. Without room for both, who checks it says more than when it was. */}
              <span className={cn(checker && !picked && "@max-[480px]/page:hidden")}>{picked ? `${dateWords(endOf(shown), now)}, ${clockTime(endOf(shown))}` : momentTitle(endOf(shown), now)}</span>
            </>
          ) : null
        }
      >
        {makesTasks ? "What it makes" : "What it writes"}
      </SectionTitle>
      {picked ? <WentWrong firing={picked} now={now} /> : trouble ? <WentWrong firing={trouble} now={now} /> : null}
      {since ? (
        <p className="text-sm text-muted-foreground">
          {makesTasks ? "Made" : "Written"} before{" "}
          <button type="button" onClick={() => onShowChange(since.key)} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
            the change {atTime(since.rewroteAt, now)}
          </button>
        </p>
      ) : null}
      {!firings ? (
        <AnswerSkeleton />
      ) : shown?.run ? (
        <Result key={shown.id} routine={routine} firing={shown} run={shown.run} label={runLabel(shown, firings, now)} />
      ) : trouble ? null : (
        <p className="text-sm text-muted-foreground">{nothingYet(routine, firings, now)}</p>
      )}
    </section>
  );
}

function nothingYet(routine: Routine, firings: readonly Firing[], now: Date): string {
  const makes = routine.action.kind === "task" ? "makes" : "writes";
  if (firings.some(isGoing)) return `Nothing yet. What it ${makes} shows here when it's done.`;
  const next = nextWords(routine, now);
  return next ? `Nothing yet. Its next run is ${next}.` : `Nothing yet. What it ${makes} shows here when it has run.`;
}

/** Why a run came to nothing. Nothing for one that went well. */
function WentWrong({ firing, now }: { firing: Firing; now: Date }) {
  const { status, run, error } = firing;
  const isStopped = run?.status === "stopped";
  if (status !== "failed_to_start" && run?.status !== "failed" && !isStopped) return null;
  const what = status === "failed_to_start" ? "Couldn't start" : isStopped ? "Stopped" : "Failed";
  const why = status === "failed_to_start" ? (problemWords(firing) ?? error) : run?.error?.replace(/^Stopped:\s*/, "");
  return (
    <p className="flex min-w-0 items-start gap-2 pb-1 text-sm">
      <HugeiconsIcon icon={isStopped ? SquareIcon : Cancel01Icon} strokeWidth={2} aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", isStopped ? "text-muted-foreground" : "text-destructive")} />
      <span className="line-clamp-6 min-w-0 wrap-anywhere">
        <span className={isStopped ? "text-muted-foreground" : "text-destructive"}>
          {what} {atTime(endOf(firing), now)}
          {why ? "." : null}
        </span>
        {why ? ` ${why.charAt(0).toUpperCase()}${why.slice(1)}` : null}
      </span>
    </p>
  );
}

function Result({ routine, firing, run, label }: { routine: Routine; firing: Firing; run: FiringRun; label: string }) {
  const { me } = useActiveWorkspace();
  const { action, owner } = routine;
  if (run.taskId || action.kind === "task") {
    const [checked] = firing.results ?? [];
    return (
      <>
        {run.taskId ? <MadeTask taskId={run.taskId} wrote={firing.wrote ?? null} /> : <Said>Its task was deleted, or it is in a folder you can't open.</Said>}
        {checked ? <Check routine={routine} result={checked} /> : null}
      </>
    );
  }
  if (run.canRead === false || !action.chatId) {
    return <Said>{owner.userId === me.user.id ? "It is in a chat you can't open any more." : `What it writes goes to ${firstName(owner.name)}’s chat. ${firstName(owner.name)} can share it with you.`}</Said>;
  }
  return <Answer chatId={action.chatId} run={run} wrote={firing.wrote ?? null} label={label} />;
}

const Said = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function MadeTask({ taskId, wrote }: { taskId: string; wrote: Wrote | null }) {
  const { workspace } = useActiveWorkspace();
  const task = useQuery(taskQuery(workspace.id, taskId)).data;
  return (
    <>
      <ThingCard
        icon={task?.status ? <TaskStatusIcon status={task.status} /> : <ColorIcon name="tasks" />}
        title={task?.title ?? taskId}
        note={task ? taskId : undefined}
        tags={task?.status ? <Tag tone="gray">{taskStatusLabels[task.status]}</Tag> : null}
        render={<Link {...at.task({ id: taskId })} />}
      />
      {wrote?.line ? <p className="pt-1 text-sm wrap-anywhere text-muted-foreground">{wrote.line}</p> : null}
    </>
  );
}

function Answer({ chatId, run, wrote, label }: { chatId: string; run: FiringRun; wrote: Wrote | null; label: string }) {
  const read = useQuery(runMessagesQuery(chatId, run.id));
  if (read.isPending) return <AnswerSkeleton />;
  if (!read.data) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        Couldn't load what it wrote
        <Button variant="outline" size="sm" loading={read.isFetching} onClick={() => void read.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const message = lastWords(read.data);
  if (message?.hidden) return <HiddenAnswer sources={message.sources} dataSources={message.dataSources} plugins={message.plugins} />;
  // What it said may be in a chat it had before this one: then only its first line is known.
  const text = message?.content.trim() || wrote?.line;
  if (!text) return <Did chatId={chatId} wrote={wrote} status={run.status} />;
  return (
    <ChatItemsChatContext value={chatId}>
      <AnswerCard text={text} run={{ id: run.id, label }} />
    </ChatItemsChatContext>
  );
}

/** Three quiet lines, as tall as a short answer. */
const AnswerSkeleton = () => (
  <div aria-hidden className="flex flex-col gap-2.5 rounded-xl border border-line-raised bg-card px-5 py-[18px]">
    <Skeleton className="h-3.5 w-4/5" />
    <Skeleton className="h-3.5 w-3/5" />
    <Skeleton className="h-3.5 w-2/3" />
  </div>
);

/** A run that said nothing: what it did instead. */
function Did({ chatId, wrote, status }: { chatId: string; wrote: Wrote | null; status: string }) {
  const { show } = useChatBeside();
  const sent = wrote?.sent ?? [];
  if (!sent.length && !wrote?.files) return <Said>{status === "finished" ? "It finished without writing anything." : "It wrote nothing."}</Said>;
  return (
    <div className="flex flex-col gap-2">
      {sent.map(({ provider, handle, summary }, index) => (
        <ThingCard key={index} icon={<ProviderTile provider={provider} size={18} />} title={summary} note={handle} />
      ))}
      {wrote?.files ? (
        <ThingCard icon={<ColorIcon name="file" />} title={`Changed ${wrote.files} ${wrote.files === 1 ? "file" : "files"}`} tags={<ChangeTags tags={changeTags({ changes: { files: 0, added: wrote.added, removed: wrote.removed } })} />} onClick={() => show(chatId)} />
      ) : null}
    </div>
  );
}

interface InRun {
  id: string;
  label: string;
}

const Between = () => <div aria-hidden className="h-px bg-line-subtle" />;

const isRow = (piece: AnswerPiece | undefined) => piece?.kind === "table" || (piece?.kind === "text" && piece.isRow);

function AnswerCard({ text, run }: { text: string; run: InRun }) {
  const pieces = useMemo(() => answerPieces(text), [text]);
  return (
    <div className="rounded-xl border border-line-raised bg-card p-1.5">
      <Tall most={MOST} label="what it wrote" inCard>
        {(isOpen) =>
          (isOpen ? pieces : pieces.slice(0, FIRST_PIECES)).map((piece, index) => {
            const above = pieces[index - 1];
            const isApart = above && (isRow(above) || isRow(piece)) && !(above.kind === "text" && above.isHeading);
            return (
              <div key={index}>
                {isApart ? <Between /> : null}
                {piece.kind === "table" ? <AnswerTable table={piece} run={run} /> : <AnswerText piece={piece} run={run} />}
              </div>
            );
          })
        }
      </Tall>
    </div>
  );
}

/** One piece to point at, `block` in the run it was written in. */
function Piece({ block, run, className, children }: { block: AnswerBlock; run: InRun; className?: string; children: ReactNode }) {
  const { pointed, onAsk } = usePart({ kind: "result", id: block.id, label: block.label, text: block.text, in: run });
  return (
    <Pointable pointed={pointed} label={`Ask about: ${block.label}`} onPoint={onAsk} className={cn("rounded-[9px] pr-3 pl-3.5", className)}>
      {children}
    </Pointable>
  );
}

/** Headings are as close to what they are over as everything else in a card is. */
const WORDS = "[&_:is(h3,h4,h5,h6)]:pt-0";

function AnswerText({ piece, run }: { piece: Extract<AnswerPiece, { kind: "text" }>; run: InRun }) {
  return (
    <Piece block={piece} run={run} className={cn("py-[9.5px]", piece.number && "flex gap-2.5")}>
      {piece.number ? <span className="min-w-5 shrink-0 text-sm text-muted-foreground tabular-nums">{piece.number}</span> : null}
      <ChatMarkdown text={piece.text} className={cn("min-w-0 flex-1", WORDS)} />
    </Piece>
  );
}

/** Its rows are what one points at. Each cell says its column to who can't see the line of names on top. */
function AnswerTable({ table: { head, rows }, run }: { table: Extract<AnswerPiece, { kind: "table" }>; run: InRun }) {
  const widest = useMemo(() => {
    const length = (column: number) => rows.reduce((sum, { cells }) => sum + (cells[column]?.length ?? 0), 0);
    return head.map((_, column) => column).sort((a, b) => length(b) - length(a))[0];
  }, [head, rows]);
  return (
    // As wide as the card, so that a ring at its edge isn't cut.
    <div className="overflow-x-auto">
      <div className="grid gap-x-4" style={{ gridTemplateColumns: head.map((_, column) => (column === widest ? "minmax(8rem,1fr)" : "fit-content(13rem)")).join(" ") }}>
        <div aria-hidden className="col-span-full grid grid-cols-subgrid pt-2 pr-3 pb-1.5 pl-3.5 text-xs text-muted-foreground">
          {head.map((name, column) => (
            <ChatMarkdown key={column} text={name} className="[&_p]:text-xs [&_p]:text-muted-foreground" />
          ))}
        </div>
        {rows.map((row) => (
          <div key={row.id} className="col-span-full grid grid-cols-subgrid">
            <div className="col-span-full">
              <Between />
            </div>
            <Piece block={row} run={run} className="col-span-full grid grid-cols-subgrid py-[7.5px]">
              {head.map((name, column) => (
                <div key={column} className="min-w-0">
                  <span className="sr-only">{name}: </span>
                  <ChatMarkdown text={row.cells[column] ?? ""} />
                </div>
              ))}
            </Piece>
          </div>
        ))}
      </div>
    </div>
  );
}
