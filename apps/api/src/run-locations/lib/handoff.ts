// The handoff note a moved run carries (contracts/run-locations.md, "What a move carries, and what
// it loses"): built from the stopped run's events with no model call. Framework-free.
import type { FallbackReason } from './placement.js';

/** The agent's last message is cut to this many characters. */
export const HANDOFF_MESSAGE_CHARS = 2_000;
/** The titles of this many of its last steps. */
export const HANDOFF_STEPS = 20;

/** A stored event, as far as the note reads it. */
export interface HandoffEvent {
  type: string;
  data: Record<string, unknown>;
}

/** What the stopped run did there: its last message and its last steps' titles. */
export interface HandoffSummary {
  lastMessage: string | null;
  steps: string[];
  /**
   * People's messages it got while it worked (`message.delivered`, contracts/agent-runs.md,
   * "Messages while a run works"), oldest first: the run that carries it on starts from the
   * conversation before its first message, so it hears them here.
   */
  messages?: Array<{ name: string; text: string }>;
}

/** The most people's messages, and characters of each, a handoff note repeats. */
export const HANDOFF_SENT_MESSAGES = 10;
export const HANDOFF_SENT_CHARS = 1_000;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The run's last message (its last `message.completed`, or the text streamed after it when the run
 * stopped mid-message) and the titles of its last 20 steps. Hidden parts never get here: the note
 * goes to the run's own person, who reads every part of their own run.
 */
export function summarize(events: readonly HandoffEvent[]): HandoffSummary {
  let completed: string | null = null;
  let streaming = '';
  const steps: string[] = [];
  const messages: Array<{ name: string; text: string }> = [];
  for (const event of events) {
    if (event.type === 'message.delivered') {
      const said = text(event.data.text).trim();
      const author = (event.data.author && typeof event.data.author === 'object' ? event.data.author : {}) as Record<string, unknown>;
      if (said) messages.push({ name: text(author.name).trim() || 'Someone', text: cut(said, HANDOFF_SENT_CHARS) });
      continue;
    }
    if (event.type === 'message.delta') streaming += text(event.data.text);
    else if (event.type === 'message.completed') {
      const full = text(event.data.text) || streaming;
      if (full.trim()) completed = full;
      streaming = '';
    } else if (event.type === 'step.started') {
      const title = text(event.data.title).trim();
      if (title) steps.push(title.slice(0, 200));
    }
  }
  const last = streaming.trim() ? streaming : completed;
  return { lastMessage: last ? cut(last.trim(), HANDOFF_MESSAGE_CHARS) : null, steps: steps.slice(-HANDOFF_STEPS), messages: messages.slice(-HANDOFF_SENT_MESSAGES) };
}

/** The note's line about people's messages the stopped run got while it worked, or null when none. */
export function sentLine(messages: HandoffSummary['messages']): string | null {
  if (!messages?.length) return null;
  return `Messages people sent it there, which it had read: ${messages.map((message) => `${message.name}: "${message.text}"`).join('; ')}.`;
}

function cut(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

const WENT: Record<FallbackReason, string> = {
  asleep: ', which went to sleep before it finished',
  offline: ', which went offline before it finished',
  not_taken: ", which didn't pick it up",
  signed_out: ', where it was signed out before it finished',
  moved: ' and was moved before it finished',
};

/**
 * The note added after the original instruction: "This started on Alex's MacBook Pro, which went
 * to sleep. What it did there: … Carry on from what is in the folder now: changes it made there
 * after it slept aren't here yet." Extends finish-in-cloud's sentence (src/mac-runs/lib/finish-in-cloud.ts).
 */
export function handoffNote(input: { agentName: string; fromName: string; reason: FallbackReason; summary: HandoffSummary; code?: MovedCode | null }): string {
  const parts = [`${input.agentName} started this on ${input.fromName}${WENT[input.reason]}.`];
  const did: string[] = [];
  if (input.summary.steps.length) did.push(`Its last steps: ${input.summary.steps.join('; ')}.`);
  if (input.summary.lastMessage) did.push(`Its last message: "${input.summary.lastMessage}"`);
  if (did.length) parts.push(`What it did there: ${did.join(' ')}`);
  const sent = sentLine(input.summary.messages);
  if (sent) parts.push(sent);
  if (input.code) parts.push(...codeLines(input.fromName, input.code));
  parts.push("Carry on from what is in the folder now: changes it made there after it stopped aren't here yet.");
  return parts.join(' ');
}

/**
 * What a move did with the run's code (contracts/github.md, "Moving keeps the code"): the place
 * answered with what it pushed and what it couldn't, or didn't answer in time.
 */
export interface MovedCode {
  answered: boolean;
  pushed: Array<{ repo: string; branch: string }>;
  notPushed: Array<{ repo: string }>;
}

/** The note's lines about the code: each branch pushed, then each repo whose changes stayed behind. */
export function codeLines(fromName: string, code: MovedCode): string[] {
  if (!code.answered) return [`${fromName} didn't say in time whether it pushed its work, so changes there may not be here yet.`];
  return [
    ...code.pushed.map((push) => `Its work in ${push.repo} was pushed to ${push.branch} before the move: the checkout here starts from it.`),
    ...code.notPushed.map((repo) => `Changes in ${repo.repo} on ${fromName} weren't pushed: they are still there.`),
  ];
}
