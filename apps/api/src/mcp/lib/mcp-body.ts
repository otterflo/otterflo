// The JSON bodies of the MCP endpoints (contracts/agent-runs.md, "Files as base64"). Framework-free:
// plain Express middleware, registered in app.setup.ts before the parser every other route uses
// (AuthRoutesModule), which then leaves the parsed body as it is.
import express from 'express';

/**
 * The largest MCP request: write_file with a 25 MB file as base64 (about 33.4 MiB), with room for
 * the call around it. Every other route keeps AuthRoutesModule's smaller limit.
 */
export const MCP_BODY_LIMIT = '40mb';

/** Every path the MCP controller serves (src/mcp/controllers/mcp.controller.ts), workspace URLs included. */
export const MCP_BODY_PATHS = ['/mcp', '/internal/mcp', '/v1/runner/mcp'];

/** Parses an MCP request's JSON up to MCP_BODY_LIMIT; errors go on as the usual parser's do. */
export const mcpBodyParser = () => express.json({ limit: MCP_BODY_LIMIT });
