import type { Author } from "./types";

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function isAgentAuthor(author: Pick<Author, "agent">): boolean {
  return Boolean(author.agent);
}

/**
 * Who made a change: the person ("Priya Shah"), or the agent and the person it worked
 * for ("Claude Code for Priya").
 */
export function authorLabel(author: Pick<Author, "name" | "agent">): string {
  return author.agent ? `${author.agent.name} for ${firstName(author.name)}` : author.name;
}
