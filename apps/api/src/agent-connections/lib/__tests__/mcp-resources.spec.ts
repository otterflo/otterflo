import { describe, expect, it } from 'vitest';
import { mcpResource, oauthIssuer, parseResource, workspaceResource } from '../mcp-resources.js';

const API = 'https://api.acme.example/';
const ID = '0b9c2f4e-1111-4a5b-9c3d-acacacacacac';

describe('MCP resources', () => {
  it('builds the addresses without a trailing slash, the id in lowercase', () => {
    expect(mcpResource(API)).toBe('https://api.acme.example/mcp');
    expect(workspaceResource(API, ID.toUpperCase())).toBe(`https://api.acme.example/mcp/w/${ID}`);
    expect(oauthIssuer(API)).toBe('https://api.acme.example/api/auth');
  });

  it('reads /mcp and a workspace address, and nothing else', () => {
    expect(parseResource(API, 'https://api.acme.example/mcp')).toEqual({ workspaceId: null });
    expect(parseResource(API, `https://api.acme.example/mcp/w/${ID}`)).toEqual({ workspaceId: ID });
    for (const other of [
      undefined,
      '',
      'https://api.acme.example/mcp/',
      `https://api.acme.example/mcp/w/${ID}/`,
      `https://api.acme.example/mcp/w/${ID}?x=1`,
      `https://api.acme.example/mcp/w/${ID.toUpperCase()}`,
      'https://api.acme.example/mcp/w/not-a-uuid',
      `https://elsewhere.example/mcp/w/${ID}`,
    ]) {
      expect(parseResource(API, other), String(other)).toBeNull();
    }
  });
});
