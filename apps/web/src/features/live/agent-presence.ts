/*
 * Agents in the live view (contracts/live.md, "Presence", Agents). Agents aren't sessions in v1:
 * an agent is present on a file for 30 seconds after each change it makes there (change events
 * with `by.agent`), and on a design while its activity says it's working there. Always the agent blue.
 */

export const AGENT_PRESENT_MS = 30_000;

export interface AgentPresence {
  /** The agent and the person it works for. */
  key: string;
  agent: { id: string; name: string };
  userId: string | null;
  userName: string;
  nodeId: string;
  /** Its last change (ms). */
  at: number;
}

export interface AgentPresenceSnapshot {
  /** Present agents, the most recent first. */
  all: readonly AgentPresence[];
  byNode: ReadonlyMap<string, readonly AgentPresence[]>;
}

const EMPTY: AgentPresenceSnapshot = Object.freeze({ all: [], byNode: new Map<string, readonly AgentPresence[]>() });

export interface AgentChange {
  nodeId: string;
  nodeKind: "file" | "folder";
  by: { userId: string; name: string; agent: { id: string; name: string } | null };
}

export class AgentPresenceStore {
  readonly #entries = new Map<string, AgentPresence>();
  /** Designs an agent is working on now, by source (one design view each). */
  readonly #designs = new Map<string, AgentPresence[]>();
  readonly #listeners = new Set<() => void>();
  readonly #now: () => number;
  #snapshot: AgentPresenceSnapshot = EMPTY;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: { now?: () => number } = {}) {
    this.#now = options.now ?? (() => Date.now());
  }

  /** A change event: an agent's change keeps it on the file for 30 s. */
  reportChange(change: AgentChange): void {
    const agent = change.by.agent;
    if (!agent || change.nodeKind !== "file") return;
    const key = `${agent.id}\u0000${change.by.userId}`;
    this.#entries.set(`${key}\u0000${change.nodeId}`, {
      key,
      agent: { id: agent.id, name: agent.name },
      userId: change.by.userId || null,
      userName: change.by.name,
      nodeId: change.nodeId,
      at: this.#now(),
    });
    this.#rebuild();
  }

  /** The agents a design's activity says are working on it now; replaces what this source said before. */
  setDesign(source: string, nodeId: string, runs: ReadonlyArray<{ agent: { id: string; name: string }; person: { id: string; name: string }; lastAt: number }>): void {
    if (runs.length === 0) this.#designs.delete(source);
    else
      this.#designs.set(
        source,
        runs.map((run) => ({
          key: `${run.agent.id}\u0000${run.person.id}`,
          agent: run.agent,
          userId: run.person.id || null,
          userName: run.person.name,
          nodeId,
          at: run.lastAt,
        })),
      );
    this.#rebuild();
  }

  clear(): void {
    this.#entries.clear();
    this.#designs.clear();
    this.#rebuild();
  }

  getSnapshot = (): AgentPresenceSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  dispose(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#listeners.clear();
  }

  #rebuild(): void {
    const now = this.#now();
    let next = Infinity;
    for (const [id, entry] of this.#entries) {
      const until = entry.at + AGENT_PRESENT_MS;
      if (until <= now) this.#entries.delete(id);
      else next = Math.min(next, until);
    }
    const seen = new Map<string, AgentPresence>();
    for (const entry of [...this.#entries.values(), ...[...this.#designs.values()].flat()]) {
      const id = `${entry.key}\u0000${entry.nodeId}`;
      const existing = seen.get(id);
      if (!existing || existing.at < entry.at) seen.set(id, entry);
    }
    const all = [...seen.values()].sort((a, b) => b.at - a.at);
    const byNode = new Map<string, AgentPresence[]>();
    for (const entry of all) {
      const list = byNode.get(entry.nodeId);
      if (list) list.push(entry);
      else byNode.set(entry.nodeId, [entry]);
    }
    this.#snapshot = all.length === 0 ? EMPTY : { all, byNode };
    for (const listener of [...this.#listeners]) listener();
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = next === Infinity ? null : setTimeout(() => this.#rebuild(), Math.max(0, next - now) + 10);
  }
}
