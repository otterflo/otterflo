// The agents Otterflo knows, in one place for the product API (apps/api) and the agent worker
// (apps/agents). Plain JavaScript with types next to it (index.d.ts), so Node, TypeScript and
// Vite all read it without a build step.
//
// Agent ids and harness ids are plain strings everywhere else: in DTOs, in the database (JSON
// and text columns) and on the wire. Adding an agent is one entry here, with no migration.
// - `kind`: `builtin` is Otterflo's own agent, in the worker. `coding` agents are started on a
//   task, each in a sandbox, by harness id. `mcp` assistants connect to the MCP server
//   themselves: Otterflo never starts them, so a task is assigned to them instead.
// - `harness` names the runtime that runs the agent: `otterflo` for the built-in agent, a
//   coding agent's own id otherwise, and null for `mcp` assistants. The worker looks the harness
//   up in its own list of agent kinds and fails runs it has no kind for.
// - `verified`: the agent ran a task end to end through Otterflo. An unverified coding agent
//   stays off even when a worker has its image.
// - `available` here is the default: the built-in agent is always on, coding agents are off.
//   A verified coding agent is turned on at run time, while an agent worker reports that it can
//   run it (`agentsWith`): its sandbox provider is set up and the agent's image is on the machine.
// - `logo`: a file name, without its extension, in the brand's agent logos (glyphs/ or tiles/).
//   Null for the built-in agent, which uses Otterflo's own mark.
// - `personalSignIn`: the agent uses the person's own account or plan, signed in on their machine
//   or a runner, rather than the workspace's model keys.
// - `modelProviders`: the model provider ids (as in model providers) its runs can use. Empty when
//   the agent brings its own models.
// - `clients`: MCP `clientInfo` names that are this agent, besides its id.

/** The built-in agent. It needs no sandbox. */
export const BUILT_IN_AGENT_ID = 'otterflo';

/** Agent and harness ids: lowercase letters, digits and dashes. */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const AGENT_KINDS = Object.freeze(['builtin', 'coding', 'mcp']);

/** What the model proxy can serve to coding agents (Google isn't offered to them yet). */
const PROXY_PROVIDERS = ['anthropic', 'openai', 'mistral', 'openai-compatible'];

const builtin = (id, name, fields) => ({
  id,
  name,
  kind: 'builtin',
  harness: id,
  builtIn: true,
  verified: true,
  logo: null,
  personalSignIn: false,
  modelProviders: ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'],
  clients: [],
  ...fields,
});

const coding = (id, name, fields) => ({
  id,
  name,
  kind: 'coding',
  harness: id,
  builtIn: false,
  verified: false,
  logo: id,
  personalSignIn: false,
  modelProviders: [],
  clients: [],
  ...fields,
});

const mcp = (id, name, fields) => ({
  id,
  name,
  kind: 'mcp',
  harness: null,
  builtIn: false,
  verified: false,
  logo: id,
  personalSignIn: true,
  modelProviders: [],
  clients: [],
  ...fields,
});

export const AGENTS = Object.freeze(
  [
    builtin('otterflo', 'Otterflo'),

    // Coding agents, started on a task in a sandbox (docs/specs/coding-harness-spike.md).
    coding('claude-code', 'Claude Code', { verified: true, modelProviders: ['anthropic'] }),
    // Wired, but not yet run on a task end to end: it stays off until it has.
    coding('codex', 'Codex', { modelProviders: ['openai'], clients: ['codex-mcp-client'] }),
    coding('opencode', 'OpenCode', { verified: true, modelProviders: PROXY_PROVIDERS }),
    coding('cursor', 'Cursor', { personalSignIn: true, clients: ['cursor-vscode'] }),
    coding('gemini-cli', 'Gemini CLI', { modelProviders: ['google'], clients: ['gemini-cli-mcp-client'] }),
    coding('grok-build', 'Grok Build', { logo: 'grok', personalSignIn: true }),
    coding('kiro', 'Kiro', { personalSignIn: true }),
    coding('pi', 'Pi', { modelProviders: PROXY_PROVIDERS }),
    coding('muse-code', 'Muse Code', { logo: 'muse', personalSignIn: true }),
    coding('antigravity', 'Antigravity', { personalSignIn: true, modelProviders: ['google'] }),
    coding('fx', 'fx', { modelProviders: PROXY_PROVIDERS }),
    coding('github-copilot', 'GitHub Copilot', { personalSignIn: true }),

    // Assistants that work over MCP. Otterflo can't start them: tasks are assigned to them.
    mcp('chatgpt', 'ChatGPT'),
    mcp('claude', 'Claude', { clients: ['claude-ai', 'claude-desktop'] }),
    mcp('gemini', 'Gemini'),
    mcp('grok', 'Grok', { logo: 'grok-app' }),
    mcp('grok-bot', 'Grok Bot'),
    mcp('muse', 'Muse', { logo: 'meta-muse' }),
    mcp('kimi', 'Kimi'),
    mcp('deepseek', 'DeepSeek'),
    mcp('manus', 'Manus'),
    mcp('perplexity-computer', 'Perplexity Computer'),
    mcp('cue', 'Cue'),
    mcp('replit-agent', 'Replit Agent', { logo: 'replit' }),
    mcp('claude-duet', 'Claude Duet'),
    // Open-source agents, over MCP for now. They can become coding agents later.
    mcp('openclaw', 'OpenClaw'),
    mcp('hermes-agent', 'Hermes Agent'),
    mcp('nanoclaw', 'NanoClaw'),
    mcp('paperclip', 'Paperclip'),
  ].map((agent) => withAvailable(agent, agent.kind === 'builtin')),
);

/** `available` and its deprecated alias `enabled`, which meant the same. */
function withAvailable(agent, available) {
  return Object.freeze({ ...agent, available, enabled: available });
}

/** Whether a worker that can run these harnesses makes the agent startable. */
function startable(agent, harnesses) {
  if (agent.kind === 'builtin') return true;
  return agent.kind === 'coding' && agent.verified && harnesses.has(agent.harness);
}

/** The agent with this id, or undefined. `available` is the default (see `findAgentWith`). */
export function findAgent(id) {
  return typeof id === 'string' ? AGENTS.find((agent) => agent.id === id) : undefined;
}

/** The agent an MCP client is, by its `clientInfo` name (its id, or one of its `clients`). */
export function agentForClient(name) {
  if (typeof name !== 'string' || !name) return undefined;
  return findAgent(name) ?? AGENTS.find((agent) => agent.clients.includes(name));
}

/** The agents runs may use by default, before any worker reports what it can run. */
export function enabledAgents() {
  return AGENTS.filter((agent) => agent.available);
}

/**
 * Every agent, with `available` as this server has it now. `harnesses` lists the harness ids an
 * agent worker can run: a verified coding agent is available while its harness is in it.
 */
export function agentsWith(harnesses) {
  const reported = new Set(harnesses ?? []);
  return AGENTS.map((agent) => (startable(agent, reported) === agent.available ? agent : withAvailable(agent, !agent.available)));
}

/** The agent with this id, with `available` as this server has it now (see `agentsWith`). */
export function findAgentWith(id, harnesses) {
  const agent = findAgent(id);
  if (!agent) return undefined;
  const available = startable(agent, new Set(harnesses ?? []));
  return available === agent.available ? agent : withAvailable(agent, available);
}
