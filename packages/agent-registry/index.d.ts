/** `builtin`: Otterflo's own agent. `coding`: started on a task in a sandbox. `mcp`: works over MCP; never started. */
export type AgentKind = 'builtin' | 'coding' | 'mcp';

/** An agent Otterflo knows. Ids are plain strings: see index.js. */
export interface AgentDefinition {
  /** What people pick, and what runs record: `otterflo`, `claude-code`, … */
  readonly id: string;
  readonly name: string;
  readonly kind: AgentKind;
  /** The runtime that runs it: `otterflo` (built in), or a coding agent's harness id. Null for `mcp`. */
  readonly harness: string | null;
  /** The built-in agent runs in the worker and needs no sandbox. */
  readonly builtIn: boolean;
  /** It ran a task end to end through Otterflo. An unverified coding agent stays off. */
  readonly verified: boolean;
  /**
   * Whether Otterflo can start it on this server now. In `AGENTS` this is the default;
   * `agentsWith` and `findAgentWith` turn a verified coding agent on while an agent worker can run it.
   */
  readonly available: boolean;
  /** @deprecated The same as `available`. */
  readonly enabled: boolean;
  /** A file name, without its extension, in the brand's agent logos. Null: Otterflo's own mark. */
  readonly logo: string | null;
  /** It uses the person's own account or plan, on their machine or a runner. */
  readonly personalSignIn: boolean;
  /** Model provider ids its runs can use. Empty: it brings its own models. */
  readonly modelProviders: readonly string[];
  /** MCP `clientInfo` names that are this agent, besides its id. */
  readonly clients: readonly string[];
}

export declare const BUILT_IN_AGENT_ID: 'otterflo';
export declare const AGENT_ID_PATTERN: RegExp;
export declare const AGENT_KINDS: readonly AgentKind[];
export declare const AGENTS: readonly AgentDefinition[];
export declare function findAgent(id: unknown): AgentDefinition | undefined;
/** The agent an MCP client is, by its `clientInfo` name. */
export declare function agentForClient(name: unknown): AgentDefinition | undefined;
export declare function enabledAgents(): AgentDefinition[];
/** Every agent, with `available` as this server has it: `harnesses` lists the harness ids a worker can run. */
export declare function agentsWith(harnesses: Iterable<string> | null | undefined): AgentDefinition[];
/** The agent with this id, with `available` as this server has it (see `agentsWith`). */
export declare function findAgentWith(id: unknown, harnesses: Iterable<string> | null | undefined): AgentDefinition | undefined;
