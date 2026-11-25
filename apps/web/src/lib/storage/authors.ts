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
 * Who made a change: the person ("Priya Shah"), the agent and the person it worked for
 * ("Claude Code for Priya"), or, for a change from the desktop app, the agent or the person and
 * the device ("Claude Code on Priya's Mac", "Priya Shah on Priya's Mac").
 */
export function authorLabel(author: Pick<Author, "name" | "agent" | "device">): string {
  const device = authorDevice(author);
  if (author.agent) return device ? `${author.agent.name} on ${device}` : `${author.agent.name} for ${firstName(author.name)}`;
  return device ? `${author.name} on ${device}` : author.name;
}
