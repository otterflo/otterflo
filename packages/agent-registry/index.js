// The agents a run can use, in one place for the product API (apps/api) and the agent worker
// (apps/agents). Plain JavaScript with types next to it (index.d.ts), so Node, TypeScript and
// Vite all read it without a build step.
//
// Agent ids and harness ids are plain strings everywhere else: in DTOs, in the database (JSON
// and text columns) and on the wire. Adding an agent is one entry here, with no migration.
// - `harness` names the runtime that runs the agent. `otterflo` is the built-in Mastra agent in
//   the worker; every other id is a coding agent that runs in a sandbox. The worker looks the
//   harness up in its own list of agent kinds and fails runs it has no kind for.
// - `enabled` here is the default: the built-in agent is always on, coding agents are off. A
//   coding agent is turned on at run time, while an agent worker reports that it can run it
//   (`agentsWith`): its sandbox provider is set up and the agent's image is on the machine.

/** The built-in agent. It needs no sandbox. */
export const BUILT_IN_AGENT_ID = 'otterflo';

/** Agent and harness ids: lowercase letters, digits and dashes. */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const AGENTS = Object.freeze(
  [
    { id: 'otterflo', name: 'Otterflo', harness: 'otterflo', builtIn: true, enabled: true },
    { id: 'claude-code', name: 'Claude Code', harness: 'claude-code', builtIn: false, enabled: false },
    { id: 'codex', name: 'Codex', harness: 'codex', builtIn: false, enabled: false },
    { id: 'opencode', name: 'OpenCode', harness: 'opencode', builtIn: false, enabled: false },
    { id: 'cursor', name: 'Cursor', harness: 'cursor', builtIn: false, enabled: false },
    { id: 'gemini', name: 'Gemini', harness: 'gemini', builtIn: false, enabled: false },
    { id: 'grok', name: 'Grok', harness: 'grok', builtIn: false, enabled: false },
    { id: 'kiro', name: 'Kiro', harness: 'kiro', builtIn: false, enabled: false },
    { id: 'pi', name: 'Pi', harness: 'pi', builtIn: false, enabled: false },
  ].map((agent) => Object.freeze(agent)),
);

/** The agent with this id, or undefined. `enabled` is the default (see `findAgentWith`). */
export function findAgent(id) {
  return typeof id === 'string' ? AGENTS.find((agent) => agent.id === id) : undefined;
}

/** The agents runs may use by default, before any worker reports what it can run. */
export function enabledAgents() {
  return AGENTS.filter((agent) => agent.enabled);
}

/**
 * Every agent, with `enabled` as this server has it now. `available` lists the harness ids an
 * agent worker can run: a coding agent is enabled while its harness is in it.
 */
export function agentsWith(available) {
  const harnesses = new Set(available ?? []);
  return AGENTS.map((agent) =>
    agent.enabled || !harnesses.has(agent.harness) ? agent : Object.freeze({ ...agent, enabled: true }),
  );
}

/** The agent with this id, with `enabled` as this server has it now (see `agentsWith`). */
export function findAgentWith(id, available) {
  const agent = findAgent(id);
  if (!agent || agent.enabled) return agent;
  return new Set(available ?? []).has(agent.harness) ? Object.freeze({ ...agent, enabled: true }) : agent;
}
