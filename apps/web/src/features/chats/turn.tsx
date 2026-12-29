import { Fragment, useId, type ReactNode } from "react";
import { Face } from "@otterflo/ui/components/face";
import { AgentReply } from "@otterflo/ui/components/first-light";
import { Steps, type Step } from "@otterflo/ui/components/steps";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { ArrowRight01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import { hiddenStepsLead } from "./hidden-text";
import type { RunState } from "./run-state";
import { useSharedChat } from "./shared-chat";
import { useSessionPanel } from "./session/session-context";
import { Checklist, NameText, StepName, stepOutcome, WorkRows } from "./work-line";
import { approvalStepParts, groupLabel, newestSteps, thoughtLabel, type TurnLine, type TurnStep } from "./work-lines";
import { SpokenAs } from "./working-word";

/*
 * One turn of an agent. Over what it wrote stands one quiet line: what it does right now while it
 * works, how long it worked once it ended. That line opens what it did, step by step, in place. In a
 * chat with other people the agent's face and name stand before it, as they do for anyone.
 */

export interface TurnPart {
  key: string;
  /** A person's message in the middle of the turn: as wide as the chat, not beside the agent's face. */
  wide?: boolean;
  node: ReactNode;
}

type Segment = { key: string; wide: TurnPart } | { key: string; parts: TurnPart[] };

/** What stands beside the agent's face, and between it the messages people sent while it worked. */
function segmentsOf(parts: readonly TurnPart[]): Segment[] {
  const segments: Segment[] = [{ key: "start", parts: [] }];
  for (const part of parts) {
    const last = segments[segments.length - 1]!;
    if (part.wide) segments.push({ key: part.key, wide: part });
    else if ("wide" in last) segments.push({ key: part.key, parts: [part] });
    else last.parts.push(part);
  }
  return segments;
}

// While the agent works its line stays in view as the chat scrolls, on ground of its own.
const STANDS = "sticky top-0 z-10 -my-1.5 bg-background py-1.5";

export function Turn({
  agent,
  label,
  about,
  head,
  live,
  parts,
}: {
  agent: { harness: string | null; name: string };
  /** The whole turn, for screen readers: "Otterflo for Alex". */
  label: string;
  /** Who asked, and whose computer it runs on: the tooltip of its name. */
  about?: string;
  /** Its line (`TurnHead`); null for a turn that never started. */
  head: ReactNode;
  live: boolean;
  parts: readonly TurnPart[];
}) {
  const { shared } = useSharedChat();
  if (!shared) {
    return (
      <AgentReply aria-label={label} className="group/turn">
        {head ? <div className={cn("flex min-w-0", live && STANDS)}>{head}</div> : null}
        {parts.map((part) => (
          <Fragment key={part.key}>{part.node}</Fragment>
        ))}
      </AgentReply>
    );
  }
  return (
    <AgentReply aria-label={label} className="group/turn">
      {segmentsOf(parts).map((segment, index) =>
        "wide" in segment ? (
          <Fragment key={segment.key}>{segment.wide.node}</Fragment>
        ) : (
          // After someone's message the agent's name comes again, once there is something to put under it.
          <div key={segment.key} className={cn("flex min-w-0 flex-col gap-0.5", index > 0 && "has-[>[data-turn-parts]:empty]:hidden")}>
            <div className={cn("flex min-w-0", index === 0 && live && STANDS)}>
              <div className="flex h-5 min-w-0 flex-1 gap-2.5">
                <Face agent={agent} aria-hidden />
                <div className="flex h-5 min-w-0 flex-1 items-center gap-2">
                  <span dir="auto" title={about} className="max-w-[60%] shrink-0 truncate text-sm font-medium text-foreground">
                    {agent.name}
                  </span>
                  {index === 0 ? head : null}
                </div>
              </div>
            </div>
            <div data-turn-parts="" className="flex min-w-0 flex-col gap-3 pl-[38px]">
              {segment.parts.map((part) => (
                <Fragment key={part.key}>{part.node}</Fragment>
              ))}
            </div>
          </div>
        ),
      )}
    </AgentReply>
  );
}

/**
 * The line over a turn: "Reading roadmap.md  42s ›", "Worked for 2 minutes ›". The whole line opens
 * and closes the steps. A file or task it names is a link of its own.
 */
export function TurnHead({
  line,
  time,
  hint,
  open = false,
  onToggle,
  controls,
}: {
  line: TurnLine;
  /** How long it has worked, while it does: "42s". */
  time?: string;
  /** When it was and what it cost: the tooltip. */
  hint?: string;
  open?: boolean;
  /** Without it there is nothing to open. */
  onToggle?: () => void;
  /** The id of what it opens. */
  controls?: string;
}) {
  const { shared } = useSharedChat();
  const id = useId();
  return (
    <div
      data-turn-head={line.state}
      title={onToggle ? undefined : hint}
      className={cn("relative flex max-w-full min-w-0 items-center gap-1.5 text-muted-foreground", shared ? "text-[12px]" : "text-[14px]", "leading-5", onToggle && "hover:text-foreground has-[button:focus-visible]:text-foreground")}
    >
      {line.state === "working" ? <WorkingDots label="" className={shared ? undefined : "mr-1"} /> : null}
      <span id={id} dir="auto" className={cn("min-w-0 truncate [&_a]:relative [&_a]:z-1", QUIET_LINKS)}>
        <SpokenAs spoken={line.spoken}>
          <NameText parts={line.parts} />
        </SpokenAs>
      </span>
      {time ? <span className={cn("shrink-0 tabular-nums", !shared && "text-[12px]")}>{time}</span> : null}
      {onToggle ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? controls : undefined}
          aria-labelledby={id}
          title={hint}
          onClick={onToggle}
          className="flex shrink-0 cursor-default items-center outline-none after:absolute after:-inset-x-1.5 after:-inset-y-1 pointer-coarse:after:-inset-y-3"
        >
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            strokeWidth={1.75}
            aria-hidden
            className={cn("transition-transform motion-reduce:transition-none", shared ? "size-3" : "size-3.5", open && "rotate-90")}
          />
        </button>
      ) : null}
    </div>
  );
}

/** One line of what it did, as the shared `Steps` draw it. */
function stepLine(step: TurnStep, run: RunState, viewerId: string): Step {
  switch (step.kind) {
    case "thought":
      return step.thought.hidden
        ? { icon: LockKeyIcon, text: thoughtLabel(step.thought), note: "Hidden" }
        : { text: thoughtLabel(step.thought), state: step.thought.done ? undefined : "running" };
    case "step": {
      const { text, tone } = stepOutcome(run, step.step, viewerId);
      const waits = step.step.status === "running" && text !== null;
      return {
        text: <StepName step={step.step} />,
        note: tone === "waiting" ? <span className="text-warning">{text}</span> : text,
        state: step.step.status === "error" ? "failed" : step.step.status === "running" && !waits ? "running" : undefined,
      };
    }
    case "group": {
      const failed = step.steps.filter((item) => item.status === "error").length;
      return {
        text: <NameText parts={groupLabel(step.steps)} />,
        note: failed ? `${failed} failed` : null,
        state: step.steps.some((item) => item.status === "running") ? "running" : failed === step.steps.length ? "failed" : undefined,
      };
    }
    case "hidden":
      // Where it worked, never what it did.
      return { icon: LockKeyIcon, text: step.place.kind === "unplaced" ? hiddenStepsLead(step.steps.length, step.place) : `${hiddenStepsLead(step.steps.length)} ${step.place.name}` };
    case "approval":
      return { text: <NameText parts={approvalStepParts(step.approval, run.decidedBy[step.approval.id], viewerId)} /> };
    case "routed":
      return { text: step.text };
  }
}

/** The files and tasks its lines name are links that look like it only under the pointer. */
const PLAIN_LINKS = "[&_[data-item-text]:not(:hover,:focus-visible)]:decoration-transparent";

/** Past this many, a turn opens on its newest steps: all of them stand beside the chat. */
const MOST_STEPS = 12;

/** What a turn's line opens: its checklist, what it did, and what it worked with. */
export function TurnWork({
  id,
  run,
  steps,
  viewerId,
  facts,
}: {
  id: string;
  run: RunState;
  steps: readonly TurnStep[];
  viewerId: string;
  /** Its model, where it ran, whose access it had, what it cost. */
  facts: readonly string[];
}) {
  const session = useSessionPanel();
  const { shared } = useSharedChat();
  const { shown, earlier } = newestSteps(steps, MOST_STEPS);
  const openAll = session ? () => session.open(run.runId) : undefined;
  return (
    <div id={id} data-turn-work="" className={cn("flex min-w-0 flex-col gap-3", shared && "pt-1")}>
      {run.plan?.length ? <Checklist entries={run.plan} /> : null}
      {steps.length === 0 ? null : openAll ? (
        <Steps
          aria-label="Steps"
          className={PLAIN_LINKS}
          items={[
            ...(earlier
              ? [
                  {
                    text: (
                      <button type="button" onClick={openAll}>
                        {earlier} earlier {earlier === 1 ? "step" : "steps"}
                      </button>
                    ),
                  },
                ]
              : []),
            ...shown.map((step) => stepLine(step, run, viewerId)),
          ]}
          more={
            <button type="button" onClick={openAll}>
              See every step
            </button>
          }
        />
      ) : (
        <WorkRows steps={steps} run={run} viewerId={viewerId} />
      )}
      {facts.length ? <p className="text-[12px] leading-4 text-muted-foreground">{facts.join(" · ")}</p> : null}
    </div>
  );
}
