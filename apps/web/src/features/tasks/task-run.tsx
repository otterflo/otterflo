import { useId, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { AlertCircleIcon, StopIcon } from "@otterflo/ui/lib/icons";
import { useWaitingCards } from "@/features/chats/card-clicks";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { TroubleLine } from "@/features/chats/run-end";
import type { Approval } from "@/features/chats/run-types";
import { SharedChatContext, type SharedChatView } from "@/features/chats/shared-chat";
import { Turn, TurnHead, type TurnPart } from "@/features/chats/turn";
import { useNow } from "@/features/chats/use-now";
import { Checklist } from "@/features/chats/work-line";
import { planLimitLine } from "@/features/machines/plan-limit";
import { livePlace } from "@/features/run-locations/place-events";
import type { RunLocationFields } from "@/features/run-locations/types";
import { RunPlaceNoteView } from "@/features/run-locations/run-place-rows";
import { runPlaceNote } from "@/features/run-locations/words";
import { useRunners } from "@/features/runners/api";
import { onMacText } from "@/features/runners/macs";
import { RunnerEndedBody, runnerOf, RunnerWaitNotice } from "@/features/runners/run-notice";
import { ranFor, runnerEnding, runnerWait } from "@/features/runners/run-wait";
import { MacWaitCard } from "@/features/runners/runs-on";
import { useMacRun } from "@/features/runners/use-mac-run";
import { DoneLine } from "@/features/runs/done-line";
import { RunNoticeLine } from "@/features/runs/run-notice-line";
import { SummaryText } from "@/features/runs/summary-text";
import { BudgetStopNotice } from "@/features/spend/ask";
import { TaskAgentsCard } from "@/features/swarms/agents-card";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { momentTitle, pageTime, runTime } from "@/lib/time";
import { RunCards } from "./run-cards";
import { NotSaved, RunFacts, RunSteps } from "./run-details";
import { isGoing, type RunView } from "./run-events";
import { isTold, runLine, runNow, stepsOf, type RunAbove } from "./run-facts";
import { shortName } from "./task-display";
import type { Run } from "./types";

/*
 * The agent whose work is what a task is about right now, above the task's description and as it stands
 * in a chat with other people: its face, its name and one line, then what belongs to that. While it goes
 * on the line says what it does and opens every step, and what it asks stands under it. Once it is done
 * it says so in its own words. When it ended before it was done, there is why, and how to go on.
 */

export interface TaskRunProps {
  /** Why it stands here (./run-facts.ts, `runAbove`). */
  why: RunAbove;
  run: Run;
  /** Its events, once some came. */
  view: RunView | null;
  /** Its questions that wait for an answer. */
  cards: readonly Approval[];
  me: string;
  workspaceId: string;
  taskId: string;
  now: Date;
  /** Opens the choice of agents, for who can start one. */
  onStart?: () => void;
  /** Starts it again the same way, after the computer it ran on ended it. */
  onStartAgain?: () => void;
  starting?: boolean;
  /** Gives the task back, when the agent left it in progress. */
  onMoveBack?: () => void;
  /** What GitHub says of its work. */
  children?: ReactNode;
}

export function TaskRun({ why, run, view, cards, me, workspaceId, taskId, now, onStart, onStartAgain, starting, onMoveBack, children }: TaskRunProps) {
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = useState(false);
  const workId = useId();
  const state = runNow(run, view);
  const { status } = state;
  const name = agentDisplayName(run.agent);
  const mine = run.startedBy.userId === me;
  const going = isGoing(status);
  const working = status === "running";
  const clock = useNow(1_000, working);
  const steps = stepsOf(view);
  // Clicks meant for one card never answer the one that takes its place.
  const { onClickCapture } = useWaitingCards(cards);

  // Where it is, and what it waits for there.
  const place = livePlace(run, view?.place);
  const { runners } = useRunners(workspaceId, workspace.role);
  const runnerId = run.sandbox?.kind === "runner" ? (run.sandbox.runnerId ?? null) : null;
  const runner = runnerOf(runners, runnerId);
  const wait = going ? runnerWait({ status, createdAt: run.createdAt, runnerId }, runner, now) : null;
  const ending = status === "failed" ? runnerEnding(state.error, { onRemoteRunner: Boolean(runnerId) }) : null;
  const onMac = useMacRun(run, going ? status : null, me, steps.length);
  const placeNote = (fields: RunLocationFields) => <RunPlaceNoteView fields={fields} mine={mine} workspaceName={workspace.name} agentName={name} harness={run.agent.harness} />;
  /** It went elsewhere, and a note under its name says so. */
  const moved = !place.waiting && runPlaceNote(place, { mine, workspaceName: workspace.name }) !== null;

  const line =
    why === "review" || why === "asks"
      ? null
      : runLine({
          run,
          status,
          view,
          cards,
          me,
          waitsAt: place.location && place.location.kind !== "cloud" ? place.location.name : null,
          noted: Boolean(onMac.wait || wait || place.waiting || moved),
        });
  const plan = view?.plan?.length ? view.plan : null;
  const canOpen = steps.length > 0 || Boolean(plan && !working);
  const opened = open && canOpen;
  const head = line ? (
    <TurnHead
      line={line}
      time={working ? runTime(run.startedAt ?? run.createdAt, clock) : undefined}
      open={opened}
      onToggle={canOpen ? () => setOpen((value) => !value) : undefined}
      controls={workId}
    />
  ) : run.finishedAt && !going ? (
    <time dateTime={run.finishedAt} title={momentTitle(run.finishedAt, now)} className="shrink-0 text-[12px] leading-5 text-muted-foreground tabular-nums">
      {pageTime(run.finishedAt, now)}
    </time>
  ) : null;

  const parts: TurnPart[] = [];
  const put = (key: string, node: ReactNode) => {
    if (node) parts.push({ key, node });
  };
  if (opened) {
    put(
      "work",
      <div id={workId} className="flex min-w-0 flex-col gap-3 pt-1">
        {plan ? <Checklist entries={plan} /> : null}
        <RunSteps steps={steps} />
        <RunFacts run={run} view={view} me={me} short />
      </div>,
    );
  } else if (going && plan) {
    // People follow it item by item.
    put("checklist", <Checklist entries={plan} />);
  }
  if (moved) put("place", placeNote(place));
  if (view?.notice && going) put("notice", <RunNoticeLine notice={view.notice} />);
  if (why === "review" && state.summary) {
    put(
      "said",
      <p dir="auto" className="text-[15px] leading-6 wrap-anywhere whitespace-pre-wrap text-foreground">
        <SummaryText text={state.summary} />
      </p>,
    );
  }
  if (isTold(why)) for (const action of view?.done ?? []) put(`done-${action.seq}`, <DoneLine action={action} canUndo={mine} />);
  if (cards.length) {
    put(
      "cards",
      // Straight under the name a card stands a little further off than words do.
      <div className="flex min-w-0 flex-col gap-3 first:pt-1.5">
        <RunCards cards={cards} run={run} view={view} me={me} workspaceId={workspaceId} taskId={taskId} />
      </div>,
    );
  }

  if (onMac.wait) {
    put(
      "waits",
      <MacWaitCard wait={onMac.wait} choice={onMac.choice} onFinishInCloud={onMac.onFinishInCloud} finishing={onMac.finishing} onWait={onMac.onWait} cloudCost={onMac.cloudCost} />,
    );
  } else if (wait) put("waits", <RunnerWaitNotice wait={wait} runner={runner} />);
  else if (going && place.waiting) put("waits", placeNote(place));

  if (why === "failed" && ending) {
    const ran = ranFor(run.startedAt, run.finishedAt);
    put(
      "end",
      // ⌘↵ starts it again while the focus is in here.
      <ShortcutScope className="rounded-lg border border-line-raised p-3.5">
        <RunnerEndedBody
          error={state.error ?? "The run ended."}
          ending={ending}
          context={ran ? ran.charAt(0).toUpperCase() + ran.slice(1) : run.startedAt ? null : "Never started"}
          onStartAgain={mine ? onStartAgain : undefined}
          onStartElsewhere={mine ? onStart : undefined}
          starting={starting}
        />
      </ShortcutScope>,
    );
  } else if (why === "failed") {
    put(
      "end",
      <TroubleLine icon={AlertCircleIcon} failed note={state.planLimit ? planLimitLine(state.planLimit, now) : null}>
        {name} stopped with an error. <span className="text-foreground">{state.error ? <SummaryText text={state.error} /> : run.contentHidden ? "Why isn't shown to you: it used something you can't open." : "It didn't say why."}</span>
      </TroubleLine>,
    );
  } else if (why === "stopped") {
    put(
      "end",
      <TroubleLine icon={StopIcon}>
        <SummaryText text={stoppedWords(view, state.summary, me)} />
      </TroubleLine>,
    );
    // A budget stopped it: its person can ask to carry on (features/spend).
    put("budget", <BudgetStopNotice runId={run.id} summary={state.summary} startedBy={run.startedBy.userId} viewerId={me} />);
  }
  if ((why === "failed" || why === "stopped") && mine && !ending && (onStart || onMoveBack)) {
    put(
      "on",
      <div className="flex flex-wrap items-center gap-1.5">
        {onStart ? (
          <Button size="sm" variant="outline" onClick={onStart}>
            {why === "failed" ? "Try again" : "Start again"}
          </Button>
        ) : null}
        {onMoveBack ? (
          <Button size="sm" variant="ghost" onClick={onMoveBack}>
            Move back to To do
          </Button>
        ) : null}
      </div>,
    );
  }
  if (isTold(why)) {
    // How it is now, not how it was when the activity was read. Once it is done its subagents' files stand with
    // its own, and the line of its end in the activity opens the rest.
    if (why !== "review") put("agents", <TaskAgentsCard run={{ ...run, status }} me={me} />);
    if (!going) put("conflicts", <NotSaved run={run} paths={state.conflicts} />);
  }
  put("github", children);

  const shared = useMemo<SharedChatView>(() => ({ shared: true, viewerId: me, creator: null }), [me]);
  return (
    <ChatItemsProvider>
      <SharedChatContext value={shared}>
        <div data-slot="task-run" data-why={why} onClickCapture={onClickCapture} className="min-w-0">
          <Turn
            agent={{ harness: run.agent.harness, name }}
            label={`${name} for ${mine ? "you" : shortName(run.startedBy.name)}`}
            about={[mine ? "You asked" : `${run.startedBy.name} asked`, onMac.mac ? onMacText(onMac.mac.name) : null].filter(Boolean).join(" · ")}
            head={head}
            live={working}
            parts={parts}
          />
        </div>
      </SharedChatContext>
    </ChatItemsProvider>
  );
}

/** Who stopped it, where the run's events say, else what it says of its end: a budget gives its reason there. */
function stoppedWords(view: RunView | null, summary: string | null, me: string): string {
  if (summary && /limit|budget/i.test(summary)) return summary;
  if (view?.stoppedBy) return view.stoppedById === me ? "Stopped by you" : `Stopped by ${shortName(view.stoppedBy)}`;
  return summary || "Stopped";
}
