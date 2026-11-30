import { describe, expect, it } from 'vitest';
import {
  bearerChallenge,
  callDigest,
  clientMetaOf,
  decisionFrom,
  localHoldSeconds,
  resourceMetadataUrl,
  waitingResult,
} from '../local-session.js';
import { streamsProgress } from '../protocol.js';

describe('a local session on the MCP server', () => {
  it("holds a call for the shorter of the server's limit and the client's timeout less 10 seconds", () => {
    expect(localHoldSeconds('claude-code', false, 300)).toBe(300);
    expect(localHoldSeconds('claude-code', false, 900)).toBe(590);
    // A key, or a client the registry has no timeout for: 50 seconds.
    expect(localHoldSeconds('claude-code', true, 300)).toBe(50);
    expect(localHoldSeconds('cursor', false, 300)).toBe(50);
    expect(localHoldSeconds(null, false, 30)).toBe(30);
  });

  it('answers waiting, not an error, with the card to wait on', () => {
    const now = Date.UTC(2026, 10, 28, 12);
    const result = waitingResult({ approvalId: 'a-1', person: 'Alex Morgan', tool: 'write_file', expiresAt: new Date(now + 600_000), now });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      status: 'waiting',
      approvalId: 'a-1',
      message:
        "Alex Morgan hasn't answered yet. The card waits in their Inbox for 10 minutes. Call check_approval with this approvalId to wait for the answer; don't call write_file again.",
    });
  });

  it('lets exactly one call through: the digest ignores key order, not values', () => {
    expect(callDigest('write_file', { path: '/General/a.md', content: 'x' })).toBe(callDigest('write_file', { content: 'x', path: '/General/a.md' }));
    expect(callDigest('write_file', { path: '/General/a.md', content: 'x' })).not.toBe(callDigest('write_file', { path: '/General/a.md', content: 'y' }));
    expect(callDigest('write_file', { path: '/a' })).not.toBe(callDigest('restore_version', { path: '/a' }));
  });

  it("reads the terminal's answer; decline and cancel deny", () => {
    expect(decisionFrom({ action: 'accept', content: { decision: 'always_allow' } })).toEqual({ decision: 'always_allow', note: null });
    expect(decisionFrom({ action: 'accept', content: { decision: 'deny', note: ' Not that file ' } })).toEqual({ decision: 'deny', note: 'Not that file' });
    expect(decisionFrom({ action: 'decline' })).toEqual({ decision: 'deny', note: null });
    expect(decisionFrom({ action: 'cancel' })).toEqual({ decision: 'deny', note: null });
    expect(decisionFrom({ action: 'accept', content: { decision: 'sure' } })).toBeNull();
  });

  it("reads a 2026-07-28 request's client and what it can draw", () => {
    const body = {
      method: 'tools/call',
      params: {
        _meta: {
          'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.332' },
          'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
        },
      },
    };
    expect(clientMetaOf(body)).toEqual({ info: { name: 'claude-code', title: undefined, version: '2.1.332' }, form: true, url: false });
    expect(clientMetaOf({ method: 'tools/list' })).toEqual({ info: null, form: false, url: false });
  });

  it('streams a call only when it asked for progress', () => {
    expect(streamsProgress({ method: 'tools/call', params: { name: 'write_file', _meta: { progressToken: 7 } } })).toBe(true);
    expect(streamsProgress({ method: 'tools/call', params: { name: 'write_file' } })).toBe(false);
    expect(streamsProgress({ method: 'initialize', params: { _meta: { progressToken: 'x' } } })).toBe(false);
    expect(streamsProgress([{ method: 'tools/call' }])).toBe(false);
  });

  it("says where to sign in when there's no token, and invalid_token when one doesn't work", () => {
    const metadata = resourceMetadataUrl('https://api.acme.example/', '0B9C2F4E-1111-4A5B-9C3D-ACACACACACAC');
    expect(metadata).toBe('https://api.acme.example/.well-known/oauth-protected-resource/mcp/w/0b9c2f4e-1111-4a5b-9c3d-acacacacacac');
    expect(bearerChallenge(resourceMetadataUrl('https://api.acme.example', null), false)).toBe(
      'Bearer realm="otterflo", resource_metadata="https://api.acme.example/.well-known/oauth-protected-resource/mcp", scope="workspace"',
    );
    expect(bearerChallenge(metadata, true)).toMatch(/, error="invalid_token"$/);
  });
});
