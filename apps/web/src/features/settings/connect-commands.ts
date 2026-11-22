import { claudeMcpAddCommand, mcpServerUrl } from "@/lib/api/mcp";

/** Stands in for the key in the connect commands until a new key fills it in. */
export const KEY_PLACEHOLDER = "ofk_…";

export interface ConnectCommand {
  /** The agent, as in packages/agent-registry. */
  agent: "claude-code" | "codex";
  name: string;
  command: string;
}

/**
 * The commands that connect a coding agent to the workspace's MCP server (W11). With a key
 * that was just made, they are ready to paste; otherwise the key is a placeholder.
 */
export function connectCommands(apiUrl: string, key: string = KEY_PLACEHOLDER): ConnectCommand[] {
  return [
    { agent: "claude-code", name: "Claude Code", command: claudeMcpAddCommand(apiUrl, key) },
    {
      agent: "codex",
      name: "Codex",
      command: [
        `export OTTERFLO_API_KEY=${key}`,
        `codex mcp add otterflo --url ${mcpServerUrl(apiUrl)} --bearer-token-env-var OTTERFLO_API_KEY`,
      ].join("\n"),
    },
  ];
}

/** A key's first characters for the table, as on the board: "ofk_7Hq2…". The API keeps the first ten. */
export function keyPreview(start: string | null | undefined): string {
  if (!start) return KEY_PLACEHOLDER;
  return `${start.slice(0, 8)}…`;
}
