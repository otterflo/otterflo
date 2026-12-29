import type { Author } from "./types";

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function isAgentAuthor(author: Pick<Author, "agent">): boolean {
  return Boolean(author.agent);
}

/**
 * The device a change was made on (`device` in Author, from the token's `dev` claim), or null.
 * Only the desktop app's changes name one (contracts/desktop.md, "Agent and device labels").
 */
export function authorDevice(author: Pick<Author, "device">): string | null {
  const device = author.device?.trim();
  return device ? device : null;
}

/**
 * Who made a change: the person ("Alex Morgan"), the agent and the person it worked for
 * ("Claude Code for Alex"), or, for a change from the desktop app, the agent or the person and
 * the device ("Claude Code on Alex's Mac", "Alex Morgan on Alex's Mac").
 */
export function authorLabel(author: Pick<Author, "name" | "agent" | "device">): string {
  const device = authorDevice(author);
  if (author.agent) return device ? `${author.agent.name} on ${device}` : `${author.agent.name} for ${firstName(author.name)}`;
  return device ? `${author.name} on ${device}` : author.name;
}

/** Who made a change, inside a sentence, for the person reading it: "you", "Riley Moore", "Otterflo", "Otterflo for Riley". */
export function authorInWords(author: Pick<Author, "userId" | "name" | "agent">, meId: string): string {
  if (!author.agent) return author.userId === meId ? "you" : author.name;
  // What Otterflo did by itself is under its own name.
  return author.userId === meId || author.name === author.agent.name ? author.agent.name : `${author.agent.name} for ${firstName(author.name)}`;
}
