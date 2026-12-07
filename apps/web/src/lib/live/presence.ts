import type { Person, PresenceState, ServerMessage } from "./protocol";

/*
 * Who is in the workspace and where (contracts/live.md, "Presence"). Each socket is a session; a
 * person's other tabs are other sessions, grouped here by user id. The server cuts what each viewer
 * sees: a session on a file the viewer can't list arrives without `node` and `title`, so it never
 * shows on any file here, only in the workspace with its activity.
 */

export interface PersonPresence {
  userId: string;
  name: string;
  /** The server's color index (0 to 7), the same for each of the person's sessions. */
  color: number;
  /** The liveliest of their sessions: active, then idle, then away, then reconnecting. */
  state: PresenceState;
  sessions: readonly Person[];
  /** Files open in their sessions that this viewer may see, most recent session first. */
  nodes: readonly string[];
  /** When their latest session last changed (ms), for "by last action". */
  lastAction: number;
  isMe: boolean;
}

export interface PresenceSnapshot {
  /** This tab's session, once welcomed. */
  session: string | null;
  /** Every person present, the viewer included, by last action (most recent first). */
  people: readonly PersonPresence[];
  /** Sessions by id. */
  sessions: ReadonlyMap<string, Person>;
}

const STATE_RANK: Record<PresenceState, number> = { active: 0, idle: 1, away: 2, reconnecting: 3 };

const EMPTY: PresenceSnapshot = Object.freeze({ session: null, people: [], sessions: new Map<string, Person>() });

const timeOf = (since: string) => {
  const parsed = Date.parse(since);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Groups sessions by person. Pure, for the store and its tests. */
export function groupPeople(sessions: Iterable<Person>, myUserId: string | null): PersonPresence[] {
  const byUser = new Map<string, Person[]>();
  for (const session of sessions) {
    const list = byUser.get(session.userId);
    if (list) list.push(session);
    else byUser.set(session.userId, [session]);
  }
  const people: PersonPresence[] = [];
  for (const [userId, list] of byUser) {
    const ordered = [...list].sort((a, b) => timeOf(b.since) - timeOf(a.since));
    const best = [...list].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state])[0]!;
    const nodes: string[] = [];
    for (const session of ordered) {
      const node = session.view.node;
      if (node && !nodes.includes(node)) nodes.push(node);
    }
    people.push({
      userId,
      name: ordered[0]!.name,
      color: ordered[0]!.color,
      state: best.state,
      sessions: ordered,
      nodes,
      lastAction: timeOf(ordered[0]!.since),
      isMe: userId === myUserId,
    });
  }
  return people.sort((a, b) => b.lastAction - a.lastAction || a.name.localeCompare(b.name));
}

/** People with a session on this node (never one the server didn't name). */
export function peopleOnNode(people: readonly PersonPresence[], nodeId: string): PersonPresence[] {
  return people.filter((person) => person.nodes.includes(nodeId));
}

export class PresenceStore {
  readonly #sessions = new Map<string, Person>();
  readonly #listeners = new Set<() => void>();
  #myUserId: string | null;
  #session: string | null = null;
  #snapshot: PresenceSnapshot = EMPTY;

  constructor(myUserId: string | null = null) {
    this.#myUserId = myUserId;
  }

  /** `welcome` replaces everyone; `people` adds, updates and removes sessions. */
  apply(message: Extract<ServerMessage, { t: "welcome" | "people" }>): void {
    if (message.t === "welcome") {
      this.#session = message.session;
      this.#sessions.clear();
      for (const person of message.people) this.#sessions.set(person.session, person);
    } else {
      for (const session of message.remove ?? []) this.#sessions.delete(session);
      for (const person of message.upsert ?? []) this.#sessions.set(person.session, person);
    }
    this.#rebuild();
  }

  /** Live went away: nobody is shown until the next welcome. */
  clear(): void {
    if (this.#sessions.size === 0 && this.#session === null) return;
    this.#sessions.clear();
    this.#session = null;
    this.#rebuild();
  }

  setMyUserId(userId: string | null): void {
    if (userId === this.#myUserId) return;
    this.#myUserId = userId;
    this.#rebuild();
  }

  getSnapshot = (): PresenceSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #rebuild(): void {
    const sessions = new Map(this.#sessions);
    this.#snapshot =
      sessions.size === 0 && this.#session === null ? EMPTY : { session: this.#session, people: groupPeople(sessions.values(), this.#myUserId), sessions };
    for (const listener of [...this.#listeners]) listener();
  }
}
