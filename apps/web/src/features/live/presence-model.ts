import { personColor } from "@/lib/live/colors";
import type { PersonPresence } from "@/lib/live/presence";
import type { AgentPresence } from "./agent-presence";
import type { FaceSubject } from "./faces";
import { firstName, type FollowPlace } from "./follow";

/*
 * What the live view says about people and agents: their faces, where they are, and where a
 * follow can take the follower. Pure, for the screens and their tests.
 */

/** Shell activities by id: their label, and the path a follow opens when there's no file. */
export const ACTIVITIES: Record<string, { label: string; path: string | null }> = {
  files: { label: "Home", path: "/" },
  search: { label: "Search", path: "/search" },
  inbox: { label: "Inbox", path: "/inbox" },
  chats: { label: "Chats", path: "/chats" },
  design: { label: "Designs", path: "/design" },
  tasks: { label: "Tasks", path: "/tasks" },
  code: { label: "Code", path: "/code" },
  apps: { label: "Apps", path: "/apps" },
  routines: { label: "Routines", path: "/routines" },
  history: { label: "History", path: "/history" },
  plugins: { label: "Plugins", path: "/plugins" },
  sources: { label: "Plugins", path: "/plugins" },
  // Someone's settings are their own: a follow doesn't go there.
  settings: { label: "Settings", path: null },
};

export function personSubject(person: Pick<PersonPresence, "userId" | "name" | "color" | "isMe">): FaceSubject {
  return { kind: "person", key: `person:${person.userId}`, name: person.name, color: personColor(person.color), isMe: person.isMe };
}

export function agentSubject(agent: Pick<AgentPresence, "key" | "agent">): FaceSubject {
  return { kind: "agent", key: `agent:${agent.key}`, name: agent.agent.name, agentId: agent.agent.id };
}

/** Faces on a file, the viewer left out: rows and tabs show others. */
export function othersOn(people: readonly PersonPresence[], agents: readonly AgentPresence[]): FaceSubject[] {
  return [...agents.map(agentSubject), ...people.filter((person) => !person.isMe).map(personSubject)];
}

/** Where someone is, for who's here: "Viewing Pricing", "In Chats", "On Home". */
export function whereLabel(person: Pick<PersonPresence, "sessions" | "state">, titleOf: (node: string) => string | null): string {
  if (person.state === "reconnecting") return "Reconnecting…";
  const session = person.sessions.find((each) => each.view.node) ?? person.sessions[0];
  const view = session?.view;
  if (!view) return "Here";
  const away = person.state === "away" ? " · away" : "";
  if (view.node) {
    const title = titleOf(view.node) ?? view.title ?? null;
    if (title) return `Viewing ${title}${away}`;
  }
  const activity = ACTIVITIES[view.activity]?.label;
  if (!activity) return `Here${away}`;
  return `${activity === "Home" ? "On" : "In"} ${activity}${away}`;
}

/** Where a person is, as a place a follow can open, from their liveliest session. */
export function placeOf(person: Pick<PersonPresence, "sessions">): FollowPlace | null {
  const ranked = [...person.sessions].sort((a, b) => stateRank(a.state) - stateRank(b.state) || Date.parse(b.since) - Date.parse(a.since));
  const session = ranked[0];
  if (!session) return null;
  return { activity: session.view.activity, node: session.view.node ?? null };
}

const stateRank = (state: string) => ({ active: 0, idle: 1, away: 2, reconnecting: 3 })[state] ?? 4;

/**
 * Whether a follow can open a place: a file the follower has, or an activity's own page. Files and
 * designs without a node are somewhere the follower can't see (the server left the node out).
 */
export function canOpen(place: FollowPlace, hasNode: (node: string) => boolean): boolean {
  if (place.node) return hasNode(place.node);
  if (place.activity === "files" || place.activity === "design") return false;
  return Boolean(ACTIVITIES[place.activity]?.path);
}

/** "Writing for Jordan" while its run works, else "Changed it for Jordan". */
export function agentLabel(agent: Pick<AgentPresence, "userName">, working: boolean, title?: string | null): string {
  const person = agent.userName ? ` for ${firstName(agent.userName)}` : "";
  if (title) return working ? `Writing ${title}${person}` : `Changed ${title}${person}`;
  return working ? `Writing${person}` : `Changed it${person}`;
}
