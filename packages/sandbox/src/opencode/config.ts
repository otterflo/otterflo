// The run's OpenCode config: its model, its MCP servers and its rules. Written to a file the
// agent can read but not change (see CONFIG_DIR), never to the container's environment.
import type { HarnessRun } from '../types.js';
import { CONFIG_DIR, mcpServerNames, type PermissionPlan, type Policy } from './permissions.js';

export const CONFIG_PATH = `${CONFIG_DIR}/opencode.json`;
export const INSTRUCTIONS_PATH = `${CONFIG_DIR}/instructions.md`;

/** OpenCode's provider id for an `openai-compatible` model from the workspace's settings. */
export const COMPATIBLE_PROVIDER_ID = 'workspace';

/**
 * How long an agent waits for one MCP tool call. It stays above the longest time the Otterflo
 * MCP server holds a call for an approval (contracts/agent-runs.md, "Approvals"), so the agent
 * hears the server's answer instead of giving up first.
 */
export const MCP_TOOL_TIMEOUT_MS = 10 * 60_000;

const COMPATIBLE_PACKAGE = '@opencode/ai/providers/openai-compatible';

export interface OpencodeModel {
  providerID: string;
  id: string;
}

export function opencodeModel(model: HarnessRun['model']): OpencodeModel {
  if (!model.provider || !model.id) throw new Error('The run has no model.');
  return { providerID: model.provider === 'openai-compatible' ? COMPATIBLE_PROVIDER_ID : model.provider, id: model.id };
}

function providerConfig(model: HarnessRun['model']): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  if (model.apiKey) settings.apiKey = model.apiKey;
  if (model.baseUrl) settings.baseURL = model.baseUrl;
  if (model.provider === 'openai-compatible') {
    if (!model.baseUrl) throw new Error('An openai-compatible model needs a base URL.');
    return {
      name: 'Workspace model',
      package: COMPATIBLE_PACKAGE,
      settings,
      models: { [model.id]: { name: model.id } },
    };
  }
  // OpenCode talks to OpenAI over a WebSocket by default; proxies and gateways often only speak HTTP.
  if (model.provider === 'openai' && model.baseUrl) settings.transport = 'http';
  return { settings };
}

export function buildConfig(run: Pick<HarnessRun, 'model' | 'mcpServers'>, plan: PermissionPlan): Record<string, unknown> {
  const model = opencodeModel(run.model);
  const names = mcpServerNames(run.mcpServers);
  const servers: Record<string, unknown> = {};
  for (const server of run.mcpServers) {
    servers[names.get(server.name) ?? server.name] = {
      type: 'remote',
      url: server.url,
      headers: server.headers,
      oauth: false,
      // Each MCP tool stays a tool of its own, with its own rule, step and approval.
      codemode: false,
      timeout: { startup: 30_000, catalog: 30_000, execution: MCP_TOOL_TIMEOUT_MS },
    };
  }

  const policies: Policy[] = [
    // Only the run's model: no other provider OpenCode knows about, and no hosted free tier.
    { action: 'provider.use', resource: '*', effect: 'deny' },
    { action: 'provider.use', resource: model.providerID, effect: 'allow' },
    { action: 'integration.connect', resource: '*', effect: 'deny' },
    { action: 'mcp.use', resource: '*', effect: 'deny' },
    ...[...names.values()].map((name): Policy => ({ action: 'mcp.use', resource: name, effect: 'allow' })),
    ...plan.policies,
  ];

  return {
    $schema: 'https://opencode.ai/config.json',
    model: `${model.providerID}/${model.id}`,
    default_agent: 'build',
    share: 'disabled',
    update: 'disable',
    snapshots: false,
    formatter: false,
    websearch: false,
    instructions: [INSTRUCTIONS_PATH],
    providers: { [model.providerID]: providerConfig(run.model) },
    mcp: { servers },
    permissions: plan.permissions,
    policies,
  };
}

/** Ambient instructions for the agent, next to any AGENTS.md in the project. */
export function buildInstructions(run: Pick<HarnessRun, 'workdir' | 'files' | 'mcpServers'>): string {
  const lines = ['# Working in Otterflo', ''];
  if (run.files) {
    lines.push(
      `- Your working folder, ${run.workdir}, holds a copy of the workspace folder ${run.files.folder}.`,
      '- When you finish, the files you changed or created there are saved back to the workspace. Each becomes a version the person can keep or rewind.',
    );
  } else {
    lines.push(`- Your working folder is ${run.workdir}. It is not saved anywhere when the run ends.`);
  }
  if (run.mcpServers.some((server) => server.name === 'otterflo')) {
    lines.push('- Use the otterflo tools for other workspace files, tasks and connections.');
  }
  lines.push(
    '- Nobody can answer questions while you work. If you need something, say what in your last message.',
    '- End with a short, plain summary of what you did.',
    '',
  );
  return lines.join('\n');
}
