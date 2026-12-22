import { describe, expect, it } from 'vitest';
import { handleOf } from '../oauth.js';
import { keyHeaders, parseKeyHeader, parseServerName, parseServerUrl } from '../servers.js';

describe('custom plugins: server facts', () => {
  it('reads a name and an address', () => {
    expect(parseServerName('  Acme   CRM ')).toBe('Acme CRM');
    expect(() => parseServerName(' ')).toThrow('Give the plugin a name.');
    expect(() => parseServerName('x'.repeat(61))).toThrow('at most 60');
    expect(parseServerUrl(' https://mcp.acmecrm.example/mcp#top ', false)).toBe('https://mcp.acmecrm.example/mcp');
    expect(() => parseServerUrl('https://169.254.169.254/', false)).toThrow('private network');
    expect(() => parseServerUrl('http://mcp.acmecrm.example/', false)).toThrow('https://');
  });

  it('sends a key as a bearer token unless it names its scheme or goes in another header', () => {
    expect(keyHeaders('Authorization', 'sk_live_123')).toEqual({ Authorization: 'Bearer sk_live_123' });
    expect(keyHeaders('Authorization', 'Token abc')).toEqual({ Authorization: 'Token abc' });
    expect(keyHeaders('X-Api-Key', 'abc')).toEqual({ 'X-Api-Key': 'abc' });
    expect(parseKeyHeader(undefined)).toBe('Authorization');
    expect(() => parseKeyHeader('Host')).toThrow();
    expect(() => parseKeyHeader('bad header')).toThrow();
  });

  it('says who a sign-in signed in as when the server does', () => {
    const idToken = `x.${Buffer.from(JSON.stringify({ email: 'sam@acme.example' })).toString('base64url')}.y`;
    expect(handleOf({ access_token: 'a', token_type: 'Bearer', id_token: idToken })).toBe('sam@acme.example');
    expect(handleOf({ access_token: 'a', token_type: 'Bearer', email: 'dana@acme.example' } as never)).toBe('dana@acme.example');
    expect(handleOf({ access_token: 'a', token_type: 'Bearer' })).toBeNull();
    expect(handleOf({ access_token: 'a', token_type: 'Bearer', id_token: 'garbage' })).toBeNull();
  });
});
