/**
 * Which agents are at work right now, and on which files. Two sources:
 * - Runs (`setRuns`): the agent runs the app follows, from their events and the workspace's run
 *   list (features/chats). A run counts as working until it ends, and the files it writes keep
 *   their orange spinners until then.
 * - The storage feed (`report`): an agent wrote a file. A write that matches a run (same agent,
 *   same person) belongs to that run. Any other write, such as an MCP client working with an
 *   API key, has no run to follow, so it counts as working until its time runs out.
 */

export interface AgentRefLike {
  id: string;
  name: string;
}

export interface AgentWorkReport {
  agent: AgentRefLike;
  /** The person the agent works for: "Claude Code for Priya". */
  userName: string;
  /** The person's id, when known: matches the write to their runs. */
  userId?: string;
  /** The file it is working on, when known. */
  nodeId?: string;
}

/** A run at work, as a source reports it. */
export interface ActiveRunReport {
  runId: string;
  agent: AgentRefLike;
  userId: string;
  userName: string;
  /** Waiting for its person to answer an approval. */
  waiting?: boolean;
}

export interface AgentActivityEntry {
  agent: AgentRefLike;
  userName: string;
  /** Set for runs: the person the run acts for. */
  userId?: string;
  /** Set for runs. */
  runId?: string;
  /** The run waits for its person to answer an approval. */
  waiting?: boolean;
}

export interface AgentActivitySnapshot {
  /** One entry per agent and person: runs first, then writes with no run, most recent first. */
  agents: ReadonlyArray<AgentActivityEntry>;
  /** Files an agent is writing now. */
  nodes: ReadonlySet<string>;
}

const EMPTY: AgentActivitySnapshot = Object.freeze({ agents: [], nodes: new Set<string>() });

/** How long after the last write a file still shows an agent with no run at work. */
export const AGENT_WORKING_MS = 15_000;

interface Entry extends AgentWorkReport {
  until: number;
  at: number;
}

const personKey = (agentId: string, person: string) => `${agentId}\u0000${person}`;

export class AgentActivityStore {
  readonly #entries = new Map<string, Entry>();
  /** Active runs by source (`chats`, `tasks`, …), each a list replaced as a whole. */
  readonly #runs = new Map<string, readonly ActiveRunReport[]>();
  /** Writes that belonged to a run at the last rebuild. */
  #pinned = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #now: () => number;
  #snapshot: AgentActivitySnapshot = EMPTY;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: { now?: () => number } = {}) {
    this.#now = options.now ?? (() => Date.now());
  }

  /** An agent did something now. With no run of its own, it counts as working for `ttlMs`. */
  report(work: AgentWorkReport, ttlMs = AGENT_WORKING_MS): void {
    const now = this.#now();
    const key = `${work.agent.id}\u0000${work.userName}\u0000${work.nodeId ?? ""}`;
    this.#entries.set(key, { ...work, at: now, until: now + ttlMs });
    this.#rebuild();
  }

  /** The runs at work from one source, replacing what it said before. */
  setRuns(source: string, runs: readonly ActiveRunReport[]): void {
    const previous = this.#runs.get(source) ?? [];
    const same =
      previous.length === runs.length &&
      previous.every(
        (run, index) =>
          run.runId === runs[index]?.runId &&
          Boolean(run.waiting) === Boolean(runs[index]?.waiting) &&
          run.userName === runs[index]?.userName,
      );
    if (same) return;
    if (runs.length === 0) this.#runs.delete(source);
    else this.#runs.set(source, runs);
    this.#rebuild();
  }

  /** Forgets everything, for example when the workspace changes. */
  clear(): void {
    this.#entries.clear();
    this.#runs.clear();
    this.#pinned = new Set();
    this.#rebuild();
  }

  getSnapshot = (): AgentActivitySnapshot => this.#snapshot;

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

    // Runs from every source, once each.
    const runs = new Map<string, ActiveRunReport>();
    for (const list of this.#runs.values()) for (const run of list) if (!runs.has(run.runId)) runs.set(run.runId, run);
    const working = new Set<string>();
    for (const run of runs.values()) {
      working.add(personKey(run.agent.id, run.userId));
      working.add(personKey(run.agent.id, run.userName));
    }
    const ofRun = (entry: Entry) =>
      working.has(personKey(entry.agent.id, entry.userId ?? entry.userName)) || working.has(personKey(entry.agent.id, entry.userName));

    // A write that belonged to a run lasts as long as the run: when the run ends, its marks go.
    const wasPinned = this.#pinned;
    const pinned = new Set<string>();
    for (const [key, entry] of this.#entries) {
      if (ofRun(entry)) pinned.add(key);
      else if (entry.until <= now || wasPinned.has(key)) this.#entries.delete(key);
    }
    this.#pinned = pinned;

    const agents: AgentActivityEntry[] = [];
    const seen = new Set<string>();
    // Runs waiting for someone first: they need a person, not just patience.
    const ordered = [...runs.values()].sort((a, b) => Number(Boolean(b.waiting)) - Number(Boolean(a.waiting)));
    for (const run of ordered) {
      const id = personKey(run.agent.id, run.userId);
      if (seen.has(id)) continue;
      seen.add(id);
      seen.add(personKey(run.agent.id, run.userName));
      agents.push({ agent: run.agent, userName: run.userName, userId: run.userId, runId: run.runId, ...(run.waiting ? { waiting: true } : {}) });
    }

    const entries = [...this.#entries.values()].sort((a, b) => b.at - a.at);
    const nodes = new Set<string>();
    let nextExpiry = Infinity;
    for (const entry of entries) {
      if (!ofRun(entry)) nextExpiry = Math.min(nextExpiry, entry.until);
      const id = personKey(entry.agent.id, entry.userName);
      if (!seen.has(id) && !(entry.userId && seen.has(personKey(entry.agent.id, entry.userId)))) {
        seen.add(id);
        agents.push({ agent: entry.agent, userName: entry.userName });
      }
      if (entry.nodeId) nodes.add(entry.nodeId);
    }

    this.#snapshot = agents.length === 0 && nodes.size === 0 ? EMPTY : { agents, nodes };
    for (const listener of this.#listeners) listener();

    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    if (nextExpiry !== Infinity) {
      this.#timer = setTimeout(() => this.#rebuild(), Math.max(0, nextExpiry - now) + 10);
    }
  }
}
