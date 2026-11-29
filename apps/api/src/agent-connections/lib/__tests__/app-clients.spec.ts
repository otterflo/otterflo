import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { APP_CLIENT_AGENTS, appClientRedirects, callbackPortFor, codexCallbackId, isAppClientAgent } from '../app-clients.js';

const SERVER = 'https://api.acme.example/mcp/w/0b9c2f4e-1111-4a5b-9c3d-acacacacacac';

describe('app-made clients', () => {
  it('picks one stable port per seed, in its range', () => {
    const port = callbackPortFor("user:ws:claude-code:Alex's Mac");
    expect(callbackPortFor("user:ws:claude-code:Alex's Mac")).toBe(port);
    expect(port).toBeGreaterThanOrEqual(47100);
    expect(port).toBeLessThan(47900);
  });

  it("makes Codex's callback id from the server's address", () => {
    const id = codexCallbackId(SERVER);
    expect(id).toBe(createHash('sha256').update(SERVER).digest().subarray(0, 9).toString('base64url'));
    expect(id).toHaveLength(12);
  });

  it("registers each agent's own callback addresses", () => {
    expect(appClientRedirects('claude-code', 47312, SERVER)).toEqual({
      redirectUris: ['http://localhost:47312/callback', 'http://127.0.0.1:47312/callback'],
      callbackPort: 47312,
    });
    expect(appClientRedirects('codex', 47312, SERVER).redirectUris).toEqual([`http://127.0.0.1:47312/callback/${codexCallbackId(SERVER)}`]);
    expect(appClientRedirects('gemini-cli', 47312, SERVER).redirectUris).toEqual(['http://localhost:47312/oauth/callback']);
    expect(appClientRedirects('kiro', 47312, SERVER).redirectUris).toEqual(['http://127.0.0.1:47312/oauth/callback']);
    expect(appClientRedirects('opencode', 47312, SERVER).redirectUris).toEqual(['http://127.0.0.1:47312/mcp/oauth/callback']);
    expect(appClientRedirects('cursor', 47312, SERVER)).toEqual({ redirectUris: ['http://localhost:8787/callback'], callbackPort: null });
    expect(appClientRedirects('github-copilot', 47312, SERVER).redirectUris).toContain('http://127.0.0.1:33418/');
    expect(appClientRedirects('antigravity', 47312, SERVER).redirectUris).toEqual(['https://antigravity.google/oauth-callback']);
  });

  it('knows only the agents with a pointer file', () => {
    for (const agent of APP_CLIENT_AGENTS) expect(isAppClientAgent(agent)).toBe(true);
    expect(isAppClientAgent('grok-build')).toBe(false);
    expect(isAppClientAgent('chatgpt')).toBe(false);
    expect(isAppClientAgent(undefined)).toBe(false);
  });
});
