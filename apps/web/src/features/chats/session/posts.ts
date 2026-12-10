import type { Message } from "@/lib/api/types";
import { duration, firstName } from "../format";
import { hiddenNames } from "../hidden-text";
import type { RunState, StepView } from "../run-state";
import type { Approval, Run } from "../run-types";
import { stepTextOf, thoughtLabel } from "../work-lines";
import { routedLine } from "@/lib/effort";
import { followUpAuthor } from "@/features/swarms/follow-ups";

/*
 * Posts and the session (contracts/agent-runs.md, "Posts and the session"; W47). In a run with
 * posts the chat shows people's messages and the agents' posts; everything else the run did is
 * its session, which opens on purpose in the right panel. Plain functions over the run's state,
 * so the conversation and the session panel agree.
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

/** What a step does, for the folded bar's counts and the session's icons. */
export type StepKind = "read" | "query" | "edit" | "search" | "post" | "command" | "web" | "other";

const KINDS: Record<string, StepKind> = {
  read_file: "read",
  list_files: "read",
  list_versions: "read",
  list_tasks: "read",
  get_task: "read",
  next_task: "read",
  read: "read",
  view: "read",
  ls: "read",
  glob: "search",
  skill: "read",
  list_sources: "read",
  describe_source: "read",
  // contracts/workspace-map.md: the layout of the folders, and one folder in full.
  workspace_map: "read",
  describe_folder: "read",
  // contracts/documents.md: reading an office file or a PDF, and saving one.
  read_document: "read",
  convert_document: "edit",
  query_source: "query",
  write_file: "edit",
  restore_version: "edit",
  create_task: "edit",
  update_task: "edit",
  edit: "edit",
  multiedit: "edit",
  write: "edit",
  patch: "edit",
  apply_patch: "edit",
  notebookedit: "edit",
  search_files: "search",
  search: "search",
  grep_files: "search",
  grep: "search",
  post_message: "post",
  shell: "command",
  bash: "command",
  webfetch: "web",
  websearch: "web",
  // contracts/web-tools.md: Otterflo's own web_search and web_fetch, through the web service.
  web_search: "web",
  web_fetch: "web",
  // contracts/secrets.md: a chat run's card "Use STRIPE_SECRET_KEY in this chat?", before the agent
  // starts. Its title is already plain; it counts as nothing in the folded bar.
  use_secret: "other",
};

export function stepKind(step: Pick<StepView, "tool">): StepKind {
  return KINDS[step.tool.name.toLowerCase()] ?? "other";
}

export interface StepCount {
  kind: Exclude<StepKind, "post" | "other">;
  count: number;
  /** "3 reads". */
  label: string;
}

const COUNT_WORDS: Record<StepCount["kind"], [string, string]> = {
  read: ["read", "reads"],
  query: ["query", "queries"],
  edit: ["edit", "edits"],
  search: ["search", "searches"],
  command: ["command", "commands"],
  web: ["web fetch", "web fetches"],
};

/** The folded bar's counts (W47): reads, queries, edits, searches, then commands and web, leaving out none-s. Hidden steps aren't counted by kind. */
export function stepCounts(steps: readonly StepView[]): StepCount[] {
  const counts = new Map<StepCount["kind"], number>();
  for (const step of steps) {
    if (step.hidden !== undefined) continue;
    const kind = stepKind(step);
    if (kind === "post" || kind === "other") continue;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return (Object.keys(COUNT_WORDS) as Array<StepCount["kind"]>)
    .filter((kind) => counts.has(kind))
    .map((kind) => {
      const count = counts.get(kind)!;
      return { kind, count, label: `${count} ${COUNT_WORDS[kind][count === 1 ? 0 : 1]}` };
    });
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

/** The approval waiting for someone, newest first. */
function pendingApproval(state: RunState): Approval | null {
  const pending = Object.values(state.approvals).filter((approval) => approval.status === "pending");
  return pending[pending.length - 1] ?? null;
}

/**
 * The live line under the conversation while a run works (W47's "Otterflo is working: reading
 * plan.md · 4 steps"), or null once it ended. It never says what a hidden step did.
 */
export function statusLine(state: RunState, agentName: string, viewerId: string): string | null {
  if (state.ended || state.status === null || !["queued", "running", "waiting_approval"].includes(state.status)) return null;
  if (state.status === "queued") return `Queued, waiting for ${agentName} to start`;
  const waiting = pendingApproval(state);
  if (waiting) {
    const who = waiting.requestedFor.userId === viewerId ? "your" : `${firstName(waiting.requestedFor.name) || "their"}'s`;
    return `${agentName} is waiting for ${who} approval`;
  }
  const steps = runSteps(state);
  const running = [...steps].reverse().find((step) => step.status === "running");
  const doing = running ? (running.hidden !== undefined ? `working in ${running.hidden}` : stepVerb(running)) : null;
  const count = steps.length ? ` · ${steps.length} ${steps.length === 1 ? "step" : "steps"}` : "";
  return `${agentName} is working${doing ? `: ${doing}` : ""}${count}`;
}

/**
 * How the live line looks: `queued` (a flat, gray sea), `working` (the moving sea, blue words)
 * or `waiting` for someone's approval (it keeps its sea; the words turn amber). Null once it ended.
 */
export function statusTone(state: RunState): "queued" | "working" | "waiting" | null {
  if (state.ended || state.status === null || !["queued", "running", "waiting_approval"].includes(state.status)) return null;
  if (state.status === "queued") return "queued";
  return pendingApproval(state) ? "waiting" : "working";
}

/** What a running step does, as the run view names it, lower-cased at its start: "reading plan.md". */
function stepVerb(step: StepView): string {
  if (stepKind(step) === "post") return "posting";
  const name = stepTextOf(step, "live");
  return name ? name[0]!.toLowerCase() + name.slice(1) : "working";
}

/**
 * The short line a run that failed or was stopped without posting gets in the conversation
 * ("Codex stopped: budget spent"), not a post. Null for a run that posted, or that didn't end so.
 */
export function endLine(state: RunState, agentName: string, posted: boolean, viewerId: string): string | null {
  if (posted || !state.ended) return null;
  if (state.status === "stopped") {
    const summary = state.endHidden ? null : state.summary?.replace(/^Stopped[:.]?\s*/i, "").trim();
    if (state.stoppedBy) return `${agentName} stopped by ${state.stoppedBy.userId === viewerId ? "you" : firstName(state.stoppedBy.name)}`;
    return summary ? `${agentName} stopped: ${lowerFirst(summary.replace(/\.$/, ""))}` : `${agentName} stopped`;
  }
  if (state.status === "failed") {
    const error = state.endHidden ? null : state.error?.trim();
    return error ? `${agentName} failed: ${lowerFirst(error.replace(/\.$/, ""))}` : `${agentName} failed`;
  }
  if (state.status === "finished") return `${agentName} finished without posting`;
  return null;
}

const lowerFirst = (text: string) => (text && /^[A-Z][a-z]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

/**
 * Whether the chat's messages may have a new post: a post_message step finished (its post is
 * stored before the step's end), or a step hidden from this reader did (it might have been one).
 */
export function postMayHaveLanded(before: RunState, after: RunState): boolean {
  if (after.lastSeq <= before.lastSeq) return false;
  const was = new Map(runSteps(before).map((step) => [step.stepId, step.status]));
  return runSteps(after).some(
    (step) => step.status !== "running" && was.get(step.stepId) !== step.status && (step.hidden !== undefined || stepKind(step) === "post"),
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
