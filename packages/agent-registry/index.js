// The agents Otterflo knows, in one place for the product API (apps/api) and the web app
// (apps/web). Plain JavaScript with types next to it (index.d.ts), so Node, TypeScript and
// Vite all read it without a build step.
//
// Agent ids and harness ids are plain strings everywhere else: in DTOs, in the database (JSON
// and text columns) and on the wire. Adding an agent is one entry here, with no migration.
// - `kind`: `builtin` is Otterflo's own agent, in its own sandbox image. `coding` agents are
//   started on a task, each in a sandbox, by harness id. `mcp` assistants connect to the MCP server
//   themselves: Otterflo never starts them, so a task is assigned to them instead.
// - `harness` names the runtime that runs the agent: `otterflo` for the built-in agent, a
//   coding agent's own id otherwise, and null for `mcp` assistants. The runner looks the harness
//   up in its own list of agents and fails runs it has none for.
// - `verified`: the agent ran a task end to end through Otterflo. An unverified coding agent
//   stays off even when a runner has its image.
// - `available` here is the default: the built-in agent is always on, coding agents are off.
//   A verified coding agent is turned on at run time, while a runner reports that it can
//   run it (`agentsWith`): its sandbox provider is set up and the agent's image is on the machine.
// - `logo`: a file name, without its extension, in the brand's agent logos (glyphs/ or tiles/).
//   Null for the built-in agent, which uses Otterflo's own mark.
// - `personalSignIn`: the agent uses the person's own account or plan, signed in on their machine
//   or a runner, rather than the workspace's model keys.
// - `modelProviders`: the model provider ids (as in model providers) its runs can use. Empty when
//   the agent brings its own models.
// - `mcpClientNames`: the MCP `clientInfo.name` values the product sends when it connects to an
//   MCP server. The MCP server reads a client with one of them (or the agent's id) as this agent,
//   so a task assigned to `agent:<id>` reaches its `next_task`. Names compare as `clientNameKey`
//   reads them: case and punctuation don't matter. Each entry's comment gives the source. A name
//   marked "unverified" comes only from third-party logs of real requests, not from the product's
//   own docs or code. Products whose name couldn't be found have none: they keep their own name.
// - `mcpClientNamePrefixes`: the same, for products that send one name per server
//   (Grok Build's `grok-shell-<server name>`).
// - `clients`: deprecated, the same list as `mcpClientNames`.

/** The built-in agent: Otterflo's own, in a sandbox of its own like a coding agent's (contracts/builtin-agent.md). */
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
  mcpClientNames: [],
  mcpClientNamePrefixes: [],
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
  mcpClientNames: [],
  mcpClientNamePrefixes: [],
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
  mcpClientNames: [],
  mcpClientNamePrefixes: [],
  ...fields,
});

export const AGENTS = Object.freeze(
  [
    builtin('otterflo', 'Otterflo'),

    // Coding agents, started on a task in a sandbox (docs/specs/coding-harness-spike.md).
    coding('claude-code', 'Claude Code', {
      verified: true,
      modelProviders: ['anthropic'],
      // @anthropic-ai/claude-code (cli.js): new Client({ name: "claude-code", title: "Claude Code" }).
      mcpClientNames: ['claude-code'],
    }),
    // Wired, but not yet run on a task end to end: it stays off until it has.
    coding('codex', 'Codex', {
      modelProviders: ['openai'],
      // openai/codex, codex-rs/codex-mcp/src/rmcp_client.rs: Implementation::new("codex-mcp-client", …).
      // Unverified: "openai-mcp (Codex)", OpenAI's hosted Codex, in third-party logs only.
      mcpClientNames: ['codex-mcp-client', 'openai-mcp (Codex)'],
    }),
    coding('opencode', 'OpenCode', {
      verified: true,
      modelProviders: PROXY_PROVIDERS,
      // anomalyco/opencode, packages/opencode/src/mcp/index.ts: new Client({ name: "opencode" }).
      mcpClientNames: ['opencode'],
    }),
    coding('cursor', 'Cursor', {
      personalSignIn: true,
      // Unverified (closed source; third-party server logs): "cursor-vscode". Its cloud agents
      // send "Cursor", which is its id.
      mcpClientNames: ['cursor-vscode'],
    }),
    coding('gemini-cli', 'Gemini CLI', {
      modelProviders: ['google'],
      // google-gemini/gemini-cli, packages/core/src/tools/mcp-client.ts: "gemini-cli-mcp-client".
      mcpClientNames: ['gemini-cli-mcp-client'],
    }),
    coding('grok-build', 'Grok Build', {
      logo: 'grok',
      personalSignIn: true,
      // xai-org/grok-build, xai-grok-mcp/src/servers.rs: format!("grok-shell-{server_name}").
      mcpClientNamePrefixes: ['grok-shell-'],
    }),
    coding('kiro', 'Kiro', {
      personalSignIn: true,
      // Unverified (closed source; third-party logs): "kiro" (the IDE, and the CLI's default
      // engine) and "Q DEV CLI" (the CLI's legacy engine).
      mcpClientNames: ['kiro', 'Q DEV CLI'],
    }),
    coding('pi', 'Pi', {
      modelProviders: PROXY_PROVIDERS,
      // earendil-works/pi, packages/coding-agent/src/extensions/mcp/runtime.ts: name: "pi".
      mcpClientNames: ['pi'],
    }),
    // Meta's terminal agent. It runs Meta's own models only, signed in with the person's Meta
    // account or a Meta API key (META_API_KEY), never the workspace's model keys
    // (dev.meta.ai/docs/muse-code/auth). Its MCP client name isn't published.
    coding('muse-code', 'Muse Code', { logo: 'muse', personalSignIn: true }),
    coding('antigravity', 'Antigravity', {
      personalSignIn: true,
      // Its ACP offers a Google sign-in (`oauth-personal`, `oauth-business`) and keys too:
      // `gemini-api-key` (GEMINI_API_KEY) and `agent-platform` (Google Cloud credentials)
      // (antigravity.google/docs/cli/reference). Google's FAQ says wrapping `agy` in third-party
      // apps isn't supported on consumer plans. On a person's own Mac it runs for chats they type,
      // Google's own `agy` in a profile of the app's own (contracts/desktop.md, "Antigravity"). The
      // model proxy doesn't serve Google to coding agents yet, so no workspace key serves it here.
      modelProviders: [],
      // Unverified (closed source; third-party logs): "antigravity-client", the IDE and the CLI alike.
      mcpClientNames: ['antigravity-client'],
    }),
    coding('fx', 'fx', {
      // Vercel Labs' fx. Custom providers speak the Anthropic or OpenAI protocols with a base URL
      // and a key (fx.sh/docs/configure-fx/custom-model-connections), so the model proxy serves it.
      modelProviders: PROXY_PROVIDERS,
      // vercel-labs/fx, src/core/mcp_host/runtime.zig: .name = "fx".
      mcpClientNames: ['fx'],
    }),
    coding('github-copilot', 'GitHub Copilot', {
      // Copilot CLI runs on keys it is given, without a GitHub sign-in: providers `anthropic`, and
      // `openai` for OpenAI or any OpenAI-compatible endpoint (docs.github.com, Copilot CLI BYOK).
      modelProviders: ['anthropic', 'openai', 'openai-compatible'],
      // microsoft/vscode, mcpServerRequestHandler.ts: name: productService.nameLong, "Visual Studio
      // Code" (Insiders: "Visual Studio Code - Insiders"). Unverified (third-party logs):
      // "vscode-agent-host" (VS Code's agent host), "github-copilot-developer" (Copilot CLI and
      // the Copilot coding agent).
      mcpClientNames: ['Visual Studio Code', 'Visual Studio Code - Insiders', 'vscode-agent-host', 'github-copilot-developer'],
    }),

    // Assistants that work over MCP. Otterflo can't start them: tasks are assigned to them.
    mcp('chatgpt', 'ChatGPT', {
      // Unverified (no OpenAI doc names it; third-party logs of ChatGPT's connectors): "openai-mcp",
      // which OpenAI's Responses API sends too, and "openai-mcp (ChatGPT)".
      mcpClientNames: ['openai-mcp', 'openai-mcp (ChatGPT)'],
    }),
    mcp('claude', 'Claude', {
      // Anthropic's connector docs (claude.com/docs/connectors/building/testing): "claude-ai", and
      // "Anthropic" with a service suffix. Unverified (third-party logs): "Anthropic/ClaudeAI".
      mcpClientNames: ['claude-ai', 'Anthropic/ClaudeAI'],
    }),
    // Not found. Its logs show "google-adk", the default of every app built on Google's ADK.
    mcp('gemini', 'Gemini'),
    // Not found: Grok's connectors send no name of their own.
    mcp('grok', 'Grok', { logo: 'grok-app' }),
    // It runs on Cursor and sends Cursor's name, "Cursor", so it reads as Cursor.
    mcp('grok-bot', 'Grok Bot'),
    mcp('muse', 'Muse', {
      logo: 'meta-muse',
      // Unverified (a public mirror of its connector config): "muse-custom-connector".
      mcpClientNames: ['muse-custom-connector'],
    }),
    mcp('kimi', 'Kimi', {
      // MoonshotAI/kimi-code: KIMI_MCP_CLIENT_NAME = 'kimi-code' (Kimi Code's CLI, desktop app and
      // VS Code extension). The Kimi app's own name isn't published.
      mcpClientNames: ['kimi-code'],
    }),
    mcp('deepseek', 'DeepSeek', {
      // deepseek-ai/deepseek-harness, packages/mcp/mcp-client/src/connection.ts: "dsh-mcp-client".
      // The DeepSeek app's own name isn't published.
      mcpClientNames: ['dsh-mcp-client'],
    }),
    mcp('manus', 'Manus', {
      // Unverified (third-party logs): "Manus".
      mcpClientNames: ['Manus'],
    }),
    mcp('perplexity-computer', 'Perplexity Computer', {
      // Unverified (seen once in a public list of client names): "Perplexity Computer". Perplexity's
      // other clients send "mcp", the Python SDK's default, which names no product.
      mcpClientNames: ['Perplexity Computer'],
    }),
    // Manus's personal agent. Not found.
    mcp('cue', 'Cue'),
    mcp('replit-agent', 'Replit Agent', {
      logo: 'replit',
      // Unverified (third-party logs): "Replit-Agent-MCP-Client".
      mcpClientNames: ['Replit-Agent-MCP-Client'],
    }),
    // It uses the connectors of the person's Claude account. Not found.
    mcp('claude-duet', 'Claude Duet'),
    // Open-source agents, over MCP for now. They can become coding agents later.
    mcp('openclaw', 'OpenClaw', {
      // openclaw/openclaw, src/agents/agent-bundle-mcp-runtime.ts: "openclaw-bundle-mcp". Its
      // mcporter skill sends "mcporter", as anyone using mcporter does, so that one isn't listed.
      mcpClientNames: ['openclaw-bundle-mcp'],
    }),
    mcp('hermes-agent', 'Hermes Agent', {
      // Nous Research's hermes-agent, tools/mcp_tool_transport.py: Implementation(name="hermes-agent").
      mcpClientNames: ['hermes-agent'],
    }),
    // No MCP client of its own: it sends the name of the agent it runs (claude-code, codex, …).
    mcp('nanoclaw', 'NanoClaw'),
    mcp('paperclip', 'Paperclip', {
      // Paperclip's server/src/services/mcp-http.ts ("paperclip") and tool-gateway.ts ("paperclip-tool-gateway").
      mcpClientNames: ['paperclip', 'paperclip-tool-gateway'],
    }),
  ].map((agent) => withAvailable({ ...agent, clients: agent.mcpClientNames }, agent.kind === 'builtin')),
);

/** `available` and its deprecated alias `enabled`, which meant the same. */
function withAvailable(agent, available) {
  return Object.freeze({ ...agent, available, enabled: available });
}

/** The agent, marked verified when `verified` names it (a coding agent tried out in development). */
function withVerified(agent, verified) {
  return agent.kind === 'coding' && !agent.verified && verified.has(agent.id) ? Object.freeze({ ...agent, verified: true }) : agent;
}

/** Whether a runner that can run these harnesses makes the agent startable. */
function startable(agent, harnesses) {
  if (agent.kind === 'builtin') return true;
  return agent.kind === 'coding' && agent.verified && harnesses.has(agent.harness);
}

/** The agent with this id, or undefined. `available` is the default (see `findAgentWith`). */
export function findAgent(id) {
  return typeof id === 'string' ? AGENTS.find((agent) => agent.id === id) : undefined;
}

/**
 * A `clientInfo.name` as the MCP server reads it: lowercase, each run of characters other than
 * letters, digits, `.`, `_` and `-` as one `-`, at most 64 characters, without the
 * " (via mcp-remote x.y.z)" that the mcp-remote bridge adds. Empty for anything else.
 */
export function clientNameKey(name) {
  if (typeof name !== 'string') return '';
  return name
    .replace(/\s*\(via mcp-remote[^)]*\)\s*$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** A name prefix the same way, keeping its trailing `-`. */
const prefixKey = (prefix) => prefix.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');

const BY_CLIENT_NAME = new Map();
for (const agent of AGENTS) {
  for (const name of agent.mcpClientNames) if (!BY_CLIENT_NAME.has(clientNameKey(name))) BY_CLIENT_NAME.set(clientNameKey(name), agent);
}
const BY_CLIENT_PREFIX = AGENTS.flatMap((agent) => agent.mcpClientNamePrefixes.map((prefix) => [prefixKey(prefix), agent]));

/**
 * The agent an MCP client is, by its `clientInfo` name: the agent's id, one of its
 * `mcpClientNames`, or a name with one of its `mcpClientNamePrefixes`. Undefined for any other.
 */
export function agentForClient(name) {
  const key = clientNameKey(name);
  if (!key) return undefined;
  return (
    findAgent(key) ??
    BY_CLIENT_NAME.get(key) ??
    BY_CLIENT_PREFIX.find(([prefix]) => key.length > prefix.length && key.startsWith(prefix))?.[1]
  );
}

/** The agents runs may use by default, before any runner reports what it can run. */
export function enabledAgents() {
  return AGENTS.filter((agent) => agent.available);
}

/**
 * Every agent, with `available` as this server has it now. `harnesses` lists the harness ids an
 * runner can run: a verified coding agent is available while its harness is in it.
 * `options.verified` names coding agents to treat as verified (a development setting).
 */
export function agentsWith(harnesses, options = {}) {
  const reported = new Set(harnesses ?? []);
  const verified = new Set(options.verified ?? []);
  return AGENTS.map((entry) => {
    const agent = withVerified(entry, verified);
    const available = startable(agent, reported);
    return available === agent.available ? agent : withAvailable(agent, available);
  });
}

/** The agent with this id, with `available` as this server has it now (see `agentsWith`). */
export function findAgentWith(id, harnesses, options = {}) {
  const found = findAgent(id);
  if (!found) return undefined;
  const agent = withVerified(found, new Set(options.verified ?? []));
  const available = startable(agent, new Set(harnesses ?? []));
  return available === agent.available ? agent : withAvailable(agent, available);
}
