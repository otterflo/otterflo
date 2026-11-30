// CORS for the discovery documents (contracts/agents-anywhere.md, "Discovery"; the founder's yes,
// 2026-11-28): any origin may read them, so browser-based MCP clients (the MCP Inspector) can sign
// in. Nothing else: no credentials, GET and its preflight only. Registered before the app's own
// CORS, which answers trusted origins only.
import type { NextFunction, Request, Response } from 'express';

export const DISCOVERY_PATHS = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server'];

export function discoveryCors(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    next();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'mcp-protocol-version, content-type');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
    return;
  }
  next();
}
