// Coding agents that speak the Agent Client Protocol, each as a small config: where it is
// installed, how it starts, what it needs to sign in, and how the run's model and rules reach
// it. The versions below are the one place they are set: the Makefile reads them to build the
// images from docker/Dockerfile. Launch commands match the ACP registry
// (cdn.agentclientprotocol.com/registry/v1/latest/registry.json, 2026-11-21).
import { buildConfig, buildInstructions, CONFIG_PATH, INSTRUCTIONS_PATH, MCP_TOOL_TIMEOUT_MS, opencodeModel } from '../opencode/config.js';
import { planPermissions, ruleFor } from '../opencode/permissions.js';
import { DEFAULT_SANDBOX_IMAGE } from '../opencode/version.js';
import type { HarnessRun, Rule, SandboxFile } from '../types.js';
import { CLAUDE_MANAGED_SETTINGS_PATH, claudeManagedSettings } from './claude.js';

export interface AcpAgent {
  /** The harness id, as in packages/agent-registry. */
  id: string;
  name: string;
  /** A sandbox image with the agent installed (a target of docker/Dockerfile). */
  image: string;
  /** The command that speaks ACP on stdin and stdout. */
  command: string[];
  /** Model providers it can use, as in the run's `model.provider`. Empty means any. */
  providers: string[];
  /** The agent's environment: the model's key and endpoint, and its own settings. */
  env(run: HarnessRun): Record<string, string>;
  /** Files written before the agent starts: its settings, rules and instructions. */
  files?(run: HarnessRun): SandboxFile[];
  /** The ACP auth method to call `authenticate` with, when the agent wants one. */
  authMethod?: string;
  /** The session mode that makes the agent ask before it acts. */
  mode?(run: HarnessRun): string | undefined;
  /** The value of the agent's `model` config option for the run's model. */
  model?(run: HarnessRun): string | undefined;
  /**
   * File and folder names in the workspace that would configure the agent itself (its MCP
   * servers, settings and hooks). They are neither copied into the sandbox nor saved back.
   */
  leaveOut?: string[];
}

export const CLAUDE_CODE_VERSION = '0.109.1';
export const CODEX_VERSION = '2.9.0';

/** OpenCode over ACP (`opencode acp`). The default OpenCode harness uses its HTTP API instead. */
export const OPENCODE_ACP: AcpAgent = {
  id: 'opencode',
  name: 'OpenCode',
  image: DEFAULT_SANDBOX_IMAGE,
  command: ['opencode', 'acp'],
  providers: [],
  env: () => ({ OPENCODE_CONFIG: CONFIG_PATH }),
  files: (run) => {
    const config = buildConfig(run, planPermissions(run.rules ?? {}, run.mcpServers ?? []));
    // ACP hands the MCP servers to the session itself.
    delete config.mcp;
    return [
      { path: CONFIG_PATH, content: JSON.stringify(config, null, 2), readOnly: true },
      { path: INSTRUCTIONS_PATH, content: buildInstructions(run), readOnly: true },
    ];
  },
  mode: () => 'build',
  model: (run) => {
    const model = opencodeModel(run.model);
    return `${model.providerID}/${model.id}`;
  },
};

/** Claude Code, through @agentclientprotocol/claude-agent-acp (the Claude Agent SDK). */
export const CLAUDE_CODE: AcpAgent = {
  id: 'claude-code',
  name: 'Claude Code',
  image: `otterflo-sandbox:claude-code-${CLAUDE_CODE_VERSION}`,
  command: ['claude-agent-acp'],
  providers: ['anthropic'],
  env: (run) => ({
    ...(run.model.apiKey ? { ANTHROPIC_API_KEY: run.model.apiKey } : {}),
    // The API root without /v1, as Claude Code expects it (it adds /v1/messages).
    ...(run.model.baseUrl ? { ANTHROPIC_BASE_URL: run.model.baseUrl } : {}),
    // The adapter's model option lists aliases (opus, sonnet), so the exact model goes here.
    // Its small, fast model (titles, summaries, quick checks) is the run's fast model.
    ANTHROPIC_MODEL: run.model.id,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: run.model.fastId ?? run.model.id,
    ANTHROPIC_SMALL_FAST_MODEL: run.model.fastId ?? run.model.id,
    // A tool call the MCP server holds for an approval can take minutes.
    MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
    CLAUDE_AGENT_ACP_PROTOCOL: 'v1',
    // The model proxy lets few betas through (prompt caching, context windows and context
    // management), so Claude Code leaves out the experimental ones and the fields they bring
    // instead of having calls refused. Tool search needs one of them, and its tool_reference
    // blocks are refused too, so it is off: Claude Code declares every tool in full. The Rust
    // runner sets the same.
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    ENABLE_TOOL_SEARCH: 'false',
  }),
  files: (run) => [
    {
      path: CLAUDE_MANAGED_SETTINGS_PATH,
      content: JSON.stringify(claudeManagedSettings(run.rules ?? {}, run.mcpServers ?? []), null, 2),
      readOnly: true,
    },
    { path: '/home/agent/.claude/CLAUDE.md', content: buildInstructions(run) },
  ],
  // "Manual": asks before edits and commands. The adapter starts in "auto", where Claude decides.
  mode: () => 'default',
  // A project's .mcp.json and .claude/ would add MCP servers, settings and agents to someone
  // else's run. The run's rules are managed settings; its MCP servers come over ACP.
  leaveOut: ['.claude', '.mcp.json'],
};

/** Codex, through @agentclientprotocol/codex-acp (the Codex app server). */
export const CODEX: AcpAgent = {
  id: 'codex',
  name: 'Codex',
  image: `otterflo-sandbox:codex-${CODEX_VERSION}`,
  command: ['codex-acp'],
  providers: ['openai'],
  env: (run) => ({
    ...(run.model.apiKey ? { CODEX_API_KEY: run.model.apiKey } : {}),
    // An OpenAI-style base URL with /v1, such as the worker's model proxy. Not tested end to end:
    // the spike had no scripted Responses API.
    ...(run.model.baseUrl ? { OPENAI_BASE_URL: run.model.baseUrl } : {}),
    INITIAL_AGENT_MODE: codexMode(run.rules ?? {}),
    NO_BROWSER: '1',
  }),
  files: (run) => [{ path: '/home/agent/.codex/AGENTS.md', content: buildInstructions(run) }],
  authMethod: 'api-key',
  mode: (run) => codexMode(run.rules ?? {}),
  model: (run) => run.model.id,
};

/**
 * Codex's approval modes are coarse: `read-only` asks before edits and network access, and
 * `workspace-write` edits and runs commands in the workspace without asking. Codex never asks
 * before a command that only reads.
 */
export function codexMode(rules: Record<string, Rule>): 'read-only' | 'workspace-write' {
  const sandboxRule = (name: string, ruleKey = name) => ruleFor({ ruleKey, tool: { name, server: 'sandbox' } }, rules);
  const all = [sandboxRule('shell'), sandboxRule('edit'), sandboxRule('webfetch')];
  return all.every((rule) => rule === 'allowed') ? 'workspace-write' : 'read-only';
}

export const ACP_AGENTS: Record<string, AcpAgent> = {
  'claude-code': CLAUDE_CODE,
  codex: CODEX,
};
