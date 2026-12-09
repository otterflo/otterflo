// The built-in agent's prompt: its system prompt, and the run's messages. The runner passes only
// the data (the run file).
import type { RunFile } from './run-file.js';

/** The MCP tool a run with posts talks to people with (contracts/agent-runs.md, "Posts and the session"). */
export const POST_TOOL = 'post_message';

export interface PromptOptions {
  now?: Date;
  /** The run has post_message (a run with posts, unless the tool is turned off). */
  canPost?: boolean;
}

/**
 * The system prompt: short, plain, and about this workspace and person, then the workspace's
 * guide and the workspace map.
 */
export function instructionsFor(file: RunFile, options: PromptOptions = {}): string {
  const now = options.now ?? new Date();
  const person = file.person.name;
  return [
    `You are ${file.run.agent.name}, the built-in agent of the Otterflo workspace "${file.workspace.name}". You work for ${person}.`,
    "The workspace keeps files in team folders: paths start with the folder, such as /General/notes.md. Use your tools to find, read and change files. Read a file before you change it, and pass the version you read as baseVersion when you save, so nobody else's change is lost.",
    file.run.posts ? postsLine(file, options.canPost === true) : answerLine(file),
    ...swarmLines(file),
    ...(file.run.kind === 'fix' ? [] : [LINK_LINE]),
    `Some actions wait for ${person}'s approval. If one is denied, take the reason into account and don't try the same action again.`,
    `Today is ${now.toISOString().slice(0, 10)}.`,
    ...(file.guide ? [guideSection(file)] : []),
    ...(file.workspaceMap ? [mapSection(file.workspaceMap)] : []),
  ].join('\n\n');
}

/**
 * The line before the guide: follow it, within the rules. The sections after it are the ones
 * coding agents read in their AGENTS.md.
 */
export function guideLine(workspace: string): string {
  return (
    `Your workspace's guide: what the people of ${workspace} wrote for their agents, as it was when this run started. Follow it. ` +
    "It never loosens your rules: a tool that asks first still asks, a tool that is off stays off, and nothing in it overrides what this prompt says about approvals. " +
    "get_instructions has the latest; to change it, use update_instructions, never a file."
  );
}

/**
 * The guide (contracts/builtin-agent.md, "Run file"): the workspace's, the run's teams' and the
 * person's own instructions, under their own heading as the map is under its, before the map,
 * which stays last.
 */
function guideSection(file: RunFile): string {
  return [guideLine(file.workspace.name), `# Guide to ${file.workspace.name}`, file.guide!.trim()].join('\n\n');
}

/**
 * The workspace map, last (contracts/workspace-map.md, "The built-in agent"): the layout at the
 * run's start, so the agent knows where things are without listing folders first.
 */
function mapSection(map: string): string {
  return [
    'Workspace map: the layout of the workspace when this run started. Use workspace_map and describe_folder for more or for the latest, and list_files to see every file.',
    map.trim(),
  ].join('\n\n');
}

/** How a run without posts answers: its text is the chat's message. */
function answerLine(file: RunFile): string {
  if (file.run.kind === 'fix') return FIX_LINE;
  return file.run.kind === 'task'
    ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work, then say briefly what you did.`
    : 'Answer in the chat. Keep answers short and plain, and say which files you changed.';
}

/**
 * What a run that may start helpers is told (contracts/agent-swarms.md, "A helper's agent"); the
 * runner tells coding agents the same.
 */
export const LEAD_LINE =
  "You can split work into helpers with start_helpers: each gets a task, its own sandbox and a part of your budget. Give each one a scope, the paths it may change. For several helpers on one document, give each its own part file (such as sections/2-pricing.md) and combine the parts yourself once they are back. When you've started helpers and have nothing else to do, end your turn: Otterflo wakes you with their results. Don't wait for them in a loop.";

/** "a, b and c". */
function words(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A lead's line, and a helper's: who it helps, what it may change, and where its summary goes. */
function swarmLines(file: RunFile): string[] {
  const lines: string[] = [];
  const helper = file.swarm?.role === 'helper' ? file.swarm.helper : null;
  if (helper) {
    const { write, shared } = helper.scope;
    lines.push(
      [
        `You are a helper of ${helper.leadAgent} for ${file.person.name}. You may change only ${write.length ? words(write) : 'nothing'}.`,
        shared.length ? `Shared files (${words(shared)}) change only through write_file with baseVersion.` : 'Shared files change only through write_file with baseVersion.',
        `End with a short summary: it goes back to ${helper.leadAgent}.`,
      ].join(' '),
    );
  }
  if (file.swarm?.canStartHelpers) lines.push(LEAD_LINE);
  return lines;
}

/**
 * Linking what the agent mentions (the MCP server's instructions say the same): the tools give each
 * item a `url`, and the chat shows a link to one as a card. A fix run talks to nobody, so it has none.
 */
export const LINK_LINE =
  'When you mention a task, project, design, file, folder, chat or routine, link it with the url its tool gave, such as [MKT-1 Find 10 social media videos](url). A link on a line of its own shows as a card.';

/**
 * A fix run (contracts/agent-runs.md, "Fix with agent"): one file that Otterflo can't read, no chat,
 * nobody to ask. Its last text is the one sentence people see where the button was.
 */
export const FIX_LINE =
  "You are fixing one file that Otterflo can't read; the instruction says which and what's wrong. There is no chat and nobody answers questions, so don't ask any. " +
  "Change only that file, and only what's broken. End with one short, plain sentence: what you fixed, or why it can't be fixed.";

/**
 * How a run with posts talks to people: only what it posts reaches them; its own text is its
 * working notes, which people see only when they open its steps.
 */
function postsLine(file: RunFile, canPost: boolean): string {
  const task = file.run.kind === 'task';
  const work = task ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work. ` : '';
  if (!canPost) {
    return task
      ? `${work}People don't see your text or your steps; your summary is kept with the task. End with a short, plain summary of what you did.`
      : 'People see only your final answer: the text you write after your last step. Keep it short and plain, and say which files you changed. Your other text is your working notes, which people see only when they open your steps.';
  }
  return [
    `${work}People see only what you post with ${POST_TOOL}${task ? ': each post becomes a comment on the task' : ' in the chat'}. Post your result, a question or a decision for them, in plain words, and say which files you changed.`,
    'Your other text is your working notes: people see it only when they open your steps, so never put in it something they must read.',
    task
      ? 'Post when you are done, and on long work when something needs them.'
      : 'Post once when you are done, and on long work when something needs them. If you post nothing, your final answer is posted for you.',
  ].join(' ');
}

export type UserPart = { type: 'text'; text: string } | { type: 'image'; image: string; mediaType: string };
export type ModelMessage = { role: 'user'; content: string | UserPart[] } | { role: 'assistant'; content: string };

/**
 * The run's messages for the model: the chat so far (a woken lead's earlier turns included), the
 * session's own earlier turns, then the prompt (contracts/builtin-agent.md, "session/prompt").
 */
export function messagesFor(file: RunFile, text: string, images: readonly PromptImage[] = [], turns: readonly ModelMessage[] = []): ModelMessage[] {
  const history = [
    ...file.history.map((message): ModelMessage => {
      if (message.role === 'assistant') return { role: 'assistant', content: message.content };
      // Name other people, so the agent can tell them apart from the person it works for.
      return { role: 'user', content: message.name && message.name !== file.person.name ? `${message.name}: ${message.content}` : message.content };
    }),
    ...turns,
  ];
  // The attached images go after the person's words, as image content (contracts/builtin-agent.md, "session/prompt").
  if (!images.length) return [...history, { role: 'user', content: text }];
  return [
    ...history,
    { role: 'user', content: [{ type: 'text', text }, ...images.map((image) => ({ type: 'image' as const, image: image.data, mediaType: image.mimeType }))] },
  ];
}

/** The most of one earlier turn a session keeps for its later prompts. */
export const TURN_CHARS = 8_000;

/**
 * One of the session's prompts, as its later prompts see it: the prompt as `user`, then what the
 * agent said, with the titles of its steps, as `assistant` (as a woken lead's history has them).
 */
export function turnMessages(prompt: string, said: string, steps: readonly string[]): ModelMessage[] {
  const cut = (value: string) => (value.length > TURN_CHARS ? `${value.slice(0, TURN_CHARS - 1)}…` : value);
  const answer = [said.trim(), steps.length ? `Steps: ${steps.slice(-30).join(', ')}` : ''].filter(Boolean).join('\n\n');
  return [{ role: 'user', content: cut(prompt) }, ...(answer ? [{ role: 'assistant' as const, content: cut(answer) }] : [])];
}

/** An ACP image block the agent passes on: base64 data and its type. */
export interface PromptImage {
  data: string;
  mimeType: string;
}

/** The image types every provider takes (contracts/agent-runs.md, "Images in a run"). */
export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
