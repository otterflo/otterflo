import {
  countedName,
  groupName,
  isPlanTool,
  lowerFirst,
  partsText,
  stepKind,
  stepName,
  type NamePart,
} from "@otterflo/agent-registry/step-names";
import { baseName, firstName } from "./format";
import { hiddenStepsLead, type HiddenPlace } from "./hidden-text";
import { isRunActive, isTerminalStatus, type RunBlock, type RunState, type StepView, type ThoughtBlock } from "./run-state";
import type { RunMessageBlock } from "./run-messages";
import type { Approval, PersonRef, PlanEntry, Run } from "./run-types";
import { workingText } from "./working-words";
import { isMacRun, macPlanText } from "@/features/runners/macs";
import { planName } from "@/features/run-locations/words";
import type { DoneAction } from "@/features/runs/done-actions";
import { routedLine } from "@/lib/effort";

/*
 * One work line between the agent's messages (the approved chat flow): every step, thought and
 * answered approval between two of its messages folds into one line. While the agent works, the
 * line says what it does now and counts its steps ("Reading page 4 of 10 · 9 steps"); once it
 * writes, the line closes into one sentence of what it did ("Opened MKT-1, read 2 files and
 * searched the web 3 times"), which opens on every step. Repeats are grouped ("Read 2 files"),
 * and the groups open too. A card waiting for an answer stands on its own below the line, and
 * folds into it as a step once answered. Plain data from the run's state, so the folding is
 * tested without a browser; ./work-line.tsx draws it. Hidden steps (a shared chat's) say where
 * they worked, never what they did.
 */

export type { NamePart } from "@otterflo/agent-registry/step-names";

export type WorkItem =
  | { kind: "thought"; key: string; thought: ThoughtBlock }
  /** `children`: the calls a script made, folded under it (`parentStepId`). */
  | { kind: "step"; key: string; step: StepView; children?: StepView[] }
  /** Two or more steps of one kind in a row: "Read 2 files". */
  | { kind: "group"; key: string; steps: StepView[] }
  /** Hidden steps in a row that used the same place: "2 steps in Customer data". */
  | { kind: "hidden"; key: string; steps: StepView[]; place: HiddenPlace }
  /** An approval that was answered (or ran out): it folds in as a step. */
  | { kind: "approval"; key: string; approval: Approval };

export interface WorkLine {
  key: string;
  items: WorkItem[];
  /** The agent is still at it: the run's last stretch, while the run goes. */
  live: boolean;
  /** Its tool steps (plan steps aren't rows). */
  stepCount: number;
  /** The card below it that the run waits on, if any. */
  waitingOn: Approval | null;
}

/** What a run draws, in order: work lines, the agent's messages, and cards that stand alone. */
export type RunPiece =
  | { kind: "work"; key: string; line: WorkLine }
  | { kind: "text"; key: string; block: Extract<RunBlock, { kind: "text" }> }
  /** A card that waits for an answer, or one hidden from the reader: it stands on its own. */
  | { kind: "approval"; key: string; approvalId: string }
  /** Something the agent did on its own that can be undone (`action.done`): its own line below its work line, with Undo. */
  | { kind: "done"; key: string; action: DoneAction }
  /** A person's message sent while it worked, where the agent got it (`message.delivered`). */
  | { kind: "message"; key: string; block: RunMessageBlock }
  /** An Auto run moved to another model (`model.routed`): a quiet line before the work it does there. */
  | { kind: "routed"; key: string; text: string };

type Entry =
  | { kind: "thought"; thought: ThoughtBlock }
  | { kind: "step"; step: StepView; children?: StepView[] }
  | { kind: "approval"; approval: Approval };

/** A plan step (TodoWrite, update_plan) has no row: it moves the plan line. */
const isPlanStep = (step: StepView) => step.hidden === undefined && isPlanTool(step.tool);

/** A card the run waits on: pending, and not a write that waits past its call's hold. */
const holdsRun = (approval: Approval) => approval.status === "pending" && !approval.plugin?.waiting;

/**
 * The run as pieces: a work line for each stretch of work between the agent's messages, the
 * messages, and cards that stand alone below their line. The last line is live while the run goes;
 * a run that goes and has shown nothing yet gets one empty live line (its otter word, "Paddling").
 */
export function runPieces(state: RunState): RunPiece[] {
  const pieces: RunPiece[] = [];
  let entries: Entry[] = [];
  let standing: Approval[] = [];
  let done: Array<Extract<RunBlock, { kind: "done" }>> = [];
  let key: string | null = null;
  const heldStep = new Map(Object.entries(state.stepApproval).map(([stepId, approvalId]) => [approvalId, stepId]));
  // A script's calls fold under the script's step, when the run has it (`parentStepId`).
  const children = childSteps(state);

  const flush = (live: boolean) => {
    if (entries.length || live) {
      const lineKey = key ?? "work-live";
      pieces.push({ kind: "work", key: lineKey, line: lineOf(lineKey, entries, live, standing, state) });
    }
    for (const approval of standing) pieces.push({ kind: "approval", key: `approval-${approval.id}`, approvalId: approval.id });
    for (const block of done) pieces.push({ kind: "done", key: block.key, action: block.action });
    entries = [];
    standing = [];
    done = [];
    key = null;
  };

  for (const block of state.blocks) {
    if (block.kind === "text") {
      // The agent wrote: the line before closes. Blank text writes nothing.
      if (!block.hidden && !block.text.trim()) continue;
      flush(false);
      pieces.push({ kind: "text", key: block.key, block });
      continue;
    }
    // A lead's message to an agent it started shows in that agent's session, not in a chat's lines.
    if (block.kind === "follow_up") continue;
    // A person's message sent while it worked closes the line before, as the agent's own words do.
    if (block.kind === "message") {
      flush(false);
      pieces.push({ kind: "message", key: block.key, block });
      continue;
    }
    // An Auto run's model changed: the line before closes, and the next work is on the new model.
    if (block.kind === "routed") {
      if (state.run?.auto !== true) continue;
      flush(false);
      pieces.push({ kind: "routed", key: block.key, text: routedLine(block.routed) });
      continue;
    }
    // What it did on its own stands below the line it did it in, never folded into it.
    if (block.kind === "done") {
      done.push(block);
      continue;
    }
    key ??= `work-${block.key}`;
    if (block.kind === "thought") {
      entries.push({ kind: "thought", thought: block });
    } else if (block.kind === "steps") {
      for (const step of block.steps) {
        if (isPlanStep(step) || (step.parentStepId && step.hidden === undefined && children.parents.has(step.parentStepId))) continue;
        const own = children.of.get(step.stepId);
        entries.push(own?.length ? { kind: "step", step, children: own } : { kind: "step", step });
      }
    } else {
      const approval = state.approvals[block.approvalId];
      if (!approval) continue;
      // While it waits, and always when it is hidden from the reader, a card stands on its own.
      if (approval.hidden || approval.status === "pending") {
        standing.push(approval);
        continue;
      }
      // Answered, it folds in as a step, just before the step it held.
      const held = heldStep.get(approval.id);
      const at = held ? entries.findIndex((entry) => entry.kind === "step" && entry.step.stepId === held) : -1;
      if (at === -1) entries.push({ kind: "approval", approval });
      else entries.splice(at, 0, { kind: "approval", approval });
    }
  }
  const going = isRunActive(state) && state.status !== "queued";
  flush(going && (entries.length > 0 || standing.length > 0 || pieces.every((piece) => piece.kind === "routed")));
  return pieces;
}

/**
 * The steps a script ran, by the script's step id, and the ids of the run's steps that have some.
 * Only a visible call folds, and only under a visible script: a hidden script names only its place,
 * so the calls the reader may see stand as steps of their own, and a hidden call stands as its own
 * hidden step.
 */
export function childSteps(state: Pick<RunState, "blocks">): { of: Map<string, StepView[]>; parents: Set<string> } {
  const visible = new Set<string>();
  for (const block of state.blocks) if (block.kind === "steps") for (const step of block.steps) if (step.hidden === undefined) visible.add(step.stepId);
  const of = new Map<string, StepView[]>();
  for (const block of state.blocks) {
    if (block.kind !== "steps") continue;
    for (const step of block.steps) {
      if (!step.parentStepId || !visible.has(step.parentStepId) || step.hidden !== undefined || isPlanStep(step)) continue;
      of.set(step.parentStepId, [...(of.get(step.parentStepId) ?? []), step]);
    }
  }
  return { of, parents: new Set(of.keys()) };
}

function lineOf(key: string, entries: Entry[], live: boolean, standing: Approval[], state: RunState): WorkLine {
  const waitingFor = (step: StepView) => {
    const approvalId = state.stepApproval[step.stepId];
    return step.status === "running" && Boolean(approvalId) && state.approvals[approvalId!]?.status === "pending";
  };
  const items: WorkItem[] = [];
  for (const entry of entries) {
    const last = items[items.length - 1];
    if (entry.kind === "thought") {
      items.push({ kind: "thought", key: entry.thought.key, thought: entry.thought });
      continue;
    }
    if (entry.kind === "approval") {
      items.push({ kind: "approval", key: `approval-${entry.approval.id}`, approval: entry.approval });
      continue;
    }
    const step = entry.step;
    if (step.hidden !== undefined) {
      const place: HiddenPlace = { name: step.hidden, kind: step.hiddenKind ?? "folder" };
      const lastStep = last?.kind === "hidden" ? last.steps[last.steps.length - 1] : undefined;
      if (
        last?.kind === "hidden" &&
        lastStep &&
        !waitingFor(step) &&
        !waitingFor(lastStep) &&
        lastStep.status === step.status &&
        last.place.name === place.name &&
        last.place.kind === place.kind
      ) {
        last.steps.push(step);
      } else {
        items.push({ kind: "hidden", key: step.stepId, steps: [step], place });
      }
      continue;
    }
    // Steps of one kind in a row group; a step waiting for an answer, or with calls under it, stays a row of its own.
    const lastVisible = last?.kind === "step" && !last.children ? last.step : last?.kind === "group" ? last.steps[last.steps.length - 1] : undefined;
    if (entry.children) {
      items.push({ kind: "step", key: step.stepId, step, children: entry.children });
      continue;
    }
    if (lastVisible && !waitingFor(step) && !waitingFor(lastVisible) && stepKind(lastVisible.tool) === stepKind(step.tool)) {
      if (last!.kind === "group") last!.steps.push(step);
      else items[items.length - 1] = { kind: "group", key: `group-${lastVisible.stepId}`, steps: [lastVisible, step] };
      continue;
    }
    items.push({ kind: "step", key: step.stepId, step });
  }
  return {
    key,
    items,
    live,
    stepCount: entries.reduce((count, entry) => count + (entry.kind === "step" ? 1 + (entry.children?.length ?? 0) : 0), 0),
    waitingOn: live ? (standing.find(holdsRun) ?? null) : null,
  };
}

// Names ---------------------------------------------------------------------------------------

/** A step's name: live while it runs ("Reading brand.md"), done once it ended ("Read brand.md"). */
export function stepNameOf(step: StepView, tense: "live" | "done" = step.status === "running" ? "live" : "done"): NamePart[] {
  return stepName({ tool: step.tool, title: step.title, input: step.input, paths: step.paths, summary: step.summary, status: step.status, saved: step.saved ?? null }, tense);
}

/** The same, as text. A hidden step says where it worked: "A step in Customer data". */
export function stepTextOf(step: StepView, tense?: "live" | "done"): string {
  if (step.hiddenKind === "unplaced") return hiddenStepsLead(1, { kind: "unplaced" });
  if (step.hidden !== undefined) return step.hidden ? `${hiddenStepsLead(1)} ${step.hidden}` : hiddenStepsLead(1, { kind: "unplaced" });
  return partsText(stepNameOf(step, tense));
}

/** "Read 2 files", "Searched the web 3 times". */
export function groupNameOf(steps: readonly StepView[]): string {
  return groupName(steps.map((step) => ({ tool: step.tool, title: step.title, input: step.input, paths: step.paths, summary: step.summary })));
}

/** "4s", "1m 12s", "1h 5m". */
export function shortDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** "42 seconds", "1 minute", "1 hour 5 minutes": how long a run worked, in words. */
export function longDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const lead = hours === 1 ? "1 hour" : `${hours} hours`;
  if (!rest) return lead;
  return `${lead} ${rest === 1 ? "1 minute" : `${rest} minutes`}`;
}

/**
 * The one line a finished run folds into (First Light, "Finished work collapses into one line"):
 * "Worked for 42 seconds", or with another agent's name first, "Claude Code worked for 2 minutes".
 * "Worked" alone when its times aren't known.
 */
export function workedLine(facts: { agentName?: string | null; startedAt: string | null | undefined; finishedAt: string | null | undefined }): string {
  const start = facts.startedAt ? Date.parse(facts.startedAt) : Number.NaN;
  const end = facts.finishedAt ? Date.parse(facts.finishedAt) : Number.NaN;
  const time = Number.isFinite(start) && Number.isFinite(end) ? ` for ${longDuration(end - start)}` : "";
  return facts.agentName ? `${facts.agentName} worked${time}` : `Worked${time}`;
}

/** "Thinking" while it streams; "Thought for 4s" once done (from its events' times); "Thought" when they're too close to tell. */
export function thoughtLabel(thought: Pick<ThoughtBlock, "done" | "startedAt" | "endedAt">): string {
  if (!thought.done) return "Thinking";
  const ms = thought.startedAt !== null && thought.endedAt !== null ? thought.endedAt - thought.startedAt : 0;
  return ms >= 1000 ? `Thought for ${shortDuration(ms)}` : "Thought";
}

/** An answered approval as a step: "You allowed once: save social-video-inspiration.md". */
export function approvalStepParts(approval: Approval, by: PersonRef | null | undefined, viewerId: string): NamePart[] {
  const who = !by ? null : by.userId === viewerId ? "You" : firstName(by.name);
  const outcome =
    approval.status === "allowed"
      ? approval.decision === "always_allow"
        ? who
          ? `${who} always allowed`
          : "Always allowed"
        : who
          ? `${who} allowed once`
          : "Allowed once"
      : approval.status === "denied"
        ? who
          ? `${who} denied`
          : "Denied"
        : approval.status === "expired"
          ? "Nobody answered"
          : approval.plugin?.replacedBy
            ? "A newer one took its place"
            : "Not answered before the run ended";
  const reason = approval.status === "denied" && approval.message?.trim() ? ` (${approval.message.trim()})` : "";
  return [`${outcome}: `, ...titleParts(lowerFirst(approval.title.trim()), approvalPath(approval)), ...(reason ? [reason] : [])];
}

/** The workspace path a card is about (`input.path`), when it has one. */
export function approvalPath(approval: Pick<Approval, "input" | "tool">): string | null {
  const path = approval.input?.path;
  return typeof path === "string" && path.startsWith("/") ? path : null;
}

/** A title with the file it names as a part that opens it: "Save plan.md" → ["Save ", {plan.md}]. */
export function titleParts(title: string, path: string | null): NamePart[] {
  if (!path) return [title];
  const name = baseName(path);
  const at = title.lastIndexOf(name);
  if (at === -1) {
    // A title that names the whole path: the path's last part opens it.
    const whole = title.lastIndexOf(path);
    if (whole === -1) return [title];
    return [title.slice(0, whole), { text: name, path }, title.slice(whole + path.length)].filter((part) => part !== "");
  }
  return [title.slice(0, at), { text: name, path }, title.slice(at + name.length)].filter((part) => part !== "");
}

/** "Working in Customer data", for a hidden step at work: where, never what. */
function hiddenLive(step: StepView): string {
  if (step.hiddenKind === "unplaced" || !step.hidden) return "Working on a step Otterflo couldn't place";
  return `Working in ${step.hidden}`;
}

/** Every step of a line, in order, groups opened, a script's calls after it. */
function lineSteps(line: Pick<WorkLine, "items">): StepView[] {
  return line.items.flatMap((item) => (item.kind === "step" ? [item.step, ...(item.children ?? [])] : item.kind === "group" || item.kind === "hidden" ? item.steps : []));
}

/**
 * What a live line says now: "Waiting for you" while a card below it waits, "Thinking" while the
 * agent thinks, else the step it is on ("Reading brand.md"), or, when it started many of one kind
 * at once, which of them ("Reading page 4 of 10"). With no step on, the run's otter word
 * ("Paddling", ./working-words.ts), which screen readers hear as `spoken`: "Working".
 */
export function liveLabel(line: WorkLine, viewerId: string, runId?: string | null): { parts: NamePart[]; tone: "working" | "waiting"; spoken?: string } {
  if (line.waitingOn) {
    const mine = line.waitingOn.requestedFor.userId === viewerId;
    return { parts: [mine ? "Waiting for you" : `Waiting for ${firstName(line.waitingOn.requestedFor.name) || "an answer"}`], tone: "waiting" };
  }
  const last = line.items[line.items.length - 1];
  if (last?.kind === "thought" && !last.thought.done) return { parts: ["Thinking"], tone: "working" };
  const steps = lineSteps(line);
  const running = [...steps].reverse().find((step) => step.status === "running");
  if (!running) {
    const word = workingText(runId);
    return { parts: [word.text], tone: "working", spoken: word.spoken };
  }
  if (running.hidden !== undefined) return { parts: [hiddenLive(running)], tone: "working" };
  // The stretch of steps of its kind it is in: several started at once count ("4 of 10").
  const kind = stepKind(running.tool);
  let start = steps.indexOf(running);
  let end = start;
  while (start > 0 && steps[start - 1]!.hidden === undefined && stepKind(steps[start - 1]!.tool) === kind) start--;
  while (end < steps.length - 1 && steps[end + 1]!.hidden === undefined && stepKind(steps[end + 1]!.tool) === kind) end++;
  const stretch = steps.slice(start, end + 1);
  const runningCount = stretch.filter((step) => step.status === "running").length;
  if (stretch.length > 1 && runningCount > 1) {
    const counted = countedName(running.tool, stretch.length - runningCount + 1, stretch.length);
    if (counted) return { parts: [counted], tone: "working" };
  }
  return { parts: stepNameOf(running, "live"), tone: "working" };
}

/** The clauses of a sentence, joined: "A, b, c and d". The first keeps its capital. */
function sentenceOf(clauses: NamePart[][]): NamePart[] {
  const out: NamePart[] = [];
  clauses.forEach((clause, index) => {
    if (index > 0) out.push(index === clauses.length - 1 ? " and " : ", ");
    const [first, ...rest] = clause;
    out.push(index > 0 && typeof first === "string" ? lowerFirst(first) : first!, ...rest);
  });
  return out;
}

/** At most this many clauses in a folded line; the rest say how many more steps. */
const MAX_CLAUSES = 6;

/** Kinds that only look around: the first a long sentence leaves out, so what it did stays in. */
const LOOKING = new Set(["search_workspace", "know", "list", "list_tasks", "versions", "design_look", "sources", "source", "apps", "routines", "instructions", "comments", "list_prs"]);

/** A name without its note at the end ("Saved plan.md (version 4)" → "Saved plan.md"): a sentence of many keeps to the point. */
function withoutNote(parts: NamePart[]): NamePart[] {
  const last = parts[parts.length - 1];
  if (parts.length < 2 || typeof last !== "string" || !/^\s+\([^)]*\)$/.test(last)) return parts;
  return parts.slice(0, -1);
}

/**
 * A closed line in one sentence: what it did, kind by kind in the order it first did each ("Opened
 * MKT-1, read 2 files, searched the web 3 times and saved plan.md"). Hidden steps name their place
 * only ("2 steps in Customer data"); steps that failed or were denied are counted, not named.
 */
export function lineSummary(line: Pick<WorkLine, "items">, viewerId: string, decidedBy: Readonly<Record<string, PersonRef | null>> = {}): NamePart[] {
  const kinds = new Map<string, StepView[]>();
  const hidden = new Map<string, { place: HiddenPlace; count: number }>();
  let failed = 0;
  let denied = 0;
  for (const step of lineSteps(line)) {
    if (step.hidden !== undefined) {
      const place: HiddenPlace = { name: step.hidden, kind: step.hiddenKind ?? "folder" };
      const id = `hidden:${place.kind}:${place.name}`;
      const known = hidden.get(id);
      if (known) known.count++;
      else hidden.set(id, { place, count: 1 });
      kinds.set(id, []);
      continue;
    }
    if (step.status === "error") failed++;
    else if (step.status === "denied") denied++;
    if (step.status !== "ok" && step.status !== "running") continue;
    const kind = stepKind(step.tool);
    kinds.set(kind, [...(kinds.get(kind) ?? []), step]);
  }
  let clauses: Array<{ parts: NamePart[]; count: number; looking: boolean }> = [];
  for (const [kind, steps] of kinds) {
    const place = hidden.get(kind);
    if (place) {
      const lead = hiddenStepsLead(place.count, place.place);
      clauses.push({ parts: [place.place.kind === "unplaced" ? lead : `${lead} ${place.place.name}`], count: place.count, looking: false });
      continue;
    }
    if (!steps.length) continue;
    clauses.push({ parts: steps.length === 1 ? stepNameOf(steps[0]!, "done") : [groupNameOf(steps)], count: steps.length, looking: LOOKING.has(kind) });
  }
  if (clauses.length > 1) clauses = clauses.map((clause) => ({ ...clause, parts: withoutNote(clause.parts) }));
  // Too many to say: what it only looked around at goes first (the steps still list it), what it did stays.
  let over = clauses.length - MAX_CLAUSES;
  clauses = clauses.filter((clause) => {
    if (over <= 0 || !clause.looking) return true;
    over--;
    return false;
  });
  if (failed) clauses.push({ parts: [`${failed} ${failed === 1 ? "step" : "steps"} failed`], count: failed, looking: false });
  if (denied) clauses.push({ parts: [`${denied} ${denied === 1 ? "step was" : "steps were"} denied`], count: denied, looking: false });
  if (!clauses.length) {
    // Only thinking, or only an answer to a card.
    const thought = line.items.find((item) => item.kind === "thought");
    if (thought?.kind === "thought") return [thoughtLabel(thought.thought)];
    const approval = line.items.find((item) => item.kind === "approval");
    if (approval?.kind === "approval") return approvalStepParts(approval.approval, decidedBy[approval.approval.id], viewerId);
    return ["Worked"];
  }
  if (clauses.length > MAX_CLAUSES) {
    const kept = clauses.slice(0, MAX_CLAUSES - 1);
    const more = clauses.slice(MAX_CLAUSES - 1).reduce((sum, clause) => sum + clause.count, 0);
    return sentenceOf([...kept.map((clause) => clause.parts), [`${more} more ${more === 1 ? "step" : "steps"}`]]);
  }
  return sentenceOf(clauses.map((clause) => clause.parts));
}

/** A group's name: what its steps did together, or which one it is on while they run. */
export function groupLabel(steps: readonly StepView[]): NamePart[] {
  const running = steps.filter((step) => step.status === "running");
  if (!running.length) return [groupNameOf(steps)];
  if (running.length > 1) {
    const counted = countedName(running[0]!.tool, steps.length - running.length + 1, steps.length);
    if (counted) return [counted];
  }
  return stepNameOf(running[running.length - 1]!, "live");
}

// The line over a turn -------------------------------------------------------------------------

/** What the line over an agent's turn says: what it does right now, whom it waits for, or how long it worked. */
export interface TurnLine {
  state: "working" | "waiting" | "done";
  parts: NamePart[];
  /** What screen readers hear instead of an otter word. */
  spoken?: string;
}

/**
 * The one line over a turn. While the agent works it is the step it is on ("Reading roadmap.md"),
 * "Writing" while its answer comes in, else the run's otter word; "Waiting for Riley" while a card
 * waits; "Worked for 2 minutes" once it ended. Null for a run that never started: there is no work to
 * tell of, and its own words say what it waits for.
 */
export function turnLine(state: RunState, pieces: readonly RunPiece[], viewerId: string, agentName?: string | null): TurnLine | null {
  if (isRunActive(state)) {
    if (state.status === "queued") return null;
    const live = pieces.findLast((piece) => piece.kind === "work" && piece.line.live);
    if (live?.kind === "work") {
      const label = liveLabel(live.line, viewerId, state.runId);
      return { state: label.tone, parts: label.parts, spoken: label.spoken };
    }
    const last = state.blocks[state.blocks.length - 1];
    if (last?.kind === "text" && !last.completed && !last.hidden) return { state: "working", parts: ["Writing"] };
    const word = workingText(state.runId);
    return { state: "working", parts: [word.text], spoken: word.spoken };
  }
  // Known from the run itself too, for one whose events haven't come or can't be read.
  const over = state.ended || isTerminalStatus(state.status);
  // Its own turn is over, and it goes on once the agents it started are done.
  if (state.status === "waiting_helpers" && !over) return { state: "waiting", parts: ["Waiting for its subagents"] };
  const startedAt = state.run?.startedAt;
  if (!startedAt || !over) return null;
  return { state: "done", parts: [workedLine({ agentName, startedAt, finishedAt: state.run?.finishedAt })] };
}

/** One line of what a turn did: an item of its work lines, or a change of model on the way. */
export type TurnStep = WorkItem | { kind: "routed"; key: string; text: string };

/** Everything a turn did, in order, whatever it wrote in between. */
export function turnSteps(pieces: readonly RunPiece[]): TurnStep[] {
  return pieces.flatMap((piece): TurnStep[] => (piece.kind === "work" ? piece.line.items : piece.kind === "routed" ? [{ kind: "routed", key: piece.key, text: piece.text }] : []));
}

const stepsIn = (step: TurnStep) => (step.kind === "step" ? 1 + (step.children?.length ?? 0) : step.kind === "group" || step.kind === "hidden" ? step.steps.length : 0);

/** The newest `most` lines of a turn, and how many steps came before them. */
export function newestSteps(steps: readonly TurnStep[], most: number): { shown: readonly TurnStep[]; earlier: number } {
  if (steps.length <= most) return { shown: steps, earlier: 0 };
  const shown = steps.slice(-most);
  return { shown, earlier: steps.slice(0, -most).reduce((count, step) => count + stepsIn(step), 0) };
}

// The run's status line -----------------------------------------------------------------------

export interface RunStatusFacts {
  /** The run, whose otter word says it works ("Paddling for 42s"). */
  runId?: string | null;
  /** The run may still act (queued, running, waiting). */
  active: boolean;
  /** When it started (or was created), and when it ended, as ISO 8601. */
  startedAt: string | null | undefined;
  finishedAt: string | null | undefined;
  now: number;
  /** What it cost so far, in cents; null when its model has no price. */
  costCents: number | null | undefined;
  /** A run on the person's own plan: the words said instead of a cost ("Your Claude plan"). */
  planText: string | null;
  /** The card it waits on, while it does: "Waiting for you · Save plan.md". */
  waiting?: { mine: boolean; who: string; title: string } | null;
}

/**
 * Who pays, in words, when it isn't the workspace's money: the person's own plan ("Your Claude
 * plan"), on their Mac or at a place billed to their plan (the run-locations billing words).
 */
export function planText(run: Pick<Run, "sandbox" | "agent" | "location">): string | null {
  if (isMacRun(run)) return macPlanText(run);
  if (run.location?.billing.model === "plan") return run.sandbox?.plan?.trim() || planName(run.agent.harness);
  return null;
}

/** "$0.04", "under $0.01"; nothing for a run that cost nothing or has no price. */
export function costText(cents: number | null | undefined): string | null {
  if (typeof cents !== "number" || !Number.isFinite(cents) || cents <= 0) return null;
  return cents < 1 ? "under $0.01" : `$${(cents / 100).toFixed(2)}`;
}

/**
 * The run header's status: "Paddling for 42s · $0.04" while it goes (the run's otter word, which
 * screen readers hear as `spoken`: "Working for 42s · $0.04"), "Worked for 1m 12s · $0.06" once it
 * ended, "Your Claude plan" instead of a cost on the person's own plan, and "Waiting for you · Save
 * plan.md" while a card waits. The work line says the step, so this never does.
 */
export function runStatusLine(facts: RunStatusFacts): { text: string; tone: "working" | "waiting" | "ended"; spoken?: string } {
  if (facts.active && facts.waiting) {
    const lead = facts.waiting.mine ? "Waiting for you" : `Waiting for ${facts.waiting.who}`;
    return { text: facts.waiting.title ? `${lead} · ${facts.waiting.title}` : lead, tone: "waiting" };
  }
  const start = facts.startedAt ? Date.parse(facts.startedAt) : Number.NaN;
  const end = facts.active ? facts.now : facts.finishedAt ? Date.parse(facts.finishedAt) : Number.NaN;
  const ms = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null;
  const time = ms === null ? "" : ` for ${shortDuration(ms)}`;
  const pays = facts.planText ?? costText(facts.costCents);
  const rest = pays ? `${time} · ${pays}` : time;
  if (!facts.active) return { text: `Worked${rest}`, tone: "ended" };
  const word = workingText(facts.runId, rest);
  return { text: word.text, tone: "working", spoken: word.spoken };
}

// The plan ------------------------------------------------------------------------------------

export interface PlanSummary {
  done: number;
  total: number;
  /** The item in progress, "All done" when every item is, else null. */
  current: string | null;
}

/** "2 of 4 · Read the brand voice": how far along the plan is, and what the agent is on. */
export function planSummary(entries: readonly PlanEntry[]): PlanSummary {
  const done = entries.filter((entry) => entry.status === "completed").length;
  const now = entries.find((entry) => entry.status === "in_progress");
  return { done, total: entries.length, current: now?.content ?? (entries.length && done === entries.length ? "All done" : null) };
}
