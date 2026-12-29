import type { Chat, Message } from "@/lib/api/types";
import { dayTitle } from "@/lib/time";
import { isReportMessage } from "@/features/swarms/reports";
import { isWaitingMessage } from "./run-messages";

/*
 * A chat's history as the panel draws it: each person's message, followed by the run it started.
 * An agent's saved messages belong to their run; the run's events draw them (with steps and
 * approvals), and the saved text stands in until those load or when they can't be read.
 */

export type TimelineItem =
  | { kind: "user"; key: string; message: Message }
  | {
      kind: "run";
      key: string;
      runId: string;
      /** The person's message that started it, when it is in this chat. */
      startedBy: Message | null;
      /** The agent's saved messages, oldest first. */
      replies: Message[];
      /** Reports of the agents it started (features/swarms/reports.ts), folded into its agents card. */
      reports: Message[];
      /**
       * People's messages it got while it worked (./run-messages.ts), oldest first: the run's events
       * draw each where the agent got it, and these stand in until they load.
       */
      sent: Message[];
    }
  /** An agent's message with no run, from an older server. */
  | { kind: "agent"; key: string; message: Message }
  /**
   * A line about something Otterflo or an agent saved while the chat went on: a memory
   * (contracts/memory.md, "The chat line") or a skill (contracts/skills.md, "In chats and tasks").
   * Never a message: not searched, never in an agent's history.
   */
  | { kind: "note"; key: string; note: TimelineNote };

/** A memory or skill line, as the timeline places it: by its run when it names one, else by time. */
export interface TimelineNote {
  key: string;
  at: string;
  runId: string | null;
}

export function chatTimeline(messages: readonly Message[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const runs = new Map<string, Extract<TimelineItem, { kind: "run" }>>();
  for (const message of messages) {
    if (message.role === "user") {
      // Sent while an agent worked: it waits at the bottom until the agent has it, then the run it
      // reached shows it where it came in. One that started a run (its sender's, after the one it
      // waited for) starts that run as any message does.
      if (isWaitingMessage(message)) continue;
      const reached = message.delivery && message.runId ? runs.get(message.runId) : undefined;
      if (reached) {
        reached.sent.push(message);
        continue;
      }
      items.push({ kind: "user", key: message.id, message });
      if (message.runId && !runs.has(message.runId)) {
        const run = { kind: "run" as const, key: `run-${message.runId}`, runId: message.runId, startedBy: message, replies: [], reports: [], sent: [] };
        runs.set(message.runId, run);
        items.push(run);
      }
      continue;
    }
    if (message.role !== "assistant") continue;
    if (!message.runId) {
      items.push({ kind: "agent", key: message.id, message });
      continue;
    }
    let run = runs.get(message.runId);
    if (!run) {
      run = { kind: "run", key: `run-${message.runId}`, runId: message.runId, startedBy: null, replies: [], reports: [], sent: [] };
      runs.set(message.runId, run);
      items.push(run);
    }
    if (isReportMessage(message)) run.reports.push(message);
    else run.replies.push(message);
  }
  return items;
}

/**
 * The reader's newest message when nobody has answered it, by its key: no agent took it, and nobody wrote
 * after it. Null for one an agent answers, and where somebody else had the last word.
 */
export function unansweredBy(items: readonly TimelineItem[], viewerId: string): string | null {
  const last = items.findLast((item) => item.kind !== "note");
  if (last?.kind !== "user" || last.message.runId) return null;
  const { userId, agent } = last.message.author;
  return userId === viewerId && !agent ? last.key : null;
}

/** The newest run in the chat, which Stop and the composer care about. */
export function latestRunId(messages: readonly Message[]): string | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const runId = messages[index]?.runId;
    if (runId) return runId;
  }
  return null;
}

/**
 * A chat's newest run, which Stop (⌘.), the approval keys and the queue follow: the last
 * message's, else the one the chat says is going (before its messages load).
 */
export function chatRunId(messages: readonly Message[] | undefined, chat: Pick<Chat, "activeRun"> | null | undefined): string | null {
  return latestRunId(messages ?? []) ?? chat?.activeRun?.id ?? null;
}

/** A title from the first message: its first line, cut at a word near 60 characters. */
export function titleFromMessage(content: string, max = 60): string {
  const line = content.trim().split(/\r?\n/)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** When a timeline item happened: its message's time, or its run's first message's. Null for a run with none here yet. */
export function itemAt(item: TimelineItem): string | null {
  switch (item.kind) {
    case "user":
    case "agent":
      return item.message.createdAt;
    case "run":
      return item.startedBy?.createdAt ?? item.replies[0]?.createdAt ?? null;
    case "note":
      return item.note.at;
  }
}

const itemTime = (item: TimelineItem): number => Date.parse(itemAt(item) ?? "");

/**
 * The day's name over the first of each day ("Friday", "Today"), by the key of what it stands over.
 * None while everything is from today. What comes later in the chat with an earlier date, or none, gets no line.
 */
export function dayLines(entries: readonly { key: string; at: string | null }[], now: Date): ReadonlyMap<string, string> {
  const lines = new Map<string, string>();
  let newest = -Infinity;
  let last = "";
  for (const { key, at } of entries) {
    const title = dayTitle(at, now);
    if (!title || title === last) continue;
    const day = new Date(at!).setHours(0, 0, 0, 0);
    if (day <= newest) continue;
    newest = day;
    last = title;
    lines.set(key, title);
  }
  return [...lines.values()].some((title) => title !== "Today") ? lines : new Map();
}

/**
 * The timeline with its memory and skill lines in place: a line from a run right after that run
 * (after the run's earlier lines), any other after the last item that came before it. Lines keep
 * their own order, oldest first.
 */
export function withNotes<N extends TimelineNote>(items: readonly TimelineItem[], notes: readonly N[]): TimelineItem[] {
  if (notes.length === 0) return [...items];
  const result: TimelineItem[] = [...items];
  const sorted = [...notes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const note of sorted) {
    const entry: TimelineItem = { kind: "note", key: `note-${note.key}`, note };
    let index = -1;
    if (note.runId) {
      const run = result.findIndex((item) => item.kind === "run" && item.runId === note.runId);
      if (run !== -1) {
        index = run;
        while (index + 1 < result.length && result[index + 1]!.kind === "note") index++;
      }
    }
    if (index === -1) {
      const at = Date.parse(note.at);
      for (let i = 0; i < result.length; i++) if (!(itemTime(result[i]!) > at)) index = i;
    }
    result.splice(index + 1, 0, entry);
  }
  return result;
}
