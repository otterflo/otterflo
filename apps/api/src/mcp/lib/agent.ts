import { agentForClient } from '@otterflo/agent-registry';
import type { ActingAgent } from '../../tokens/lib/access-token.js';

/** What an MCP client says about itself in `initialize` (`clientInfo`). */
export interface McpClientInfo {
  name?: string;
  title?: string;
  version?: string;
}

/** Display names for clients whose `clientInfo` carries no title. */
const KNOWN_CLIENTS: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude',
  'claude-desktop': 'Claude Desktop',
  codex: 'Codex',
  'codex-mcp-client': 'Codex',
  cursor: 'Cursor',
  'cursor-vscode': 'Cursor',
  'gemini-cli-mcp-client': 'Gemini CLI',
  windsurf: 'Windsurf',
  zed: 'Zed',
  goose: 'Goose',
  cline: 'Cline',
  opencode: 'opencode',
  'visual-studio-code': 'VS Code',
  vscode: 'VS Code',
  'mcp-client': 'MCP client',
};

const titleCase = (id: string) =>
  id
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ');

/**
 * The agent an MCP client is, for the `act` claim: `claude-code` → { id: "claude-code",
 * name: "Claude Code" }. A client the agent registry knows (by its id or one of its `clients`,
 * such as `codex-mcp-client` for Codex) is that agent, so tasks assigned to it reach it through
 * `next_task`. Unknown clients keep their own name; a client that sends none is "mcp-client".
 */
export function agentFromClientInfo(info?: McpClientInfo | null): ActingAgent {
  const id =
    (info?.name ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'mcp-client';
  const known = agentForClient(id);
  if (known) return { id: known.id, name: known.name };
  const title = info?.title?.trim().slice(0, 80);
  return { id, name: title || KNOWN_CLIENTS[id] || titleCase(id) || 'MCP client' };
}
