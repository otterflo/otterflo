/*
 * "Connect an agent" (contracts/agents-anywhere.md, "Signing agents in", "The pointer files"):
 * each agent adds the workspace's own MCP address and signs in to Otterflo with the person's
 * account the first time, with no key. These are the commands or the config entries to add it
 * by hand, where the Otterflo app doesn't write the agent's file (on a Mac with the app, its
 * Agents card does).
 */

/** The workspace's MCP address: `<API>/mcp/w/<workspaceId>`. */
export function workspaceMcpUrl(apiUrl: string, workspaceId: string): string {
  return `${apiUrl.replace(/\/+$/, "")}/mcp/w/${workspaceId}`;
}

export interface ConnectLine {
  /** The registry's id: `claude-code`, `github-copilot`. */
  agent: string;
  name: string;
  /** The logo's name (lib/agents/logos.ts). */
  logo: string;
  /** A command to run, or an entry to put in a file. */
  kind: "command" | "file";
  /** Where the entry goes, for `file`. */
  file: string | null;
  text: string;
  /** What to do after, once. */
  then: string;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** One line per agent, in the order people reach for them. Gemini CLI's server is named per workspace, as its pointer file names it. */
export function connectLines(apiUrl: string, workspaceId: string, workspaceSlug: string): ConnectLine[] {
  const url = workspaceMcpUrl(apiUrl, workspaceId);
  const gemini = `otterflo-${workspaceSlug}`;
  return [
    {
      agent: "claude-code",
      name: "Claude Code",
      logo: "claude-code",
      kind: "command",
      file: null,
      text: `claude mcp add --transport http otterflo ${url}`,
      then: "Then run /mcp in Claude Code and sign in.",
    },
    {
      agent: "codex",
      name: "Codex",
      logo: "codex",
      kind: "command",
      file: null,
      text: `codex mcp add otterflo --url ${url}\ncodex mcp login otterflo`,
      then: "The second command opens the sign-in in your browser.",
    },
    {
      agent: "github-copilot",
      name: "VS Code with Copilot",
      logo: "github-copilot",
      kind: "command",
      file: null,
      text: `code --add-mcp '${JSON.stringify({ name: "otterflo", type: "http", url })}'`,
      then: "VS Code asks you to trust the server, then to sign in.",
    },
    {
      agent: "cursor",
      name: "Cursor",
      logo: "cursor",
      kind: "file",
      file: "~/.cursor/mcp.json",
      text: json({ mcpServers: { otterflo: { url } } }),
      then: "Then turn otterflo on in Cursor's MCP settings and sign in.",
    },
    {
      agent: "gemini-cli",
      name: "Gemini CLI",
      logo: "gemini-cli",
      kind: "command",
      file: null,
      text: `gemini mcp add --transport http ${gemini} ${url}`,
      then: `Then run /mcp auth ${gemini} in Gemini CLI.`,
    },
    {
      agent: "opencode",
      name: "OpenCode",
      logo: "opencode",
      kind: "file",
      file: "opencode.json",
      text: json({ $schema: "https://opencode.ai/config.json", mcp: { otterflo: { type: "remote", url } } }),
      then: "Then run opencode mcp auth otterflo.",
    },
    {
      agent: "antigravity",
      name: "Antigravity",
      logo: "antigravity",
      kind: "file",
      file: "mcp_config.json",
      text: json({ mcpServers: { otterflo: { serverUrl: url } } }),
      then: "Add it under Manage MCP servers, then sign in when Antigravity asks.",
    },
    {
      agent: "kiro",
      name: "Kiro",
      logo: "kiro",
      kind: "file",
      file: ".kiro/settings/mcp.json",
      text: json({ mcpServers: { otterflo: { url } } }),
      then: "Kiro asks you to sign in the first time it uses it.",
    },
    {
      agent: "grok-build",
      name: "Grok Build",
      logo: "grok",
      kind: "file",
      file: ".mcp.json",
      text: json({ mcpServers: { otterflo: { type: "http", url } } }),
      then: "Grok Build asks you to sign in the first time it uses it.",
    },
  ];
}
