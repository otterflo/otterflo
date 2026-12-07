// What Otterflo tells the agents (contracts/agent-swarms.md, "A helper's agent", "Waiting and
// waking"): a helper's lines after its task's instruction, a lead's wake text, a message from a
// lead, and the start's note. These are for agents, so they say "helper" ("Screen words").
// Framework-free.
import { scopeWords } from './scope.js';
import { type HelperResult, type HelperScope, type HelperState, WAKE_SUMMARY_CHARS, type WakeReason } from './swarm-types.js';

/** A helper's lines, after its task's own instruction. */
export function helperInstruction(input: { leadAgent: string; person: string; scope: HelperScope }): string {
  const lines = [`You are a helper of ${input.leadAgent} for ${input.person}. You may change only ${scopeWords(input.scope.write)}.`];
  if (input.scope.shared.length) {
    lines.push(`Shared files (${scopeWords(input.scope.shared)}) change only through write_file with baseVersion.`);
  } else {
    lines.push('Shared files change only through write_file with baseVersion.');
  }
  lines.push(`End with a short summary: it goes back to ${input.leadAgent}.`);
  return lines.join(' ');
}

/** A retry's or a follow-up's lines, after the task's instruction and the helper's lines. */
export function retryInstruction(input: { attempt: number; extra: string | null; from?: string }): string {
  const parts = [`This is run ${input.attempt} on this task: earlier runs' work is in its folder and its session.`];
  if (input.extra?.trim()) parts.push(input.from ? `${input.from} says:\n\n${input.extra.trim()}` : input.extra.trim());
  return parts.join('\n\n');
}

/** Cuts text to `max` characters, with "…". */
export function cut(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${text.slice(0, max - 1)}…`, truncated: true };
}

const STATE_WORDS: Record<HelperState, string> = {
  pending: 'waiting for a free place',
  queued: 'starting',
  working: 'working',
  needs_person: 'waiting for its person',
  finished: 'finished',
  failed: 'failed',
  stopped: 'stopped',
};

/** One helper as a lead's wake text lists it. */
export interface WakeHelper {
  helper: string;
  title: string;
  state: HelperState;
  /** Its result when it ended and its lead hasn't read it yet. */
  result: Pick<HelperResult, 'summary' | 'error' | 'changedFiles' | 'conflicts' | 'stoppedBy'> | null;
}

/** A chat lead's last line after its helpers' news: their reports are posts in the chat, and its reply says what it decided. */
export const CHAT_LEAD_REPLY = 'Their reports are in the chat. Post what you decided: what you take from each, and what happens next.';

/**
 * What a woken lead is prompted with: why it was woken, each helper's state and summary (each cut
 * to 2,000 characters), and how to read more. `chat`: the lead is a chat run, whose helpers' reports
 * are in its chat already ("A lead that stays"), so it ends asking the lead to post what it decided.
 */
export function wakeText(input: {
  reason: WakeReason;
  helpers: readonly WakeHelper[];
  message?: { from: string; text: string } | null;
  waitedHours?: number;
  chat?: boolean;
}): string {
  const parts: string[] = [];
  if (input.reason === 'message' && input.message) {
    parts.push(`${input.message.from} sent a message while you waited:\n\n${input.message.text.trim()}`);
  } else if (input.reason === 'timeout') {
    parts.push(`You waited ${input.waitedHours ?? 24} hours for your helpers. The ones still going were stopped.`);
  } else {
    parts.push('Your helpers have news.');
  }
  const ended = input.helpers.filter((helper) => helper.result);
  const others = input.helpers.filter((helper) => !helper.result);
  for (const helper of ended) {
    const result = helper.result!;
    const lines = [`${helper.helper} "${helper.title}" ${STATE_WORDS[helper.state]}${result.stoppedBy ? ` (stopped by ${result.stoppedBy.name})` : ''}.`];
    const said = result.summary ?? result.error;
    if (said?.trim()) lines.push(cut(said.trim(), WAKE_SUMMARY_CHARS).text);
    if (result.changedFiles.length) lines.push(`Changed: ${result.changedFiles.slice(0, 20).join(', ')}${result.changedFiles.length > 20 ? ', …' : ''}`);
    if (result.conflicts.length) lines.push(`Not saved, someone else changed them: ${result.conflicts.map((conflict) => conflict.path).join(', ')}`);
    parts.push(lines.join('\n'));
  }
  if (others.length) parts.push(`Still going: ${others.map((helper) => `${helper.helper} (${STATE_WORDS[helper.state]})`).join(', ')}.`);
  parts.push(
    others.length
      ? 'Read a whole result with get_helper_result. When you have nothing else to do, end your turn: Otterflo wakes you when the others finish.'
      : 'Read a whole result with get_helper_result. Combine their work, retry a helper with start_helpers if it needs another run, then finish.',
  );
  if (input.chat && ended.length) parts.push(CHAT_LEAD_REPLY);
  return parts.join('\n\n');
}

/** Messages from a lead, as one prompt for its helper. */
export function messagesPrompt(messages: ReadonlyArray<{ from: string; text: string }>): string {
  return messages.map((message) => `${message.from} (lead) says:\n\n${message.text.trim()}`).join('\n\n---\n\n');
}

/** The note on a `start_helpers` answer. */
export function startNote(input: { started: readonly string[]; pending: readonly string[]; local: boolean }): string {
  const count = input.started.length + input.pending.length;
  const first = `Started ${count} helper${count === 1 ? '' : 's'}`;
  const waits = input.pending.length ? `; ${input.pending.join(', ')} ${input.pending.length === 1 ? 'waits' : 'wait'} for a free place` : '';
  const next = input.local
    ? 'Call wait_for_helpers to wait for their results, or come back later: results keep.'
    : 'End your turn when you have nothing else to do: Otterflo wakes you with their results.';
  return `${first}${waits}. ${next}`;
}
