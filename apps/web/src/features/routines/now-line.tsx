import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, runTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { useRunsStore } from "@/features/chats/use-runs";
import { NameText } from "@/features/chats/work-line";
import { WorkingWord } from "@/features/chats/working-word";
import { clockFrom, workNote } from "@/features/files/home/at-work";
import { isStill, type RunningRow } from "@/features/runs/running";
import { LeadStopDialog } from "@/features/swarms/stop-confirm";
import { errorText } from "./api";
import { waitingFor } from "./display";
import type { Routine } from "./types";
import type { Going } from "./use-routines";

/**
 * What goes on with a routine right now: its runs at work and how long, what one of them waits for, or a
 * start that waits for its chat. Nothing while nothing does.
 */
export function RoutineNow({ routine, going: { rows, unseen } }: { routine: Routine; going: Going }) {
  const { me } = useActiveWorkspace();
  const [lead, setLead] = useState<RunningRow | null>(null);
  const store = useRunsStore();
  const now = useNow().getTime();
  const stop = (row: RunningRow) => void store.stop(row.id).catch((error: unknown) => toast.error("Couldn't stop it", { description: errorText(error) }));

  const until = routine.lastFiring?.retryUntil;
  const startWaits = until && Date.parse(until) > now;
  if (!rows.length && !unseen && !startWaits) return null;
  const answers = unseen?.kind === "waiting" ? waitingFor(routine.owner, me.user.id) : null;

  return (
    <ChatItemsProvider>
      <ul aria-label="Right now" className="flex flex-col gap-0.5 text-sm">
        {rows.map((row) => (
          <NowRow key={row.id} row={row} reader={me.user.id} onStop={() => ((row.agents?.going ?? 0) > 0 ? setLead(row) : stop(row))} />
        ))}
        {unseen ? (
          <NowItem still={answers?.isYours === false} since={unseen.since}>
            {answers?.label ?? "Working"}
          </NowItem>
        ) : null}
        {startWaits ? (
          <NowItem still since={null}>
            <span className="min-w-0 truncate">
              Starts when its chat is free<span className="text-muted-foreground">, until {clockTime(until)}</span>
            </span>
          </NowItem>
        ) : null}
      </ul>
      <LeadStopDialog runId={lead?.id ?? null} leadAgent={lead?.agentName ?? ""} going={lead?.agents?.going ?? 0} onClose={() => setLead(null)} onConfirm={() => (lead ? stop(lead) : undefined)} />
    </ChatItemsProvider>
  );
}

/** One run. The dots lie still while it isn't the agent's turn, and not for a run that waits for the reader (docs/design.md, "The halftone sea"). */
function NowRow({ row, reader, onStop }: { row: RunningRow; reader: string; onStop: () => void }) {
  const { chat, visible, show } = useChatBeside();
  const note = workNote(row, reader);
  const { chatId, taskId } = row.target;
  return (
    <NowItem
      still={isStill(row)}
      since={clockFrom(row)}
      end={
        <>
          {row.waiting && taskId ? (
            <Link {...at.task({ id: taskId })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open {taskId}
            </Link>
          ) : row.waiting && chatId && !(visible && chat === chatId) ? (
            <Button variant="outline" size="sm" onClick={() => show(chatId, { focus: true })}>
              Answer in its chat
            </Button>
          ) : null}
          {row.canStop ? (
            <Button variant="outline" size="sm" loading={row.stopping} onClick={onStop}>
              Stop
            </Button>
          ) : null}
        </>
      }
    >
      {row.waiting ? <ChangeTags tags={changeTags({ waiting: true })} className="shrink-0" /> : null}
      {taskId && !row.waiting ? (
        <Link {...at.task({ id: taskId })} className="shrink-0 rounded-sm text-muted-foreground tabular-nums outline-none hover:underline focus-visible:underline">
          {taskId}
        </Link>
      ) : null}
      <span className="min-w-0 truncate">{note === null ? <WorkingWord runId={row.id} /> : typeof note === "string" ? note : <NameText parts={note} />}</span>
    </NowItem>
  );
}

function NowItem({ still, since, end, children }: { still: boolean; since: string | null; end?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <HalftoneSea state={still ? "done" : "working"} size="dots" className="shrink-0" />
      <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
        <span className="flex min-w-0 items-center gap-2 truncate">{children}</span>
        {since ? <Since from={since} /> : null}
      </span>
      {end}
    </li>
  );
}

/** Its clock ticks here and nowhere else on the page. */
function Since({ from }: { from: string }) {
  return <span className="shrink-0 text-muted-foreground tabular-nums">{runTime(from, useNow(1_000))}</span>;
}
