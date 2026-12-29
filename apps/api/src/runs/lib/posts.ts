// Posts and the session (contracts/agent-runs.md, "Posts and the session"): what an agent posts to
// people with post_message, the final answer of a run that posted nothing, and the words runs with
// posts are given. Framework-free.
import { isUuid } from '../../common/lib/ids.js';
import { pathInLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import { type RunKind, runShape } from './run-types.js';

/** The MCP tool, and its rule key. */
export const POST_TOOL = 'post_message';
/** At most this many posts a run. */
export const MAX_POSTS = 20;
/** A post's text, and a final answer, at most. */
export const MAX_POST_CHARS = 20_000;
/** Files or folders one post may attach. */
export const MAX_POST_ATTACHMENTS = 10;

export const POST_CAP_MESSAGE = `This run has posted ${MAX_POSTS} times, the most one run may. Don't post again: finish the work, and say anything else in your last post.`;

/** A post's attachment as stored: the node, and the share root it is in, for the post's hidden parts. */
export interface PostAttachment {
  nodeId: string;
  rootId: string;
}

export interface Post {
  text: string;
  attachments: PostAttachment[];
}

/** `post.created` as the MCP server wrote it, checked and trimmed. Null: nothing to post. */
export function cleanPost(data: Record<string, unknown>): Post | null {
  if (typeof data.text !== 'string') return null;
  const text = clipText(data.text.trim(), MAX_POST_CHARS);
  if (!text.trim()) return null;
  const listed = Array.isArray(data.attachments) ? data.attachments : [];
  const attachments: PostAttachment[] = [];
  for (const item of listed) {
    const { nodeId, rootId } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (!isUuid(nodeId) || !isUuid(rootId)) continue;
    if (!attachments.some((known) => known.nodeId === nodeId)) attachments.push({ nodeId, rootId });
  }
  return { text, attachments: attachments.slice(0, MAX_POST_ATTACHMENTS) };
}

/** One of a run's stored events, for its final answer. */
export interface SessionEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
}

/**
 * The final answer of a run that posted nothing: the text it wrote after its last step (its
 * `message.delta` events after its last `step.*` event), trimmed and cut to MAX_POST_CHARS. When
 * no delta came after the last step, the `message.completed` text after it. Null when blank.
 */
export function finalAnswerText(events: readonly SessionEvent[]): string | null {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let lastStep = -1;
  ordered.forEach((event, index) => {
    if (event.type.startsWith('step.')) lastStep = index;
  });
  const after = ordered.slice(lastStep + 1);
  const textOf = (type: string) =>
    after
      .filter((event) => event.type === type && typeof event.data.text === 'string')
      .map((event) => event.data.text as string)
      .join(type === 'message.delta' ? '' : '\n\n');
  const text = textOf('message.delta').trim() || textOf('message.completed').trim();
  return text ? clipText(text, MAX_POST_CHARS) : null;
}

/**
 * What a coding agent's run with posts is told after its instruction. The built-in agent's prompt
 * says the same in its own words (apps/agent).
 */
export function postingInstruction(kind: 'chat' | 'task'): string {
  return kind === 'task'
    ? 'People see only what you post with the otterflo tool post_message: post your result, a question or a decision for them, in plain words. Each post becomes a comment on the task.'
    : 'People see only what you post with the otterflo tool post_message: post your result, a question or a decision for them, in plain words. If you post nothing, your final answer is posted for you.';
}

/**
 * An earlier run with posts, as the next run's history gives it: its summary and the files it
 * changed. Null when it had neither.
 */
export function runSummaryLine(agentName: string, summary: string | null, changedFiles: readonly string[]): string | null {
  const said = summary?.trim();
  if (!said && !changedFiles.length) return null;
  const lines = [`${agentName}'s run ended${said ? `: ${said}` : '.'}`];
  if (changedFiles.length) {
    const more = changedFiles.length - SUMMARY_PATHS;
    lines.push(`Changed: ${changedFiles.slice(0, SUMMARY_PATHS).join(', ')}${more > 0 ? `, and ${more} more` : ''}`);
  }
  return lines.join('\n');
}

/** The changed files a summary in the history names, at most. */
const SUMMARY_PATHS = 20;

type PostingRun = { posts: boolean; kind: RunKind; agent: { harness: string } };

/**
 * What a coding agent's run with posts is told after its instruction (the built-in agent's prompt
 * says it itself). Null for any other run.
 */
export function postingNote(run: PostingRun): string | null {
  if (!run.posts || run.agent.harness === BUILT_IN_HARNESS) return null;
  return postingInstruction(runShape(run.kind));
}

/**
 * A run's instruction as its agent gets it: a coding agent's run with posts is told to post
 * (the built-in agent's prompt says it itself).
 */
export function instructionWithPosting(run: PostingRun, instruction: string): string {
  const note = postingNote(run);
  return note ? `${instruction}\n\n${note}` : instruction;
}

/**
 * A run's instruction in parts (the run context's `instructionParts`): `text`, the run's own
 * instruction (`run.instruction`), and `notes`, Otterflo's own lines in order: the files attached
 * to its chat message, what the message is about, then the posting note. `instructionOf` joins them
 * into `instruction`.
 */
export interface InstructionParts {
  text: string;
  notes: string[];
}

/**
 * The parts of a run's instruction, with the paths of the files attached to its chat message and the
 * lines for what it is about (chats/lib/message-about.ts), when it says: a path is written as those
 * lines write one then.
 */
export function instructionParts(run: PostingRun & { instruction: string }, attachedPaths: readonly string[], about: readonly string[] = []): InstructionParts {
  const paths = about.length ? attachedPaths.map(pathInLine) : attachedPaths;
  const notes = [paths.length ? `Attached: ${paths.join(', ')}` : null, ...about, postingNote(run)];
  return { text: run.instruction, notes: notes.filter((note): note is string => note !== null) };
}

/** The instruction an agent gets: the run's own, then each note, a blank line apart. */
export function instructionOf(parts: InstructionParts): string {
  return [parts.text, ...parts.notes].join('\n\n');
}

/** The built-in agent's harness, which posts from its own prompt. */
export const BUILT_IN_HARNESS = 'otterflo';
