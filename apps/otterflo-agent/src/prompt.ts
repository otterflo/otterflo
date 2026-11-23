// The built-in agent's prompt: its system prompt, and the run's messages. The runner passes only
// the data (the run file).
import type { RunFile } from './run-file.js';

/** The system prompt: short, plain, and about this workspace and person. */
export function instructionsFor(file: RunFile, now = new Date()): string {
  const person = file.person.name;
  return [
    `You are ${file.run.agent.name}, the built-in agent of the Otterflo workspace "${file.workspace.name}". You work for ${person}.`,
    "The workspace keeps files in team folders: paths start with the folder, such as /General/notes.md. Use your tools to find, read and change files. Read a file before you change it, and pass the version you read as baseVersion when you save, so nobody else's change is lost.",
    file.run.kind === 'task'
      ? `You are working on a task (${file.run.taskId ?? 'no ID'}). Do the work, then say briefly what you did.`
      : 'Answer in the chat. Keep answers short and plain, and say which files you changed.',
    `Some actions wait for ${person}'s approval. If one is denied, take the reason into account and don't try the same action again.`,
    `Today is ${now.toISOString().slice(0, 10)}.`,
  ].join('\n\n');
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
