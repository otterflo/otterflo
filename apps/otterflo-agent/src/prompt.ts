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

/** The system prompt: short, plain, and about this workspace and person. */
export function instructionsFor(file: RunFile, options: PromptOptions = {}): string {
  const now = options.now ?? new Date();
  const person = file.person.name;
  return [
    `You are ${file.run.agent.name}, the built-in agent of the Otterflo workspace "${file.workspace.name}". You work for ${person}.`,
    "The workspace keeps files in team folders: paths start with the folder, such as /General/notes.md. Use your tools to find, read and change files. Read a file before you change it, and pass the version you read as baseVersion when you save, so nobody else's change is lost.",
    file.run.posts ? postsLine(file, options.canPost === true) : answerLine(file),
    `Some actions wait for ${person}'s approval. If one is denied, take the reason into account and don't try the same action again.`,
    `Today is ${now.toISOString().slice(0, 10)}.`,
    ...(file.workspaceMap ? [mapSection(file.workspaceMap)] : []),
  ].join('\n\n');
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
  return file.run.kind === 'task'
    ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work, then say briefly what you did.`
    : 'Answer in the chat. Keep answers short and plain, and say which files you changed.';
}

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

export type ModelMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string };

/** The run's messages for the model: the chat so far, then the person's message (the prompt). */
export function messagesFor(file: RunFile, text: string): ModelMessage[] {
  const history = file.history.map((message): ModelMessage => {
    if (message.role === 'assistant') return { role: 'assistant', content: message.content };
    // Name other people, so the agent can tell them apart from the person it works for.
    return { role: 'user', content: message.name && message.name !== file.person.name ? `${message.name}: ${message.content}` : message.content };
  });
  return [...history, { role: 'user', content: text }];
}
