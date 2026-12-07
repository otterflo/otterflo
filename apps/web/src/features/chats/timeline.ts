import type { Chat, Message } from "@/lib/api/types";
import { isReportMessage } from "@/features/swarms/reports";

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
    }
  /** An agent's message with no run, from an older server. */
  | { kind: "agent"; key: string; message: Message };

export function chatTimeline(messages: readonly Message[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const runs = new Map<string, Extract<TimelineItem, { kind: "run" }>>();
  for (const message of messages) {
    if (message.role === "user") {
      items.push({ kind: "user", key: message.id, message });
      if (message.runId && !runs.has(message.runId)) {
        const run = { kind: "run" as const, key: `run-${message.runId}`, runId: message.runId, startedBy: message, replies: [], reports: [] };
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
      run = { kind: "run", key: `run-${message.runId}`, runId: message.runId, startedBy: null, replies: [], reports: [] };
      runs.set(message.runId, run);
      items.push(run);
    }
    if (isReportMessage(message)) run.reports.push(message);
    else run.replies.push(message);
  }
  return items;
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
