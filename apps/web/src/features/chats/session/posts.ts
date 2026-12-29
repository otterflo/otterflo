import type { Message } from "@/lib/api/types";
import { duration } from "../format";
import { hiddenNames } from "../hidden-text";
import type { RunState, StepView } from "../run-state";
import type { Run } from "../run-types";
import { stepTextOf, thoughtLabel } from "../work-lines";
import { routedLine } from "@/lib/effort";
import { followUpAuthor } from "@/features/swarms/follow-ups";

/*
 * Posts and the session (contracts/agent-runs.md, "Posts and the session"). In a run with
 * posts the chat shows people's messages and the agents' posts; everything else the run did is
 * its session: its steps, which open under its line and, all of them, beside the chat. Plain
 * functions over the run's state, so the conversation and the steps agree.
 */

/** The MCP tool an agent posts with. */
export const POST_TOOL = "post_message";

/** How an agent's message came to be: posted, a final answer posted for a run that posted nothing, or the old way. */
export type PostSource = "post" | "final_answer" | "legacy";

/** A run as the API sends it, with `posts` (the run talks in posts). */
type RunWithPosts = Run & { posts?: boolean };

/** Whether a run talks in posts: the run says so, or one of its messages is a post. */
export function isPostsRun(run: Run | null | undefined, replies: readonly Message[]): boolean {
  if ((run as RunWithPosts | null | undefined)?.posts === true) return true;
  return replies.some((reply) => reply.source === "post" || reply.source === "final_answer");
}

/** Every step of a run, in order. */
export function runSteps(state: Pick<RunState, "blocks">): StepView[] {
  return state.blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []));
}

/** "4 min · $0.62": how long the run took and what it cost, once it ended or while it runs. */
export function runCostLine(state: Pick<RunState, "run" | "usage" | "ended">, now: number = Date.now()): string {
  const parts: string[] = [];
  const started = state.run?.startedAt ? Date.parse(state.run.startedAt) : Number.NaN;
  const finished = state.run?.finishedAt ? Date.parse(state.run.finishedAt) : state.ended ? Number.NaN : now;
  if (Number.isFinite(started) && Number.isFinite(finished) && finished - started >= 1000) parts.push(duration(finished - started));
  const cost = (state.usage ?? state.run?.usage)?.costCents;
  if (typeof cost === "number" && cost > 0) parts.push(cost < 1 ? "under $0.01" : `$${(cost / 100).toFixed(2)}`);
  return parts.join(" · ");
}

const isPost = (step: Pick<StepView, "tool">) => step.tool.name.toLowerCase() === POST_TOOL;

/**
 * Whether the chat's messages may have a new post: a post_message step finished (its post is
 * stored before the step's end), or a step hidden from this reader did (it might have been one).
 */
export function postMayHaveLanded(before: RunState, after: RunState): boolean {
  if (after.lastSeq <= before.lastSeq) return false;
  const was = new Map(runSteps(before).map((step) => [step.stepId, step.status]));
  return runSteps(after).some(
    (step) => step.status !== "running" && was.get(step.stepId) !== step.status && (step.hidden !== undefined || isPost(step)),
  );
}

/**
 * The summary the session shows under the steps, or null: not when it is hidden from the reader,
 * and not when it only repeats the agent's last note above it, as an agent's summary is often its
 * final message (the chat's own run view leaves it out then too).
 */
export function sessionSummary(state: Pick<RunState, "blocks" | "summary" | "endHidden">): string | null {
  const summary = state.summary?.trim();
  if (state.endHidden || !summary) return null;
  for (let index = state.blocks.length - 1; index >= 0; index--) {
    const block = state.blocks[index]!;
    if (block.kind !== "text" || block.hidden || !block.text.trim()) continue;
    return block.text.trim() === summary ? null : state.summary;
  }
  return state.summary;
}

/** The session as plain text, for "Copy log": steps, notes, approvals and how it ended. */
export function sessionLog(state: RunState, agentName: string): string {
  const lines: string[] = [];
  const run = state.run;
  if (run) lines.push(`${agentName} for ${run.startedBy.name} · ${run.model.id} · ${run.status}`);
  for (const block of state.blocks) {
    if (block.kind === "text") {
      if (block.hidden) lines.push(`(hidden: used ${hiddenNames(block.hidden, block.hiddenDataSources, block.hiddenPlugins) || "a folder you can't open"})`);
      else if (block.text.trim()) lines.push(...block.text.trim().split("\n").map((line) => `> ${line}`));
    } else if (block.kind === "thought") {
      lines.push(block.hidden ? "- thinking (hidden)" : `- ${thoughtLabel(block).toLowerCase()}`);
    } else if (block.kind === "steps") {
      for (const step of block.steps) {
        if (step.hidden !== undefined) lines.push(`- hidden step (used ${step.hidden})`);
        else lines.push(`- [${step.status}] ${stepTextOf(step)}${step.summary ? ` — ${step.summary}` : ""}`);
      }
    } else if (block.kind === "follow_up") {
      lines.push(`${followUpAuthor(block.from)}${block.mode === "interrupt" ? " (cut in)" : ""}:`, ...block.text.trim().split("\n").map((line) => `> ${line}`));
    } else if (block.kind === "done") {
      lines.push(`- done: ${block.action.text}`);
    } else if (block.kind === "message") {
      lines.push(`${block.author?.name || "Someone"}:`, ...block.text.split("\n").map((line) => `> ${line}`));
    } else if (block.kind === "routed") {
      if (run?.auto) lines.push(`- ${routedLine(block.routed)}`);
    } else {
      const approval = state.approvals[block.approvalId];
      if (approval) {
        const shown = approval.hidden ? `hidden, used ${hiddenNames(approval.sources, approval.dataSources, approval.plugins) || "a folder you can't open"}` : approval.title;
        lines.push(`- approval for ${approval.requestedFor.name}: ${shown} (${approval.status})`);
      }
    }
  }
  if (state.error && !state.endHidden) lines.push(`Error: ${state.error}`);
  if (state.summary && !state.endHidden) lines.push(`Summary: ${state.summary}`);
  return lines.join("\n");
}
