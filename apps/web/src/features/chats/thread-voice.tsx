import { useEffect, useRef, useState } from "react";
import { agentDisplayName } from "@/lib/agents";
import type { Message } from "@/lib/api/types";
import { decisionSettled } from "@/features/swarms/decision-card";
import { plainText } from "./answer-text";
import { approvalLabel } from "./approval-text";
import { firstName } from "./format";
import { isRunActive, pendingApprovalFor, runEndParts, type RunState } from "./run-state";
import { whoWrote, type Newest } from "./scroll-place";
import { useRun } from "./use-runs";

/*
 * What a screen reader hears of the chat on screen, one thing at a time: that an agent works, once;
 * what waits for the person; what came, when it is whole and not word by word; and what went wrong.
 */

/** Longer answers are read as far as this; the rest is in the chat. */
const READ_OUT = 1_200;

export interface Heard {
  chatId: string | null;
  /** The newest run, whether it is at work, and what went wrong with it. */
  runId: string | null;
  agent: string;
  working: boolean;
  trouble: string | null;
  /** The card that waits for the person. */
  asks: { id: string; what: string } | null;
  newest: (Newest & { message: Message }) | null;
}

/** What to say now that the chat went from `before` to `now`; null when there is nothing new to hear. */
export function toSay(before: Heard | null, now: Heard): string | null {
  const same = before?.chatId === now.chatId ? before : null;
  if (now.asks && now.asks.id !== same?.asks?.id) return `${now.agent} is waiting for you: ${now.asks.what}`;
  if (same && whoWrote(same.newest, now.newest) === "other") return inWords(now.newest!.message);
  if (same && now.trouble && now.trouble !== same.trouble) return now.trouble;
  if (now.working && !(same?.working && same.runId === now.runId)) return `${now.agent} is working`;
  return null;
}

/** A message in words: who wrote it, and what. Nothing of one the reader can't see. */
export function inWords(message: Message): string {
  const words = message.hidden ? "Answer hidden" : plainText(message.content).replace(/\s+/g, " ").trim();
  const name = message.author.agent ? agentDisplayName(message.author.agent) : firstName(message.author.name) || "Someone";
  return `${name}: ${words.length > READ_OUT ? `${words.slice(0, READ_OUT)}…` : words}`;
}

export function heardOf({
  chatId,
  run,
  newest,
  viewerId,
  fallbackAgent,
}: {
  chatId: string | null;
  run: RunState;
  newest: Heard["newest"];
  viewerId: string;
  /** For a run that hasn't said which agent it is yet. */
  fallbackAgent: string;
}): Heard {
  const active = isRunActive(run);
  const waits = active ? pendingApprovalFor(run, viewerId) : null;
  const asks = waits && !decisionSettled(waits) ? waits : null;
  const end = active || run.hidden ? null : runEndParts(run);
  return {
    chatId,
    runId: run.runId || null,
    agent: run.run?.agent ? agentDisplayName(run.run.agent) : fallbackAgent,
    working: active && run.status !== "queued" && !asks,
    trouble: end?.hidden ? null : (end?.error ?? null),
    asks: asks ? { id: asks.id, what: approvalLabel(asks) } : null,
    newest,
  };
}

/** The line only a screen reader sees. It is there from the start: one that comes with its words is often not read. */
export function ThreadVoice({ runId, ...props }: Omit<Parameters<typeof heardOf>[0], "run"> & { runId: string | null }) {
  // The panel follows the newest run; this only listens.
  const now = heardOf({ ...props, run: useRun(runId, { enabled: false }) });
  const before = useRef<Heard | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const say = toSay(before.current, now);
    before.current = now;
    // A space at their end makes the same words new, so they are read again.
    if (say) setSaid((last) => (last === say ? `${say} ` : say));
  }, [now.chatId, now.runId, now.working, now.trouble, now.asks?.id, now.newest?.id]);
  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  );
}
