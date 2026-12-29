import type { ReactNode } from "react";
import { agentDisplayName, type AgentEntry } from "@/lib/agents";
import type { ChatMembers } from "./api";
import { namesIn } from "./mention";

/*
 * What a person wrote, with the names they mention in the link color. A name is plain text in the
 * message (./mention.ts), so it is found again where the message is drawn: "@" and the name of someone
 * in the chat, or of an agent. Nothing in it is a link, and an address holds no name.
 */
export function MentionText({ text, names }: { text: string; names: readonly { name: string }[] }) {
  const found = namesIn(text, names);
  if (found.length === 0) return text;
  const pieces: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of found) {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(
      <span key={start} className="text-link">
        {text.slice(start, end)}
      </span>,
    );
    at = end;
  }
  if (at < text.length) pieces.push(text.slice(at));
  return <>{pieces}</>;
}

/** Everyone a message in a chat can name: its people, the reader among them, and the workspace's agents. */
export function chatNames(members: ChatMembers | null | undefined, agents: readonly AgentEntry[]): Array<{ name: string }> {
  const people = members ? [members.creator, ...members.members] : [];
  return [...people.map(({ name }) => ({ name })), ...agents.map((agent) => ({ name: agentDisplayName(agent) }))];
}
