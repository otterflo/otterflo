import { describe, expect, it } from 'vitest';
import { metadataHost, readOAuthQuery, redirectHost, withOfflineAccess } from '../oauth-query.js';

describe('oauth_query', () => {
  it('reads the client, the redirect, the resource and the scopes of a signed query', () => {
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: 'abc123',
      redirect_uri: 'http://localhost:47312/callback',
      resource: 'https://api.acme.example/mcp',
      scope: 'workspace offline_access',
      exp: '1795913602',
      sig: 'signature',
    }).toString();
    expect(readOAuthQuery(query)).toEqual({
      clientId: 'abc123',
      redirectUri: 'http://localhost:47312/callback',
      resource: 'https://api.acme.example/mcp',
      scopes: ['workspace', 'offline_access'],
    });
    expect(readOAuthQuery(`?${query}`)?.clientId).toBe('abc123');
  });

  it('refuses what is not a signed query', () => {
    for (const raw of [undefined, '', 42, 'client_id=abc', 'sig=x', 'x'.repeat(9000)]) expect(readOAuthQuery(raw)).toBeNull();
  });

  it('adds offline_access beside workspace, and only then', () => {
    expect(withOfflineAccess('workspace')).toBe('workspace offline_access');
    expect(withOfflineAccess('profile workspace')).toBe('profile workspace offline_access');
    expect(withOfflineAccess('workspace offline_access')).toBeNull();
    expect(withOfflineAccess('profile')).toBeNull();
    expect(withOfflineAccess(undefined)).toBeNull();
  });

  it('names where a client comes from', () => {
    expect(redirectHost('http://127.0.0.1:52914/callback')).toBe('127.0.0.1:52914');
    expect(redirectHost('https://vscode.dev/redirect')).toBe('vscode.dev');
    expect(redirectHost('cursor://anysphere.cursor-mcp/oauth/callback')).toBe('anysphere.cursor-mcp');
    expect(redirectHost('not a url')).toBeNull();
    expect(metadataHost('https://claude.ai/oauth/claude-code-client-metadata')).toBe('claude.ai');
    expect(metadataHost('abc123')).toBeNull();
  });
});
