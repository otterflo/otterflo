/** An agent a run can use. Ids are plain strings: see index.js. */
export interface AgentDefinition {
  /** What people pick, and what runs record: `otterflo`, `claude-code`, … */
  readonly id: string;
  readonly name: string;
  /** The runtime that runs it: `otterflo` (built in), or a coding agent's harness id. */
  readonly harness: string;
  /** The built-in agent runs in the worker and needs no sandbox. */
  readonly builtIn: boolean;
  /**
   * Whether runs may use it. In `AGENTS` this is the default; `agentsWith` and `findAgentWith`
   * turn a coding agent on while an agent worker can run it.
   */
  readonly enabled: boolean;
}

export declare const BUILT_IN_AGENT_ID: 'otterflo';
export declare const AGENT_ID_PATTERN: RegExp;
export declare const AGENTS: readonly AgentDefinition[];
export declare function findAgent(id: unknown): AgentDefinition | undefined;
export declare function enabledAgents(): AgentDefinition[];
/** Every agent, with `enabled` as this server has it: `available` lists the harness ids a worker can run. */
export declare function agentsWith(available: Iterable<string> | null | undefined): AgentDefinition[];
/** The agent with this id, with `enabled` as this server has it (see `agentsWith`). */
export declare function findAgentWith(id: unknown, available: Iterable<string> | null | undefined): AgentDefinition | undefined;
