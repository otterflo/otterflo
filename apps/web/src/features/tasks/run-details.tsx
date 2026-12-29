import { useState } from "react";
import { Steps, type Step } from "@otterflo/ui/components/steps";
import { Alert02Icon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { TroubleLine } from "@/features/chats/run-end";
import { NameText } from "@/features/chats/work-line";
import { workedLine } from "@/features/chats/work-lines";
import { livePlace } from "@/features/run-locations/place-events";
import { useRunners } from "@/features/runners/api";
import { runnerOf } from "@/features/runners/run-notice";
import { DoneLine } from "@/features/runs/done-line";
import { SummaryText } from "@/features/runs/summary-text";
import { BudgetStopNotice } from "@/features/spend/ask";
import { TaskAgentsCard } from "@/features/swarms/agents-card";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ChangedBox, ChangedFiles } from "./changed-files";
import { baseName, plural } from "./format";
import { useRunEvents, type RunStep, type RunView } from "./run-events";
import { isTold, placeText, runNow, spentText, stepsOf, stepWords, type RunAbove } from "./run-facts";
import type { Run } from "./types";

/*
 * What an agent did on a task, step by step, and where. It opens in place: beside the agent's name while
 * it is at work (./task-run.tsx), and from the line of its end in the activity (./task-activity.tsx).
 */

/** Past this many, what it did opens on its newest steps. */
const MOST_STEPS = 12;

/** The files and tasks a step names are links that look like it only under the pointer. */
const PLAIN_LINKS = "[&_[data-item-text]:not(:hover,:focus-visible)]:decoration-transparent";

function stepLine(step: RunStep): Step {
  return {
    icon: step.hidden ? LockKeyIcon : undefined,
    text: <NameText parts={stepWords(step)} />,
    note: step.status === "denied" ? "Not allowed" : step.status === "error" ? step.summary : null,
    state: step.status === "running" ? "running" : step.status === "error" ? "failed" : undefined,
  };
}

export function RunSteps({ steps }: { steps: readonly RunStep[] }) {
  const [all, setAll] = useState(false);
  if (!steps.length) return null;
  const earlier = all ? 0 : Math.max(0, steps.length - MOST_STEPS);
  const showAll = (
    <button type="button" onClick={() => setAll(true)}>
      {plural(earlier, "earlier step", "earlier steps")}
    </button>
  );
  return <Steps aria-label="Steps" className={PLAIN_LINKS} items={[...(earlier ? [{ text: showAll }] : []), ...steps.slice(earlier).map(stepLine)]} />;
}

/** "Worked for 4 minutes · in Otterflo cloud · $0.12 of $5": where it worked and what that cost, once it is known. `short` leaves out how long, where that stands beside its name. */
export function RunFacts({ run, view, me, short = false }: { run: Run; view: RunView | null; me: string; short?: boolean }) {
  const { workspace } = useActiveWorkspace();
  // Members see no runners: theirs is "a team server".
  const { runners } = useRunners(workspace.id, workspace.role);
  const place = livePlace(run, view?.place);
  const now = runNow(run, view);
  const facts = [
    !short && run.startedAt && run.finishedAt ? workedLine(run) : null,
    placeText(run, place, run.sandbox?.kind === "runner" ? (runnerOf(runners, run.sandbox.runnerId)?.name ?? null) : null),
    spentText(run, place, now, me),
  ].filter(Boolean);
  return facts.length ? <p className="text-[12px] leading-4 wrap-anywhere text-muted-foreground first-letter:uppercase">{facts.join(" · ")}</p> : null;
}

/** What the agent couldn't save, because somebody else had by then. */
export function NotSaved({ run, paths }: { run: Pick<Run, "agent">; paths: readonly string[] }) {
  if (!paths.length) return null;
  return (
    <TroubleLine icon={Alert02Icon}>
      {plural(paths.length, "file was", "files were")} saved by someone else meanwhile, so {agentDisplayName(run.agent)}'s version wasn't kept: {paths.map(baseName).join(", ")}
    </TroubleLine>
  );
}

/**
 * What the line of a run's end opens. `view` has its events where the page follows them; an older run's
 * are read now. `above` says why its agent stands over the description, if it does: what is told there
 * isn't told again.
 */
export function RunDetails({ run, view, me, above, own = null }: { run: Run; view: RunView | null; me: string; above: RunAbove | null; /** The file of the task this is on. */ own?: string | null }) {
  const read = useRunEvents(view ? null : run.id);
  const events = view ?? read;
  const now = runNow(run, events);
  const told = isTold(above);
  const said = told ? null : now.status === "failed" ? now.error : now.summary;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {said ? (
        <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
          <SummaryText text={said} />
        </p>
      ) : null}
      {now.status === "stopped" && !told ? <BudgetStopNotice runId={run.id} summary={now.summary} startedBy={run.startedBy.userId} viewerId={me} /> : null}
      {now.changedFiles.length && above !== "review" ? (
        <ChangedBox>
          <ChangedFiles runId={run.id} paths={now.changedFiles} own={own} />
        </ChangedBox>
      ) : null}
      <RunSteps steps={stepsOf(events)} />
      {told ? null : (
        <>
          {events.done.map((action) => (
            <DoneLine key={action.seq} action={action} canUndo={run.startedBy.userId === me} />
          ))}
          <NotSaved run={run} paths={now.conflicts} />
        </>
      )}
      {!told || above === "review" ? <TaskAgentsCard run={run} me={me} /> : null}
      <RunFacts run={run} view={events} me={me} />
    </div>
  );
}
