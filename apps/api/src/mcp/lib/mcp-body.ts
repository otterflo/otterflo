// The bodies of the MCP endpoints (contracts/agent-runs.md, "Files as base64"). Framework-free:
// plain Express middleware, registered in app.setup.ts before the parser every other route uses
// (AuthRoutesModule), which then leaves the body as read.
//
// write_file sends a binary file as base64, up to 25 MB, about 34 MB of JSON, so these routes take
// larger bodies than the rest. They are read as bytes only: the controller parses the JSON once it
// knows who is calling (`parseMcpBody`), so nobody gets a 40 MB JSON parse without signing in, and
// a request with no credential at all is read up to the usual 10 MB only.
import express, { type NextFunction, type Request, type Response } from 'express';
import { apiKeyFromHeaders } from '../../auth/lib/api-key-header.js';

/**
 * The largest MCP request, in bytes: write_file with a 25 MB file as base64 (about 33.4 MiB), with
 * room for the call around it. The runner's relays take the same (packages/agent-registry/tools.json, `limits`).
 */
export const MCP_BODY_LIMIT = 40 * 1024 * 1024;

/** What a request with no credential at all may send: every other route's limit. */
export const UNSIGNED_BODY_LIMIT = '10mb';

/** Every path the MCP controller serves (src/mcp/controllers/mcp.controller.ts), workspace URLs included. */
export const MCP_BODY_PATHS = ['/mcp', '/internal/mcp', '/v1/runner/mcp'];

/** Whether a request carries something that may be a credential: an API key header, or a bearer token. */
function carriesCredential(req: Request): boolean {
  if (apiKeyFromHeaders(req.headers)) return true;
  return /^bearer\s+\S/i.test(req.header('authorization') ?? '');
}

/**
 * Reads an MCP request's JSON body as bytes, up to MCP_BODY_LIMIT with a credential and
 * UNSIGNED_BODY_LIMIT without one; errors go on as the usual parser's do.
 */
export function mcpBodyParser() {
  const signed = express.raw({ type: 'application/json', limit: MCP_BODY_LIMIT });
  const unsigned = express.raw({ type: 'application/json', limit: UNSIGNED_BODY_LIMIT });
  return (req: Request, res: Response, next: NextFunction): void => (carriesCredential(req) ? signed : unsigned)(req, res, next);
}

/** The JSON of an MCP request read by mcpBodyParser, once the caller is known. `invalid` when it isn't JSON. */
export function parseMcpBody(body: unknown): { body: unknown } | { invalid: true } {
  // A body some other parser read already (a test's), or none at all.
  if (!Buffer.isBuffer(body)) return { body };
  if (body.length === 0) return { body: undefined };
  try {
    return { body: JSON.parse(body.toString('utf8')) as unknown };
  } catch {
    return { invalid: true };
  }
}
